// lib/conteudo/avaliacao.ts — a avaliação que vale para a rodada atual. Puro (Onda 3, 3.6).
//
// Cada card guarda só a última avaliação. Recusado às 10h, arte nova entregue às 11h: a Inbox mostrava "Recusado" e
// escondia os botões, e a segunda rodada não podia ser aprovada.

import { entregaPeloAnexoMaisNovo } from "@/lib/conteudo/artes-da-entrega";
import { escolherArtesParaCliente } from "@/lib/cs/envio-aprovacao";
import type { ContentApproval, ContentCard } from "@/lib/types";

/** null = esta rodada ainda não foi avaliada (ou a avaliação é de antes da entrega / da entrada nesta etapa). */
export function avaliacaoDaRodada(card: Pick<ContentCard, "id" | "status" | "designerDeliveredAt" | "columnEnteredAt">, avaliacoes: readonly ContentApproval[]): ContentApproval | null {
  const a = avaliacoes.find((x) => x.cardId === card.id);
  if (!a || a.status === "pending") return null;
  const quando = (s?: string | null) => (s ? new Date(s).getTime() : NaN);
  const em = quando(a.reviewedAt);
  if (Number.isNaN(em)) return null; // sem data não dá para dizer que é desta rodada
  const entrega = quando(card.designerDeliveredAt), entrou = quando(card.columnEnteredAt?.[card.status]);
  // Na entrada, o "igual" é da etapa anterior: aprovar na Revisão é o que TROUXE o card para cá.
  return em < entrega || em <= entrou ? null : a;
}

/** A arte que está em avaliação: a da entrega atual, pela mesma regra do envio ao cliente. Referência nunca. */
export function arteEmAvaliacao(card: Pick<ContentCard, "cardAttachments" | "imageUrl" | "entregaAtualId">): string | null {
  return escolherArtesParaCliente(card.cardAttachments ?? [], entregaAtualDoCard(card), card.imageUrl).artes[0]?.url ?? null;
}

/** A versão que vale neste card: a que o servidor disse; sem ela (card de antes desta carga), a do anexo mais novo. */
export function entregaAtualDoCard(card: Pick<ContentCard, "cardAttachments" | "entregaAtualId">): string | null {
  return card.entregaAtualId !== undefined ? card.entregaAtualId : entregaPeloAnexoMaisNovo(card.cardAttachments ?? []);
}
