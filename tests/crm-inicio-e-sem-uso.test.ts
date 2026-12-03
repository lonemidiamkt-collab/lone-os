// tests/crm-inicio-e-sem-uso.test.ts — o bloco "Atendimento e vendas" em três situações reais de 01/12/2026.
//
//   A. CRM sem uso (cadastrou no Âncora e nunca ligou o WhatsApp): tudo zero virava "não chegou lead novo e
//      nenhuma venda foi fechada · Vendas 0 · R$ 0,00" no PDF. Agora: `semUso`, sem folha.
//   B. Primeiro período depois do cadastro: o Âncora importa conversas antigas ao conectar, e o portal comparava
//      com um anterior quase vazio ("22600% a mais"). Agora: anterior antes do início = sem comparação, e a frase
//      diz de onde vêm os números.
//   C. Cliente que ainda não registra vendas no CRM: "nenhuma venda foi fechada" afirmava o que o CRM não sabe.
//   D. "Nos 1 dias do período".
//   E. "Orçamentos 0" ao lado de "Funil agora: Proposta 1" parecia contradição (o orçamento era de hoje, fora da
//      janela). O card diz que é do período, com as datas, e faz a ponte com o que está em aberto hoje.
// Nomes e números inventados.

import { describe, it, expect } from "vitest";
import { deAncora, metricasVazias, type MetricasCrm } from "@/lib/crm-externo/metricas";
import { montarRelatorioCrm, semAtividade } from "@/lib/crm-externo/relatorio";
import { folhaCrm, notaCrm, NOTA_CRM } from "@/lib/reports/relatorioCrmPdf";
import { janelaDoRelatorio, janelaAnterior, vocabulario } from "@/lib/reports/relatorioCliente";
import { diaDoCadastro, type EstadoDoCliente } from "@/lib/integracoes/ancora";

const limpa = (s: string) => s.replace(/ /g, " ");

/** A resposta do Âncora com os números que a gente escolher. */
function ancora(o: { leads?: number; vendas?: number; receita?: number; respondidas?: number; orcamentos?: number; abertos?: number; perdidos?: number; funil?: number; pipeline?: number } = {}) {
  const respondidas = o.respondidas ?? 0;
  return {
    resumo: {
      receita_janela: o.receita ?? 0, vendas_janela: o.vendas ?? 0, leads_janela: o.leads ?? 0,
      coorte: { leads: o.leads ?? 0, convertidos: o.vendas ?? 0 },
      funil_por_etapa: o.funil ? [{ stage_id: "s1", negocios: o.funil }] : [],
    },
    atendimento: { sla: { mediana_secs: respondidas ? 120 : null, p90_secs: respondidas ? 400 : null, respondidas,
      faixas: { boa: respondidas, atencao: 0, estourada: 0 } } },
    recuperadas: { reversao: { negocios: 0, receita_cents: 0 }, reconquista: { negocios: 0, receita_cents: 0 } },
    vendas: {
      periodo: { ciclo_mediana_horas: null, ciclos_contados: 0, perdidos: o.perdidos ?? 0, orcamentos_criados: o.orcamentos ?? 0, orcamentos_criados_cents: 0 },
      agora: { abertos: o.abertos ?? 0, pipeline_cents: o.pipeline ?? 0 },
    },
    etapas: [{ id: "s1", nome: "Novo contato", posicao: 1, funil: "f1" }],
  };
}

const novembro = janelaDoRelatorio("2026-11-01", "2026-11-30");
const outubro = janelaAnterior(novembro);
const semana = janelaDoRelatorio("2026-11-23", "2026-11-29");

describe("A. CRM sem uso → sem folha e sem zeros", () => {
  const zerado = deAncora(ancora());

  it("tudo zero no atual e no anterior = semUso e semDados; a folha não entra no PDF", () => {
    const r = montarRelatorioCrm({ provedor: "ancora", janela: novembro, anterior: outubro, atual: zerado, doAnterior: zerado });
    expect(r.semUso).toBe(true);
    expect(r.semDados).toBe(true);
    expect(folhaCrm(r, "Loja Inventada")).toBeNull();
    expect(r.frase).not.toMatch(/nenhuma venda|não chegou lead/);
  });

  it("sem anterior (não comparado) e atual zerado também é sem uso", () => {
    const r = montarRelatorioCrm({ provedor: "ancora", janela: novembro, anterior: outubro, atual: zerado, doAnterior: null });
    expect(r.semUso).toBe(true);
    expect(folhaCrm(r, "Loja Inventada")).toBeNull();
  });

  it("anterior com atividade: o zero de agora é real (o cliente parou) — a folha sai", () => {
    const r = montarRelatorioCrm({ provedor: "ancora", janela: novembro, anterior: outubro, atual: zerado, doAnterior: deAncora(ancora({ leads: 12 })) });
    expect(r.semUso).toBe(false);
    expect(r.semDados).toBe(false);
    expect(folhaCrm(r, "Loja Inventada")).not.toBeNull();
  });

  it("qualquer atividade conta: resposta, orçamento, negócio aberto, funil, perdido", () => {
    for (const o of [{ respondidas: 1 }, { orcamentos: 1 }, { abertos: 2 }, { funil: 3 }, { perdidos: 1 }, { leads: 1 }]) {
      expect(semAtividade(deAncora(ancora(o)))).toBe(false);
    }
    expect(semAtividade(zerado)).toBe(true);
  });

  it("FALHA não é 'sem atividade': bloco indisponível continua falha (vai em `faltando`)", () => {
    const meio = deAncora({ ...ancora(), atendimento: null });
    expect(semAtividade(meio)).toBe(false);
    const r = montarRelatorioCrm({ provedor: "ancora", janela: novembro, anterior: null, atual: meio, doAnterior: null });
    expect(r.semUso).toBe(false);
    expect(r.faltando).toContain("tempo de resposta");
  });

  it("CRM que não oferece um bloco (null) conta como nada, não como atividade", () => {
    const m: MetricasCrm = { ...metricasVazias(), leads: 0, naoOferece: ["resposta", "funil"] };
    expect(semAtividade(m)).toBe(true);
  });
});

describe("B. data de início do CRM (Âncora)", () => {
  const atual = deAncora(ancora({ leads: 227, respondidas: 80, vendas: 2, receita: 300_000 }));
  const anterior = deAncora(ancora({ leads: 1 }));

  it("anterior que começa antes do início: sem comparação (nada de 22600%)", () => {
    const r = montarRelatorioCrm({ provedor: "ancora", janela: semana, anterior: janelaAnterior(semana), atual, doAnterior: anterior, inicio: "2026-11-24" });
    expect(r.anterior).toBeNull();
    expect(r.kpis.every((k) => k.variacaoPct == null)).toBe(true);
    expect(r.frase).not.toMatch(/%/);
  });

  it("período atual que começa antes do início: frase e nota dizem de onde vêm os números", () => {
    const r = montarRelatorioCrm({ provedor: "ancora", janela: semana, anterior: janelaAnterior(semana), atual, doAnterior: anterior, inicio: "2026-11-24" });
    expect(r.inicioCrm).toBe("2026-11-24");
    expect(limpa(r.frase)).toBe("Na última semana, chegaram 227 leads, a primeira resposta saiu em 2 min (mediana) e foram fechadas 2 vendas, somando R$ 3.000. O CRM começou a ser usado em 24/11; os números de antes vêm do histórico do WhatsApp importado na conexão.");
    expect(r.kpis.find((k) => k.chave === "leads")!.nota).toMatch(/importadas quando o CRM começou \(24\/11\)/);
    expect(notaCrm(r)).toContain("começou a ser usado em 24/11");
    expect(notaCrm(r).startsWith(NOTA_CRM)).toBe(true);
  });

  it("a comparação some também no tempo de resposta e nos respondidos em menos de 5 min (nada de +167% / −17%)", () => {
    const antComResposta: MetricasCrm = { ...anterior, resposta: { medianaSeg: 45, p90Seg: 200, respondidas: 6, faixas: { boa: 5, atencao: 1, estourada: 0 } } };
    // Sem a data de início, os dois cartões teriam comparação (é o que o portal mostrava):
    const antes = montarRelatorioCrm({ provedor: "ancora", janela: semana, anterior: janelaAnterior(semana), atual, doAnterior: antComResposta });
    for (const c of ["resposta", "resposta_boa"]) expect(antes.kpis.find((k) => k.chave === c)!.variacaoPct).not.toBeNull();
    const r = montarRelatorioCrm({ provedor: "ancora", janela: semana, anterior: janelaAnterior(semana), atual, doAnterior: antComResposta, inicio: "2026-11-24" });
    for (const c of ["leads", "resposta", "resposta_boa", "vendas", "faturamento"]) {
      const k = r.kpis.find((x) => x.chave === c)!;
      expect(k.anterior, c).toBeNull();
      expect(k.variacaoPct, c).toBeNull();
    }
  });

  it("início antes dos dois períodos: comparação normal, sem aviso", () => {
    const r = montarRelatorioCrm({ provedor: "ancora", janela: semana, anterior: janelaAnterior(semana), atual, doAnterior: anterior, inicio: "2026-10-01" });
    expect(r.anterior).not.toBeNull();
    expect(r.inicioCrm).toBeNull();
    expect(r.frase).not.toMatch(/começou a ser usado/);
    expect(notaCrm(r)).toBe(NOTA_CRM);
  });

  it("sem data de início (Kommo, API aberta, Âncora antigo): como sempre", () => {
    const r = montarRelatorioCrm({ provedor: "ancora", janela: semana, anterior: janelaAnterior(semana), atual, doAnterior: anterior });
    expect(r.anterior).not.toBeNull();
    expect(r.frase).toMatch(/a mais que na semana anterior/);
    expect(r.inicioCrm).toBeNull();
  });

  it("dia do cadastro no fuso de São Paulo (23h de SP ainda é o mesmo dia)", () => {
    const e = (cadastrou_em: string | null, estado: EstadoDoCliente["estado"] = "cadastrou") => ({ estado, cadastrou_em });
    expect(diaDoCadastro(e("2026-11-25T01:30:00.000Z"))).toBe("2026-11-24");
    expect(diaDoCadastro(e("2026-11-24T12:00:00-03:00"))).toBe("2026-11-24");
    expect(diaDoCadastro(e(null))).toBeNull();
    expect(diaDoCadastro(e("2026-11-24T12:00:00Z", "link_gerado"))).toBeNull();
    expect(diaDoCadastro(e("data torta"))).toBeNull();
    expect(diaDoCadastro(null)).toBeNull();
  });
});

describe("C. vendas só depois da primeira venda", () => {
  const semVenda = deAncora(ancora({ leads: 18, respondidas: 15, orcamentos: 3 }));

  it("nunca vendeu: sem Vendas, Vendido, Conversão, Ciclo e Perdidos; a frase não afirma 'nenhuma venda'", () => {
    const r = montarRelatorioCrm({ provedor: "ancora", janela: semana, anterior: null, atual: semVenda, doAnterior: null, inicio: "2026-11-01", nuncaVendeu: true });
    const chaves = r.kpis.map((k) => k.chave);
    for (const c of ["vendas", "faturamento", "conversao", "ciclo", "perdidos"]) expect(chaves).not.toContain(c);
    expect(chaves).toEqual(expect.arrayContaining(["leads", "resposta", "orcamentos"]));
    expect(r.semVendasRegistradas).toBe(true);
    expect(r.frase).not.toMatch(/nenhuma venda/);
    expect(limpa(r.frase)).toBe("Na última semana, chegaram 18 leads e a primeira resposta saiu em 2 min (mediana). As vendas aparecem aqui quando começarem a ser registradas no CRM.");
    const html = folhaCrm(r, "Loja Inventada")!;
    expect(html).not.toMatch(/Vendido|Conversão|R\$ 0/);
  });

  it("já vendeu antes (nuncaVendeu=false): zero de vendas no período continua aparecendo", () => {
    const r = montarRelatorioCrm({ provedor: "ancora", janela: semana, anterior: null, atual: semVenda, doAnterior: null, inicio: "2026-11-01", nuncaVendeu: false });
    expect(r.kpis.find((k) => k.chave === "vendas")!.valor).toBe(0);
    expect(r.frase).toMatch(/nenhuma venda foi fechada/);
  });

  it("sem data de início, nuncaVendeu é ignorado (Kommo e API aberta: comportamento de sempre)", () => {
    const r = montarRelatorioCrm({ provedor: "kommo", janela: semana, anterior: null, atual: semVenda, doAnterior: null, nuncaVendeu: true });
    expect(r.kpis.some((k) => k.chave === "vendas")).toBe(true);
    expect(r.semVendasRegistradas).toBe(false);
  });
});

describe("D. singular do período de um dia", () => {
  it("um dia não vira 'Nos 1 dias do período'", () => {
    const um = janelaDoRelatorio("2026-12-01", "2026-12-01");
    const v = vocabulario(um, janelaAnterior(um));
    expect(v.abertura).toBe("Em 01/12");
    expect(v.referenciaAnterior).toBe("no dia anterior");
    const r = montarRelatorioCrm({ provedor: "ancora", janela: um, anterior: janelaAnterior(um), atual: deAncora(ancora({ leads: 3 })), doAnterior: deAncora(ancora({ leads: 1 })) });
    expect(r.frase).not.toMatch(/1 dias/);
    expect(r.frase).toMatch(/^Em 01\/12, chegaram 3 leads \(200% a mais que no dia anterior\)/);
  });

  it("vários dias continuam no plural", () => {
    expect(vocabulario(janelaDoRelatorio("2026-12-01", "2026-12-03"), null).abertura).toBe("Nos 3 dias do período");
  });
});

describe("E. orçamentos do período ao lado do funil de hoje", () => {
  const janela = janelaDoRelatorio("2026-11-24", "2026-11-30");

  it("o card diz que é do período, com as datas, e faz a ponte com o que está em aberto hoje", () => {
    const m = deAncora(ancora({ leads: 9, respondidas: 9, vendas: 1, receita: 50_000, orcamentos: 0, abertos: 1, pipeline: 79_900, funil: 1 }));
    const r = montarRelatorioCrm({ provedor: "ancora", janela, anterior: null, atual: m, doAnterior: null });
    const k = r.kpis.find((x) => x.chave === "orcamentos")!;
    expect(k.rotulo).toBe("Orçamentos novos");
    expect(k.valor).toBe(0); // o número do período não vira o de hoje
    expect(k.nota).toBe("Criados de 24/11 a 30/11");
    expect(limpa(k.ponte!)).toBe("1 em aberto hoje · R$ 799,00");
    const html = limpa(folhaCrm(r, "Loja Inventada", "2026-12-01")!);
    expect(html).toContain("Orçamentos novos");
    expect(html).toContain("Criados de 24/11 a 30/11");
    expect(html).toContain("1 em aberto hoje · R$ 799,00");
    expect(html).toContain("Negócios em aberto em cada etapa hoje (01/12, dia do relatório) — não só os do período");
  });

  it("sem ponte quando houve orçamento no período ou nada em aberto hoje", () => {
    const comOrc = montarRelatorioCrm({ provedor: "ancora", janela, anterior: null, atual: deAncora(ancora({ leads: 3, orcamentos: 2, abertos: 1, pipeline: 79_900 })), doAnterior: null });
    expect(comOrc.kpis.find((x) => x.chave === "orcamentos")!.ponte ?? null).toBeNull();
    const nadaAberto = montarRelatorioCrm({ provedor: "ancora", janela, anterior: null, atual: deAncora(ancora({ leads: 3 })), doAnterior: null });
    expect(nadaAberto.kpis.find((x) => x.chave === "orcamentos")!.ponte ?? null).toBeNull();
  });

  it("Kommo: a nota fala da etapa de orçamento, também com as datas", () => {
    const m: MetricasCrm = { ...metricasVazias(), leads: 4, orcamentos: { quantidade: 0, valorCentavos: null }, abertos: { quantidade: 2, valorCentavos: null } };
    const k = montarRelatorioCrm({ provedor: "kommo", janela, anterior: null, atual: m, doAnterior: null }).kpis.find((x) => x.chave === "orcamentos")!;
    expect(k.nota).toBe("Entraram na etapa de orçamento de 24/11 a 30/11");
    expect(k.ponte).toBe("2 em aberto hoje");
  });
});
