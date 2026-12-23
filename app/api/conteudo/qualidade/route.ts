export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/conteudo/qualidade?dias=30&por=cliente|social|designer — os 4 números da entrega no período (peças
// criadas no período, sem arquivadas). Sem número financeiro. Pura: lib/conteudo/qualidade.ts.

import { NextRequest, NextResponse } from "next/server";
import { requireRole, GESTAO } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { efeitoDaReferencia, numerosDaEntrega, type Agrupamento, type AjusteDoPeriodo, type LinhaRegistro } from "@/lib/conteudo/qualidade";

const COLUNAS = "card_id, client_id, client_name, social_media, designer, versoes, ajustes_total, aprovada_de_primeira, pedido_em, primeira_entrega_em, postado_no_dia, referencias, pedido_tamanho";

export async function GET(req: NextRequest) {
  const gate = await requireRole(req, [...GESTAO, "social", "designer"]);
  if (gate instanceof NextResponse) return gate;
  const p = req.nextUrl.searchParams;
  const dias = Math.min(Math.max(Number(p.get("dias")) || 30, 7), 180);
  const por = (["cliente", "social", "designer"].includes(p.get("por") ?? "") ? p.get("por") : "cliente") as Agrupamento;
  const desde = new Date(Date.now() - dias * 86_400_000).toISOString();

  const reg = await supabaseAdmin.from("registro_entrega").select(COLUNAS).gte("created_at", desde).is("archived_at", null).limit(5000);
  if (reg.error) {
    const falta = reg.error.code === "42P01" || reg.error.code === "PGRST205";
    return NextResponse.json({ error: falta ? "O registro da entrega ainda não foi ligado no banco." : `Não consegui ler o registro da entrega (${reg.error.message}).` }, { status: falta ? 503 : 500 });
  }
  const linhas = (reg.data ?? []) as LinhaRegistro[];
  const ids = linhas.map((l) => l.card_id);
  const ajustes: AjusteDoPeriodo[] = [];
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await supabaseAdmin.from("entrega_ajustes").select("card_id, categorias, causa").in("card_id", ids.slice(i, i + 300));
    if (error) return NextResponse.json({ error: `Não consegui ler os ajustes (${error.message}).` }, { status: 500 });
    ajustes.push(...((data ?? []) as AjusteDoPeriodo[]));
  }
  const semCategoria = ajustes.filter((a) => !a.categorias?.length).length;
  return NextResponse.json({
    dias, por,
    geral: numerosDaEntrega(linhas.map((l) => ({ ...l, client_id: "todos", client_name: "Todos" })), ajustes, "cliente")[0] ?? null,
    grupos: numerosDaEntrega(linhas, ajustes, por),
    referencia: efeitoDaReferencia(linhas),
    semCategoria,
  });
}
