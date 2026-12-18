export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-guard";
import { detectarAncora } from "@/lib/crm-externo/servidor";

// POST /api/system/crm-ancora-sincronia — A SINCRONIA DO ÂNCORA (dez/2026).
// Cliente que se cadastrou no Âncora pelo link do Lone OS ganha a conexão (e a aba "Atendimento e vendas" no portal)
// em até 15 minutos, sem esperar o relatório de segunda; a conexão pausada por falta de WhatsApp volta quando ele
// conecta. Uma pergunta ao Âncora por rodada (lotes de 100). Decisões em lib/crm-externo/ancora-sincronia.ts.
// ?dry=1 só conta. Falha = ok:false (a Central mostra como falha, nunca como "nada a fazer").
// Cron: a cada 15 min (`*/15 * * * *`).
export async function POST(req: NextRequest) {
  const denied = requireCron(req);
  if (denied) return denied;
  const dry = req.nextUrl.searchParams.get("dry") !== null;
  const r = await detectarAncora(undefined, { dry });
  if (r.erro) return NextResponse.json({ ok: false, dry, ...r }, { status: 502 });
  if (!dry && (r.criadas || r.reativadas)) {
    console.log(`[crm-ancora-sincronia] criadas=${r.criadas} esperandoWhatsapp=${r.esperandoWhatsapp} reativadas=${r.reativadas}`);
  }
  return NextResponse.json({ ok: true, dry, ...r });
}
