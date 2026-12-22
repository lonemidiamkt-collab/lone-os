export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/clients/[id]/banco-artes — as artes aprovadas guardadas no banco do cliente (mais recentes primeiro).
// Para o time de conteúdo: gestão, social, designer e tráfego.

import { NextRequest, NextResponse } from "next/server";
import { requireRole, GESTAO } from "@/lib/api/require-role";
import { lerBancoDoCliente } from "@/lib/conteudo/banco-artes-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireRole(req, [...GESTAO, "social", "designer", "traffic"]);
  if (gate instanceof NextResponse) return gate;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Cliente inválido." }, { status: 400 });
  const limite = Number(req.nextUrl.searchParams.get("limite") ?? "") || 60;
  const r = await lerBancoDoCliente(id, limite);
  if (!r.ok) return NextResponse.json({ error: r.erro, semTabela: r.semTabela ?? false }, { status: r.semTabela ? 200 : 500 });
  return NextResponse.json(r);
}
