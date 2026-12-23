// lib/conteudo/programador-portao.ts — quem entra nas rotas do Programador (23/12/2026).
// Social, tráfego e gestão programam; designer não (decisão do Roberto). Com o Programador desligado, só a gestão.

import { NextRequest, NextResponse } from "next/server";
import { requireRole, type Papel } from "@/lib/api/require-role";
import { programadorLigado } from "./programador-server";

export const QUEM_PROGRAMA: Papel[] = ["admin", "manager", "social", "traffic"];
export const ehGestao = (p: string | null) => p === "admin" || p === "manager";

export async function portaoDoProgramador(req: NextRequest) {
  const gate = await requireRole(req, QUEM_PROGRAMA);
  if (gate instanceof NextResponse) return gate;
  const ligado = await programadorLigado();
  if (!ligado && !ehGestao(gate.papel)) {
    return NextResponse.json({ error: "O Programador ainda está em teste com a gestão." }, { status: 403 });
  }
  return { ...gate, ligado };
}
