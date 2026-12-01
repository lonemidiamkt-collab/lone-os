import { create } from "zustand";
import { devtools, subscribeWithSelector } from "zustand/middleware";
import type {
  TimelineEntry,
  OnboardingItem,
  Task,
  Notice,
  CreativeAsset,
  SocialProofEntry,
  QuinzReport,
  MoodEntry,
  MoodType,
  ClientAccess,
} from "@/lib/types";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import { chamar } from "@/lib/api/chamar";
import { PRAZO_DESFAZER_EXCLUSAO_MS } from "@/lib/tarefas/lixeira";
import type { MudancasDeAcesso } from "@/lib/clients/mudancas-acesso";
import { toast } from "sonner";
import { supabase, REALTIME_ENABLED } from "@/lib/supabase/client";

export interface ErrosDaCarga { onboarding: string | null; acessos: string | null; marca: string | null }
const SEM_ERROS: ErrosDaCarga = { onboarding: null, acessos: null, marca: null };

let falhasSeguidas = 0;
let proximaTentativaEm = 0;
/** Conta as gravações daqui: serve para reconhecer busca que saiu antes delas. */
let mexidas = 0;

interface OperationalState {
  timeline: Record<string, TimelineEntry[]>;
  onboarding: Record<string, OnboardingItem[]>;
  tasks: Task[];
  notices: Notice[];
  creativeAssets: Record<string, CreativeAsset[]>;
  socialProofs: Record<string, SocialProofEntry[]>;
  quinzReports: QuinzReport[];
  moodHistory: Record<string, MoodEntry[]>;
  clientAccess: Record<string, ClientAccess>;
  initialized: boolean;
  /** A carga inteira falhou (rede, servidor). Com erro, `initialized` fica false e "Tentar de novo" recarrega. */
  loadError: string | null;
  /** As tarefas não carregaram (carga inteira ou só elas): a lista NÃO é "nenhuma tarefa" (25/10/2026, 13.4/6.4). */
  tarefasErro: string | null;
  /** O que não carregou (null = carregou). A tela mostra o erro, não "nenhum". */
  erros: ErrosDaCarga;

  init: () => Promise<void>;
  /** Recarrega mesmo já carregado — o botão "Tentar de novo". */
  recarregar: () => Promise<void>;
  subscribeRealtime: () => () => void;

  addTimelineEntry: (entry: Omit<TimelineEntry, "id">) => Promise<void>;
  /** true = gravou. Em falha volta o item e avisa. */
  toggleOnboardingItem: (clientId: string, itemId: string, actor: string) => Promise<boolean>;

  addCreativeAsset: (asset: Omit<CreativeAsset, "id">) => Promise<void>;
  addSocialProof: (entry: Omit<SocialProofEntry, "id" | "createdAt">) => Promise<void>;
  addQuinzReport: (report: Omit<QuinzReport, "id" | "createdAt">) => Promise<void>;
  addMoodEntry: (clientId: string, mood: MoodType, note: string, actor: string) => void;
  /** Lança quando não gravou (a tela mantém o formulário). `aviso` = gravou só em parte. */
  updateClientAccess: (clientId: string, access: MudancasDeAcesso, actor: string) => Promise<{ aviso: string | null }>;

  addTask: (task: Omit<Task, "id">) => Promise<Task>;
  updateTask: (id: string, updates: Partial<Task>) => Promise<void>;
  deleteTask: (id: string) => Promise<void>;
  /**
   * Exclusão com "Desfazer" (01/12/2026, auditoria B17): a tarefa some da tela na hora e o servidor só é chamado
   * depois de PRAZO_DESFAZER_EXCLUSAO_MS. Se o servidor recusar, ela volta e `aoFalhar` recebe o motivo.
   */
  excluirTarefa: (id: string, opcoes?: { aoFalhar?: (motivo: string) => void }) => void;
  /** Desfaz uma exclusão que ainda está no prazo. `false` = não havia o que desfazer (já foi para o servidor). */
  desfazerExclusao: (id: string) => boolean;

  addNotice: (data: { title: string; body: string; urgent: boolean; createdBy: string; scheduledAt?: string; category?: string }) => Promise<void>;
  deleteNotice: (id: string) => Promise<void>;
}

export const selectCreativeAssets = (s: OperationalState) => s.creativeAssets;
export const selectClientCreativeAssets = (clientId: string) => (s: OperationalState) =>
  s.creativeAssets[clientId] ?? [];
export const selectSocialProofs = (s: OperationalState) => s.socialProofs;
export const selectClientSocialProofs = (clientId: string) => (s: OperationalState) =>
  s.socialProofs[clientId] ?? [];
export const selectQuinzReports = (s: OperationalState) => s.quinzReports;
export const selectMoodHistory = (s: OperationalState) => s.moodHistory;
export const selectClientMoodHistory = (clientId: string) => (s: OperationalState) =>
  s.moodHistory[clientId] ?? [];
export const selectClientAccess = (s: OperationalState) => s.clientAccess;
export const selectTimeline = (s: OperationalState) => s.timeline;
export const selectClientTimeline = (clientId: string) => (s: OperationalState) =>
  s.timeline[clientId] ?? [];
export const selectOnboarding = (s: OperationalState) => s.onboarding;
export const selectClientOnboarding = (clientId: string) => (s: OperationalState) =>
  s.onboarding[clientId] ?? [];
export const selectTasks = (s: OperationalState) => s.tasks;
/** As tarefas da tela são a verdade? Carregadas e sem erro. Antes disso, "nenhuma tarefa" não pode aparecer. */
export const selectTarefasProntas = (s: OperationalState) => s.initialized && !s.tarefasErro;
export const selectNotices = (s: OperationalState) => s.notices;

/** Carga em andamento — init do casco e da tela ao mesmo tempo não fazem duas idas ao servidor. */
let carregando: Promise<void> | null = null;

/** Exclusões no prazo do "Desfazer": o timer que chama o servidor e a tarefa para devolver. */
const exclusoesNoPrazo = new Map<string, { timer: ReturnType<typeof setTimeout>; tarefa: Task }>();
/** Tarefas que a tela esconde: no prazo do "Desfazer" ou com a exclusão a caminho do servidor. Uma recarga nesse
 *  intervalo ainda as traz do banco e não pode fazê-las reaparecer. */
const ocultas = new Set<string>();

export const useOperationalStore = create<OperationalState>()(
  devtools(
    subscribeWithSelector((set, get) => ({
      timeline: {},
      onboarding: {},
      tasks: [],
      notices: [],
      creativeAssets: {},
      socialProofs: {},
      quinzReports: [],
      moodHistory: {},
      clientAccess: {},
      initialized: false,
      loadError: null,
      tarefasErro: null,
      erros: SEM_ERROS,

      init: async () => {
        // Tarefas com erro também recarregam: o casco chama init a cada 45 s e assim tenta de novo sozinho.
        if (get().initialized && !get().tarefasErro) {
          // Uma parte que falha sempre não pode fazer o time inteiro recarregar tudo a cada 45 s: espera cada vez mais.
          if (!Object.values(get().erros).some(Boolean) || Date.now() < proximaTentativaEm) return;
        }
        await get().recarregar();
      },

      // 25/10/2026 (auditoria 13.4/6.4): o `catch {}` engolia a falha — a lista de tarefas dizia "Nenhuma tarefa em
      // aberto" e o Hoje "Tudo em dia!". Agora a falha vira `loadError`/`tarefasErro`, e o que já estava na tela fica.
      recarregar: () => {
        if (carregando) return carregando;
        carregando = (async () => {
          const antesDaBusca = mexidas;
          type Payload = {
            timeline: Record<string, TimelineEntry[]>; onboardingItems: Record<string, OnboardingItem[]> | null;
            tasks: Task[] | null; tarefasErro?: string | null; notices: Notice[];
            creativeAssets: Record<string, CreativeAsset[]> | null; socialProofs: Record<string, SocialProofEntry[]>;
            quinzReports: QuinzReport[]; moodEntries: Record<string, MoodEntry[]>; clientAccess: Record<string, ClientAccess> | null;
            erros?: Partial<ErrosDaCarga>;
          };
          const r = await chamar<Payload>("/api/data/operational");
          if (!r.ok || !r.data) {
            const motivo = r.erro ?? "O servidor não devolveu os dados.";
            set({ loadError: motivo, tarefasErro: `Não consegui carregar as tarefas: ${motivo}`, erros: { onboarding: motivo, acessos: motivo, marca: motivo } }, false, "ops/init/error");
            return;
          }
          const d = r.data;
          falhasSeguidas = d.erros && Object.values(d.erros).some(Boolean) ? falhasSeguidas + 1 : 0;
          proximaTentativaEm = Date.now() + Math.min(45_000 * 2 ** (falhasSeguidas - 1), 10 * 60_000);
          // Resposta que saiu antes de uma gravação daqui é velha: nos clientes já na tela vale o que está nela.
          const velha = mexidas !== antesDaBusca;
          const juntar = <T,>(servidor: Record<string, T> | null, tela: Record<string, T>) =>
            (servidor ? (velha ? { ...servidor, ...tela } : servidor) : tela);
          // Acesso junta campo a campo: o que foi salvo antes da primeira carga não esconde os outros logins do cliente.
          const acessos = juntar(d.clientAccess, get().clientAccess);
          if (velha && d.clientAccess) for (const [id, a] of Object.entries(d.clientAccess)) acessos[id] = { ...a, ...acessos[id] };
          set((s) => ({
            timeline: d.timeline, onboarding: juntar(d.onboardingItems, s.onboarding), notices: d.notices, creativeAssets: juntar(d.creativeAssets, s.creativeAssets),
            socialProofs: d.socialProofs, quinzReports: d.quinzReports, moodHistory: d.moodEntries, clientAccess: acessos,
            erros: { ...SEM_ERROS, ...d.erros },
            // Tarefas que não vieram mantêm as que já estavam na tela (se havia), com o aviso de erro por cima.
            tasks: (d.tasks ?? s.tasks).filter((t) => !ocultas.has(t.id)),
            tarefasErro: d.tasks ? null : `Não consegui carregar as tarefas: ${d.tarefasErro || "o servidor não devolveu a lista"}`,
            loadError: null, initialized: true,
          }), false, "ops/init/done");
        })().finally(() => { carregando = null; });
        return carregando;
      },

      subscribeRealtime: () => {
        // Realtime desligado no servidor (RAM) — não tenta o WebSocket pra não spammar o console.
        if (!REALTIME_ENABLED) return () => {};
        const channel = supabase
          .channel("store:operational")
          .on("postgres_changes", { event: "INSERT", schema: "public", table: "tasks" }, (p) => {
            if (!p.new) return;
            const task = p.new as unknown as Task;
            set((s) => ({
              tasks: s.tasks.some((t) => t.id === task.id) ? s.tasks : [...s.tasks, task],
            }), false, "ops/rt/task/insert");
          })
          .on("postgres_changes", { event: "UPDATE", schema: "public", table: "tasks" }, (p) => {
            if (!p.new) return;
            const updated = p.new as unknown as Task;
            set((s) => ({
              tasks: s.tasks.map((t) => t.id === updated.id ? { ...t, ...updated } : t),
            }), false, "ops/rt/task/update");
          })
          .on("postgres_changes", { event: "DELETE", schema: "public", table: "tasks" }, (p) => {
            const id = (p.old as { id?: string })?.id;
            if (id) set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }), false, "ops/rt/task/delete");
          })
          .subscribe();
        return () => { supabase.removeChannel(channel); };
      },

      addTimelineEntry: async (entry) => {
        const res = await authedFetch("/api/data/operational/mutations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "insertTimeline", entry }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const { timeline } = await res.json();
        set({ timeline }, false, "ops/timeline/add");
      },

      toggleOnboardingItem: async (clientId, itemId, actor) => {
        const items = get().onboarding[clientId] ?? [];
        const item = items.find((i) => i.id === itemId);
        if (!item) return false;
        const completed = !item.completed;
        mexidas++;
        set((s) => ({
          onboarding: {
            ...s.onboarding,
            [clientId]: (s.onboarding[clientId] ?? []).map((i) =>
              i.id === itemId ? { ...i, completed, completedAt: completed ? new Date().toISOString() : undefined } : i
            ),
          },
        }), false, "ops/onboarding/toggle/optimistic");
        const r = await chamar("/api/data/operational/mutations", { action: "updateOnboarding", itemId, completed, actor });
        if (!r.ok) {
          set((s) => ({
            onboarding: {
              ...s.onboarding,
              [clientId]: (s.onboarding[clientId] ?? []).map((i) => i.id === itemId ? item : i),
            },
          }), false, "ops/onboarding/toggle/rollback");
          // 24/10/2026 (auditoria 3.15): o item voltava ao estado anterior sem dizer nada — parecia
          // que o clique não tinha pegado, e a pessoa seguia achando que tinha marcado.
          const motivo = (r.erro ?? "erro desconhecido").replace(/[.?!\s]+$/, "");
          toast.error(`Não salvei "${item.label}" ${completed ? "como feito" : "como pendente"}: ${motivo}. O item voltou como estava.`);
        }
        mexidas++;
        return r.ok;
      },

      addMoodEntry: (clientId, mood, note, actor) => {
        const entry: MoodEntry = {
          id: `mood-${Date.now()}`,
          mood,
          note: note || undefined,
          recordedBy: actor,
          date: new Date().toISOString().split("T")[0],
        };
        set((s) => ({
          moodHistory: {
            ...s.moodHistory,
            [clientId]: [entry, ...(s.moodHistory[clientId] ?? [])],
          },
        }), false, "ops/mood/add/optimistic");
        authedFetch("/api/data/operational/mutations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "insertMood", clientId, mood, note, actor }),
        }).catch(() => {});
      },

      // A tela só muda depois do sim do servidor (Onda 2, 2.5): era otimista, o erro era engolido e, no primeiro
      // acesso do cliente, nem o desfazer rodava.
      updateClientAccess: async (clientId, access, actor) => {
        const r = await chamar<{ aviso?: string | null }>("/api/data/operational/mutations", { action: "upsertClientAccess", clientId, access, actor });
        if (!r.ok) throw new Error(r.erro ?? "o servidor não respondeu.");
        mexidas++;
        const mudou = Object.fromEntries(Object.entries(access).map(([k, v]) => [k, v ?? undefined]));
        set((s) => ({
          clientAccess: {
            ...s.clientAccess,
            [clientId]: { ...(s.clientAccess[clientId] ?? { clientId }), ...mudou, clientId, updatedBy: actor, updatedAt: new Date().toISOString() },
          },
        }), false, "ops/access/update");
        return { aviso: r.data?.aviso ?? null };
      },

      addCreativeAsset: async (asset) => {
        const r = await chamar<{ creativeAssets?: Record<string, CreativeAsset[]> | null }>("/api/data/operational/mutations", { action: "insertCreativeAsset", asset });
        if (!r.ok) throw new Error(r.erro ?? "o servidor não respondeu.");
        mexidas++;
        const lista = r.data?.creativeAssets;
        // Gravou mas a lista não voltou: soma o item (trocar por vazio apagava da tela o que existe).
        set((s) => ({
          creativeAssets: lista ?? {
            ...s.creativeAssets,
            [asset.clientId]: [{ ...asset, id: `novo-${Date.now()}` }, ...(s.creativeAssets[asset.clientId] ?? [])],
          },
        }), false, "ops/creative/add");
      },

      addSocialProof: async (entry) => {
        const res = await authedFetch("/api/data/operational/mutations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "insertSocialProof", entry }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const { socialProofs } = await res.json();
        set({ socialProofs }, false, "ops/socialproof/add");
      },

      addQuinzReport: async (report) => {
        const tempId = `temp-quinz-${Date.now()}`;
        const optimistic: QuinzReport = {
          ...report,
          id: tempId,
          createdAt: new Date().toISOString(),
        } as QuinzReport;
        set((s) => ({ quinzReports: [optimistic, ...s.quinzReports] }), false, "ops/quinz/add/optimistic");
        try {
          const res = await authedFetch("/api/data/operational/mutations", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "insertQuinzReport", report }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const { quinzReports } = await res.json();
          set({ quinzReports }, false, "ops/quinz/add/confirmed");
        } catch (err) {
          set((s) => ({ quinzReports: s.quinzReports.filter((r) => r.id !== tempId) }), false, "ops/quinz/add/rollback");
          throw err;
        }
      },

      addTask: async (task) => {
        const tempId = `temp-task-${Date.now()}`;
        const optimistic: Task = { ...task, id: tempId } as Task;
        set((s) => ({ tasks: [...s.tasks, optimistic] }), false, "ops/task/add/optimistic");
        // TAREFAS COM O MOTIVO DO SERVIDOR (24/10/2026, auditoria 4.15): o erro jogado para a tela era "HTTP 500" e
        // a tela trocava por uma frase genérica. `chamar` traz a frase do servidor; quem chama mostra `erro.message`.
        const r = await chamar<{ id?: string }>("/api/tasks/create", task);
        if (!r.ok) {
          set((s) => ({ tasks: s.tasks.filter((t) => t.id !== tempId) }), false, "ops/task/add/rollback");
          throw new Error(r.erro ?? "Não consegui criar a tarefa.");
        }
        const confirmed: Task = { ...optimistic, id: r.data?.id ?? tempId };
        set((s) => ({
          tasks: s.tasks.map((t) => t.id === tempId ? confirmed : t),
        }), false, "ops/task/add/confirmed");
        return confirmed;
      },

      updateTask: async (id, updates) => {
        const prev = get().tasks.find((t) => t.id === id);
        set((s) => ({
          tasks: s.tasks.map((t) => t.id === id ? { ...t, ...updates } : t),
        }), false, "ops/task/update/optimistic");
        const r = await chamar("/api/tasks/update", { id, ...updates });
        if (!r.ok) {
          if (prev) set((s) => ({ tasks: s.tasks.map((t) => t.id === id ? prev : t) }), false, "ops/task/update/rollback");
          throw new Error(r.erro ?? "Não consegui salvar a tarefa.");
        }
      },

      deleteTask: async (id) => {
        const prev = get().tasks.find((t) => t.id === id);
        set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }), false, "ops/task/delete/optimistic");
        const r = await chamar("/api/tasks/delete", { id });
        if (!r.ok) {
          if (prev) set((s) => ({ tasks: s.tasks.some((t) => t.id === id) ? s.tasks : [...s.tasks, prev] }), false, "ops/task/delete/rollback");
          throw new Error(r.erro ?? "Não consegui excluir a tarefa.");
        }
      },

      excluirTarefa: (id, opcoes = {}) => {
        const tarefa = get().tasks.find((t) => t.id === id);
        if (!tarefa || exclusoesNoPrazo.has(id)) return;
        ocultas.add(id);
        set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }), false, "ops/task/excluir/prazo");
        const timer = setTimeout(async () => {
          exclusoesNoPrazo.delete(id);
          const r = await chamar("/api/tasks/delete", { id });
          ocultas.delete(id);
          if (!r.ok) {
            set((s) => ({ tasks: s.tasks.some((t) => t.id === id) ? s.tasks : [...s.tasks, tarefa] }), false, "ops/task/excluir/rollback");
            opcoes.aoFalhar?.(r.erro ?? "Não consegui excluir a tarefa.");
          }
        }, PRAZO_DESFAZER_EXCLUSAO_MS);
        exclusoesNoPrazo.set(id, { timer, tarefa });
      },

      desfazerExclusao: (id) => {
        const pendente = exclusoesNoPrazo.get(id);
        if (!pendente) return false;
        clearTimeout(pendente.timer);
        exclusoesNoPrazo.delete(id);
        ocultas.delete(id);
        set((s) => ({ tasks: s.tasks.some((t) => t.id === id) ? s.tasks : [...s.tasks, pendente.tarefa] }), false, "ops/task/excluir/desfeita");
        return true;
      },

      addNotice: async (data) => {
        const res = await authedFetch("/api/data/operational/mutations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "insertNotice", data }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const { notices } = await res.json();
        set({ notices }, false, "ops/notice/add");
      },

      deleteNotice: async (id) => {
        const prev = get().notices.find((n) => n.id === id);
        set((s) => ({ notices: s.notices.filter((n) => n.id !== id) }), false, "ops/notice/delete/optimistic");
        try {
          const res = await authedFetch("/api/data/operational/mutations", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "deleteNotice", id }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const { notices } = await res.json();
          set({ notices }, false, "ops/notice/delete/confirmed");
        } catch {
          if (prev) set((s) => ({ notices: s.notices.some((n) => n.id === id) ? s.notices : [...s.notices, prev] }), false, "ops/notice/delete/rollback");
        }
      },
    })),
    { name: "OperationalStore" }
  )
);
