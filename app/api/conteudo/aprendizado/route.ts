export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/conteudo/aprendizado?clientId= — o que mais volta para ajuste neste cliente (últimos 120 dias), com o
// que conferir no pedido. Aparece para o social antes de pedir a arte e no card. Pura: lib/conteudo/ajustes.ts.

import { NextRequest, NextResponse } from "next/server";
import { requireRole, GESTAO } from "@/lib/api/require-role";
import { aprendizadoDoCliente } from "@/lib/conteudo/ajustes-server";
import { dicaDaCategoria } from "@/lib/conteudo/ajustes";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  const gate = await requireRole(req, [...GESTAO, "social", "designer", "traffic"]);
  if (gate instanceof NextResponse) return gate;
  const clientId = req.nextUrl.searchParams.get("clientId") ?? "";
  if (!UUID.test(clientId)) return NextResponse.json({ error: "Cliente inválido." }, { status: 400 });
  const a = await aprendizadoDoCliente(clientId);
  // Não deu para ler ≠ "nada volta neste cliente".
  if (!a) return NextResponse.json({ error: "Não consegui ler o histórico de ajustes deste cliente agora." }, { status: 503 });
  return NextResponse.json({ aprendizado: a, dicas: a.top.map((t) => ({ categoria: t.id, dica: dicaDaCategoria(t.id) })) });
}
