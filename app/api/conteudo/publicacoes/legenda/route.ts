export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

// POST /api/conteudo/publicacoes/legenda { clientId, imagens?: string[], tema?: string } — gera a legenda do post
// solto (aba Programar, 23/12/2026) lendo as imagens enviadas (visão) e usando o que o cliente tem guardado: briefing,
// regras, ficha de legenda e exemplos aprovados — o mesmo gerador da legenda do card (lib/cs/legenda.ts). Não grava
// nada: a tela mostra a sugestão e só troca o texto quando o social clicar. Devolve a conferência junto.

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { isOpenAIConfigured } from "@/lib/ai/openai";
import { fetchClientCsRules } from "@/lib/supabase/queries";
import { loadBriefingCombinado } from "@/lib/cs/load-briefing";
import { gerarLegenda } from "@/lib/cs/legenda";
import { fichaNoPrompt } from "@/lib/cerebro/no-prompt";
import { describeImage } from "@/lib/cs/vision";
import { descricaoDasArtes } from "@/lib/conteudo/artes-para-ia";
import { prepararContextoLegenda } from "@/lib/cs/legenda-contexto-server";
import { portaoDoProgramador } from "@/lib/conteudo/programador-portao";
import { pastaDoCliente } from "@/lib/conteudo/programador-avulso-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ARTES = 5;

/** Baixa a imagem do bucket e descreve por visão. Nunca lança: imagem que não abriu vira undefined (e a nota diz). */
async function descrever(path: string): Promise<string | undefined> {
  try {
    const { data } = supabaseAdmin.storage.from("arts").getPublicUrl(path);
    const res = await fetch(data.publicUrl, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return undefined;
    const mime = res.headers.get("content-type") || "image/jpeg";
    if (!mime.startsWith("image/")) return undefined;
    const v = await describeImage(Buffer.from(await res.arrayBuffer()).toString("base64"), mime);
    return v.ok && v.descricao ? v.descricao : undefined;
  } catch {
    return undefined;
  }
}

export async function POST(req: NextRequest) {
  const g = await portaoDoProgramador(req);
  if (g instanceof NextResponse) return g;
  if (!isOpenAIConfigured()) return NextResponse.json({ error: "A IA não está configurada no servidor. Avise a gestão." }, { status: 503 });

  const body = (await req.json().catch(() => null)) as { clientId?: string; imagens?: unknown; tema?: string } | null;
  const clientId = String(body?.clientId ?? "").trim();
  const tema = String(body?.tema ?? "").trim().slice(0, 300);
  if (!UUID.test(clientId)) return NextResponse.json({ error: "Escolha o cliente." }, { status: 400 });
  const pasta = pastaDoCliente(clientId);
  const caminhos = (Array.isArray(body?.imagens) ? body!.imagens : []).filter((p): p is string => typeof p === "string" && p.startsWith(pasta) && !p.includes("..")).slice(0, MAX_ARTES);
  if (!caminhos.length && !tema) return NextResponse.json({ error: "Envie a imagem ou escreva o tema do post para a IA saber do que falar." }, { status: 400 });

  const { data: cli, error: eCli } = await supabaseAdmin
    .from("clients").select("name, nome_fantasia, nicho, industry, fixed_briefing, campaign_briefing").eq("id", clientId).maybeSingle();
  if (eCli) return NextResponse.json({ error: `Não consegui ler o cliente: ${eCli.message}` }, { status: 500 });
  if (!cli) return NextResponse.json({ error: "Cliente não encontrado." }, { status: 404 });

  const descricoes = await Promise.all(caminhos.map(descrever));
  const vistas = descricoes.filter(Boolean).length;
  if (caminhos.length && !vistas && !tema) {
    return NextResponse.json({ error: "Não consegui ver a imagem agora. Tente de novo ou escreva o tema do post." }, { status: 502 });
  }
  const nomeCliente = (cli.nome_fantasia as string) || (cli.name as string) || "Cliente";
  const briefing = await loadBriefingCombinado(clientId, (cli.fixed_briefing as string) || (cli.campaign_briefing as string));
  const regras = (await fetchClientCsRules(clientId)).filter((r) => r.escopo !== "roteiro").map((r) => `${r.texto} (${r.escopo})`);
  const ctx = await prepararContextoLegenda(clientId, nomeCliente);

  const r = await gerarLegenda({
    clienteNome: nomeCliente,
    clienteNicho: (cli.nicho as string) || (cli.industry as string) || undefined,
    briefing, regras,
    fichaCliente: await fichaNoPrompt("social:legenda", clientId, "conteudo"),
    titulo: tema || "post",
    arteDescricao: vistas ? descricaoDasArtes(descricoes) : undefined,
    fichaLegenda: ctx.fichaLegenda, exemplos: ctx.exemplos,
  });
  if (!r.ok || !r.data) return NextResponse.json({ error: r.error || "A IA não gerou a legenda. Tente de novo." }, { status: 502 });

  const conferencia = await ctx.conferir(r.data.legenda, "").catch(() => null);
  const nota = !caminhos.length
    ? "Sem imagem (ou é vídeo): escrita pelo tema e pelo que o cliente tem guardado. Confira se bate com o post."
    : vistas < caminhos.length
      ? `Vi ${vistas} de ${caminhos.length} imagem(ns): confira se a legenda bate com todas.`
      : `Escrita vendo ${vistas} imagem(ns), com o briefing${ctx.usou.ficha ? ", a ficha de legenda" : ""}${ctx.usou.exemplos ? " e exemplos aprovados" : ""} do cliente.`;
  return NextResponse.json({ legenda: r.data.legenda, hashtags: r.data.hashtags, nota, conferencia, semBriefing: !briefing });
}
