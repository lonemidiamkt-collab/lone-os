// Um processo INVENTADO (nenhum cliente, nenhum valor), no formato das linhas do banco, para o teste do
// documento/PDF e para gerar o PDF de exemplo. Os passos vêm fora de ordem de propósito.
import type { LinhaProcesso, LinhaVersao, LinhaPasso } from "@/lib/processos/documento";

export const PROCESSO: LinhaProcesso = {
  code: "DES-01", title: "Entregar a arte para aprovação do cliente", area: "design", doc_type: "sop",
  summary: "Como a arte sai do designer e chega ao cliente pronta para aprovar, sem ida e volta.",
};

export const VERSAO: LinhaVersao = {
  version: "1.2", status: "active",
  objective: "Toda arte chega ao cliente conferida contra o briefing, no horário combinado, com a legenda junto.",
  problem: "Arte enviada sem conferência volta com correção simples (preço, contato, logo antigo) e atrasa a postagem.",
  trigger_event: "Card do conteúdo movido para \"Arte pronta\".",
  frequency: "A cada arte produzida.",
  inputs: "Briefing do card · kit da marca do cliente",
  outputs: "Arte aprovada pelo social e enviada ao grupo do cliente.",
  completion_criteria: "A arte está no grupo do cliente, com a legenda, e o card está em \"Aprovação\".",
  quality_criteria: "Preço, contato e logo conferidos contra o briefing; texto sem erro de português.",
  sla: "Até 15h do dia útil anterior à postagem.",
  risks: [
    { risco: "Mandar a arte com o contato antigo do cliente", controle: "Conferir o contato na ficha antes de exportar.", escalonamento: "social" },
  ],
  exceptions: [
    { situacao: "Cliente pede mudança de última hora", tratamento: "Registrar o pedido no card e combinar novo horário.", escalonarPara: "gestão" },
  ],
  approved_at: "2026-12-10T13:00:00.000Z",
};

export const PASSOS: LinhaPasso[] = [
  { seq: 3, title: "Enviar ao grupo do cliente", instruction: "Mande a arte e a legenda juntas, no grupo do cliente, até 15h.", role: "social", system_ref: "WhatsApp", evidence_type: "print do envio", sla_minutes: 30 },
  { seq: 1, title: "Conferir a arte contra o briefing", instruction: "Confira preço, contato, logo e texto. Qualquer diferença volta para o designer com o motivo.", role: "designer", system_ref: "Lone OS > Designer", evidence_type: "card marcado como conferido", sla_minutes: 20 },
  { seq: 2, title: "Aprovar internamente", instruction: "O social abre a arte, lê a legenda e aprova ou pede ajuste.", role: "social", system_ref: "Lone OS > Social", evidence_type: null, sla_minutes: 120, optional: false },
  { seq: 4, title: "Mover o card para Aprovação", instruction: "Depois do envio, mova o card para \"Aprovação\".", role: "social", system_ref: "Lone OS > Social", evidence_type: "card na coluna Aprovação", sla_minutes: null, optional: true },
];
