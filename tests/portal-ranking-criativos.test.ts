// tests/portal-ranking-criativos.test.ts — auditoria de 01/12/2026, B7.
// "Os anúncios que mais trouxeram resultado" saía só dos 10 anúncios de MAIOR GASTO (uma página da Meta,
// ordenada por verba). Um anúncio barato que trouxe muitas conversas ficava de fora do ranking. Agora a
// leitura traz todos os anúncios do período (com paginação e teto de páginas), o ranking escolhe pelo
// resultado e só depois corta nos 5 exibidos.
import { beforeEach, describe, expect, it, vi } from "vitest";

const meta = vi.hoisted(() => ({
  metaJson: vi.fn(),
  getInsightsByDateRange: vi.fn(),
  getHourlyInsights: vi.fn(),
  getAdThumbnail: vi.fn(),
  getDemographicBreakdown: vi.fn(),
  getActiveAdsWithInsights: vi.fn(),
  fetchAccountReach: vi.fn(),
}));
// A leitura de verdade (getTopAdInsights) roda; só a ida à rede (metaJson) é simulada.
vi.mock("@/lib/meta/fetch", () => ({ metaJson: meta.metaJson }));
vi.mock("@/lib/meta/api", async () => {
  const real = await vi.importActual<typeof import("@/lib/meta/api")>("@/lib/meta/api");
  return {
    ...real,
    getInsightsByDateRange: meta.getInsightsByDateRange,
    getHourlyInsights: meta.getHourlyInsights,
    getAdThumbnail: meta.getAdThumbnail,
    getDemographicBreakdown: meta.getDemographicBreakdown,
    getActiveAdsWithInsights: meta.getActiveAdsWithInsights,
  };
});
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

const { getTopAdInsights, PAGINAS_ANUNCIOS_DO_PERIODO } = await import("@/lib/meta/api");
const { buildSnapshot } = await import("@/lib/portal/buildSnapshot");

const anuncio = (id: string, gasto: number, conversas: number) => ({
  ad_id: id, ad_name: `Anúncio ${id}`, spend: String(gasto), impressions: "1000", reach: "800",
  clicks: "10", ctr: "1", frequency: "1.2",
  actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: String(conversas) }],
});

// Página 1 (a de maior verba): 10 anúncios caros com poucas conversas. Página 2: o barato campeão.
const CAROS = Array.from({ length: 10 }, (_, i) => anuncio(`caro${i}`, 500 - i * 10, 2));
const BARATO = anuncio("barato", 15, 40);

/** A Meta paginada: a primeira URL devolve `paginas[0]` com um `next`, e assim por diante. */
function metaPaginada(paginas: unknown[][]) {
  meta.metaJson.mockImplementation(async (url: string) => {
    const m = /pagina-falsa=(\d+)/.exec(url);
    const i = m ? Number(m[1]) : 0;
    const temMais = i + 1 < paginas.length;
    return { data: paginas[i] ?? [], paging: temMais ? { next: `https://graph.exemplo/next?pagina-falsa=${i + 1}` } : {} };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  tabelas.valores = {
    agency_actions: [],
    ad_accounts: [{ meta_account_id: "act_teste" }],
    clients: { meta_ad_account_id: "act_teste" },
    agency_settings: [{ key: "meta_token", value: "tok-falso" }],
  };
  meta.getInsightsByDateRange.mockResolvedValue([]);
  meta.getDemographicBreakdown.mockResolvedValue([]);
  meta.getAdThumbnail.mockResolvedValue(null);
  meta.getActiveAdsWithInsights.mockResolvedValue({ ads: [], insights: [] });
  meta.fetchAccountReach.mockResolvedValue(null);
});

describe("leitura dos anúncios do período (B7)", () => {
  it("segue a paginação da Meta e traz todos os anúncios, não só os 10 de maior gasto", async () => {
    metaPaginada([CAROS, [BARATO]]);
    const linhas = await getTopAdInsights("act_teste", "tok-falso", "2026-11-01", "2026-11-30");
    expect(linhas.map((l) => l.ad_id)).toContain("barato");
    expect(linhas).toHaveLength(11);
    const primeira = String(meta.metaJson.mock.calls[0][0]);
    expect(primeira).not.toMatch(/[?&]limit=10(&|$)/);
  });

  it("para no teto de páginas (custo de chamadas limitado)", async () => {
    metaPaginada(Array.from({ length: PAGINAS_ANUNCIOS_DO_PERIODO + 5 }, (_, i) => [anuncio(`p${i}`, 10, 1)]));
    const linhas = await getTopAdInsights("act_teste", "tok-falso", "2026-11-01", "2026-11-30");
    expect(meta.metaJson).toHaveBeenCalledTimes(PAGINAS_ANUNCIOS_DO_PERIODO);
    expect(linhas).toHaveLength(PAGINAS_ANUNCIOS_DO_PERIODO);
  });
});

describe("ranking de criativos do portal (B7)", () => {
  it("o anúncio barato que mais trouxe conversas lidera o ranking; o corte (5) vem depois", async () => {
    metaPaginada([CAROS, [BARATO]]);
    const s = await buildSnapshot({ clientId: "c-teste", periodKind: "last_month", now: new Date("2026-12-10T15:00:00Z") });
    expect(s.top_creatives[0]).toMatchObject({ id: "barato", messages: 40, spend: 15 });
    expect(s.top_creatives).toHaveLength(5);
  });
});
