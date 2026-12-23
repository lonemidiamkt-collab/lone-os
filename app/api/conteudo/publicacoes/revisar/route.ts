export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

// POST /api/conteudo/publicacoes/revisar { clientId, legenda, imagens?: string[] } — revisão com IA do post solto
// (aba Programar, 23/12/2026): a mesma revisão final do card (lib/cs/revisao-post.ts), com o briefing e as regras do
// cliente e as artes já enviadas (caminhos da pasta do cliente). Confere coerência legenda × arte, preço inventado,
// palavra proibida, dado divergente e português. Não grava nada: sugestão para o social decidir.

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { isOpenAIConfigured } from "@/lib/ai/openai";
import { fetchClientCsRules } from "@/lib/supabase/queries";
import { loadBriefingCombinado } from "@/lib/cs/load-briefing";
import { revisarPost } from "@/lib/cs/revisao-post";
import { baixarComoDataUri } from "@/lib/cs/revisao-arte";
import { portaoDoProgramador } from "@/lib/conteudo/programador-portao";
import { pastaDoCliente } from "@/lib/conteudo/programador-avulso-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ARTES = 4;

export async function POST(req: NextRequest) {
  const g = await portaoDoProgramador(req);
  if (g instanceof NextResponse) return g;
  if (!isOpenAIConfigured()) return NextResponse.json({ error: "A IA não está configurada no servidor. Avise a gestão." }, { status: 503 });

  const body = (await req.json().catch(() => null)) as { clientId?: string; legenda?: string; imagens?: unknown } | null;
  const clientId = String(body?.clientId ?? "").trim();
  const legenda = String(body?.legenda ?? "");
  if (!UUID.test(clientId)) return NextResponse.json({ error: "Escolha o cliente." }, { status: 400 });
  if (!legenda.trim()) return NextResponse.json({ error: "Escreva a legenda para revisar." }, { status: 400 });
  if (legenda.length > 5000) return NextResponse.json({ error: "Legenda grande demais para revisar (máx. 5.000 caracteres)." }, { status: 400 });

  // Só arte da pasta deste cliente (nunca um caminho qualquer do bucket).
  const pasta = pastaDoCliente(clientId);
  const caminhos = (Array.isArray(body?.imagens) ? body!.imagens : []).filter((p): p is string => typeof p === "string" && p.startsWith(pasta) && !p.includes("..")).slice(0, MAX_ARTES);
  const artes = await Promise.all(caminhos.map(async (p) => {
    const { data } = supabaseAdmin.storage.from("arts").getPublicUrl(p);
    return baixarComoDataUri(data.publicUrl);
  }));
  const vistas = artes.filter((a): a is string => !!a);

  const { data: cli, error: eCli } = await supabaseAdmin
    .from("clients").select("name, nome_fantasia, nicho, industry, fixed_briefing, campaign_briefing").eq("id", clientId).maybeSingle();
  if (eCli) return NextResponse.json({ error: `Não consegui ler o cliente: ${eCli.message}` }, { status: 500 });
  if (!cli) return NextResponse.json({ error: "Cliente não encontrado." }, { status: 404 });
  const briefing = await loadBriefingCombinado(clientId, (cli.fixed_briefing as string) || (cli.campaign_briefing as string));
  const regras = (await fetchClientCsRules(clientId)).filter((r) => r.escopo !== "roteiro").map((r) => `${r.texto} (${r.escopo})`);

  const r = await revisarPost({
    imagens: vistas,
    clienteNome: (cli.nome_fantasia as string) || (cli.name as string) || "Cliente",
    clienteNicho: (cli.nicho as string) || (cli.industry as string) || undefined,
    titulo: "post avulso",
    legenda,
    briefing, regras,
  });
  if (!r.ok || !r.data) return NextResponse.json({ error: r.error || "A revisão não rodou. Tente de novo." }, { status: 502 });

  const faltaram = caminhos.length - vistas.length;
  const nota = [
    !caminhos.length ? "Sem imagem (ou é vídeo): revisei só a legenda." : `Vi ${vistas.length} de ${caminhos.length} imagem(ns).`,
    faltaram ? `Não consegui abrir ${faltaram} imagem(ns): confira à mão.` : "",
    !briefing ? "Este cliente não tem briefing preenchido: conferi só escrita e regras." : "",
  ].filter(Boolean).join(" ");
  // Arte que não foi vista não ganha selo de aprovado (falha nunca vira sucesso).
  return NextResponse.json({ ...r.data, aprovado: faltaram > 0 ? false : r.data.aprovado, nota });
}
