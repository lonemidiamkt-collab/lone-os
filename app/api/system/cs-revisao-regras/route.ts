export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { NextRequest, NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-guard";
import { varrerRegras } from "@/lib/cs/regras-revisao";

// POST /api/system/cs-revisao-regras — varre as regras ATIVAS de cada cliente atrás das que estragam a
// ficha (lib/cerebro): contradição no mesmo cliente, data/evento que já passou e ajuste de uma peça só.
//
// NADA É DESLIGADO AQUI. A varredura só aponta; quem desliga é um gestor no grupo interno, com
// "ok <código>" — e "volta <código>" religa (lib/cs/regras-revisao.ts).
//
//   ?dry=1 (PADRÃO)      → relatório: quantas por grupo, os 10 piores clientes, cada achado e a prévia
//                          do resumo. Não grava nada.
//   ?apply=1             → grava as propostas na fila cs_regras_revisao (regras continuam ativas).
//   ?apply=1&enviar=1    → e manda o resumo ao grupo INTERNO (nunca ao do cliente).
//   ?ia=0                → não confere as dúvidas com a IA (elas ficam de fora, contadas como não conferidas).
export async function POST(req: NextRequest) {
  const denied = requireCron(req); if (denied) return denied;
  const sp = req.nextUrl.searchParams;
  // Simulação até alguém pedir o contrário com todas as letras: ?dry=1 vence ?apply=1.
  const dry = sp.get("dry") === "1" || sp.get("apply") !== "1";
  try {
    const r = await varrerRegras({ dry, ia: sp.get("ia") !== "0", enviar: !dry && sp.get("enviar") === "1" });
    return NextResponse.json(r);
  } catch (e) {
    // Falha é falha: nunca um "0 problemas" porque a leitura caiu.
    return NextResponse.json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
