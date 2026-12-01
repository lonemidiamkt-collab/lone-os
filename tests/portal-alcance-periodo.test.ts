// tests/portal-alcance-periodo.test.ts — auditoria de 01/12/2026, B1.
// Alcance é gente ÚNICA: só a Meta deduplica, numa chamada para a janela inteira. Quando essa leitura
// falhava, o portal somava o alcance de cada dia — a mesma pessoa contada até 7 vezes ("35 mil" no lugar
// de "10 mil") e uma variação falsa ("−71%"). O PDF mensal já mostra "não informado" nesse caso; o portal
// agora mostra "—" (valor null) e não calcula variação com número inventado.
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

// 10/11/2026 15h em São Paulo: "Últimos 7 dias" = 03 a 09/11; anterior = 27/10 a 02/11.
const AGORA = new Date("2026-11-10T18:00:00Z");
const PERIODO = calcPeriod("last_week", AGORA);

/** 7 dias seguidos a partir de `inicio`, cada um com o mesmo alcance diário. */
function semana(inicio: string, alcanceDia: number) {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${inicio}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return {
      date_start: d.toISOString().slice(0, 10), date_stop: d.toISOString().slice(0, 10),
      spend: "10", impressions: "900", reach: String(alcanceDia), clicks: "5", ctr: "1", cpc: "2", cpm: "10",
      actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "1" }],
    };
  });
}

let linhasAtual: unknown[] = [];
let linhasAnterior: unknown[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  tabelas.valores = {
    agency_actions: [],
    ad_accounts: [{ meta_account_id: "act_teste" }],
    clients: { meta_ad_account_id: "act_teste" },
    agency_settings: [{ key: "meta_token", value: "tok-falso" }],
  };
  linhasAtual = semana(PERIODO.start, 5_000);      // soma diária = 35 mil
  linhasAnterior = semana(PERIODO.previous_start, 5_000);
  meta.getInsightsByDateRange.mockImplementation(async (_c: string, _t: string, inicio: string) =>
    inicio === PERIODO.start ? linhasAtual : linhasAnterior);
  meta.getTopAdInsights.mockResolvedValue([]);
  meta.getDemographicBreakdown.mockResolvedValue([]);
  meta.getAdThumbnail.mockResolvedValue(null);
  meta.getActiveAdsWithInsights.mockResolvedValue({ ads: [], insights: [] });
});

describe("alcance do período (B1)", () => {
  it("alcance deduplicado veio: usa ele, não a soma dos dias", async () => {
    meta.fetchAccountReach.mockImplementation(async (_t: string, _c: string, _d: number, inicio: string) =>
      inicio === PERIODO.start ? 10_000 : 12_500);
    const s = await buildSnapshot({ clientId: "c-teste", periodKind: "last_week", now: AGORA });
    expect(s.kpis.reach.value).toBe(10_000);
    expect(s.kpis.reach.delta_pct).toBe(-20);
  });

  it("leitura do alcance do período falhou: fica indisponível (null), nunca a soma de 35 mil nem zero", async () => {
    meta.fetchAccountReach.mockResolvedValue(null);
    const s = await buildSnapshot({ clientId: "c-teste", periodKind: "last_week", now: AGORA });
    expect(s.ads_status).toBe("ok");
    expect(s.kpis.reach.value).toBeNull();
    expect(s.kpis.reach.delta_pct).toBeNull();
    // A série diária continua: alcance de UM dia é o alcance daquele dia (não é soma).
    expect(s.chart.series.reach).toEqual(Array(7).fill(5_000));
  });

  it("só o alcance do período anterior falhou: mostra o atual, sem variação falsa (nada de −71%)", async () => {
    meta.fetchAccountReach.mockImplementation(async (_t: string, _c: string, _d: number, inicio: string) =>
      inicio === PERIODO.start ? 10_000 : null);
    const s = await buildSnapshot({ clientId: "c-teste", periodKind: "last_week", now: AGORA });
    expect(s.kpis.reach.value).toBe(10_000);
    expect(s.kpis.reach.delta_pct).toBeNull();
    expect(s.kpis.reach.direction).toBe("neutral");
  });

  it("conta que não veiculou no período: zero é a verdade (nenhum dia com alcance)", async () => {
    linhasAtual = [];
    meta.fetchAccountReach.mockResolvedValue(null); // a Meta devolve vazio, que vira null
    const s = await buildSnapshot({ clientId: "c-teste", periodKind: "last_week", now: AGORA });
    expect(s.kpis.reach.value).toBe(0);
  });
});
