// lib/conteudo/artes-da-entrega-server.ts — lê do banco o que artes-da-entrega.ts decide, para um ou vários cards.
// Server-only. Leitura que FALHA volta como falha: "nenhuma arte" seria mentira.

import { supabaseAdmin } from "@/lib/supabase/server";
import { artesDaEntrega, entregaAtualPorCard, type AnexoDoCard, type ArtesDaEntrega, type SituacaoDaArte } from "@/lib/conteudo/artes-da-entrega";

const LOTE_IN = 60; // `in.(…)` longo estoura o header do PostgREST
const PAGINA = 1000;

type Linha = Record<string, unknown>;

/** Todas as linhas destes cards. Segue até a página vir vazia: o teto do PostgREST pode ser menor que o pedido. */
async function lerDosCards(tabela: "card_attachments" | "creative_deliveries" | "content_cards", colunas: string, ids: readonly string[], soEntregue: boolean): Promise<Linha[]> {
  const linhas: Linha[] = [];
  for (let i = 0; i < ids.length; i += LOTE_IN) {
    const lote = ids.slice(i, i + LOTE_IN);
    for (let de = 0; ;) {
      let q = supabaseAdmin.from(tabela).select(colunas).in(tabela === "content_cards" ? "id" : "card_id", lote);
      if (soEntregue) q = q.eq("status", "entregue");
      const { data, error } = await q.order("id", { ascending: true }).range(de, de + PAGINA - 1);
      if (error) throw new Error(error.message);
      const pagina = (data ?? []) as unknown as Linha[];
      linhas.push(...pagina);
      if (!pagina.length) break;
      de += pagina.length;
    }
  }
  return linhas;
}

export type ArtesPorCard = { ok: true; porCard: Map<string, ArtesDaEntrega> } | { ok: false; erro: string };

/** As artes da entrega atual de cada card. `cards` traz a capa legada (image_url) de cada um. */
export async function lerArtesDaEntrega(cards: readonly { id: string; image_url?: string | null }[]): Promise<ArtesPorCard> {
  const ids = [...new Set(cards.map((c) => c.id))];
  if (!ids.length) return { ok: true, porCard: new Map() };
  try {
    // A situação do card é lida aqui, não recebida: quem chama esquecendo a data da entrega soltaria rascunho.
    const [anexos, entregas, situacoes] = await Promise.all([
      lerDosCards("card_attachments", "id, card_id, url, path, position, tipo, delivery_id, created_at", ids, false),
      lerDosCards("creative_deliveries", "id, card_id, version", ids, true),
      lerDosCards("content_cards", "id, designer_delivered_at, status, created_at", ids, false),
    ]);
    const atual = entregaAtualPorCard(entregas as unknown as { id: string; card_id: string; version: number }[]);
    const situacao = new Map(situacoes.map((c) => [c.id as string, { entregueEm: c.designer_delivered_at as string | null, status: c.status as string | null, criadoEm: c.created_at as string | null } satisfies SituacaoDaArte]));
    const porCardAnexos = new Map<string, AnexoDoCard[]>();
    for (const a of anexos) {
      const card = a.card_id as string;
      porCardAnexos.set(card, [...(porCardAnexos.get(card) ?? []), a as unknown as AnexoDoCard]);
    }
    return { ok: true, porCard: new Map(cards.map((c) => [c.id, artesDaEntrega(porCardAnexos.get(c.id) ?? [], atual.get(c.id) ?? null, c.image_url, situacao.get(c.id) ?? {})])) };
  } catch (e) {
    return { ok: false, erro: `não consegui ler as artes (${e instanceof Error ? e.message : "erro"})` };
  }
}
