// lib/api/papel-do-card.ts — quem mexe em card de conteúdo e nas artes dele (Onda 4, 4.12). Server-only.
// Comercial não mexe: antes bastava estar logado para trocar etapa, apagar arte ou gravar aprovação.

import type { NextRequest, NextResponse } from "next/server";
import { requireRole, type Autorizado, type Papel } from "@/lib/api/require-role";

export const PAPEIS_DO_CARD: Papel[] = ["admin", "manager", "social", "designer", "traffic"];

export function exigirPapelDoCard(req: NextRequest): Promise<Autorizado | NextResponse> {
  return requireRole(req, PAPEIS_DO_CARD);
}
