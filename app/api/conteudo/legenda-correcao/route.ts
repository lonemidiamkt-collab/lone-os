export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /api/conteudo/legenda-correcao — o social corrigiu a legenda da IA: o que mudou vira sugestão de regra.
//   POST   { cardId, legendaIa, legendaFinal } → { sugestoes: [{ texto, porque }] } — NÃO grava nada.
//   PUT    { cardId, texto, porque? }          → grava a regra (ativa, escopo social) → { regraId }
//   DELETE { regraId }                          → desfaz (descarta a regra recém-guardada)
// Gestão ou quem atende o cliente. Pura: lib/conteudo/correcao-legenda.ts.

import { NextRequest, NextResponse } from "next/server";
import { requireRole, GESTAO } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { chatJson } from "@/lib/ai/openai";
import { MODELO_RAPIDO } from "@/lib/ai/modelos";
import { podeMexerNoBriefing } from "@/lib/clients/pode-mexer-briefing";
import { mesmaRegra } from "@/lib/cs/importar-ficha";
import { compararLegendas, mensagemCorrecao, pareceFatoDoPost, SCHEMA_CORRECAO, SYSTEM_CORRECAO } from "@/lib/conteudo/correcao-legenda";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AUTOR = "Correção de legenda";
const ROLES = [...GESTAO, "social"] as const;

async function clienteDoCard(cardId: string) {
  const { data: card, error } = await supabaseAdmin.from("content_cards").select("client_id, client_name").eq("id", cardId).maybeSingle();
  if (error) return { erro: `Não consegui ler o card (${error.message}).`, status: 500 } as const;
  if (!card?.client_id) return { erro: "Card não encontrado.", status: 404 } as const;
  const { data: cli } = await supabaseAdmin.from("clients").select("name, nome_fantasia").eq("id", card.client_id as string).maybeSingle();
  return { clientId: card.client_id as string, nome: (cli?.nome_fantasia as string) || (cli?.name as string) || (card.client_name as string) || "Cliente" } as const;
}

async function regrasAtivas(clientId: string): Promise<string[] | null> {
  const { data, error } = await supabaseAdmin.from("cs_client_rules").select("texto").eq("client_id", clientId).in("estado", ["ativa", "proposta"]);
  return error ? null : (data ?? []).map((r) => String(r.texto));
}

export async function POST(req: NextRequest) {
  const gate = await requireRole(req, [...ROLES]);
  if (gate instanceof NextResponse) return gate;
  const body = (await req.json().catch(() => null)) as { cardId?: string; legendaIa?: string; legendaFinal?: string } | null;
  if (!UUID.test(String(body?.cardId))) return NextResponse.json({ error: "Card inválido." }, { status: 400 });
  const ia = String(body?.legendaIa ?? "").slice(0, 4000), final = String(body?.legendaFinal ?? "").slice(0, 4000);
  if (!ia.trim() || !final.trim()) return NextResponse.json({ sugestoes: [], motivo: "sem-texto" });

  const c = compararLegendas(ia, final);
  if (!c.relevante) return NextResponse.json({ sugestoes: [], motivo: "mudanca-pequena", mudanca: c.mudanca });

  const cli = await clienteDoCard(body!.cardId!);
  if ("erro" in cli) return NextResponse.json({ error: cli.erro }, { status: cli.status });
  if (!(await podeMexerNoBriefing(gate.user, cli.clientId))) return NextResponse.json({ error: "Só a gestão ou quem atende este cliente." }, { status: 403 });
  const atuais = await regrasAtivas(cli.clientId);
  if (!atuais) return NextResponse.json({ error: "Não consegui ler as regras do cliente." }, { status: 500 });

  const r = await chatJson<{ regras: Array<{ texto: string; porque: string }> }>({
    origem: "social:regra-da-correcao", model: MODELO_RAPIDO,
    system: SYSTEM_CORRECAO, user: mensagemCorrecao({ cliente: cli.nome, ia, final, c, regrasAtuais: atuais }),
    schema: SCHEMA_CORRECAO as unknown as Record<string, unknown>, schemaName: "regra_da_correcao", maxTokens: 400, temperature: 0,
  });
  // Falha da IA aparece como falha (não como "nenhuma sugestão").
  if (!r.ok || !r.data) return NextResponse.json({ error: `Não consegui ler a correção agora (${r.error ?? "sem resposta da IA"}).` }, { status: 502 });

  const sugestoes: Array<{ texto: string; porque: string }> = [];
  for (const s of r.data.regras ?? []) {
    const texto = String(s.texto ?? "").trim().slice(0, 240);
    if (texto.length < 8 || pareceFatoDoPost(texto)) continue;
    if (atuais.some((a) => mesmaRegra(a, texto)) || sugestoes.some((x) => mesmaRegra(x.texto, texto))) continue;
    sugestoes.push({ texto, porque: String(s.porque ?? "").trim().slice(0, 240) });
  }
  return NextResponse.json({ sugestoes, mudanca: c.mudanca });
}

export async function PUT(req: NextRequest) {
  const gate = await requireRole(req, [...ROLES]);
  if (gate instanceof NextResponse) return gate;
  const body = (await req.json().catch(() => null)) as { cardId?: string; texto?: string; porque?: string } | null;
  if (!UUID.test(String(body?.cardId))) return NextResponse.json({ error: "Card inválido." }, { status: 400 });
  const texto = String(body?.texto ?? "").trim();
  if (texto.length < 8 || texto.length > 240) return NextResponse.json({ error: "A regra precisa ter entre 8 e 240 caracteres." }, { status: 400 });

  const cli = await clienteDoCard(body!.cardId!);
  if ("erro" in cli) return NextResponse.json({ error: cli.erro }, { status: cli.status });
  if (!(await podeMexerNoBriefing(gate.user, cli.clientId))) return NextResponse.json({ error: "Só a gestão ou quem atende este cliente." }, { status: 403 });
  const atuais = await regrasAtivas(cli.clientId);
  if (!atuais) return NextResponse.json({ error: "Não consegui ler as regras do cliente. Nada foi guardado." }, { status: 500 });
  if (atuais.some((a) => mesmaRegra(a, texto))) return NextResponse.json({ error: "O cliente já tem uma regra igual a esta." }, { status: 409 });

  const { data: membro } = await supabaseAdmin.from("team_members").select("name").eq("email", (gate.user.email || "").toLowerCase()).maybeSingle();
  const quem = (membro?.name as string) || gate.user.email;
  const { data, error } = await supabaseAdmin.from("cs_client_rules").insert({
    client_id: cli.clientId, texto, escopo: "social", origem: "manual", ativo: true, estado: "ativa",
    author: `${AUTOR} · ${quem}`, confirmada_por: quem, confirmada_em: new Date().toISOString(),
    source_message: body?.porque ? String(body.porque).slice(0, 1000) : null,
  }).select("id").maybeSingle();
  if (error || !data) return NextResponse.json({ error: `Não consegui guardar a regra (${error?.message ?? "sem resposta do banco"}).` }, { status: 500 });
  return NextResponse.json({ ok: true, regraId: data.id });
}

export async function DELETE(req: NextRequest) {
  const gate = await requireRole(req, [...ROLES]);
  if (gate instanceof NextResponse) return gate;
  const body = (await req.json().catch(() => null)) as { regraId?: string } | null;
  if (!UUID.test(String(body?.regraId))) return NextResponse.json({ error: "Regra inválida." }, { status: 400 });
  // Só desfaz regra que veio deste fluxo, e na mesma hora.
  const desde = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { data: regra } = await supabaseAdmin.from("cs_client_rules").select("id, client_id, author, created_at").eq("id", body!.regraId!).maybeSingle();
  if (!regra || !String(regra.author ?? "").startsWith(AUTOR) || String(regra.created_at) < desde) {
    return NextResponse.json({ error: "Essa regra não pode mais ser desfeita aqui. Desligue em Marca & Briefing › Regras." }, { status: 409 });
  }
  if (!(await podeMexerNoBriefing(gate.user, regra.client_id as string))) return NextResponse.json({ error: "Só a gestão ou quem atende este cliente." }, { status: 403 });
  const { error } = await supabaseAdmin.from("cs_client_rules").update({
    ativo: false, estado: "descartada", motivo_desativacao: "Desfeita logo depois de guardar (correção de legenda).", desativada_em: new Date().toISOString(),
  }).eq("id", regra.id as string);
  if (error) return NextResponse.json({ error: `Não consegui desfazer (${error.message}).` }, { status: 500 });
  return NextResponse.json({ ok: true });
}
