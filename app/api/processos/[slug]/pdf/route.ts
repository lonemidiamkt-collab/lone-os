// app/api/processos/[slug]/pdf/route.ts — o PDF de UM processo, da versão PUBLICADA.
//
// GET            → abre no navegador (inline; bom no celular)
// GET ?baixar=1  → baixa (attachment)
//
// Mesmo renderizador dos outros PDFs do sistema (lib/traffic/renderPdf.ts → container de Chromium).
// Rascunho não vira PDF: responde 409 dizendo que o processo ainda não foi publicado. Gaveta que o
// papel não vê responde 404, como processo inexistente.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextRequest, NextResponse } from "next/server";
import { requireRole, type Papel } from "@/lib/api/require-role";
import { podeVerGaveta } from "@/lib/processos/permissoes";
import { carregarPublicadoPorSlug } from "@/lib/processos/carregar";
import { htmlDoProcesso, rodapeProcesso, nomeDeArquivo } from "@/lib/processos/pdf-html";
import { htmlToPdf } from "@/lib/traffic/renderPdf";

const TODOS: Papel[] = ["admin", "manager", "traffic", "social", "designer", "comercial"];

export async function GET(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const gate = await requireRole(req, TODOS);
  if (gate instanceof NextResponse) return gate;
  const { slug } = await ctx.params;

  let r: Awaited<ReturnType<typeof carregarPublicadoPorSlug>>;
  try {
    r = await carregarPublicadoPorSlug(slug);
  } catch (e) {
    return NextResponse.json({ error: `Não consegui ler o processo: ${e instanceof Error ? e.message : "erro"}` }, { status: 500 });
  }
  if (!r || !podeVerGaveta(gate.papel, r.area)) {
    return NextResponse.json({ error: "Processo não encontrado." }, { status: 404 });
  }
  if (!r.publicado) {
    return NextResponse.json({
      error: "Este processo ainda não foi publicado. O PDF sai sempre da versão publicada — peça à gestão para publicar.",
    }, { status: 409 });
  }

  const doc = r.publicado.doc;
  const pdf = await htmlToPdf(htmlDoProcesso(doc), { rodapeHtml: rodapeProcesso(doc) });
  if (!pdf.ok || !pdf.buffer) {
    return NextResponse.json({ error: `Não consegui gerar o PDF agora (${pdf.error ?? "gerador indisponível"}). Tente de novo em alguns segundos.` }, { status: 502 });
  }

  const nome = `${nomeDeArquivo(`${doc.codigo}-${doc.titulo}`)}-v${doc.versao}.pdf`;
  const modo = req.nextUrl.searchParams.get("baixar") === "1" ? "attachment" : "inline";
  return new NextResponse(new Uint8Array(pdf.buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${modo}; filename="${nome}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
