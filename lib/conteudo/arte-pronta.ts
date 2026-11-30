// lib/conteudo/arte-pronta.ts — a arte existe? saiu no prazo? Puro (Onda 4, 4.9 e 4.10).

import { ETAPAS_FINAIS, statusNaEtapa } from "@/lib/conteudo/etapas";
import { spDateStr } from "@/lib/utils";
import type { ContentCard } from "@/lib/types";

/** Arte pronta = o designer entregou (ou o card já está agendado/no ar). Imagem no card não prova: pode ser referência. */
export function artePronta(c: Pick<ContentCard, "designerDeliveredAt" | "status">): boolean {
  return !!c.designerDeliveredAt || statusNaEtapa(c.status, ...ETAPAS_FINAIS);
}

export type SituacaoDoPrazo = "no_prazo" | "atrasada" | "sem_prazo";

/** Quando o designer entregou pela 1ª vez. Ajuste pedido depois não é atraso dele. Sem versão registrada: a data do card. */
export function primeiraEntrega(c: Pick<ContentCard, "primeiraEntregaEm" | "designerDeliveredAt">): string | null {
  return c.primeiraEntregaEm || c.designerDeliveredAt || null;
}

/** A 1ª entrega contra o prazo da arte (ItemQuadro.prazoArte). Sem prazo não é atraso: é neutro. null = não entregou. */
export function situacaoDoPrazo(prazoArte: string | null | undefined, entregaEm: string | null | undefined): SituacaoDoPrazo | null {
  if (!entregaEm) return null;
  if (!prazoArte) return "sem_prazo";
  return spDateStr(entregaEm) <= prazoArte.slice(0, 10) ? "no_prazo" : "atrasada";
}

/** A 1ª entrega de cada card (a menor versão que existe). */
export function primeiraEntregaPorCard(entregas: readonly { card_id: string; version?: number | null; delivered_at?: string | null }[]): Map<string, string> {
  const menor = new Map<string, { v: number; em: string }>();
  for (const e of entregas) {
    if (!e.delivered_at) continue;
    const v = e.version ?? 0, atual = menor.get(e.card_id);
    if (!atual || v < atual.v) menor.set(e.card_id, { v, em: e.delivered_at });
  }
  return new Map([...menor].map(([card, m]) => [card, m.em]));
}
