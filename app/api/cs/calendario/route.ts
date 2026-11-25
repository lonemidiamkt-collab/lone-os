// /api/cs/calendario — calendário estratégico (Fase 3). Geração é ASSÍNCRONA (job) porque roda
// vários passos de IA e estouraria o timeout do gateway numa request síncrona.
//   POST { clientId, modo?, contexto? }              → inicia a geração, retorna { jobId }.
//   GET  ?jobId=...                                  → status/resultado do job (polling).
//   POST { clientId, criar:true, ... }               → cria os cards no board (rápido, síncrono).

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getServerUser } from "@/lib/supabase/auth-server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { planejarPeriodo, executarPlano, datasDoPeriodo, type PecaFinal } from "@/lib/cs/motor";
import type { ModoPeriodo } from "@/lib/cs/motor";
import { abrirPlano } from "@/lib/cs/plano-abrir-server";
import { geracaoParou, type ResultadoDoPlano } from "@/lib/cs/plano-abrir";
import type { DecisaoDeConteudo, ObjetivoPeriodo, DiagnosticoEstrategico } from "@/lib/cs/pipeline";

// Roda a geração em background e grava o resultado no job (fire-and-forget num server Node vivo).
async function rodarGeracao(jobId: string, clientId: string, modo: ModoPeriodo, contexto?: string) {
  const finish = async (patch: Record<string, unknown>) => {
    const { error } = await supabaseAdmin.from("content_calendar_jobs").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", jobId);
    if (error) console.error("[calendario] não gravei o resultado da geração:", error.message);
  };
  try {
    // Quarta é dia de vídeo: cliente que não grava só posta seg/sex.
    const { data: perfil } = await supabaseAdmin.from("clients").select("perfil_conteudo").eq("id", clientId).maybeSingle();
    const fazVideo = (perfil?.perfil_conteudo as string | null) === "video";
    const { periodo, datas } = datasDoPeriodo(modo, fazVideo);

    const r = await planejarPeriodo(clientId, periodo, datas, undefined, contexto);
    if (!r.ok || !r.plano || !r.nome) { await finish({ status: "error", error: r.error ?? "Falha ao planejar" }); return; }
    const pecas = await executarPlano(r.nome, r.plano.diagnostico, r.plano.decisoes);
    await finish({ status: "done", result: { cliente: r.nome, periodo, modo, plano: r.plano, pecas } });
  } catch (e) {
    await finish({ status: "error", error: e instanceof Error ? e.message : "erro inesperado" });
  }
}

export async function GET(req: NextRequest) {
  const user = await getServerUser(req);
  if (!user) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  const jobId = req.nextUrl.searchParams.get("jobId");
  if (!jobId) return NextResponse.json({ error: "jobId obrigatório" }, { status: 400 });
  const { data: job, error: erroJob } = await supabaseAdmin.from("content_calendar_jobs").select("status, result, error, client_id, created_at").eq("id", jobId).maybeSingle();
  if (erroJob) return NextResponse.json({ error: `Não consegui ler a geração (${erroJob.message}).` }, { status: 500 });
  if (!job) return NextResponse.json({ error: "job não encontrado" }, { status: 404 });
  // Servidor reiniciado no meio deixa "running" para sempre: a tela esperava sem fim.
  if (job.status === "running" && geracaoParou(job.created_at as string, Date.now())) {
    return NextResponse.json({ status: "error", clientId: job.client_id, result: null, error: "A geração parou no meio (o servidor reiniciou). Gere de novo." });
  }
  // Card arquivado depois não conta como "já no board" — a tela deixa criar de novo.
  const result = job.result as { cardsPorData?: Record<string, string> } | null;
  if (job.status === "done" && result?.cardsPorData && Object.keys(result.cardsPorData).length) {
    const { data: vivos, error } = await supabaseAdmin.from("content_cards").select("id").in("id", Object.values(result.cardsPorData)).is("archived_at", null);
    if (!error) {
      const ids = new Set((vivos ?? []).map((c) => c.id as string));
      result.cardsPorData = Object.fromEntries(Object.entries(result.cardsPorData).filter(([, id]) => ids.has(id)));
    }
  }
  return NextResponse.json({ status: job.status, clientId: job.client_id, result: result ?? null, error: job.error ?? null });
}

export async function POST(req: NextRequest) {
  const user = await getServerUser(req);
  if (!user) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const clientId = body?.clientId as string;
  if (!clientId) return NextResponse.json({ error: "clientId obrigatório" }, { status: 400 });

  // ── CRIAR no board (rápido, síncrono) ──
  if (body?.criar === true) {
    const periodo = body?.periodo as string;
    const objetivo = body?.objetivo as ObjetivoPeriodo | undefined;
    const decisoes = (body?.decisoes as DecisaoDeConteudo[]) || [];
    const pecas = (body?.pecas as PecaFinal[]) || [];
    if (!decisoes.length) return NextResponse.json({ error: "sem decisões pra criar" }, { status: 400 });

    if (decisoes.length > 62 || decisoes.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d?.data ?? ""))) {
      return NextResponse.json({ error: "O plano veio com datas inválidas — gere de novo." }, { status: 400 });
    }

    const { data: c, error: erroCliente } = await supabaseAdmin.from("clients").select("name, nome_fantasia").eq("id", clientId).maybeSingle();
    if (erroCliente) return NextResponse.json({ error: `Não consegui ler o cliente (${erroCliente.message}). Nada foi criado.` }, { status: 500 });
    if (!c) return NextResponse.json({ error: "Cliente não encontrado. Nada foi criado." }, { status: 404 });
    const nome = (c.nome_fantasia as string) || (c.name as string) || "Cliente";

    let r: ResultadoDoPlano;
    try {
      r = await abrirPlano({ clientId, clienteNome: nome, jobId: typeof body?.jobId === "string" ? body.jobId : null, decisoes, pecas, mesmoOcupado: body?.mesmoOcupado === true });
    } catch (e) {
      return NextResponse.json({ error: `Não consegui conferir se os cards já existiam (${e instanceof Error ? e.message : "erro"}). Nada foi criado.` }, { status: 500 });
    }
    if (!r.criados.length && !r.jaExistiam.length && r.falharam.length) {
      return NextResponse.json({ error: `Nenhum card foi criado: ${r.falharam[0]?.motivo ?? "erro no banco"}.`, ...r }, { status: 500 });
    }
    let aviso: string | null = null;
    if (objetivo && periodo && (r.criados.length || r.jaExistiam.length)) {
      const diag = body?.diagnostico as DiagnosticoEstrategico | undefined;
      const { error } = await supabaseAdmin.from("content_period_plans").upsert({
        client_id: clientId, periodo, objetivo_principal: objetivo.objetivoPrincipal, narrativa: objetivo.narrativa,
        mix_pilares: objetivo.mixPilares, diagnostico_snapshot: diag ?? null,
      }, { onConflict: "client_id,periodo" });
      if (error) { console.error("[calendario] plano do período:", error.message); aviso = "Os cards estão no board, mas o objetivo do período não foi guardado. Avise a gestão."; }
    }
    return NextResponse.json({ ok: true, ...r, aviso });
  }

  // ── GERAR (assíncrono): cria o job e dispara em background ──
  const modo: ModoPeriodo = body?.modo === "mes" ? "mes" : body?.modo === "quinzena" ? "quinzena" : "semana";
  const contexto = (body?.contexto as string) || undefined;
  const { data: job, error } = await supabaseAdmin.from("content_calendar_jobs")
    .insert({ client_id: clientId, modo, contexto: contexto ?? null, status: "running" }).select("id").maybeSingle();
  if (error || !job) return NextResponse.json({ error: "Não consegui iniciar a geração" }, { status: 500 });

  void rodarGeracao(job.id as string, clientId, modo, contexto);
  return NextResponse.json({ jobId: job.id });
}
