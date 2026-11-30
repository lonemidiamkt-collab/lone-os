// lib/conteudo/cancelar-entrega.ts — quem cancela a própria entrega, e até quando. Puro (Onda 4, 4.11).
// Quem grava é a função cancelar_entrega do banco (migração 20261125140000), numa transação.

import { mesmaPessoa } from "@/lib/equipe/pessoa";
import { statusNaEtapa } from "@/lib/conteudo/etapas";

export interface CardParaCancelar {
  status: string;
  designerDeliveredAt?: string | null;
  designerDeliveredBy?: string | null;
  socialConfirmedAt?: string | null;
  clientApprovedAt?: string | null;
  alteracaoPendenteEm?: string | null;
  entregaAtualId?: string | null;
}

/** null = pode; senão, a frase para a pessoa. Até o social conferir; só quem entregou ou a gestão. */
export function porQueNaoCancela(c: CardParaCancelar, papel: string | null | undefined, eu: string): string | null {
  if (!c.designerDeliveredAt || c.alteracaoPendenteEm) return "Não há entrega para cancelar neste card.";
  if (c.socialConfirmedAt || c.clientApprovedAt || !statusNaEtapa(c.status, "revisao")) return "O social já conferiu esta arte — para mudar, use \"Trocar arte\" ou fale com o social.";
  if (!c.entregaAtualId) return "Esta entrega é de antes do registro de versões — não dá para cancelar por aqui.";
  if (papel === "admin" || papel === "manager") return null;
  if (papel !== "designer") return "Quem cancela a entrega é o designer que entregou.";
  return mesmaPessoa(c.designerDeliveredBy, eu) ? null : `Quem entregou foi ${c.designerDeliveredBy || "outra pessoa"} — peça a essa pessoa ou à gestão.`;
}
