// lib/conteudo/artes-da-entrega.ts — AS ARTES DA ENTREGA ATUAL: a única resposta para "qual é a arte deste card".
//
// Onda 4 (25/11/2026, 4.2): o envio ao cliente já escolhia certo; a prévia, o zip do mLabs, o portal, a publicação, as
// legendas e o kit da marca tinham cada um a sua regra. O zip levava V1 junto com V2 e arte que ninguém entregou.
// Agora todos perguntam aqui. Puro; quem lê o banco é artes-da-entrega-server.ts. Testes: tests/artes-da-entrega.test.ts.

export type TipoAnexo = "referencia" | "entrega" | null | undefined;

export interface AnexoDoCard {
  id: string;
  url: string;
  path?: string | null;
  tipo?: TipoAnexo;
  delivery_id?: string | null;
  position?: number | null;
}

/** id null = a capa legada do card (image_url): link colado na entrega ou card antigo. */
export interface ArteDaEntrega { id: string | null; url: string; path: string | null }

export interface ArtesDaEntrega {
  artes: ArteDaEntrega[];
  fora: {
    /** Referência do social — nunca é arte. */
    referencias: number;
    /** De uma versão anterior que continua no card. */
    versaoAnterior: number;
    /** Anexadas como entrega, sem "Entregar arte". */
    naoEntregues: number;
    /** Anexos antigos sem classificação (quando há versão registrada, ficam de fora). */
    semClassificacao: number;
  };
  /** Card antigo: sem versão registrada e sem anexo marcado como entrega — valeram os sem classificação. */
  legado: boolean;
}

/**
 * Com versão registrada (creative_deliveries, desde 18/09): os anexos ligados a ela; se ela foi por link, a capa do
 * card. Sem versão registrada (card antigo): o que está marcado como entrega e, na falta, o que não tem classificação.
 * Referência não sai em nenhum caso — nem disfarçada de capa.
 */
export function artesDaEntrega(anexos: readonly AnexoDoCard[], entregaAtualId: string | null, capaDoCard: string | null | undefined): ArtesDaEntrega {
  const ordenados = [...anexos].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const referencias = ordenados.filter((a) => a.tipo === "referencia");
  const entregas = ordenados.filter((a) => a.tipo === "entrega");
  const semTipo = ordenados.filter((a) => !a.tipo);
  const urlsDeReferencia = new Set(referencias.map((a) => a.url));
  const capa = capaDoCard?.trim();
  const daCapa: ArteDaEntrega[] = capa && !urlsDeReferencia.has(capa) ? [{ id: null, url: capa, path: null }] : [];
  const fora = { referencias: referencias.length, versaoAnterior: 0, naoEntregues: 0, semClassificacao: 0 };
  const arte = (a: AnexoDoCard): ArteDaEntrega => ({ id: a.id, url: a.url, path: a.path ?? null });

  if (entregaAtualId) {
    const daAtual = ordenados.filter((a) => a.delivery_id === entregaAtualId && a.tipo !== "referencia");
    fora.versaoAnterior = entregas.filter((a) => a.delivery_id && a.delivery_id !== entregaAtualId).length;
    fora.naoEntregues = entregas.filter((a) => !a.delivery_id).length;
    fora.semClassificacao = semTipo.filter((a) => a.delivery_id !== entregaAtualId).length;
    return { artes: daAtual.length ? daAtual.map(arte) : daCapa, fora, legado: false };
  }
  if (entregas.length) return { artes: entregas.map(arte), fora: { ...fora, semClassificacao: semTipo.length }, legado: false };
  if (semTipo.length) return { artes: semTipo.map(arte), fora, legado: true };
  return { artes: daCapa, fora, legado: false };
}

/**
 * A entrega atual, quando a tela não recebeu do servidor qual é: a dona do anexo mais novo. Só serve de reserva — a
 * reentrega da mesma arte e a entrega por link não mudam a data do anexo.
 */
export function entregaPeloAnexoMaisNovo(anexos: readonly (Pick<AnexoDoCard, "delivery_id"> & { created_at?: string | null })[]): string | null {
  return [...anexos].filter((a) => a.delivery_id).sort((a, b) => ((a.created_at ?? "") < (b.created_at ?? "") ? 1 : -1))[0]?.delivery_id ?? null;
}

/** A versão que vale em cada card: a maior entre as que ainda são "entregue". */
export function entregaAtualPorCard(entregas: readonly { id: string; card_id: string; version?: number | null }[]): Map<string, string> {
  const maior = new Map<string, { id: string; v: number }>();
  for (const e of entregas) {
    const v = e.version ?? 0;
    const atual = maior.get(e.card_id);
    if (!atual || v > atual.v) maior.set(e.card_id, { id: e.id, v });
  }
  return new Map([...maior].map(([card, m]) => [card, m.id]));
}

/** A tela mostra esta arte? (o portal e as miniaturas: endereço da web ou do próprio painel). */
export function urlMostravel(u: string | null | undefined): string | null {
  const t = (u ?? "").trim();
  return t.startsWith("http") || t.startsWith("/") ? t : null;
}
