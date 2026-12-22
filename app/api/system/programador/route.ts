// app/api/system/programador/route.ts — roda uma rodada da fila do Programador (22/12/2026).
//
// A rodada roda sozinha a cada minuto dentro do worker (lib/fila/worker.ts). Esta rota é a reserva: rodar à mão
// (gestão) ou pelo crontab se o worker estiver desligado. Rodar em paralelo com o worker é seguro: cada
// publicação é reservada no banco (SKIP LOCKED) e duas rodadas nunca pegam a mesma.
//
// GET devolve só a batida de vida e a fila, sem publicar nada.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextRequest, NextResponse } from "next/server";
import { requireCronOrRole } from "@/lib/api/cron-guard";
import { GESTAO } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { rodada } from "@/lib/conteudo/programador-rodada";

export async function GET(req: NextRequest) {
  const negado = await requireCronOrRole(req, GESTAO);
  if (negado) return negado;
  const [estado, fila] = await Promise.all([
    supabaseAdmin.from("programador_estado").select("ultima_rodada, ultimo_ok, detalhe").eq("id", 1).maybeSingle(),
    supabaseAdmin.from("publicacoes").select("estado").not("estado", "in", "(no_ar,cancelado)"),
  ]);
  if (estado.error || fila.error) {
    return NextResponse.json({ ok: false, erro: (estado.error ?? fila.error)?.message }, { status: 500 });
  }
  const porEstado: Record<string, number> = {};
  for (const l of fila.data ?? []) porEstado[l.estado as string] = (porEstado[l.estado as string] ?? 0) + 1;
  return NextResponse.json({ ok: true, ...estado.data, fila: porEstado });
}

export async function POST(req: NextRequest) {
  const negado = await requireCronOrRole(req, GESTAO);
  if (negado) return negado;
  const r = await rodada();
  return NextResponse.json(r, { status: r.ok ? 200 : 500 });
}
