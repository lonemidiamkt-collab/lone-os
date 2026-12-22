// lib/conteudo/programador-sugerir.ts — pré-programar quando o cliente aprova (22/12/2026).
//
// Para os clientes com "pré-programar ao aprovar" ligado (client_padroes_post.pre_programar), cada card que o
// cliente aprovar DEPOIS de ligar a chave ganha uma programação "sugerida" na data de postagem do card (ou no
// próximo horário fixo do cliente). Sugerido não publica: o social confere no card e confirma. Roda no vigia, a
// cada 5 minutos.
//
// O que não vira sugestão: card sem arte entregue, sem legenda, com alteração pendente, arquivado, que já teve
// qualquer programação (mesmo cancelada: quem cancelou decidiu), aprovado antes de ligar a chave (pode estar no
// mLabs) ou sem horário que dê para usar.

import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/server";
import { DESTINOS, isoParaSaoPaulo, proximoHorarioDoPadrao, sugestaoDoCard, conferirHorario, type Destino } from "./programador";
import { statusDaEtapa } from "./etapas";
import { programar } from "./programador-server";
import { avisar } from "./programador-avisos";

export const QUEM_SUGERE = "Pré-programação (Lone OS)";
const MAX_POR_VEZ = 20;

export interface ResultadoSugerir { ok: boolean; erro?: string; olhados: number; sugeridos: number; pulados: { cardId: string; motivo: string }[] }

/** A mesma entrega aprovada gera a mesma operação: a sugestão nunca é criada duas vezes. */
export const operacaoDaSugestao = (cardId: string, entrega: string | null) =>
  `auto-${cardId}-${createHash("sha256").update(entrega ?? "").digest("hex").slice(0, 10)}`;

export async function sugerirAprovados(op: { agora?: number; ensaio?: boolean } = {}): Promise<ResultadoSugerir> {
  const agora = op.agora ?? Date.now();
  const r: ResultadoSugerir = { ok: true, olhados: 0, sugeridos: 0, pulados: [] };

  const { data: padroes, error: eP } = await supabaseAdmin.from("client_padroes_post").select("client_id, horarios, destinos, pre_programar_desde").eq("pre_programar", true);
  if (eP) {
    if (eP.code === "42P01" || eP.code === "PGRST205") return r;
    return { ...r, ok: false, erro: `padrões: ${eP.message}` };
  }
  if (!padroes?.length) return r;
  const padrao = new Map(padroes.map((x) => [x.client_id as string, x]));

  const hoje = isoParaSaoPaulo(new Date(agora).toISOString()).data;
  const { data: cards, error: eC } = await supabaseAdmin
    .from("content_cards")
    .select("id, client_id, status, client_approved_at, designer_delivered_at, due_date, due_time")
    .in("client_id", [...padrao.keys()])
    .in("status", [statusDaEtapa("com_cliente"), statusDaEtapa("agendado")])
    .not("client_approved_at", "is", null)
    .is("archived_at", null)
    .is("alteracao_pendente_em", null)
    .gte("due_date", hoje)
    .order("client_approved_at", { ascending: false })
    .limit(200);
  if (eC) return { ...r, ok: false, erro: `cards: ${eC.message}` };

  // Aprovado antes de ligar a chave fica de fora: pode já estar programado no mLabs ou no Business Suite.
  const candidatos = (cards ?? []).filter((c) => {
    const pd = padrao.get(c.client_id as string);
    return pd && !!pd.pre_programar_desde && Date.parse(c.client_approved_at as string) > Date.parse(pd.pre_programar_desde as string);
  });
  if (!candidatos.length) return r;

  const { data: ja, error: eJ } = await supabaseAdmin.from("publicacoes").select("card_id").in("card_id", candidatos.map((c) => c.id as string));
  if (eJ) return { ...r, ok: false, erro: `publicações: ${eJ.message}` };
  const comProgramacao = new Set((ja ?? []).map((x) => x.card_id as string));

  for (const c of candidatos.filter((x) => !comProgramacao.has(x.id as string)).slice(0, MAX_POR_VEZ)) {
    r.olhados++;
    const pd = padrao.get(c.client_id as string)!;
    const doCard = sugestaoDoCard({ dueDate: c.due_date as string | null, dueTime: c.due_time as string | null });
    const quando = doCard && !conferirHorario(doCard, agora)
      ? doCard
      : proximoHorarioDoPadrao((pd.horarios as { dia: number; hora: string }[]) ?? [], (c.due_date as string)?.slice(0, 10) ?? hoje, agora);
    if (!quando) { r.pulados.push({ cardId: c.id as string, motivo: "sem horário: o card não tem hora de postagem e o cliente não tem horário fixo" }); continue; }
    const destinos = ((pd.destinos as string[]) ?? []).filter((d): d is Destino => (DESTINOS as readonly string[]).includes(d));
    if (op.ensaio) { r.sugeridos++; continue; }

    const p = await programar(
      { cardId: c.id as string, publicarEm: quando, destinos: destinos.length ? destinos : [...DESTINOS], operationId: operacaoDaSugestao(c.id as string, c.designer_delivered_at as string | null), quem: QUEM_SUGERE, papel: "social", origem: "pre_programado", agora },
      true,
    );
    if (!p.ok) { r.pulados.push({ cardId: c.id as string, motivo: p.erro }); continue; }
    if (p.previa || p.repetido) continue;
    r.sugeridos++;
    await avisar("sugerido", `sugerido:${c.id}:${quando}`, { clientId: c.client_id as string, cardId: c.id as string, publicarEm: quando });
  }
  return r;
}
