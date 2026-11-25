// lib/conteudo/avaliacao.ts — a avaliação que vale para a rodada atual. Puro (Onda 3, 3.6).
//
// Cada card guarda só a última avaliação. Recusado às 10h, arte nova entregue às 11h: a Inbox mostrava "Recusado" e
// escondia os botões, e a segunda rodada não podia ser aprovada.

import { escolherArtesParaCliente } from "@/lib/cs/envio-aprovacao";
import type { ContentApproval, ContentCard } from "@/lib/types";

/** null = esta rodada ainda não foi avaliada (ou a avaliação é de antes da entrega / da entrada nesta etapa). */
export function avaliacaoDaRodada(card: Pick<ContentCard, "id" | "status" | "designerDeliveredAt" | "columnEnteredAt">, avaliacoes: readonly ContentApproval[]): ContentApproval | null {
  const a = avaliacoes.find((x) => x.cardId === card.id);
  if (!a || a.status === "pending") return null;
  const quando = (s?: string | null) => (s ? new Date(s).getTime() : NaN);
  const em = quando(a.reviewedAt);
  if (Number.isNaN(em)) return null; // sem data não dá para dizer que é desta rodada
  const desde = [quando(card.designerDeliveredAt), quando(card.columnEnteredAt?.[card.status])].filter((n) => !Number.isNaN(n));
  return desde.some((d) => em < d) ? null : a;
}

/** A arte que está em avaliação: a da entrega mais nova, pela mesma regra do envio ao cliente. Referência nunca. */
export function arteEmAvaliacao(card: Pick<ContentCard, "cardAttachments" | "imageUrl">): string | null {
  const anexos = card.cardAttachments ?? [];
  const entregues = anexos.filter((a) => a.delivery_id).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  return escolherArtesParaCliente(anexos, entregues[0]?.delivery_id ?? null, card.imageUrl).artes[0]?.url ?? null;
}
