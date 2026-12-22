// lib/conteudo/arte-no-card.ts — o que a miniatura do card mostra (dez/2026). O social bate o olho na
// arte para saber se foi feita: então imagem que NÃO é a arte entregue (referência, rascunho) tem de se
// dizer. Puro (tests/arte-no-card.test.ts). Quem decide o que é entrega é artes-da-entrega.ts.

import { artePronta } from "@/lib/conteudo/arte-pronta";
import { artesDaEntrega, urlMostravel } from "@/lib/conteudo/artes-da-entrega";
import { entregaAtualDoCard } from "@/lib/conteudo/avaliacao";
import { ehLinkDoDrive } from "@/lib/conteudo/previa";
import type { ContentCard } from "@/lib/types";

export type SituacaoDaMiniatura =
  | "pronta"       // a arte entregue, à vista
  | "sem_previa"   // entregue por link (Drive) ou sem imagem: está pronta, mas não dá para desenhar
  | "refazendo"    // pediram alteração: a imagem é a versão antiga
  | "referencia"   // imagem que o social mandou para o designer
  | "rascunho"     // está no card, mas ninguém entregou
  | "sem_arte";

export interface ArteNoCard { situacao: SituacaoDaMiniatura; url: string | null; total: number }

type Card = Pick<ContentCard, "status" | "cardAttachments" | "imageUrl" | "entregaAtualId" | "designerDeliveredAt" | "alteracaoPendenteEm">;

const desenhavel = (u: string | null | undefined): string | null => {
  const url = urlMostravel(u);
  return url && !ehLinkDoDrive(url) ? url : null;
};

export function arteNoCard(card: Card): ArteNoCard {
  const anexos = card.cardAttachments ?? [];
  const pronta = artePronta(card);
  const { artes } = artesDaEntrega(anexos, entregaAtualDoCard(card), card.imageUrl,
    pronta || card.alteracaoPendenteEm ? undefined : { entregueEm: null, status: card.status });
  const daEntrega = artes.map((a) => desenhavel(a.url)).filter((u): u is string => !!u);

  if (card.alteracaoPendenteEm) return { situacao: "refazendo", url: daEntrega[0] ?? null, total: daEntrega.length };
  if (pronta || daEntrega.length) return { situacao: daEntrega.length ? "pronta" : "sem_previa", url: daEntrega[0] ?? null, total: artes.length };

  const url = desenhavel(card.imageUrl);
  if (!url) return { situacao: "sem_arte", url: null, total: 0 };
  const ehReferencia = anexos.some((a) => a.url === card.imageUrl && a.tipo === "referencia");
  return { situacao: ehReferencia ? "referencia" : "rascunho", url, total: 1 };
}

export const ROTULO_MINIATURA: Record<SituacaoDaMiniatura, string> = {
  pronta: "Arte pronta",
  sem_previa: "Arte entregue por link",
  refazendo: "Refazendo a arte",
  referencia: "Só referência",
  rascunho: "Ainda não entregue",
  sem_arte: "Sem arte",
};
