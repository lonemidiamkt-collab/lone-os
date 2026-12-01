// lib/design/pedido-de-card-arquivado-server.ts — quais destes cards estão arquivados. Server-only.
// A regra está em ./pedido-de-card-arquivado.ts.

import { supabaseAdmin } from "@/lib/supabase/server";

/** Ids por consulta: cada uuid ocupa ~40 caracteres na URL do PostgREST. */
const LOTE = 150;

/**
 * Lê, entre `cardIds`, os que têm `archived_at`. Não lança: leitura que falha devolve `erro` e o
 * conjunto do que deu para ler — quem chama decide se avisa (o Início põe em `falhas`).
 */
export async function cardsArquivadosEntre(cardIds: readonly string[]): Promise<{ arquivados: Set<string>; erro: string | null }> {
  const arquivados = new Set<string>();
  const ids = [...new Set(cardIds.filter(Boolean))];
  let erro: string | null = null;
  for (let i = 0; i < ids.length; i += LOTE) {
    const { data, error } = await supabaseAdmin.from("content_cards").select("id")
      .in("id", ids.slice(i, i + LOTE)).not("archived_at", "is", null);
    if (error) { erro = error.message; continue; }
    for (const r of data ?? []) arquivados.add(r.id as string);
  }
  return { arquivados, erro };
}
