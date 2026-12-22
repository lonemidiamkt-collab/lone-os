export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /api/clients/[id]/plano-do-mes — o planejamento do mês do cliente (foco, objetivo, dias).
//   GET ?mes=AAAA-MM  → o plano (vazio se não houver) — gestão, social, designer, tráfego.
//   PUT { mes, foco, objetivo, observacoes, dias, base } → grava. Gestão ou quem tem o cliente na carteira.
// `base` é o updated_at que a tela leu: se outra pessoa salvou depois, devolve 409 e NÃO sobrescreve
// (a tela mantém o que foi digitado). A resposta traz `anterior` para a tela oferecer "Desfazer".
// Grava só as colunas do plano editável: o objetivo/mix que o motor de calendário gravou ficam.

import { NextRequest, NextResponse } from "next/server";
import { requireRole, GESTAO } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { podeMexerNoBriefing } from "@/lib/clients/pode-mexer-briefing";
import { lerLinhaDoPlano, mesDe, mesValido, ordenarDias, planoDoMesSchema } from "@/lib/conteudo/plano-do-mes";
import { COLUNAS_PLANO } from "@/lib/conteudo/plano-do-mes-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const semColuna = (m: string) => /column .* does not exist|could not find .* column|schema cache/i.test(m);
const AVISO_MIGRATION = "O planejamento do mês ainda não foi ativado no banco (falta a migration 20261222240000). Avise a gestão.";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireRole(req, [...GESTAO, "social", "designer", "traffic"]);
  if (gate instanceof NextResponse) return gate;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Cliente inválido." }, { status: 400 });
  const mesParam = req.nextUrl.searchParams.get("mes");
  const mes = mesParam ?? mesDe(new Date());
  if (!mesValido(mes)) return NextResponse.json({ error: "Mês no formato AAAA-MM." }, { status: 400 });

  const { data, error } = await supabaseAdmin.from("content_period_plans").select(COLUNAS_PLANO)
    .eq("client_id", id).eq("periodo", mes).maybeSingle();
  if (error) {
    if (semColuna(error.message)) return NextResponse.json({ error: AVISO_MIGRATION }, { status: 503 });
    return NextResponse.json({ error: `Não consegui ler o planejamento (${error.message}).` }, { status: 500 });
  }
  const podeEditar = await podeMexerNoBriefing(gate.user, id);
  return NextResponse.json({ plano: lerLinhaDoPlano((data ?? null) as Record<string, unknown> | null, mes), existe: !!data, podeEditar });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireRole(req, [...GESTAO, "social", "designer", "traffic"]);
  if (gate instanceof NextResponse) return gate;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Cliente inválido." }, { status: 400 });
  if (!(await podeMexerNoBriefing(gate.user, id))) return NextResponse.json({ error: "Só a gestão ou quem atende este cliente edita o planejamento." }, { status: 403 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const parsed = planoDoMesSchema.safeParse(body);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    const linha = i?.path?.[0] === "dias" && typeof i.path[1] === "number" ? `Linha ${i.path[1] + 1}: ` : "";
    return NextResponse.json({ error: `${linha}${i?.message ?? "Dados inválidos."}`, campo: i?.path ?? null }, { status: 400 });
  }
  const p = parsed.data;
  const base = typeof body?.base === "string" ? body.base : null;

  const { data: atual, error: eAtual } = await supabaseAdmin.from("content_period_plans").select(`id, ${COLUNAS_PLANO}`)
    .eq("client_id", id).eq("periodo", p.mes).maybeSingle();
  if (eAtual) {
    if (semColuna(eAtual.message)) return NextResponse.json({ error: AVISO_MIGRATION }, { status: 503 });
    return NextResponse.json({ error: `Não consegui ler o planejamento atual (${eAtual.message}). Nada foi salvo.` }, { status: 500 });
  }
  // Outra pessoa salvou depois que esta tela leu: não sobrescreve.
  const atualEm = (atual?.updated_at as string | undefined) ?? null;
  if (atual && atualEm && base !== atualEm) {
    return NextResponse.json({
      error: `${(atual.atualizado_por as string) || "Outra pessoa"} salvou este mês depois que você abriu. O que você digitou continua na tela: copie o que quiser manter e recarregue.`,
      conflito: true,
    }, { status: 409 });
  }

  const { data: membro } = await supabaseAdmin.from("team_members").select("name").eq("email", (gate.user.email || "").toLowerCase()).maybeSingle();
  const quem = (membro?.name as string) || gate.user.email;
  const linha = {
    client_id: id, periodo: p.mes,
    foco: p.foco, objetivo_principal: p.objetivo, observacoes: p.observacoes,
    dias: ordenarDias(p.dias.map((d) => ({ dia: d.dia, tipo: d.tipo, tema: d.tema, obs: d.obs ?? null }))),
    atualizado_por: quem, updated_at: new Date().toISOString(),
  };
  const { data: salvo, error } = await supabaseAdmin.from("content_period_plans")
    .upsert(linha, { onConflict: "client_id,periodo" }).select(COLUNAS_PLANO).maybeSingle();
  if (error || !salvo) {
    if (error && semColuna(error.message)) return NextResponse.json({ error: AVISO_MIGRATION }, { status: 503 });
    return NextResponse.json({ error: `Não consegui salvar o planejamento (${error?.message ?? "sem resposta do banco"}). O que você digitou continua na tela.` }, { status: 500 });
  }
  return NextResponse.json({
    ok: true,
    plano: lerLinhaDoPlano(salvo as Record<string, unknown>, p.mes),
    anterior: atual ? lerLinhaDoPlano(atual as Record<string, unknown>, p.mes) : null,
  });
}
