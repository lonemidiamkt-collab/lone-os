import { create } from "zustand";
import { toast } from "sonner";
import { devtools, subscribeWithSelector } from "zustand/middleware";
import type { Client, ClientStatus, ChatMessage } from "@/lib/types";
import { supabase, REALTIME_ENABLED } from "@/lib/supabase/client";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import { chamar } from "@/lib/api/chamar";
import { equipeQueNaoFicou, fraseDoQueNaoFicou } from "@/lib/clients/equipe-do-servico";
import { rotuloResultadoAnuncio, TITULO_RESULTADO_ANUNCIO } from "@/lib/scores/resultado-anuncio";

/** Patch de cliente: `null` apaga o campo no banco (undefined = não mexe). */
/** `aviso`: gravou, mas o banco guardou outro responsável (já foi dito na tela). */
export interface ResultadoDoSalvar { aviso: string | null }

export type ClientPatch = { [K in keyof Client]?: Client[K] | null };

// ──────────────────────────────────────────────────────────────────────────────
// Types
// ──────────────────────────────────────────────────────────────────────────────

interface ClientsState {
  clients: Client[];
  clientChats: Record<string, ChatMessage[]>;
  loading: boolean;
  initialized: boolean;
  /** Por que a última carga falhou (null = não falhou). Erro de leitura não é carteira vazia. */
  erro: string | null;

  // Actions
  init: () => Promise<void>;
  subscribeRealtime: () => () => void;

  addClient: (data: Omit<Client, "id" | "status" | "attentionLevel" | "tags" | "joinDate" | "lastPostDate"> & Partial<Pick<Client, "status" | "attentionLevel" | "tags" | "joinDate" | "lastPostDate">>) => Promise<Client>;
  updateClient: (id: string, updates: ClientPatch) => Promise<ResultadoDoSalvar>;
  /** Só o estado local — para quem já gravou por rota própria (portal, ficha viva, pausa). */
  patchClientLocal: (id: string, patch: ClientPatch) => void;
  updateClientStatus: (id: string, status: ClientStatus, actor: string) => Promise<void>;
  sendClientMessage: (clientId: string, user: string, text: string) => void;
}

// ──────────────────────────────────────────────────────────────────────────────
// Selectors (memoized outside the store — stable references)
// ──────────────────────────────────────────────────────────────────────────────

export const selectClients = (s: ClientsState) => s.clients;
export const selectClientChats = (s: ClientsState) => s.clientChats;
export const selectClientsLoading = (s: ClientsState) => s.loading;
export const selectClientById = (id: string) => (s: ClientsState) =>
  s.clients.find((c) => c.id === id);
export const selectChatsByClientId = (clientId: string) => (s: ClientsState) =>
  s.clientChats[clientId] ?? [];

// ──────────────────────────────────────────────────────────────────────────────
// Store
// ──────────────────────────────────────────────────────────────────────────────

export const useClientsStore = create<ClientsState>()(
  devtools(
    subscribeWithSelector((set, get) => ({
      clients: [],
      clientChats: {},
      loading: false,
      initialized: false,
      erro: null,

      // ── Fetch all clients + chats from Supabase ──────────────────────────
      init: async () => {
        if (get().initialized || get().loading) return;
        set({ loading: true, erro: null }, false, "clients/init/start");
        const r = await chamar<{ clients?: Client[]; clientChats?: Record<string, ChatMessage[]> }>("/api/data/clients");
        if (!r.ok || !Array.isArray(r.data?.clients)) {
          // Sem isto a lista ficava vazia em silêncio e a tela dizia "nenhum cliente na sua carteira"
          // como se fosse verdade. Erro de carga não é lista vazia. 24/10/2026 (auditoria 3.11): o
          // motivo fica no store para a tela mostrar com "Tentar de novo" (init() volta a tentar).
          const erro = r.erro ?? "A lista de clientes veio vazia do servidor.";
          console.error("[clients/init] falhou:", erro);
          set({ loading: false, erro }, false, "clients/init/error");
          return;
        }
        set({ clients: r.data!.clients!, clientChats: r.data!.clientChats ?? {}, loading: false, initialized: true, erro: null }, false, "clients/init/done");
      },

      // ── Supabase Realtime subscription ───────────────────────────────────
      subscribeRealtime: () => {
        // Realtime desligado no servidor (RAM) — não tenta o WebSocket pra não spammar o console.
        if (!REALTIME_ENABLED) return () => {};
        const channel = supabase
          .channel("store:clients")
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "clients" }, (p) => {
            if (!p.new) return;
            const c = p.new as Client;
            set((s) => ({
              clients: s.clients.some((x) => x.id === c.id) ? s.clients : [...s.clients, c],
            }), false, "clients/rt/insert");
          })
          .on("postgres_changes", { event: "UPDATE", schema: "public", table: "clients" }, (p) => {
            if (!p.new) return;
            const updated = p.new as Client;
            set((s) => ({
              clients: s.clients.map((c) => c.id === updated.id ? { ...c, ...updated } : c),
            }), false, "clients/rt/update");
          })
          .on("postgres_changes", { event: "DELETE", schema: "public", table: "clients" }, (p) => {
            const id = (p.old as { id?: string })?.id;
            if (!id) return;
            set((s) => ({ clients: s.clients.filter((c) => c.id !== id) }), false, "clients/rt/delete");
          })
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "client_timeline_messages" }, (p) => {
            if (!p.new) return;
            const row = p.new as { client_id: string; id: string; user: string; text: string; created_at: string };
            const msg: ChatMessage = { id: row.id, user: row.user, text: row.text, timestamp: row.created_at };
            set((s) => ({
              clientChats: {
                ...s.clientChats,
                [row.client_id]: [...(s.clientChats[row.client_id] ?? []), msg],
              },
            }), false, "clients/rt/chat");
          })
          .subscribe();
        return () => { supabase.removeChannel(channel); };
      },

      // ── addClient ─────────────────────────────────────────────────────────
      addClient: async (data) => {
        const tempId = `temp-${Date.now()}`;
        const optimistic: Client = {
          ...data,
          id: tempId,
          status: "onboarding",
          attentionLevel: "low",
          tags: [],
          joinDate: new Date().toISOString().slice(0, 10),
          lastPostDate: undefined,
        };
        set((s) => ({ clients: [...s.clients, optimistic] }), false, "clients/add/optimistic");
        // 24/10/2026 (auditoria 3.8): o motivo da rota chega a quem cadastrou — antes virava
        // "HTTP 409" e o "esta conta Meta é do cliente X" se perdia no caminho.
        const r = await chamar<{ id?: string }>("/api/data/clients", data);
        const id = r.data?.id;
        if (!r.ok || !id) {
          set((s) => ({ clients: s.clients.filter((c) => c.id !== tempId) }), false, "clients/add/rollback");
          throw new Error(r.erro ?? "O servidor não devolveu o cliente criado.");
        }
        const confirmed: Client = { ...optimistic, id };
        set((s) => ({
          clients: s.clients.map((c) => c.id === tempId ? confirmed : c),
        }), false, "clients/add/confirmed");
        return confirmed;
      },

      // ── updateClient ──────────────────────────────────────────────────────
      updateClient: async (id, updates) => {
        let naoFicou: ReturnType<typeof equipeQueNaoFicou> = [];
        const prev = get().clients.find((c) => c.id === id);
        set((s) => ({
          clients: s.clients.map((c) => c.id === id ? ({ ...c, ...updates } as Client) : c),
        }), false, "clients/update/optimistic");
        try {
          const r = await chamar<{ client?: Record<string, unknown> }>("/api/clients/update", { id, ...updates });
          if (!r.ok) throw new Error(r.erro ?? "Não consegui salvar o cliente.");
          naoFicou = equipeQueNaoFicou(updates, r.data?.client);
          // Social trocado: oferece levar os cards abertos (o que o banco GUARDOU, não o que foi pedido).
          if (updates.assignedSocial !== undefined && prev) {
            const ficou = r.data?.client ? (r.data.client.assigned_social as string | null) : updates.assignedSocial;
            void import("@/lib/conteudo/oferecer-mover").then((m) => m.oferecerMoverCards(id, prev.assignedSocial, ficou)).catch(() => {});
          }
        } catch (err) {
          if (prev) {
            set((s) => ({
              clients: s.clients.map((c) => c.id === id ? prev : c),
            }), false, "clients/update/rollback");
          }
          throw err;
        }
        // Salvou, mas o banco guardou outra pessoa (gatilho): a tela mostra o que FICOU e diz.
        if (naoFicou.length) {
          const real = Object.fromEntries(naoFicou.map((x) => [x.campo, x.ficou]));
          set((s) => ({
            clients: s.clients.map((c) => c.id === id ? ({ ...c, ...real } as Client) : c),
          }), false, "clients/update/equipe-real");
          // Não lança: o resto FOI gravado e quem chama ainda tem passos (senhas, campos da ficha).
          const aviso = fraseDoQueNaoFicou(naoFicou);
          toast.warning(aviso, { duration: 15_000 });
          return { aviso };
        }
        return { aviso: null };
      },

      patchClientLocal: (id, patch) => {
        set((s) => ({
          clients: s.clients.map((c) => c.id === id ? ({ ...c, ...patch } as Client) : c),
        }), false, "clients/patch/local");
      },

      // ── updateClientStatus ────────────────────────────────────────────────
      updateClientStatus: async (id, status, actor) => {
        const prev = get().clients.find((c) => c.id === id);
        set((s) => ({
          clients: s.clients.map((c) => c.id === id ? { ...c, status } : c),
        }), false, "clients/status/optimistic");
        const r = await chamar("/api/clients/update", { id, status });
        if (!r.ok) {
          if (prev) {
            set((s) => ({
              clients: s.clients.map((c) => c.id === id ? prev : c),
            }), false, "clients/status/rollback");
          }
          // Sem throw: nenhum chamador trata, e o toast já conta o que houve.
          toast.error(r.erro ?? "Não consegui mudar o resultado do anúncio.");
          return;
        }
        // O status já está salvo; falhar só o histórico não desfaz a mudança, mas avisa.
        const t = await chamar("/api/data/operational/mutations", {
          action: "insertTimeline",
          entry: {
            clientId: id, type: "status", actor,
            description: `${TITULO_RESULTADO_ANUNCIO}: ${rotuloResultadoAnuncio(prev?.status)} → ${rotuloResultadoAnuncio(status)}`,
            timestamp: new Date().toISOString(),
          },
        });
        if (!t.ok) toast.error("Status salvo, mas não entrou no histórico do cliente.");
      },

      // ── sendClientMessage ─────────────────────────────────────────────────
      sendClientMessage: (clientId, user, text) => {
        const tempMsg: ChatMessage = {
          id: `temp-msg-${Date.now()}`,
          user,
          text,
          // Mesmo formato "dd/mm hh:mm" (SP) do que é persistido — senão a msg otimista aparecia
          // como ISO cru (2026-07-10T16:45:00.000Z) até dar reload.
          timestamp: new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }),
        };
        set((s) => ({
          clientChats: {
            ...s.clientChats,
            [clientId]: [...(s.clientChats[clientId] ?? []), tempMsg],
          },
        }), false, "clients/chat/optimistic");
        authedFetch("/api/data/clients/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clientId, text }),
        }).catch(() => {
          set((s) => ({
            clientChats: {
              ...s.clientChats,
              [clientId]: (s.clientChats[clientId] ?? []).filter((m) => m.id !== tempMsg.id),
            },
          }), false, "clients/chat/rollback");
        });
      },
    })),
    { name: "ClientsStore" }
  )
);
