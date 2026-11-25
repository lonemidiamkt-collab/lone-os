export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { statusDasEtapas } from "@/lib/conteudo/etapas";
import { lerArtesDaEntrega } from "@/lib/conteudo/artes-da-entrega-server";
import { urlMostravel } from "@/lib/conteudo/artes-da-entrega";
import { itensDoPortal, type LinhaCardPortal } from "@/lib/portal/conteudo";
import { NextRequest, NextResponse } from "next/server";
import { lerLinkDoPortal, FRASE_INDISPONIVEL, type LinhaDeAcesso } from "@/lib/portal/token";
import { supabaseAdmin } from "@/lib/supabase/server";

const COLS = "id, title, format, status, image_url, due_date, scheduled_at, publish_verified_at, designer_delivered_at, client_approved_at, alteracao_pendente_em, archived_at";

// GET /api/portal/[token]/content — as artes do cliente (pro portal de quem tem pacote de social/design). Público via
// token, igual ao snapshot. O que ele vê e o que espera por ele: lib/portal/conteudo.ts (D1: só depois da revisão).
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  // Banco que oscila não é link inválido (26/10/2026): 503 com "tente de novo", não 404.
  const lido = await lerLinkDoPortal<LinhaDeAcesso & Record<string, unknown> & { id: string }>(token, "id");
  if (lido.estado === "indisponivel") return NextResponse.json({ error: FRASE_INDISPONIVEL }, { status: 503 });
  if (lido.estado === "invalido") return NextResponse.json({ error: "Token inválido ou revogado" }, { status: 404 });
  const client = lido.linha;

  // Duas leituras: o que espera o cliente (todo ele, com qualquer data) e os últimos. Numa só, o corte de 60 por data
  // deixava de fora justamente a arte que esperava o aceite (Onda 4, 4.3). Filtro no banco: só o que ele pode ver.
  const [pendentes, recentes] = await Promise.all([
    supabaseAdmin.from("content_cards").select(COLS).eq("client_id", client.id as string)
      .in("status", statusDasEtapas("com_cliente")).not("designer_delivered_at", "is", null).is("client_approved_at", null).is("archived_at", null)
      .order("due_date", { ascending: false, nullsFirst: false }).limit(100),
    supabaseAdmin.from("content_cards").select(COLS).eq("client_id", client.id as string)
      .or(`status.in.(${statusDasEtapas("com_cliente", "agendado", "no_ar").join(",")}),client_approved_at.not.is.null`)
      .or("image_url.not.is.null,designer_delivered_at.not.is.null")
      .order("due_date", { ascending: false, nullsFirst: false }).limit(60),
  ]);
  const erro = pendentes.error ?? recentes.error;
  if (erro) {
    console.error("[portal/content] falhou a leitura dos cards:", client.id, erro.message);
    return NextResponse.json({ error: "Não consegui carregar suas artes agora." }, { status: 503 });
  }
  const porId = new Map([...(pendentes.data ?? []), ...(recentes.data ?? [])].map((c) => [c.id as string, c as unknown as LinhaCardPortal & { image_url: string | null }]));
  const cards = [...porId.values()];

  // A arte que o cliente vê é a da ENTREGA ATUAL (nunca a referência nem a versão recusada). Falha não vira "sem artes".
  const lidas = await lerArtesDaEntrega(cards);
  if (!lidas.ok) {
    console.error("[portal/content]", client.id, lidas.erro);
    return NextResponse.json({ error: "Não consegui carregar suas artes agora." }, { status: 503 });
  }
  const capas = new Map<string, string>();
  for (const [id, e] of lidas.porCard) {
    const url = e.artes.map((a) => urlMostravel(a.url)).find(Boolean);
    if (url) capas.set(id, url);
  }
  return NextResponse.json({ items: itensDoPortal(cards, capas) });
}
