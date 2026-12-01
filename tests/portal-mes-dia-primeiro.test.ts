// tests/portal-mes-dia-primeiro.test.ts — auditoria de 01/12/2026, B4.
// No dia 1º, "Este mês" é só HOJE, que ainda está correndo. O portal comparava meio dia de hoje com o dia
// 1º INTEIRO do mês passado e dizia "−80%" para todo cliente. Enquanto o período atual inclui o dia de
// hoje (parcial), não há comparação justa por dia inteiro: a variação não aparece. Do dia 2 em diante
// "Este mês" vai até ontem (dias fechados) e a comparação volta.
import { beforeEach, describe, expect, it, vi } from "vitest";

const meta = vi.hoisted(() => ({
  getInsightsByDateRange: vi.fn(),
  getHourlyInsights: vi.fn(),
  getTopAdInsights: vi.fn(),
  getAdThumbnail: vi.fn(),
  getDemographicBreakdown: vi.fn(),
  getActiveAdsWithInsights: vi.fn(),
  fetchAccountReach: vi.fn(),
}));
vi.mock("@/lib/meta/api", () => ({
  getInsightsByDateRange: meta.getInsightsByDateRange,
  getHourlyInsights: meta.getHourlyInsights,
  getTopAdInsights: meta.getTopAdInsights,
  getAdThumbnail: meta.getAdThumbnail,
  getDemographicBreakdown: meta.getDemographicBreakdown,
  getActiveAdsWithInsights: meta.getActiveAdsWithInsights,
}));
vi.mock("@/lib/meta/insights-server", () => ({ fetchAccountReach: meta.fetchAccountReach }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn(), captureMessage: vi.fn(), setContext: vi.fn(), setTag: vi.fn() }));

const tabelas = vi.hoisted(() => ({ valores: {} as Record<string, unknown> }));
vi.mock("@/lib/supabase/server", () => {
  function query(tabela: string) {
    const resultado = { data: tabelas.valores[tabela] ?? null, error: null };
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "lte", "order", "in", "is", "limit"]) chain[m] = () => chain;
    chain.single = async () => resultado;
    chain.maybeSingle = async () => resultado;
    chain.then = (r: (v: unknown) => unknown) => Promise.resolve(resultado).then(r);
    return chain;
  }
  return { supabaseAdmin: { from: (t: string) => query(t) } };
});

const { buildSnapshot, calcPeriod } = await import("@/lib/portal/buildSnapshot");

const dia = (data: string, gasto: number, conversas: number, alcance: number) => ({
  date_start: data, date_stop: data, spend: String(gasto), impressions: "1000", reach: String(alcance),
  clicks: "10", ctr: "1", cpc: "1", cpm: "10",
  actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: String(conversas) }],
});

/** Dia corrente "meio feito" contra o mesmo dia do mês passado inteiro: 2 × 10 conversas, R$ 20 × R$ 100. */
function prepararMeta(periodo: ReturnType<typeof calcPeriod>) {
  meta.getInsightsByDateRange.mockImplementation(async (_c: string, _t: string, inicio: string) =>
    inicio === periodo.start ? [dia(periodo.start, 20, 2, 200)] : [dia(periodo.previous_start, 100, 10, 1_000)]);
  meta.fetchAccountReach.mockImplementation(async (_t: string, _c: string, _d: number, inicio: string) =>
    inicio === periodo.start ? 200 : 1_000);
}

beforeEach(() => {
  vi.clearAllMocks();
  tabelas.valores = {
    agency_actions: [],
    ad_accounts: [{ meta_account_id: "act_teste" }],
    clients: { meta_ad_account_id: "act_teste" },
    agency_settings: [{ key: "meta_token", value: "tok-falso" }],
  };
  meta.getTopAdInsights.mockResolvedValue([]);
  meta.getDemographicBreakdown.mockResolvedValue([]);
  meta.getAdThumbnail.mockResolvedValue(null);
  meta.getActiveAdsWithInsights.mockResolvedValue({ ads: [], insights: [] });
});

describe("\"Este mês\" no dia 1º (B4)", () => {
  // 01/12/2026 às 11h em São Paulo: o dia está pela metade.
  const DIA_1 = new Date("2026-12-01T14:00:00Z");

  it("não mostra variação contra o dia 1º inteiro do mês passado (era −80%)", async () => {
    const periodo = calcPeriod("this_month", DIA_1);
    expect(periodo.start).toBe("2026-12-01");
    expect(periodo.end).toBe("2026-12-01");
    prepararMeta(periodo);
    const s = await buildSnapshot({ clientId: "c-teste", periodKind: "this_month", now: DIA_1 });

    expect(s.ads_status).toBe("ok");
    // Os números de hoje continuam lá…
    expect(s.kpis.messages.value).toBe(2);
    expect(s.kpis.spend.value).toBe(20);
    // …mas sem a seta de variação.
    for (const k of ["messages", "spend", "cpa", "reach"] as const) {
      expect(s.kpis[k].delta_pct, k).toBeNull();
      expect(s.kpis[k].direction, k).toBe("neutral");
    }
    // E o gráfico também não desenha a linha do mês passado ao lado do dia pela metade.
    expect(s.chart.previous_messages).toBeNull();
    expect(s.chart.previous_series).toBeNull();
  });

  it("do dia 2 em diante (dias fechados), a comparação com os mesmos dias do mês passado volta", async () => {
    const DIA_2 = new Date("2026-12-02T14:00:00Z");
    const periodo = calcPeriod("this_month", DIA_2);
    expect(periodo.end).toBe("2026-12-01");
    prepararMeta(periodo);
    const s = await buildSnapshot({ clientId: "c-teste", periodKind: "this_month", now: DIA_2 });
    expect(s.kpis.messages.delta_pct).toBe(-80);
    expect(s.chart.previous_messages).toEqual([10]);
  });

  it("\"Mês passado\" no dia 1º compara meses fechados, normalmente", async () => {
    const periodo = calcPeriod("last_month", DIA_1);
    expect(periodo).toMatchObject({ start: "2026-11-01", end: "2026-11-30", previous_start: "2026-10-01", previous_end: "2026-10-31" });
    prepararMeta(periodo);
    const s = await buildSnapshot({ clientId: "c-teste", periodKind: "last_month", now: DIA_1 });
    expect(s.kpis.messages.delta_pct).toBe(-80);
  });
});
