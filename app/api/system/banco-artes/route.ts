export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// POST /api/system/banco-artes — de hora em hora: guarda no banco de artes do cliente (client_art_bank) a arte
// final de todo card aprovado ou publicado mexido nos últimos 3 dias. ?dry=1 só conta.
// Histórico (uma vez): ?desde=2026-07-01&historico=1 — os cards de antes da rotina, com origem "historico".
// Crontab: 15 * * * *   /opt/loneos/scripts/cron-call.sh banco-artes POST >> /var/log/loneos-banco-artes.log 2>&1

import { NextRequest, NextResponse } from "next/server";
import { requireCronOrRole } from "@/lib/api/cron-guard";
import { GESTAO } from "@/lib/api/require-role";
import { varrerBancoDeArtes } from "@/lib/conteudo/banco-artes-server";

export async function POST(req: NextRequest) {
  const negado = await requireCronOrRole(req, GESTAO); if (negado) return negado;
  const p = req.nextUrl.searchParams;
  const desde = p.get("desde");
  if (desde && !/^\d{4}-\d{2}-\d{2}$/.test(desde)) return NextResponse.json({ error: "desde no formato AAAA-MM-DD." }, { status: 400 });
  const limite = Number(p.get("limite") ?? "") || undefined;
  const r = await varrerBancoDeArtes({ ensaio: p.get("dry") === "1", historico: p.get("historico") === "1", desde: desde ? `${desde}T00:00:00-03:00` : undefined, limite });
  // Sem a tabela ainda é estado conhecido (migration não aplicada), não falha da rotina.
  return NextResponse.json(r, { status: r.ok || r.semTabela ? 200 : 500 });
}
