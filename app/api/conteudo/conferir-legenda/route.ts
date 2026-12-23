// POST /api/conteudo/conferir-legenda { cardId | clientId, legenda } — confere a legenda digitada (ou corrigida)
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
  const gate = await requireRole(req, [...GESTAO, "social", "traffic"]);
  if (gate instanceof NextResponse) return gate;

  const body = (await req.json().catch(() => null)) as { cardId?: string; clientId?: string; legenda?: string } | null;
  const cardId = (body?.cardId ?? "").trim();
  // Post avulso (aba Programar, 23/12/2026): confere pela ficha do cliente, sem card.
  const clientIdAvulso = (body?.clientId ?? "").trim();
  const legenda = String(body?.legenda ?? "");
  if (cardId ? !UUID.test(cardId) : !UUID.test(clientIdAvulso)) return NextResponse.json({ error: cardId ? "Card inválido." : "Escolha o cliente." }, { status: 400 });
  if (!legenda.trim()) return NextResponse.json({ error: "A legenda está vazia." }, { status: 400 });
  if (legenda.length > 5000) return NextResponse.json({ error: "Legenda grande demais para conferir (máx. 5.000 caracteres)." }, { status: 400 });

  let clientId = clientIdAvulso;
  let nomeDoCard: string | null = null;
  if (cardId) {
    const { data: card, error } = await supabaseAdmin.from("content_cards").select("id, client_id, client_name").eq("id", cardId).maybeSingle();
    if (error) return NextResponse.json({ error: `Não consegui ler o card (${error.message}).` }, { status: 500 });
    if (!card) return NextResponse.json({ error: "Card não encontrado." }, { status: 404 });
    clientId = card.client_id as string;
    nomeDoCard = (card.client_name as string) ?? null;
  }
  const { data: cli, error: eCli } = await supabaseAdmin.from("clients").select("name, nome_fantasia").eq("id", clientId).maybeSingle();
  if (eCli) return NextResponse.json({ error: `Não consegui ler o cliente (${eCli.message}).` }, { status: 500 });
  if (!cli && !cardId) return NextResponse.json({ error: "Cliente não encontrado." }, { status: 404 });
  const nome = (cli?.nome_fantasia as string) || (cli?.name as string) || nomeDoCard || "Cliente";

  try {
    const ctx = await prepararContextoLegenda(clientId, nome);
    const conferencia = await ctx.conferir(legenda, cardId || undefined);
    return NextResponse.json({ conferencia, ficha: ctx.usou.ficha });
  } catch (e) {
    return NextResponse.json({ error: `Não consegui conferir agora (${e instanceof Error ? e.message : "erro"}). Nada foi alterado.` }, { status: 500 });
  }
}
