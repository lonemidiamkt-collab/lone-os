// lib/conteudo/avaliacao.ts — a avaliação que vale para a rodada atual. Puro (Onda 3, 3.6).
//
// Cada card guarda só a última avaliação. Recusado às 10h, arte nova entregue às 11h: a Inbox mostrava "Recusado" e
// escondia os botões, e a segunda rodada não podia ser aprovada.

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
