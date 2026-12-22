export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET  /api/conteudo/programacao?de=&ate= — o que já saiu no Instagram na janela e até quando cada cliente está programado.
// POST /api/conteudo/programacao { itens: [{ clientId, ate }] } — o social informa (ate null = retirar). Devolve os
// valores anteriores: o Desfazer da tela é este mesmo POST com eles.

import { NextRequest, NextResponse } from "next/server";
import { GESTAO, requireRole } from "@/lib/api/require-role";
import { dataValida, validarItens } from "@/lib/conteudo/programacao";
import { gravarProgramacao, lerProgramacao } from "@/lib/conteudo/programacao-server";
import { somarDias } from "@/lib/conteudo/no-ar";
import { nomeDoUsuario } from "@/lib/saude/carregar";
import { todaySP } from "@/lib/utils";

export async function GET(req: NextRequest) {
  const gate = await requireRole(req, [...GESTAO, "social", "designer"]);
  if (gate instanceof NextResponse) return gate;
  const de = req.nextUrl.searchParams.get("de"), ate = req.nextUrl.searchParams.get("ate");
  if (!dataValida(de) || !dataValida(ate) || de > ate || ate > somarDias(de, 400)) return NextResponse.json({ error: "Período inválido." }, { status: 400 });
  try {
    return NextResponse.json(await lerProgramacao(de, ate));
  } catch (e) {
    console.error("[programacao] GET:", e);
    return NextResponse.json({ error: "Não consegui ler a programação agora." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireRole(req, [...GESTAO, "social"]);
  if (gate instanceof NextResponse) return gate;
  const corpo = await req.json().catch(() => null);
  const v = validarItens(corpo?.itens, todaySP());
  if ("erro" in v) return NextResponse.json({ error: v.erro }, { status: 400 });
  const r = await gravarProgramacao(v.itens, (await nomeDoUsuario(gate.user.email)) || gate.user.email || "equipe");
  if ("erro" in r) return NextResponse.json({ error: r.erro }, { status: r.status });
  return NextResponse.json({ ok: true, anteriores: r.anteriores });
}
