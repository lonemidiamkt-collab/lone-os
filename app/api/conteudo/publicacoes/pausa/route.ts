// app/api/conteudo/publicacoes/pausa/route.ts — painel do Programador: pausas e o que precisa de alguém.
//
// GET  → pausas abertas, posts parados esperando gente e a última rodada da fila.
// POST { acao: "pausar", clientId?, motivo, operationId }  — sem clientId = pausa geral (só gestão)
// POST { acao: "retomar", pausaId, operationId }            — geral só a gestão; segurados continuam segurados
// POST { acao: "pre_programar", clientId, ligar, operationId } — só a gestão; vale para o que for aprovado depois

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { requireRole, type Papel } from "@/lib/api/require-role";
import { nomeDoMembro } from "@/lib/conteudo/producao-server";
import { OPERACAO_RE, programadorLigado } from "@/lib/conteudo/programador-server";
import { lerPainel, lerPreProgramar, pausar, retomar, trocarPreProgramar } from "@/lib/conteudo/programador-pausas";

// Quem programa: social, tráfego e gestão. Designer não (decisão do Roberto, 23/12/2026).
const QUEM_USA: Papel[] = ["admin", "manager", "social", "traffic"];
const ehGestao = (p: string | null) => p === "admin" || p === "manager";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function portao(req: NextRequest) {
  const gate = await requireRole(req, QUEM_USA);
  if (gate instanceof NextResponse) return gate;
  const ligado = await programadorLigado();
  if (!ligado && !ehGestao(gate.papel)) {
    return NextResponse.json({ error: "O Programador ainda está em teste com a gestão." }, { status: 403 });
  }
  return { ...gate, ligado };
}

export async function GET(req: NextRequest) {
  const g = await portao(req);
  if (g instanceof NextResponse) return g;
  const [r, pre] = await Promise.all([lerPainel(), lerPreProgramar()]);
  if (!r.ok) return NextResponse.json({ error: r.erro }, { status: r.status });
  if (!pre.ok) return NextResponse.json({ error: pre.erro }, { status: pre.status });
  return NextResponse.json({ ligado: g.ligado, gestao: ehGestao(g.papel), ...r.painel, preProgramar: pre.lista });
}

export async function POST(req: NextRequest) {
  const g = await portao(req);
  if (g instanceof NextResponse) return g;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const operationId = String(body?.operationId ?? "");
  if (!OPERACAO_RE.test(operationId)) return NextResponse.json({ error: "Pedido sem identificação válida. Recarregue a página." }, { status: 400 });
  const quem = (await nomeDoMembro(g.user.email).catch(() => null)) || g.user.email || "equipe";

  if (body?.acao === "pausar") {
    const clientId = body.clientId == null || body.clientId === "" ? null : String(body.clientId);
    if (clientId && !UUID_RE.test(clientId)) return NextResponse.json({ error: "Cliente inválido." }, { status: 400 });
    const r = await pausar({ clientId, motivo: String(body.motivo ?? ""), quem, papel: g.papel, operationId });
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.erro }, { status: r.status });
  }

  if (body?.acao === "retomar") {
    const pausaId = String(body.pausaId ?? "");
    if (!UUID_RE.test(pausaId)) return NextResponse.json({ error: "Pausa inválida." }, { status: 400 });
    const r = await retomar({ pausaId, quem, papel: g.papel, operationId });
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.erro }, { status: r.status });
  }

  if (body?.acao === "pre_programar") {
    const clientId = String(body.clientId ?? "");
    if (!UUID_RE.test(clientId)) return NextResponse.json({ error: "Cliente inválido." }, { status: 400 });
    const r = await trocarPreProgramar({ clientId, ligar: body.ligar === true, quem, papel: g.papel, operationId });
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.erro }, { status: r.status });
  }

  return NextResponse.json({ error: "acao desconhecida" }, { status: 400 });
}
