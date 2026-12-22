// POST /api/conteudo/conferir-legenda { cardId, legenda } — confere a legenda digitada (ou corrigida)
// por regra fixa, sem IA: asterisco, colchete, contato da ficha, telefone de outro cliente, palavra
// proibida e abertura repetida (lib/conteudo/conferir-legenda.ts). Não grava nada.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { requireRole, GESTAO } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { prepararContextoLegenda } from "@/lib/cs/legenda-contexto-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  const gate = await requireRole(req, [...GESTAO, "social"]);
  if (gate instanceof NextResponse) return gate;

  const body = (await req.json().catch(() => null)) as { cardId?: string; legenda?: string } | null;
  const cardId = (body?.cardId ?? "").trim();
  const legenda = String(body?.legenda ?? "");
  if (!UUID.test(cardId)) return NextResponse.json({ error: "Card inválido." }, { status: 400 });
  if (!legenda.trim()) return NextResponse.json({ error: "A legenda está vazia." }, { status: 400 });
  if (legenda.length > 5000) return NextResponse.json({ error: "Legenda grande demais para conferir (máx. 5.000 caracteres)." }, { status: 400 });

  const { data: card, error } = await supabaseAdmin.from("content_cards").select("id, client_id, client_name").eq("id", cardId).maybeSingle();
  if (error) return NextResponse.json({ error: `Não consegui ler o card (${error.message}).` }, { status: 500 });
  if (!card) return NextResponse.json({ error: "Card não encontrado." }, { status: 404 });
  const { data: cli } = await supabaseAdmin.from("clients").select("name, nome_fantasia").eq("id", card.client_id as string).maybeSingle();
  const nome = (cli?.nome_fantasia as string) || (cli?.name as string) || (card.client_name as string) || "Cliente";

  try {
    const ctx = await prepararContextoLegenda(card.client_id as string, nome);
    const conferencia = await ctx.conferir(legenda, cardId);
    return NextResponse.json({ conferencia, ficha: ctx.usou.ficha });
  } catch (e) {
    return NextResponse.json({ error: `Não consegui conferir agora (${e instanceof Error ? e.message : "erro"}). Nada foi alterado.` }, { status: 500 });
  }
}
