// @vitest-environment node
// tests/portal-cache-periodo.test.ts — auditoria de 01/12/2026, B2.
// O cache do portal pegava "o último snapshot gravado daquele tipo de período", sem olhar as datas. Na
// madrugada da virada do mês o snapshot de 30/11 (de até 24h) ainda era servido: "Este mês" mostrava
// novembro e "Mês passado" mostrava outubro. Agora o guardado só vale se a janela dele (início e fim) for
// a janela que o período tem AGORA; se não for, é como se não houvesse cache — nem como reserva.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bancoEmMemoria } from "./helpers/banco-em-memoria";

const banco = bancoEmMemoria();
const estado = vi.hoisted(() => ({ construidos: [] as string[], resposta: null as unknown }));
vi.mock("next/server", () => ({ after: (f: () => unknown) => { void f(); } }));
vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: banco.supabaseAdmin }));
vi.mock("@/lib/portal/conta", () => ({ contaDoCliente: async () => ({ conta: "act_teste", indefinida: null }) }));
vi.mock("@/lib/portal/buildSnapshot", () => ({
  buildSnapshot: async (p: { periodKind: string }) => { estado.construidos.push(p.periodKind); return estado.resposta; },
}));

const { obterSnapshot, snapshotDoPeriodo } = await import("@/lib/portal/snapshotCache");
const { calcPeriod } = await import("@/lib/portal/periodo");

type Periodo = { kind?: string; start: string; end: string; previous_start: string; previous_end: string };
function snap(period: Periodo, ads_status = "ok", gasto = 1) {
  return { ads_status, period, active_ads: { items: [], total: 0, with_messages: 0 }, kpis: { spend: { value: gasto } } } as never;
}
const NOVEMBRO = { kind: "this_month", start: "2026-11-01", end: "2026-11-29", previous_start: "2026-10-01", previous_end: "2026-10-29" };
const OUTUBRO = { kind: "last_month", start: "2026-10-01", end: "2026-10-31", previous_start: "2026-09-01", previous_end: "2026-09-30" };
// 01/12/2026 00:30 em São Paulo (03:30 UTC): virada do mês, antes do aquecimento das 6h.
const VIRADA = new Date("2026-12-01T03:30:00Z");
// Guardados pelo aquecimento de 30/11 às 06:40 em São Paulo: menos de 24h antes da virada.
const GERADO_30_11 = "2026-11-30T09:40:00Z";

beforeEach(() => {
  banco.limpar();
  estado.construidos = [];
  banco.db.client_report_snapshots = [
    { client_id: "c-teste", period_kind: "this_month", period_start: NOVEMBRO.start, data: snap(NOVEMBRO, "ok", 111), generated_at: GERADO_30_11 },
    { client_id: "c-teste", period_kind: "last_month", period_start: OUTUBRO.start, data: snap(OUTUBRO, "ok", 222), generated_at: GERADO_30_11 },
  ];
});

describe("cache do portal na virada do mês (B2)", () => {
  it("\"Este mês\" não serve novembro em 01/12: busca dezembro", async () => {
    const dezembro = calcPeriod("this_month", VIRADA);
    expect(dezembro.start).toBe("2026-12-01");
    estado.resposta = snap(dezembro, "ok", 5);
    const d = await obterSnapshot("c-teste", "this_month", VIRADA) as unknown as { period: Periodo; kpis: { spend: { value: number } } };
    expect(estado.construidos).toEqual(["this_month"]);
    expect(d.period.start).toBe("2026-12-01");
    expect(d.kpis.spend.value).toBe(5);
  });

  it("\"Mês passado\" não serve outubro em 01/12: busca novembro", async () => {
    const mesPassado = calcPeriod("last_month", VIRADA);
    expect(mesPassado).toMatchObject({ start: "2026-11-01", end: "2026-11-30" });
    estado.resposta = snap(mesPassado, "ok", 7);
    const d = await obterSnapshot("c-teste", "last_month", VIRADA) as unknown as { period: Periodo };
    expect(estado.construidos).toEqual(["last_month"]);
    expect(d.period.start).toBe("2026-11-01");
    expect(d.period.end).toBe("2026-11-30");
  });

  it("Meta fora do ar na virada: mostra 'indisponível', nunca novembro como reserva de \"Este mês\"", async () => {
    estado.resposta = snap(calcPeriod("this_month", VIRADA), "indisponivel");
    const d = await obterSnapshot("c-teste", "this_month", VIRADA) as unknown as { ads_status: string; period: Periodo; stale_since?: string };
    expect(d.ads_status).toBe("indisponivel");
    expect(d.period.start).toBe("2026-12-01");
    expect(d.stale_since).toBeUndefined();
  });

  it("guardado do período certo e fresco continua sendo entregue sem ir à Meta", async () => {
    const agora = new Date("2026-11-30T15:00:00Z"); // 30/11 12h em SP: "Este mês" = 01 a 29/11
    expect(calcPeriod("this_month", agora)).toMatchObject({ start: NOVEMBRO.start, end: NOVEMBRO.end });
    const d = await obterSnapshot("c-teste", "this_month", agora) as unknown as { kpis: { spend: { value: number } } };
    expect(estado.construidos).toEqual([]);
    expect(d.kpis.spend.value).toBe(111);
  });
});

describe("snapshotDoPeriodo", () => {
  it("vale só com a mesma janela (início E fim) que o período tem agora", () => {
    const agora = new Date("2026-11-30T15:00:00Z");
    expect(snapshotDoPeriodo(snap(NOVEMBRO), "this_month", agora)).toBe(true);
    // Mesmo início, fim de ontem (gerado no dia anterior): a janela já andou.
    expect(snapshotDoPeriodo(snap({ ...NOVEMBRO, end: "2026-11-28" }), "this_month", agora)).toBe(false);
    expect(snapshotDoPeriodo(snap(NOVEMBRO), "this_month", VIRADA)).toBe(false);
    expect(snapshotDoPeriodo(null, "this_month", agora)).toBe(false);
    expect(snapshotDoPeriodo({} as never, "this_month", agora)).toBe(false);
  });
});
