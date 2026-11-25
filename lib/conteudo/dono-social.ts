// lib/conteudo/dono-social.ts — de qual social é o card. Puro (tests/dono-social.test.ts).
//
// 25/11/2026 (Onda 3, 3.1/3.2): cobrir o colega criava o card no quadro de quem cobriu, os clientes dele nem apareciam
// para escolher, e trocar o social do cliente deixava os cards abertos com a pessoa antiga.

import { temSocial } from "@/lib/clients/servico";
import { statusNaEtapa } from "@/lib/conteudo/etapas";
import { mesmaPessoa } from "@/lib/equipe/pessoa";

/** O card é do social do CLIENTE. Cliente sem social: de quem está criando. */
export function socialDoCard(cliente: { assignedSocial?: string | null } | null | undefined, quemCria: string): string {
  return (cliente?.assignedSocial ?? "").trim() || quemCria;
}

/** Os clientes do quadro aberto: quem contratou social e é desse social ("Todos" = todos). */
export function clientesDoQuadro<T extends { assignedSocial?: string | null; serviceType?: string | null }>(clientes: readonly T[], quadro: string): T[] {
  return clientes.filter((c) => temSocial({ service_type: c.serviceType }) && (quadro === "Todos" || mesmaPessoa(c.assignedSocial, quadro)));
}

/** Segue o responsável quando ele troca: o que ainda está em produção. No ar e arquivado ficam com quem fez. */
export function cardAberto(c: { status?: string | null; archivedAt?: string | null }): boolean {
  return !c.archivedAt && !statusNaEtapa(c.status, "no_ar");
}
