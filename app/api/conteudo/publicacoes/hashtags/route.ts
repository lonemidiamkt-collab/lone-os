export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/conteudo/publicacoes/hashtags?clientId= — as hashtags do cliente para a legenda do post solto (aba
// Programar, 23/12/2026): as padrão da ficha e as mais usadas nas legendas recentes (cards e posts do Programador).
// Diz também se a ficha pede "sem emoji". Só leitura. Fonte que não leu aparece em `aviso` (nunca vira lista vazia calada).

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { portaoDoProgramador } from "@/lib/conteudo/programador-portao";
import { hashtagsDoCliente } from "@/lib/conteudo/hashtags";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const textos = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === "string" ? [v] : []);

export async function GET(req: NextRequest) {
  const g = await portaoDoProgramador(req);
  if (g instanceof NextResponse) return g;
  const clientId = req.nextUrl.searchParams.get("clientId") ?? "";
  if (!UUID.test(clientId)) return NextResponse.json({ error: "Escolha o cliente." }, { status: 400 });

  const [br, cards, posts] = await Promise.all([
    supabaseAdmin.from("client_briefings").select("*").eq("client_id", clientId).eq("is_current", true).maybeSingle(),
    supabaseAdmin.from("content_cards").select("caption").eq("client_id", clientId).not("caption", "is", null).order("updated_at", { ascending: false }).limit(60),
    supabaseAdmin.from("publicacoes").select("foto").eq("client_id", clientId).order("publicar_em", { ascending: false }).limit(40),
  ]);
  const falhas = [br.error && "ficha", cards.error && "legendas dos cards", posts.error && posts.error.code !== "42P01" && "posts do Programador"].filter(Boolean);
  if (br.error && cards.error) return NextResponse.json({ error: `Não consegui ler as hashtags do cliente (${br.error.message}).` }, { status: 500 });

  const b = (br.data ?? {}) as Record<string, unknown>;
  const legendas = [
    ...(cards.data ?? []).map((c) => String(c.caption ?? "")),
    ...(posts.data ?? []).map((p) => String(((p.foto ?? {}) as { legenda?: string }).legenda ?? "")),
  ].filter(Boolean);
  const { daFicha, usadas } = hashtagsDoCliente({ daFicha: textos(b.hashtags_padrao), legendas });
  return NextResponse.json({
    daFicha, usadas,
    usaEmoji: typeof b.usa_emoji === "boolean" ? b.usa_emoji : null,
    ...(falhas.length ? { aviso: `Não consegui ler: ${falhas.join(", ")}. A lista pode estar incompleta.` } : {}),
  });
}
