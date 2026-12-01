// 01/12/2026: o relatório de novembro de uma conta saiu com 10 conversas; o Gerenciador mostrava 9. A
// 10ª era um dia sem gasto que só tinha reconexão (total_messaging_connection = 1): somando linha a
// linha, a reserva da contagem entrava sozinha nessa linha. A métrica agora é escolhida pelo período.

import { describe, it, expect } from "vitest";
import { countMessagesFromActions, tipoDeMensagemDoPeriodo } from "@/lib/meta/messages";
import { resumirPeriodo, topCriativos, melhorConjunto, type LinhaCampanhaDia } from "@/lib/reports/relatorioCliente";

const INICIADA = "onsite_conversion.messaging_conversation_started_7d";
const RECONEXAO = "onsite_conversion.total_messaging_connection";
const acao = (action_type: string, value: number) => ({ action_type, value: String(value) });

// Campanha de mensagem de uma estética automotiva (nomes inventados), dias de novembro.
const NOVEMBRO: LinhaCampanhaDia[] = [
  { campaign_id: "c1", campaign_name: "MENSAGEM", objective: "OUTCOME_ENGAGEMENT", date_start: "2026-11-01", spend: "40", actions: [acao(INICIADA, 3), acao(RECONEXAO, 4)] },
  { campaign_id: "c1", campaign_name: "MENSAGEM", objective: "OUTCOME_ENGAGEMENT", date_start: "2026-11-03", spend: "66", actions: [acao(INICIADA, 3), acao(RECONEXAO, 3)] },
  { campaign_id: "c1", campaign_name: "MENSAGEM", objective: "OUTCOME_ENGAGEMENT", date_start: "2026-11-04", spend: "45", actions: [acao(INICIADA, 3), acao(RECONEXAO, 3)] },
  // Sem gasto, só um cliente antigo voltando a mandar mensagem.
  { campaign_id: "c1", campaign_name: "MENSAGEM", objective: "OUTCOME_ENGAGEMENT", date_start: "2026-11-10", spend: "0", actions: [acao(RECONEXAO, 1)] },
];

describe("tipoDeMensagemDoPeriodo", () => {
  it("escolhe a conversa iniciada quando ela aparece em qualquer linha do período", () => {
    expect(tipoDeMensagemDoPeriodo(NOVEMBRO)).toBe(INICIADA);
  });

  it("conta que não reporta conversa iniciada em lugar nenhum usa a reserva", () => {
    expect(tipoDeMensagemDoPeriodo([{ actions: [acao(RECONEXAO, 2)] }, { actions: [] }, null])).toBe(RECONEXAO);
  });

  it("sem ação de mensagem nenhuma devolve null", () => {
    expect(tipoDeMensagemDoPeriodo([{ actions: [acao("link_click", 5)] }, {}])).toBeNull();
  });
});

describe("countMessagesFromActions com o tipo do período", () => {
  it("linha sem o tipo do período conta 0, sem cair na reserva", () => {
    expect(countMessagesFromActions([acao(RECONEXAO, 1)], INICIADA)).toBe(0);
    expect(countMessagesFromActions([acao(INICIADA, 3), acao(RECONEXAO, 4)], INICIADA)).toBe(3);
  });

  it("sem tipo fixo segue a prioridade de sempre (quem chama linha a linha não muda)", () => {
    expect(countMessagesFromActions([acao(RECONEXAO, 1)])).toBe(1);
  });
});

describe("relatório: a soma das linhas bate com o Gerenciador", () => {
  it("o mês dá 9 conversas, não 10, e o dia da reconexão fica zerado no gráfico", () => {
    const r = resumirPeriodo(NOVEMBRO);
    expect(r.porTipo.mensagens).toBe(9);
    expect(r.porDia.get("2026-11-10")?.mensagens ?? 0).toBe(0);
    expect(r.porDia.get("2026-11-01")?.mensagens).toBe(3);
  });

  it("conta só com reconexão continua contando (a reserva vale para o período inteiro)", () => {
    const r = resumirPeriodo(NOVEMBRO.map((l) => ({ ...l, actions: (l.actions ?? []).filter((a) => a.action_type !== INICIADA) })));
    expect(r.porTipo.mensagens).toBe(11);
  });

  it("anúncio só com reconexão não entra no ranking quando a conta tem conversa iniciada", () => {
    const top = topCriativos([
      { ad_id: "a1", ad_name: "Polimento", campaign_name: "MENSAGEM", objective: "OUTCOME_ENGAGEMENT", spend: "73", actions: [acao(INICIADA, 4)] },
      { ad_id: "a2", ad_name: "Post antigo", campaign_name: "MENSAGEM", objective: "OUTCOME_ENGAGEMENT", spend: "31", actions: [acao(RECONEXAO, 2)] },
    ], "mensagens");
    expect(top.map((c) => c.nome)).toEqual(["Polimento"]);
  });

  it("conjunto só com reconexão não disputa o mais barato", () => {
    const melhor = melhorConjunto([
      { adset_id: "s1", adset_name: "Lavagem", campaign_name: "MENSAGEM", objective: "OUTCOME_ENGAGEMENT", spend: "18", actions: [acao(INICIADA, 2)] },
      { adset_id: "s2", adset_name: "Polimento", campaign_name: "MENSAGEM", objective: "OUTCOME_ENGAGEMENT", spend: "92", actions: [acao(INICIADA, 6)] },
      { adset_id: "s3", adset_name: "Retorno", campaign_name: "MENSAGEM", objective: "OUTCOME_ENGAGEMENT", spend: "12", actions: [acao(RECONEXAO, 5)] },
    ], "mensagens");
    expect(melhor?.nome).toBe("Lavagem");
  });
});
