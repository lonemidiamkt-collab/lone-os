export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// PATCH /api/conteudo/ajustes/[id] { categorias: string[], causa? } — a pessoa corrige a categoria de um ajuste
// (a da IA ou a que alguém marcou errado). Vale como "pessoa" e a IA não mexe mais nele. Social e gestão: o
// designer vê, mas não corrige — a causa ("faltou no pedido" × "não seguiu") não pode ser de quem é julgado.

import { NextRequest, NextResponse } from "next/server";
import { requireRole, GESTAO } from "@/lib/api/require-role";
import { corrigirAjuste } from "@/lib/conteudo/ajustes-server";
import { nomeDoMembro } from "@/lib/conteudo/producao-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireRole(req, [...GESTAO, "social"]);
  if (gate instanceof NextResponse) return gate;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Ajuste inválido." }, { status: 400 });
  const body = (await req.json().catch(() => null)) as { categorias?: unknown; causa?: unknown } | null;
  const r = await corrigirAjuste({ id, categorias: body?.categorias, causa: body?.causa, quem: (await nomeDoMembro(gate.user.email)) ?? gate.user.email ?? "equipe" });
  if (!r.ok) return NextResponse.json({ error: r.erro }, { status: r.status });
  return NextResponse.json({ ok: true });
}
