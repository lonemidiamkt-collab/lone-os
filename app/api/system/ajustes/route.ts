export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// POST /api/system/ajustes — a cada 30 min: traz para entrega_ajustes os ajustes dos últimos 2 dias que não
// passaram pela transição (garantia) e classifica com a IA o que ninguém classificou. ?dry=1 só conta.
// Histórico (uma vez): ?desde=2026-07-01&limite=300 — importa desde a data e classifica até 300 por chamada.
// Crontab: 20,50 * * * *   /opt/loneos/scripts/cron-call.sh ajustes POST >> /var/log/loneos-ajustes.log 2>&1

import { NextRequest, NextResponse } from "next/server";
import { requireCronOrRole } from "@/lib/api/cron-guard";
import { GESTAO } from "@/lib/api/require-role";
import { classificarPendentes, importarHistorico } from "@/lib/conteudo/ajustes-server";

export async function POST(req: NextRequest) {
  const negado = await requireCronOrRole(req, GESTAO); if (negado) return negado;
  const p = req.nextUrl.searchParams;
  const desde = p.get("desde");
  if (desde && !/^\d{4}-\d{2}-\d{2}$/.test(desde)) return NextResponse.json({ error: "desde no formato AAAA-MM-DD." }, { status: 400 });
  const ensaio = p.get("dry") === "1";
  const limite = Number(p.get("limite") ?? "") || undefined;

  const importacao = await importarHistorico({ desde: desde ? `${desde}T00:00:00-03:00` : new Date(Date.now() - 2 * 86_400_000).toISOString(), ensaio });
  // Sem importar, não classifica: a falha aparece inteira, não pela metade.
  if (!importacao.ok) return NextResponse.json({ ok: false, importacao }, { status: 500 });
  const classificacao = await classificarPendentes({ limite, ensaio });
  return NextResponse.json({ ok: classificacao.ok, importacao, classificacao }, { status: classificacao.ok ? 200 : 500 });
}
