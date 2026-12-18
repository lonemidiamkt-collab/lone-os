// app/api/processos/gaveta/[area]/pdf/route.ts — "Baixar a gaveta inteira": um PDF único com capa do
// setor, índice clicável e cada processo PUBLICADO a partir de página nova.
//
// GET            → abre no navegador
// GET ?baixar=1  → baixa
//
// A gaveta ADM só sai para a gestão — a regra é a mesma da lista (lib/processos/permissoes.ts) e é
// conferida aqui, no servidor. Os PDFs anexados aparecem listados no índice (eles abrem pelo painel:
// juntar PDFs pedia biblioteca nova, e o pedido é não instalar pacote).

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextRequest, NextResponse } from "next/server";
import { requireRole, type Papel } from "@/lib/api/require-role";
import { podeVerGaveta } from "@/lib/processos/permissoes";
import { ehArea, rotuloDaArea } from "@/lib/processos/gavetas";
import { carregarPublicados } from "@/lib/processos/carregar";
import { temTabelaAnexos, listarAnexos } from "@/lib/processos/anexos";
import { htmlDaGaveta, rodapeGaveta, nomeDeArquivo } from "@/lib/processos/pdf-html";
import { dataBR } from "@/lib/processos/documento";
import { htmlToPdf } from "@/lib/traffic/renderPdf";

const TODOS: Papel[] = ["admin", "manager", "traffic", "social", "designer", "comercial"];

export async function GET(req: NextRequest, ctx: { params: Promise<{ area: string }> }) {
  const gate = await requireRole(req, TODOS);
  if (gate instanceof NextResponse) return gate;
  const { area } = await ctx.params;
  if (!ehArea(area) || !podeVerGaveta(gate.papel, area)) {
    return NextResponse.json({ error: "Gaveta não encontrada." }, { status: 404 });
  }

  let publicados;
  let anexos: { titulo: string; arquivo: string }[] = [];
  try {
    publicados = await carregarPublicados([area]);
    if (await temTabelaAnexos()) {
      anexos = (await listarAnexos([area])).map((a) => ({ titulo: a.title, arquivo: a.file_name }));
    }
  } catch (e) {
    return NextResponse.json({ error: `Não consegui ler a gaveta: ${e instanceof Error ? e.message : "erro"}` }, { status: 500 });
  }
  if (!publicados.length) {
    return NextResponse.json({ error: "Esta gaveta ainda não tem processo publicado — não há o que pôr no PDF." }, { status: 409 });
  }

  const setor = rotuloDaArea(area);
  const geradoEm = dataBR(new Date().toISOString()) ?? "";
  const pdf = await htmlToPdf(
    htmlDaGaveta(setor, publicados.map((p) => p.doc), geradoEm, anexos),
    { rodapeHtml: rodapeGaveta(setor, geradoEm) },
  );
  if (!pdf.ok || !pdf.buffer) {
    return NextResponse.json({ error: `Não consegui gerar o PDF da gaveta agora (${pdf.error ?? "gerador indisponível"}). Tente de novo em alguns segundos.` }, { status: 502 });
  }

  const modo = req.nextUrl.searchParams.get("baixar") === "1" ? "attachment" : "inline";
  return new NextResponse(new Uint8Array(pdf.buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${modo}; filename="gaveta-${nomeDeArquivo(setor)}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
