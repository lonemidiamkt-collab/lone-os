// tests/trafego-numeros-internos.test.ts — auditoria de 01/12/2026, números de tráfego internos.
//
//  B3  — gasto médio 3d ignorava os dias sem gasto (o aviso de conta parada só vinha com 7 dias zerados).
//  B5  — aba Anúncios Meta: alcance somado por campanha; CTR/CPC com divisor zero.
//  B6  — aba Anúncios Meta: gasto de campanha arquivada/apagada sumia do total.
//  B10 — current_month_spend sem marca de mês: no dia 1º, "Verba estourada" com o gasto do mês anterior.
//
// Nomes e números inventados.

import { describe, it, expect } from "vitest";
import { gastoDiario } from "@/lib/meta/account-balance";
import { detectClientAlerts, DEFAULT_CLIENT_ALERT_CONFIG } from "@/lib/budgets/operational-alerts";
import { mapearCampanhas, montarPainel, resumirCampanhas, lerTotaisConta, razao, type TotaisConta } from "@/lib/trafego/anuncios";
import { mesDoGasto, gastoDoMesValido, comGastoDoMesValido } from "@/lib/trafego/gasto-do-mes";

// ── B3 ───────────────────────────────────────────────────────────────────────

describe("B3 — média de 3 dias conta os dias zerados", () => {
  // 7 dias fechados (mais recente por último): gastou bem até 3 dias atrás e parou.
  const parouHa3Dias = [80, 90, 100, 120, 0, 0, 0];

  it("conta que parou há 3 dias tem média 0 (antes: 103,33, a média dos 3 últimos dias QUE gastaram)", () => {
    expect(gastoDiario(parouHa3Dias)).toEqual({ last3: [0, 0, 0], avg: 0 });
  });

  it("o aviso 'sem gasto' sai no 3º dia zerado, não no 7º", () => {
    const d = gastoDiario(parouHa3Dias)!;
    const hits = detectClientAlerts(
      { available: 500, monthlyBudget: 3000, avgDailySpend: d.avg, accountStatus: 1, syncError: null },
      DEFAULT_CLIENT_ALERT_CONFIG, 20, 10,
    );
    expect(hits.map((h) => h.type)).toContain("sem_gasto");
  });

  it("um dia zerado entre dias com gasto puxa a média para baixo (dia sem linha = 0)", () => {
    expect(gastoDiario([10, 10, 10, 10, 60, 0, 30])).toEqual({ last3: [60, 0, 30], avg: 30 });
  });

  it("leitura que falhou continua null (falha ≠ zero)", () => {
    expect(gastoDiario(undefined)).toBeNull();
  });
});

// ── B5 / B6 ──────────────────────────────────────────────────────────────────

const dono = { clientId: "cli-x", clientName: "Floricultura Exemplo", accountId: "act_000" };
const campanhas = mapearCampanhas([
  { id: "a", status: "active", spend: 100, impressions: 10_000, reach: 6_000, clicks: 200, leads: 4, results: 4, hasData: true },
  { id: "b", status: "paused", spend: 50, impressions: 5_000, reach: 4_000, clicks: 50, leads: 1, results: 1, hasData: true },
], dono);
// A conta gastou 180 no período: 30 numa campanha ARQUIVADA que não vem na lista. Alcance deduplicado 7.000.
const conta: TotaisConta = { spend: 180, impressions: 16_000, reach: 7_000, clicks: 260 };

describe("B5 — alcance da conta, nunca somado; CTR/CPC sem NaN", () => {
  it("com 'Todas', o alcance é o da conta (deduplicado), não a soma das campanhas (10.000)", () => {
    expect(montarPainel(campanhas, { todas: true, conta }).reach).toBe(7_000);
  });

  it("sem leitura da conta o alcance é indisponível (null), nunca somado nem zero", () => {
    const p = montarPainel(campanhas, { todas: true, conta: null });
    expect(p.reach).toBeNull();
  });

  it("filtro com várias campanhas: alcance indisponível; com uma campanha só: o dela", () => {
    expect(montarPainel(campanhas, { todas: false, conta }).reach).toBeNull();
    expect(montarPainel(campanhas.filter((c) => c.id === "b"), { todas: false, conta }).reach).toBe(4_000);
  });

  it("divisor zero vira null ('—'), nunca NaN nem Infinity", () => {
    const zeradas = mapearCampanhas([{ id: "z", status: "active", spend: 0, impressions: 0, reach: 0, clicks: 0, hasData: true }], dono);
    const p = montarPainel(zeradas, { todas: false, conta: null });
    expect(p.ctr).toBeNull();
    expect(p.cpc).toBeNull();
    expect(p.cpm).toBeNull();
    expect(p.costPerLead).toBeNull();
    // gasto sem clique (só impressões): CPC é "—", não Infinity
    const semClique = mapearCampanhas([{ id: "y", status: "active", spend: 20, impressions: 1_000, reach: 900, clicks: 0, hasData: true }], dono);
    const q = montarPainel(semClique, { todas: false, conta: null });
    expect(q.cpc).toBeNull();
    expect(q.ctr).toBe(0);
    for (const v of [razao(0, 0), razao(1, 0), razao(NaN, 5), razao(5, NaN), razao(Infinity, 2)]) expect(v).toBeNull();
  });

  it("CTR e CPC da conta: cliques ÷ impressões e gasto ÷ cliques", () => {
    const p = montarPainel(campanhas, { todas: true, conta });
    expect(p.ctr).toBeCloseTo(1.625, 5);
    expect(p.cpc).toBeCloseTo(180 / 260, 5);
  });

  it("totais da conta fora do formato = indisponível (null), não zero", () => {
    expect(lerTotaisConta(null)).toBeNull();
    expect(lerTotaisConta({ spend: "10", impressions: 1, reach: 1, clicks: 1 })).toBeNull();
    expect(lerTotaisConta({ spend: 10, impressions: 1, reach: 1 })).toBeNull();
    expect(lerTotaisConta({ spend: 0, impressions: 0, reach: 0, clicks: 0 })).toEqual({ spend: 0, impressions: 0, reach: 0, clicks: 0 });
  });
});

describe("B6 — o gasto total bate com a conta, arquivada inclusive", () => {
  it("com 'Todas', o gasto é o da conta (180), não só o das ativas/pausadas listadas (150)", () => {
    const p = montarPainel(campanhas, { todas: true, conta });
    expect(p.spend).toBe(180);
    expect(p.fonte).toBe("conta");
    expect(p.foraDaLista).toBe(30);
  });

  it("o resumo por cliente usa o gasto da conta quando há leitura dela", () => {
    expect(resumirCampanhas(campanhas, conta)).toMatchObject({ spend: 180, alcance: 7_000, fonteGasto: "conta" });
    expect(resumirCampanhas(campanhas)).toMatchObject({ spend: 150, alcance: null, fonteGasto: "campanhas" });
  });

  it("campanha sem leitura não some do total da conta", () => {
    const comFalha = [...campanhas, ...mapearCampanhas([{ id: "f", status: "active", insightsFailed: true }], dono)];
    const p = montarPainel(comFalha, { todas: true, conta });
    expect(p.spend).toBe(180);
    expect(p.foraDaLista).toBe(30);
  });

  it("custo por lead usa o gasto das mesmas campanhas de onde saem os leads", () => {
    expect(montarPainel(campanhas, { todas: true, conta }).costPerLead).toBe(30); // 150 / 5
  });
});

// ── B10 ──────────────────────────────────────────────────────────────────────

describe("B10 — gasto do mês só vale no mês em que foi lido", () => {
  // 1º de dezembro, 09:00 em São Paulo (12:00 UTC).
  const DIA_1 = new Date("2026-12-01T12:00:00Z");

  it("marca do mês em São Paulo (às 22h do dia 30 em SP, ainda é novembro)", () => {
    expect(mesDoGasto(DIA_1)).toBe("2026-12-01");
    expect(mesDoGasto(new Date("2026-12-01T01:00:00Z"))).toBe("2026-11-01");
  });

  it("no dia 1º, o gasto marcado com o mês anterior é ignorado (null = sem leitura), não 'verba estourada'", () => {
    expect(gastoDoMesValido(3_200, "2026-11-01", DIA_1)).toBeNull();
    expect(gastoDoMesValido(3_200, null, DIA_1)).toBeNull();
    expect(gastoDoMesValido(45.5, "2026-12-01", DIA_1)).toBe(45.5);
    expect(gastoDoMesValido("45.50", "2026-12-01", DIA_1)).toBe(45.5);
    expect(gastoDoMesValido(null, "2026-12-01", DIA_1)).toBeNull();
  });

  it("as linhas lidas do banco saem com o gasto velho anulado e o do mês preservado", () => {
    const linhas = comGastoDoMesValido([
      { id: "velha", monthly_budget: 3_000, current_month_spend: 3_200, current_month_spend_mes: "2026-11-01" },
      { id: "nova", monthly_budget: 3_000, current_month_spend: 40, current_month_spend_mes: "2026-12-01" },
      { id: "sem-marca", monthly_budget: 3_000, current_month_spend: 900, current_month_spend_mes: null },
    ], DIA_1);
    expect(linhas.map((l) => [l.id, l.current_month_spend])).toEqual([["velha", null], ["nova", 40], ["sem-marca", null]]);
  });
});
