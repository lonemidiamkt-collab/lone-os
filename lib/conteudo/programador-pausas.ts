// lib/conteudo/programador-pausas.ts — pausar e retomar o Programador, e o que precisa de alguém (22/12/2026).
//
// Regras:
// - Pausa geral: só a gestão pausa e retoma. Pausa de um cliente: social e gestão.
// - Nenhuma pausa volta sozinha pela data. Retomar não solta os posts segurados: cada um espera alguém decidir
//   (publicar agora, reprogramar ou cancelar), porque a hora deles já passou.
// - O painel lista o que está parado esperando gente: segurado, falhou, precisa reconfirmar e em dúvida.

import { supabaseAdmin } from "@/lib/supabase/server";
import type { Destino, EstadoPublicacao } from "./programador";

export type Falha = { ok: false; status: number; erro: string };

const ehGestao = (papel: string | null) => papel === "admin" || papel === "manager";
const semTabela = (code?: string) => code === "42P01" || code === "PGRST205";

export const ESTADOS_QUE_PEDEM_GENTE: EstadoPublicacao[] = ["segurado", "falhou", "precisa_reconfirmar", "duvida"];

export interface PausaTela {
  id: string;
  clientId: string | null;
  cliente: string | null;
  motivo: string;
  causa: string;
  automatica: boolean;
  pausadoPor: string;
  pausadoEm: string;
}

export interface PendenteTela {
  id: string;
  /** Nulo no post avulso (aba Programar). */
  cardId: string | null;
  titulo: string;
  clientId: string;
  cliente: string;
  destino: Destino;
  estado: EstadoPublicacao;
  publicarEm: string;
  motivo: string | null;
}

export interface Painel {
  semTabela: boolean;
  pausas: PausaTela[];
  pendentes: PendenteTela[];
  batida: { ultimaRodada: string | null; ultimoOk: boolean | null } | null;
}

const nomeDoCliente = (c: { name?: unknown; nome_fantasia?: unknown } | undefined) =>
  ((c?.nome_fantasia as string) || (c?.name as string)) ?? "cliente";

export async function lerPainel(): Promise<{ ok: true; painel: Painel } | Falha> {
  const [pausas, pendentes, batida] = await Promise.all([
    supabaseAdmin.from("programador_pausas").select("id, client_id, motivo, causa, automatica, pausado_por, pausado_em").is("retomado_em", null),
    supabaseAdmin
      .from("publicacoes")
      .select("id, card_id, client_id, destino, estado, publicar_em, erro, motivo_segurado")
      .in("estado", ESTADOS_QUE_PEDEM_GENTE)
      .order("publicar_em", { ascending: true })
      .limit(100),
    supabaseAdmin.from("programador_estado").select("ultima_rodada, ultimo_ok").eq("id", 1).maybeSingle(),
  ]);
  if (semTabela(pausas.error?.code) || semTabela(pendentes.error?.code)) {
    return { ok: true, painel: { semTabela: true, pausas: [], pendentes: [], batida: null } };
  }
  const erro = pausas.error ?? pendentes.error ?? batida.error;
  if (erro) return { ok: false, status: 500, erro: `Não consegui ler o Programador (${erro.message}).` };

  const clientes = new Set<string>();
  for (const x of pausas.data ?? []) if (x.client_id) clientes.add(x.client_id as string);
  for (const x of pendentes.data ?? []) clientes.add(x.client_id as string);
  const cards = [...new Set((pendentes.data ?? []).map((x) => x.card_id as string | null).filter((x): x is string => !!x))];

  const [cs, ks] = await Promise.all([
    clientes.size ? supabaseAdmin.from("clients").select("id, name, nome_fantasia").in("id", [...clientes]) : Promise.resolve({ data: [], error: null }),
    cards.length ? supabaseAdmin.from("content_cards").select("id, title").in("id", cards) : Promise.resolve({ data: [], error: null }),
  ]);
  if (cs.error || ks.error) return { ok: false, status: 500, erro: `Não consegui ler clientes e cards (${(cs.error ?? ks.error)!.message}).` };
  const cliente = new Map((cs.data ?? []).map((c) => [c.id as string, nomeDoCliente(c)]));
  const titulo = new Map((ks.data ?? []).map((k) => [k.id as string, (k.title as string) || "Card sem título"]));

  return {
    ok: true,
    painel: {
      semTabela: false,
      pausas: (pausas.data ?? []).map((x) => ({
        id: x.id as string,
        clientId: (x.client_id as string | null) ?? null,
        cliente: x.client_id ? cliente.get(x.client_id as string) ?? "cliente" : null,
        motivo: x.motivo as string,
        causa: x.causa as string,
        automatica: Boolean(x.automatica),
        pausadoPor: x.pausado_por as string,
        pausadoEm: x.pausado_em as string,
      })),
      pendentes: (pendentes.data ?? []).map((x) => ({
        id: x.id as string,
        cardId: (x.card_id as string | null) ?? null,
        titulo: x.card_id ? titulo.get(x.card_id as string) ?? "Card" : "Post avulso",
        clientId: x.client_id as string,
        cliente: cliente.get(x.client_id as string) ?? "cliente",
        destino: x.destino as Destino,
        estado: x.estado as EstadoPublicacao,
        publicarEm: x.publicar_em as string,
        motivo: ((x.motivo_segurado as string) || (x.erro as string)) ?? null,
      })),
      batida: batida.data ? { ultimaRodada: (batida.data.ultima_rodada as string) ?? null, ultimoOk: (batida.data.ultimo_ok as boolean) ?? null } : null,
    },
  };
}

async function registrar(acao: string, operationId: string, quem: string, antes: unknown, depois: unknown) {
  const { error } = await supabaseAdmin.from("ops_log").insert({ operation_id: operationId, action: `programador:${acao}`, actor: quem, before: antes ?? null, after: depois ?? null });
  if (error && error.code !== "23505") console.error(`[programador] ops_log ${acao}:`, error.message);
}

export async function pausar(p: { clientId: string | null; motivo: string; quem: string; papel: string | null; operationId: string }): Promise<{ ok: true } | Falha> {
  const motivo = p.motivo.trim();
  if (motivo.length < 3) return { ok: false, status: 422, erro: "Escreva o motivo da pausa: quem retomar precisa saber por quê." };
  if (motivo.length > 500) return { ok: false, status: 422, erro: "Motivo longo demais (até 500 letras)." };
  if (!p.clientId && !ehGestao(p.papel)) return { ok: false, status: 403, erro: "Só a gestão pausa o Programador inteiro. Você pode pausar um cliente." };
  if (p.clientId) {
    const { data, error } = await supabaseAdmin.from("clients").select("id").eq("id", p.clientId).maybeSingle();
    if (error) return { ok: false, status: 500, erro: `Não consegui conferir o cliente (${error.message}).` };
    if (!data) return { ok: false, status: 404, erro: "Cliente não encontrado." };
  }
  const { error } = await supabaseAdmin
    .from("programador_pausas")
    .insert({ client_id: p.clientId, motivo, automatica: false, causa: "manual", pausado_por: p.quem });
  if (error) {
    if (error.code === "23505") return { ok: false, status: 409, erro: p.clientId ? "Este cliente já está pausado." : "O Programador já está pausado." };
    return { ok: false, status: 500, erro: `Não consegui pausar (${error.message}). Nada mudou.` };
  }
  await registrar("pausar", p.operationId, p.quem, null, { client_id: p.clientId, motivo });
  return { ok: true };
}

export async function retomar(p: { pausaId: string; quem: string; papel: string | null; operationId: string }): Promise<{ ok: true; segurados: number } | Falha> {
  const { data: pausa, error } = await supabaseAdmin.from("programador_pausas").select("id, client_id, motivo, retomado_em").eq("id", p.pausaId).maybeSingle();
  if (error) return { ok: false, status: 500, erro: `Não consegui ler a pausa (${error.message}).` };
  if (!pausa) return { ok: false, status: 404, erro: "Pausa não encontrada. Recarregue a página." };
  if (pausa.retomado_em) return { ok: false, status: 409, erro: "Esta pausa já foi retomada." };
  if (!pausa.client_id && !ehGestao(p.papel)) return { ok: false, status: 403, erro: "Só a gestão retoma o Programador inteiro." };

  const agora = new Date().toISOString();
  const { data: feito, error: eUp } = await supabaseAdmin
    .from("programador_pausas")
    .update({ retomado_em: agora, retomado_por: p.quem })
    .eq("id", p.pausaId)
    .is("retomado_em", null)
    .select("id");
  if (eUp) return { ok: false, status: 500, erro: `Não consegui retomar (${eUp.message}). Continua pausado.` };
  if (!feito?.length) return { ok: false, status: 409, erro: "Alguém retomou agora há pouco. Recarregue a página." };
  await registrar("retomar", p.operationId, p.quem, { client_id: pausa.client_id, motivo: pausa.motivo }, { retomado_em: agora });

  // Quantos ficaram segurados: a tela avisa que eles não saem sozinhos.
  let q = supabaseAdmin.from("publicacoes").select("id").eq("estado", "segurado");
  if (pausa.client_id) q = q.eq("client_id", pausa.client_id as string);
  const { data: seg } = await q;
  return { ok: true, segurados: seg?.length ?? 0 };
}

// ─── Pré-programar ao aprovar (chave por cliente) ──────────────────────────

export interface PreProgramarTela { clientId: string; cliente: string; desde: string | null; destinos: string[] }

export async function lerPreProgramar(): Promise<{ ok: true; lista: PreProgramarTela[] } | Falha> {
  const { data, error } = await supabaseAdmin.from("client_padroes_post").select("client_id, pre_programar_desde, destinos").eq("pre_programar", true);
  if (error) {
    if (semTabela(error.code)) return { ok: true, lista: [] };
    return { ok: false, status: 500, erro: `Não consegui ler a pré-programação (${error.message}).` };
  }
  if (!data?.length) return { ok: true, lista: [] };
  const { data: cs, error: eC } = await supabaseAdmin.from("clients").select("id, name, nome_fantasia").in("id", data.map((x) => x.client_id as string));
  if (eC) return { ok: false, status: 500, erro: `Não consegui ler os clientes (${eC.message}).` };
  const nome = new Map((cs ?? []).map((c) => [c.id as string, nomeDoCliente(c)]));
  return {
    ok: true,
    lista: data.map((x) => ({ clientId: x.client_id as string, cliente: nome.get(x.client_id as string) ?? "cliente", desde: (x.pre_programar_desde as string) ?? null, destinos: (x.destinos as string[]) ?? [] })),
  };
}

/** Ligar vale só para o que o cliente aprovar daqui para a frente; desligar não mexe no que já foi sugerido. */
export async function trocarPreProgramar(p: { clientId: string; ligar: boolean; quem: string; papel: string | null; operationId: string }): Promise<{ ok: true } | Falha> {
  if (!ehGestao(p.papel)) return { ok: false, status: 403, erro: "Só a gestão liga ou desliga a pré-programação de um cliente." };
  const { data: cli, error: eC } = await supabaseAdmin.from("clients").select("id").eq("id", p.clientId).maybeSingle();
  if (eC) return { ok: false, status: 500, erro: `Não consegui conferir o cliente (${eC.message}).` };
  if (!cli) return { ok: false, status: 404, erro: "Cliente não encontrado." };
  const agora = new Date().toISOString();
  const { error } = await supabaseAdmin.from("client_padroes_post").upsert(
    { client_id: p.clientId, pre_programar: p.ligar, pre_programar_desde: p.ligar ? agora : null, atualizado_por: p.quem, atualizado_em: agora },
    { onConflict: "client_id" },
  );
  if (error) return { ok: false, status: 500, erro: `Não consegui ${p.ligar ? "ligar" : "desligar"} (${error.message}). Nada mudou.` };
  await registrar(p.ligar ? "pre_programar_ligar" : "pre_programar_desligar", p.operationId, p.quem, null, { client_id: p.clientId });
  return { ok: true };
}
