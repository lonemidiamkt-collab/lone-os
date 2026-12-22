export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// POST /api/system/social-agendados — a cada 30 min: lê na Meta os posts programados de cada cliente e confere se os
// que já passaram da hora saíram no Facebook e no Instagram. ?dry=1 só lê e conta; ?clientId=… roda um cliente.
// Crontab: */30 * * * *   /opt/loneos/scripts/cron-call.sh social-agendados POST >> /var/log/loneos-social-agendados.log 2>&1

import { NextRequest, NextResponse } from "next/server";
import { requireCronOrRole } from "@/lib/api/cron-guard";
import { GESTAO } from "@/lib/api/require-role";
import { lerAgendados } from "@/lib/meta/agendados-server";

export async function POST(req: NextRequest) {
  const negado = await requireCronOrRole(req, GESTAO); if (negado) return negado;
  const p = req.nextUrl.searchParams;
  const r = await lerAgendados({ ensaio: p.get("dry") === "1", soCliente: p.get("clientId") });
  return NextResponse.json(r, { status: r.ok ? 200 : 500 });
}
