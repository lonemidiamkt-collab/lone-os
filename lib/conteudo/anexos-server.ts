// lib/conteudo/anexos-server.ts — tirar e devolver um anexo do card (Onda 4, 4.12). Server-only.
//
// Excluir é LIXEIRA: a linha inteira vai para o ops_log ANTES de sair do card e o arquivo fica no Storage. Antes o
// arquivo era apagado na hora e um clique errado não tinha volta.

import { supabaseAdmin } from "@/lib/supabase/server";
import { statusNaEtapa } from "@/lib/conteudo/etapas";
import { MAX_ARTES_POR_CARD } from "@/lib/upload/limites-arte";

type Linha = Record<string, unknown>;
export type ResultadoAnexo = { ok: true; anexo: Linha } | { ok: false; status: number; erro: string };
export const ACAO_EXCLUIR_ANEXO = "anexo:excluir";

/**
 * Este anexo é da versão que o social já conferiu ou o cliente já aprovou? Tirar ou reclassificar mudaria a arte sem
 * derrubar a aprovação. "Trocar arte" faz as duas coisas (D6) e só depois tira a versão anterior — essa passa aqui.
 */
async function porQueNaoMexe(cardId: string, deliveryId: unknown): Promise<{ status: number; erro: string } | null> {
  if (!deliveryId) return null;
  const [card, atual] = await Promise.all([
    supabaseAdmin.from("content_cards").select("status, social_confirmed_at, client_approved_at").eq("id", cardId).maybeSingle(),
    supabaseAdmin.from("creative_deliveries").select("id").eq("card_id", cardId).eq("status", "entregue").order("version", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const erro = card.error ?? atual.error;
  if (erro) return { status: 500, erro: `Não consegui conferir se esta arte já foi aprovada (${erro.message}). Nada mudou.` };
  if (atual.data?.id !== deliveryId || !card.data) return null;
  const { status, social_confirmed_at: conferida, client_approved_at: aprovada } = card.data;
  if (!conferida && !aprovada && !statusNaEtapa(status as string, "com_cliente", "agendado", "no_ar")) return null;
  return { status: 409, erro: `Esta arte já foi ${aprovada ? "aprovada pelo cliente" : conferida ? "conferida" : "ao cliente"}. Para mudar, use "Trocar arte".` };
}

export async function excluirAnexo(cardId: string, anexoId: string, quem: string): Promise<ResultadoAnexo> {
  const { data: anexo, error } = await supabaseAdmin.from("card_attachments").select("*").eq("id", anexoId).eq("card_id", cardId).maybeSingle();
  if (error) return { ok: false, status: 500, erro: `Não consegui ler a arte (${error.message}). Nada foi removido.` };
  if (!anexo) return { ok: false, status: 404, erro: "Esta arte não está mais no card." };
  const barrado = await porQueNaoMexe(cardId, anexo.delivery_id);
  if (barrado) return { ok: false, ...barrado };
  // Sem lixeira não sai: é o que permite desfazer (e cancelar a entrega que a substituiu).
  const { error: eLixeira } = await supabaseAdmin.from("ops_log").insert({
    operation_id: `${anexoId}:${Date.now()}`, action: ACAO_EXCLUIR_ANEXO, actor: quem, card_id: cardId, before: anexo,
  });
  if (eLixeira) return { ok: false, status: 500, erro: `Não consegui guardar a arte na lixeira (${eLixeira.message}). Nada foi removido.` };
  const { data: saiu, error: eSair } = await supabaseAdmin.from("card_attachments").delete().eq("id", anexoId).eq("card_id", cardId).select("id");
  if (eSair) return { ok: false, status: 500, erro: `Não consegui remover a arte (${eSair.message}). Ela continua no card.` };
  if (!saiu?.length) return { ok: false, status: 404, erro: "Esta arte não está mais no card." };
  return { ok: true, anexo };
}

/** Diz o que o anexo É: referência do social ou arte final. */
export async function classificarAnexo(cardId: string, anexoId: string, tipo: "referencia" | "entrega"): Promise<ResultadoAnexo> {
  const { data: anexo, error } = await supabaseAdmin.from("card_attachments").select("id, tipo, delivery_id").eq("id", anexoId).eq("card_id", cardId).maybeSingle();
  if (error) return { ok: false, status: 500, erro: `Não consegui ler a arte (${error.message}). Nada mudou.` };
  if (!anexo) return { ok: false, status: 404, erro: "anexo não encontrado neste card" };
  if (anexo.tipo === tipo) return { ok: true, anexo };
  const barrado = await porQueNaoMexe(cardId, anexo.delivery_id);
  if (barrado) return { ok: false, ...barrado };
  const { data, error: e } = await supabaseAdmin.from("card_attachments").update({ tipo }).eq("id", anexoId).eq("card_id", cardId).select("id, tipo").maybeSingle();
  if (e) return { ok: false, status: 500, erro: e.message };
  return data ? { ok: true, anexo: data as Linha } : { ok: false, status: 404, erro: "anexo não encontrado neste card" };
}

/** Devolve ao card um anexo da lixeira, como era (mesmo id, posição e versão). */
export async function restaurarAnexo(cardId: string, anexoId: string): Promise<ResultadoAnexo> {
  const { data: log, error } = await supabaseAdmin.from("ops_log").select("before").eq("action", ACAO_EXCLUIR_ANEXO).eq("card_id", cardId)
    .contains("before", { id: anexoId }).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) return { ok: false, status: 500, erro: `Não consegui ler a lixeira (${error.message}).` };
  const linha = log?.before as Linha | undefined;
  if (!linha) return { ok: false, status: 404, erro: "Não achei esta arte na lixeira do card." };
  const { data: atuais, error: eAtuais } = await supabaseAdmin.from("card_attachments").select("id").eq("card_id", cardId);
  if (eAtuais) return { ok: false, status: 500, erro: `Não consegui ler as artes do card (${eAtuais.message}).` };
  if (atuais?.some((a) => a.id === anexoId)) return { ok: true, anexo: linha }; // clique repetido
  if ((atuais?.length ?? 0) >= MAX_ARTES_POR_CARD) return { ok: false, status: 409, erro: `O card já tem ${MAX_ARTES_POR_CARD} artes. Remova uma antes de devolver esta.` };
  const gravar = (l: Linha) => supabaseAdmin.from("card_attachments").insert(l).select("*").maybeSingle();
  let r = await gravar(linha);
  // A versão dela foi cancelada no meio: volta sem versão (arte anexada, ainda não entregue).
  if (r.error && /delivery_id/.test(r.error.message)) r = await gravar({ ...linha, delivery_id: null });
  if (r.error || !r.data) return { ok: false, status: 500, erro: `Não consegui devolver a arte (${r.error?.message ?? "sem resposta"}).` };
  return { ok: true, anexo: r.data as Linha };
}
