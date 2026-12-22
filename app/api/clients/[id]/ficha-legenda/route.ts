export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/clients/[id]/ficha-legenda — a ficha de legenda do cliente (voz, abertura, estrutura, fecho, pendências), as
// legendas de exemplo e as regras de conteúdo. A mesma ficha que a IA usa: o time vê o que ela vê.

import { NextRequest, NextResponse } from "next/server";
import { requireRole, GESTAO } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { z } from "zod";
import { carregarContextoLegenda } from "@/lib/cs/ficha-legenda-server";
import { podeMexerNoBriefing } from "@/lib/clients/pode-mexer-briefing";
import { fichaLegendaSchema } from "@/lib/schemas/briefing";
import { conteudoDaNovaVersao } from "@/app/api/clients/[id]/briefing/_versao";

const edicaoSchema = z.object({
  ficha_legenda: fichaLegendaSchema,
  pendencias: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireRole(req, [...GESTAO, "social", "designer", "traffic"]);
  if (gate instanceof NextResponse) return gate;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Cliente inválido." }, { status: 400 });

  const { data: cli, error } = await supabaseAdmin.from("clients").select("name, nome_fantasia").eq("id", id).maybeSingle();
  if (error) return NextResponse.json({ error: `Não consegui ler o cliente (${error.message}).` }, { status: 500 });
  if (!cli) return NextResponse.json({ error: "Cliente não encontrado." }, { status: 404 });

  const [ctx, regras, modelos] = await Promise.all([
    carregarContextoLegenda(id, (cli.nome_fantasia as string) || (cli.name as string)),
    supabaseAdmin.from("cs_client_rules").select("texto, escopo").eq("client_id", id).eq("ativo", true).in("escopo", ["social", "sempre"])
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).order("created_at", { ascending: false }).limit(40),
    // Todas as legendas de exemplo (inclusive as desligadas), para a tela poder aprovar.
    supabaseAdmin.from("client_legendas_modelo").select("id, tipo, texto, origem, aprovado, publicado_em, formato, curtidas")
      .eq("client_id", id).eq("ativo", true).order("aprovado", { ascending: false }).order("created_at", { ascending: false }).limit(20),
  ]);
  return NextResponse.json({
    ficha: ctx.ficha,
    regras: (regras.data ?? []).map((r) => ({ texto: r.texto as string, escopo: r.escopo as string })),
    // Tabela ainda não criada (migration não aplicada) = sem exemplos, não erro.
    modelos: modelos.error ? [] : modelos.data ?? [],
  });
}

// PUT — salva a ficha de legenda (voz, abertura, estrutura, fecho) e as pendências como NOVA VERSÃO do briefing
// (herda todo o resto). Gestão ou quem tem o cliente na carteira (lib/clients/pode-mexer-briefing.ts).
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireRole(req, [...GESTAO, "social", "designer", "traffic"]);
  if (gate instanceof NextResponse) return gate;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Cliente inválido." }, { status: 400 });
  if (!(await podeMexerNoBriefing(gate.user, id))) return NextResponse.json({ error: "Só a gestão ou quem atende este cliente edita a ficha." }, { status: 403 });

  const parsed = edicaoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Dados inválidos." }, { status: 400 });
  const { ficha_legenda, pendencias } = parsed.data;

  const { data: atual, error: eAtual } = await supabaseAdmin.from("client_briefings").select("*").eq("client_id", id).eq("is_current", true).maybeSingle();
  if (eAtual) return NextResponse.json({ error: `Não consegui ler o briefing atual (${eAtual.message}). Nada foi salvo.` }, { status: 500 });
  const { data: ult } = await supabaseAdmin.from("client_briefings").select("version").eq("client_id", id).order("version", { ascending: false }).limit(1).maybeSingle();
  const { data: membro } = await supabaseAdmin.from("team_members").select("id").eq("email", (gate.user.email || "").toLowerCase()).maybeSingle();

  const anteriorId = (atual?.id as string) ?? null;
  if (anteriorId) await supabaseAdmin.from("client_briefings").update({ is_current: false }).eq("id", anteriorId);
  const versao = ((ult?.version as number) ?? 0) + 1;
  const { error } = await supabaseAdmin.from("client_briefings").insert({
    ...conteudoDaNovaVersao((atual ?? null) as Record<string, unknown> | null, {
      ficha_legenda,
      ...(pendencias ? { pendencias } : {}),
      // O fecho também é o contato do briefing: um só lugar para o telefone certo.
      ...(ficha_legenda.fecho?.trim() ? { contato: ficha_legenda.fecho.trim() } : {}),
    }),
    client_id: id, version: versao, is_current: true, created_by: (membro?.id as string) ?? null,
  });
  if (error) {
    if (anteriorId) await supabaseAdmin.from("client_briefings").update({ is_current: true }).eq("id", anteriorId);
    return NextResponse.json({ error: `Não consegui salvar (${error.message}). A ficha anterior continua valendo.` }, { status: 500 });
  }
  return NextResponse.json({ ok: true, version: versao });
}

// PATCH { modeloId, aprovado?, ativo? } — aprova (vira exemplo para a IA), desaprova ou tira uma legenda de exemplo.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireRole(req, [...GESTAO, "social"]);
  if (gate instanceof NextResponse) return gate;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Cliente inválido." }, { status: 400 });
  if (!(await podeMexerNoBriefing(gate.user, id))) return NextResponse.json({ error: "Só a gestão ou quem atende este cliente mexe nos exemplos." }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { modeloId?: string; aprovado?: boolean; ativo?: boolean } | null;
  if (!UUID.test(String(body?.modeloId))) return NextResponse.json({ error: "Exemplo inválido." }, { status: 400 });
  const campos: Record<string, unknown> = {};
  if (typeof body?.aprovado === "boolean") Object.assign(campos, { aprovado: body.aprovado, aprovado_por: body.aprovado ? gate.user.email : null, aprovado_em: body.aprovado ? new Date().toISOString() : null });
  if (typeof body?.ativo === "boolean") campos.ativo = body.ativo;
  if (!Object.keys(campos).length) return NextResponse.json({ error: "Nada para mudar." }, { status: 400 });
  const { data, error } = await supabaseAdmin.from("client_legendas_modelo").update(campos).eq("id", body!.modeloId!).eq("client_id", id).select("id, aprovado, ativo").maybeSingle();
  if (error) return NextResponse.json({ error: `Não consegui mudar o exemplo (${error.message}).` }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Este exemplo não é deste cliente." }, { status: 404 });
  return NextResponse.json({ ok: true, modelo: data });
}
