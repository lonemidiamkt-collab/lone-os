// Fonte única de verdade para contagem de mensagens via Meta API.
//
// REGRA: usar prioridade (primeiro match), NUNCA somar.
//
// MÉTRICA CORRETA: "Conversas iniciadas" = messaging_conversation_started_7d
// É o que o Gerenciador exibe na coluna "Resultados" para campanhas
// Click-to-WhatsApp. total_messaging_connection inclui reconexões e
// retornos de conversas já abertas — infla o número vs Gerenciador.
//
// JANELA DE ATRIBUIÇÃO: usar apenas "7d_click" (sem "1d_view").
// "1d_view" soma conversões view-through (quem viu o anúncio sem clicar)
// que o Gerenciador NÃO exibe na coluna Resultados por padrão.
// Evidência: Madeirão Móveis (87 vs 79) e Madeireira D'Aldeia (39 vs 32) — 2026-05-18.
//
// Evidência: Império dos Pisos dia 07/05
//   total_messaging_connection:      53  ← inflado (reconexões incluídas)
//   messaging_conversation_started_7d: 43  ← correto (Gerenciador: ~41)
// Armazém do ferr0 dia 06/05
//   total_messaging_connection:      23  ← inflado
//   messaging_conversation_started_7d: 18  ← correto

export const MESSAGE_ACTION_TYPES = [
  // PRINCIPAL: Conversas iniciadas via anúncio Click-to-WhatsApp, janela 7d.
  // Corresponde à coluna "Resultados" do Gerenciador de Anúncios.
  "onsite_conversion.messaging_conversation_started_7d",
  // WhatsApp — formato alternativo mais novo (mesma semântica)
  "onsite_conversion.whatsapp_business_messaging_conversation_started_7d",
  // Formato legado sem prefixo onsite_conversion
  "messaging_conversation_started_7d",
  // Fallback: agregado de todos os canais (WhatsApp + Messenger + IG DM).
  // Usado quando a conta não reporta messaging_conversation_started_7d
  // (ex: campanha com objetivo Engajamento sem evento de mensagem específico).
  "onsite_conversion.total_messaging_connection",
  // Messenger e Instagram DM (fallback adicional)
  "onsite_conversion.messaging_first_conversation_started",
  "onsite_conversion.messaging_first_reply",
  // Click-to-WhatsApp via objetivo Engajamento
  "onsite_conversion.engagement",
] as const;

export type MessageActionType = typeof MESSAGE_ACTION_TYPES[number];

/**
 * A MÉTRICA SE ESCOLHE PELO PERÍODO, NÃO PELA LINHA (01/12/2026). Somando linhas (campanha × dia,
 * anúncio), a reserva entrava sozinha em cada linha que não tinha "conversa iniciada": um dia só com
 * reconexão (cliente antigo voltando a mandar mensagem, total_messaging_connection = 1) virava
 * conversa nova. O relatório de novembro de uma conta saiu com 10 conversas; o Gerenciador
 * mostrava 9 — a 10ª era a reconexão de 10/11, num dia sem gasto. Medido em 01/12: 17 de 26 contas
 * com veiculação tinham 1 a 21 conversas a mais pela soma das linhas.
 *
 * Devolve o primeiro tipo da lista de prioridade que aparece em QUALQUER linha do conjunto. Contando
 * todas as linhas com esse tipo, a reserva só vale para a conta que não reporta "conversa iniciada"
 * em lugar nenhum do período.
 */
export function tipoDeMensagemDoPeriodo(
  linhas: readonly ({ actions?: { action_type: string; value: string }[] | null } | null | undefined)[],
): MessageActionType | null {
  for (const type of MESSAGE_ACTION_TYPES) {
    if (linhas.some((l) => l?.actions?.some((a) => a.action_type === type))) return type;
  }
  return null;
}

/**
 * Conversas de UMA linha. Com `tipoFixo` (o do período, tipoDeMensagemDoPeriodo), conta só esse tipo —
 * a linha que não o tem conta 0, sem cair na reserva. Sem `tipoFixo`, a prioridade de sempre.
 */
export function countMessagesFromActions(
  actions?: { action_type: string; value: string }[],
  tipoFixo?: MessageActionType | null,
): number {
  if (!actions) return 0;
  if (tipoFixo) {
    const found = actions.find((a) => a.action_type === tipoFixo);
    const v = found ? parseInt(found.value, 10) : 0;
    return Number.isFinite(v) ? v : 0;
  }
  for (const type of MESSAGE_ACTION_TYPES) {
    const found = actions.find((a) => a.action_type === type);
    if (found) {
      const v = parseInt(found.value, 10);
      return Number.isFinite(v) ? v : 0;
    }
  }
  return 0;
}
