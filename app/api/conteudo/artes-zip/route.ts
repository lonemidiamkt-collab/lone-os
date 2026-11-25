export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

// POST /api/conteudo/artes-zip { cardIds: string[] } — as artes prontas para agendar no mLabs
// (Leva 7B, N14). Um .zip com uma pasta por card ("2026-09-26-cliente-titulo"), as artes na ordem
// do carrossel (arte-01, arte-02…) e a legenda completa em legenda.txt.
//
// Só vão as artes da ENTREGA ATUAL (lib/conteudo/artes-da-entrega.ts) — referência, versão anterior e arte sem
// "Entregar arte" ficam de fora, e o LEIA-ME diz. Arquivo do bucket "arts" é lido pelo Storage (não depende de URL pública);
// link externo é baixado; o que não der para baixar vira uma linha em LEIA-ME.txt, sem derrubar o resto.

import JSZip from "jszip";
import { NextRequest, NextResponse } from "next/server";
import { requireRole, GESTAO } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { lerArtesDaEntrega } from "@/lib/conteudo/artes-da-entrega-server";
import { frasesDoQueFicaDeFora } from "@/lib/cs/envio-aprovacao";
import { ehLinkDoDrive, extensaoDaArte, legendaCompleta, nomeDaArte, pastaDoCard } from "@/lib/conteudo/previa";

const BUCKET = "arts";
const MAX_CARDS = 30;
const MAX_BYTES = 150 * 1024 * 1024; // teto do zip inteiro — o VPS tem 4 GB de RAM

async function baixar(a: { url: string; path: string | null }): Promise<{ bytes: Uint8Array; mime: string | null } | null> {
  if (a.path) {
    const { data, error } = await supabaseAdmin.storage.from(BUCKET).download(a.path);
    if (!error && data) return { bytes: new Uint8Array(await data.arrayBuffer()), mime: data.type || null };
  }
  try {
    const r = await fetch(a.url, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return null;
    const mime = r.headers.get("content-type");
    if (mime && !/^(image|video)\//.test(mime)) return null; // página do Drive, HTML de erro
    return { bytes: new Uint8Array(await r.arrayBuffer()), mime };
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireRole(req, [...GESTAO, "social", "designer"]);
  if (gate instanceof NextResponse) return gate;

  const body = await req.json().catch(() => null) as { cardIds?: unknown } | null;
  const lista: unknown = body?.cardIds;
  const ids = Array.isArray(lista)
    ? [...new Set(lista.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)))]
    : [];
  if (!ids.length) return NextResponse.json({ error: "Nenhum card escolhido." }, { status: 400 });
  if (ids.length > MAX_CARDS) return NextResponse.json({ error: `No máximo ${MAX_CARDS} cards por vez.` }, { status: 400 });

  const { data: cards, error } = await supabaseAdmin.from("content_cards")
    .select("id, title, client_name, due_date, due_time, caption, hashtags, image_url, alteracao_pendente_em").in("id", ids);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!cards?.length) return NextResponse.json({ error: "Card não encontrado." }, { status: 404 });
  // Falha de leitura não vira "nenhuma arte entregue".
  const lidas = await lerArtesDaEntrega(cards as { id: string; image_url: string | null }[]);
  if (!lidas.ok) return NextResponse.json({ error: `Não montei o pacote: ${lidas.erro}. Tente de novo.` }, { status: 500 });

  const zip = new JSZip();
  const avisos: string[] = [];
  let total = 0;
  let artes = 0;
  const ordenados = [...cards].sort((a, b) => ((a.due_date as string) ?? "9999").localeCompare((b.due_date as string) ?? "9999"));

  for (const c of ordenados) {
    const pasta = pastaDoCard({ title: (c.title as string) ?? "", clientName: c.client_name as string, dueDate: c.due_date as string | null });
    const dir = ordenados.length > 1 ? zip.folder(pasta)! : zip;
    const legenda = legendaCompleta(c.caption as string | null, c.hashtags as string | null);
    if (legenda) dir.file("legenda.txt", legenda);
    else avisos.push(`${pasta}: sem legenda no card.`);

    const escolha = lidas.porCard.get(c.id as string);
    const artesDoCard = escolha?.artes ?? [];
    // Alteração pedida: esta arte foi recusada, e o pacote é o que vai ao ar.
    if (c.alteracao_pendente_em) { avisos.push(`${pasta}: há alteração pedida — a arte entra no pacote depois da nova entrega.`); continue; }
    if (!artesDoCard.length) { avisos.push(`${pasta}: nenhuma arte entregue${escolha?.fora.naoEntregues ? ` — ${escolha.fora.naoEntregues === 1 ? "há 1 arte no card" : `há ${escolha.fora.naoEntregues} artes no card`} sem entrega que valha (rascunho, recusada ou cancelada)` : ""}.`); continue; }
    for (const f of frasesDoQueFicaDeFora({ ...escolha!.fora, semImagem: 0, acimaDoLimite: 0 }, escolha!.legado)) avisos.push(`${pasta}: ${f}`);
    for (const [i, a] of artesDoCard.entries()) {
      if (ehLinkDoDrive(a.url)) { avisos.push(`${pasta}: a arte ${i + 1} é um link do Drive (${a.url}) — baixe por lá.`); continue; }
      const arq = await baixar(a);
      if (!arq) { avisos.push(`${pasta}: não consegui baixar a arte ${i + 1} (${a.url}).`); continue; }
      total += arq.bytes.byteLength;
      if (total > MAX_BYTES) {
        return NextResponse.json({ error: "As artes passam de 150 MB — baixe menos cards por vez." }, { status: 413 });
      }
      dir.file(nomeDaArte(i, extensaoDaArte(a.url, arq.mime)), arq.bytes);
      artes++;
    }
  }

  if (artes === 0) return NextResponse.json({ error: avisos[0] ?? "Nenhuma arte para baixar." }, { status: 404 });
  if (avisos.length) zip.file("LEIA-ME.txt", `Confira antes de agendar:\n${avisos.map((a) => `- ${a}`).join("\n")}\n`);

  const conteudo = await zip.generateAsync({ type: "uint8array", compression: "STORE" }); // imagem já é comprimida
  const nome = ordenados.length === 1
    ? `${pastaDoCard({ title: (ordenados[0].title as string) ?? "", clientName: ordenados[0].client_name as string, dueDate: ordenados[0].due_date as string | null })}.zip`
    : `artes-${ordenados.length}-cards.zip`;
  return new NextResponse(Buffer.from(conteudo), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${nome}"`,
      "Cache-Control": "no-store",
    },
  });
}
