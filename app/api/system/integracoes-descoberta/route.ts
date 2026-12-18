// POST /api/system/integracoes-descoberta — a DESCOBERTA DE INTEGRAÇÕES (18/12/2026): lista o que a Lone já acessa
// (contas de anúncio e Instagram da Meta, contas do Google Ads, perfis da empresa, propriedades do Analytics, grupos do
// WhatsApp), casa com os clientes ativos e liga sozinho só o que é forte, único e livre. O resto vira sugestão na tela
// Sistema › Integrações › Por cliente. Toda ligação automática fica registrada e tem "desfazer".
// Regras: lib/integracoes/casamento.ts. Execução: lib/integracoes/descoberta-server.ts.
//
//   ?dry=1        → ensaio: lê e decide tudo, não grava nada (devolve o que ligaria e o que sugeriria)
//   ?tipos=a,b    → só estes tipos (meta, instagram, google_ads, perfil, analytics, whatsapp)
//
// Cron (VPS) ou gestão logada (botão "Procurar agora"). Falha de uma fonte não para as outras e aparece como falha
// (ok:false), nunca como "nada encontrado".
//
// crontab (VPS): 50 9 * * * /opt/loneos/scripts/cron-call.sh integracoes-descoberta POST >> /var/log/loneos-integracoes.log 2>&1

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { NextRequest, NextResponse } from "next/server";
import { isCronRequest, requireCronOrRole } from "@/lib/api/cron-guard";
import { getServerUser } from "@/lib/supabase/auth-server";
import { TIPOS_DESCOBRIVEIS, type TipoDescobrivel } from "@/lib/integracoes/casamento";
import { descobrir } from "@/lib/integracoes/descoberta-server";

export async function POST(req: NextRequest) {
  const negado = await requireCronOrRole(req, ["admin", "manager"]);
  if (negado) return negado;
  const url = new URL(req.url);
  const seco = url.searchParams.get("dry") === "1";
  const pedidos = (url.searchParams.get("tipos") ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  const invalidos = pedidos.filter((t) => !(TIPOS_DESCOBRIVEIS as readonly string[]).includes(t));
  if (invalidos.length) return NextResponse.json({ ok: false, error: `Tipo desconhecido: ${invalidos.join(", ")}` }, { status: 400 });

  const quem = isCronRequest(req) ? "sistema (rotina diária)" : ((await getServerUser(req))?.email ?? "alguém da gestão");
  const r = await descobrir({ tipos: pedidos as TipoDescobrivel[], seco, quem });
  return NextResponse.json({
    ...r,
    status: r.seco ? "dry_run" : r.ok ? "ok" : r.ligados.length || r.sugestoes.length ? "partial" : "failed",
    ...(r.erros.length ? { error: r.erros.slice(0, 5).join(" · ") } : {}),
    ...(r.pendencias.length ? { pendencias_da_lone: r.pendencias } : {}),
  });
}
