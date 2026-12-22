export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// POST /api/system/programador-vigia — a cada 5 min: avisa se a fila do Programador parou com posts para sair e
// avisa os posts que precisam ser reconfirmados porque o card mudou. ?dry=1 só conta, sem avisar.
// Crontab: */5 * * * *   /opt/loneos/scripts/cron-call.sh programador-vigia POST >> /var/log/loneos-programador-vigia.log 2>&1

import { NextRequest, NextResponse } from "next/server";
import { requireCronOrRole } from "@/lib/api/cron-guard";
import { GESTAO } from "@/lib/api/require-role";
import { vigiar } from "@/lib/conteudo/programador-vigia";

export async function POST(req: NextRequest) {
  const negado = await requireCronOrRole(req, GESTAO); if (negado) return negado;
  const r = await vigiar({ ensaio: req.nextUrl.searchParams.get("dry") === "1" });
  return NextResponse.json(r, { status: r.ok ? 200 : 500 });
}
