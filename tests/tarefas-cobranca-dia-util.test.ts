// @vitest-environment node
// Cobrança de tarefas só em DIA ÚTIL, no fuso de São Paulo (01/12/2026, auditoria B13). Dados INVENTADOS.
//
// O QUE ACONTECIA: o crontab chama a cobrança todo dia (`0 12 * * *` e `0 13 * * *`) e a rota não olhava o dia da
// semana: sábado e domingo o grupo da equipe recebia os PDFs de cobrança.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const estado = vi.hoisted(() => ({ marcadas: [] as string[], fechouSetup: 0, feriados: [] as { date: string }[] }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseAdmin: {
    from: (tabela: string) => {
      const q: Record<string, unknown> = {};
      let ids: string[] | null = null;
      let cobradasHoje = false;
      for (const m of ["select", "neq", "not", "eq", "order", "update", "delete", "insert"]) q[m] = () => q;
      q.gte = () => { cobradasHoje = true; return q; };
      q.in = (_c: string, v: string[]) => { ids = v; return q; };
      q.then = (ok: (v: unknown) => unknown) => {
        if (tabela === "tasks" && ids) { estado.marcadas.push(...ids); return Promise.resolve({ data: null, error: null }).then(ok); }
        // Registro de envios e "tarefas já cobradas hoje": vazios.
        if (tabela !== "tasks" || cobradasHoje) return Promise.resolve({ data: [], error: null }).then(ok);
        return Promise.resolve({
          data: [{ id: "t1", title: "Arte do feed", assigned_to: "Dora Teste", client_id: null, client_name: "Cliente Exemplo", due_date: "2026-11-20", priority: "high", status: "pending", last_reminded_at: null }],
          error: null,
        }).then(ok);
      };
      return q;
    },
  },
}));
vi.mock("@/lib/api/cron-guard", () => ({ requireCron: () => null }));
vi.mock("@/lib/holidays/brasil-api", () => ({ getHolidays: async () => estado.feriados }));
vi.mock("@/lib/cs/setup-fechar-server", () => ({ fecharSetupResolvido: async () => { estado.fechouSetup++; return { fechadas: [] }; } }));
vi.mock("@/lib/cs/dono-tarefa", () => ({
  resolverDonos: async (ts: { id: string; assigned_to: string | null }[]) => new Map(ts.map((t) => [t.id, t.assigned_to])),
}));
vi.mock("@/lib/reports/tarefasPdf", () => ({
  tarefasPdfHtml: () => "<html/>", tarefasPessoaPdfHtml: () => "<html/>",
  legendaPessoa: (b: { pessoa: string }) => `Tarefas de ${b.pessoa}`,
}));
vi.mock("@/lib/cs/mencao", () => ({ mencionar: async () => ({ trecho: "", jids: [], notifica: false }) }));
vi.mock("@/lib/traffic/renderPdf", () => ({ htmlToPdf: async () => ({ ok: true, buffer: Buffer.from("pdf") }) }));
vi.mock("@/lib/cs/roteiro-pdf", () => ({ loadLoneLogo: async () => "" }));
const envios = vi.hoisted(() => ({ pdfs: 0, textos: 0 }));
vi.mock("@/lib/cs/notify", () => ({
  csSendGroupDocument: async () => { envios.pdfs++; return { ok: true }; },
  csSendGroupText: async () => { envios.textos++; return { ok: true }; },
}));

const rota = await import("@/app/api/system/task-reminders/route");
const chamar = async (iso: string, query = "") => {
  vi.setSystemTime(new Date(iso));
  return (await rota.POST(new NextRequest(`http://x/api/system/task-reminders${query}`, { method: "POST" }))).json();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void) => { fn(); return 0; }) as unknown as typeof setTimeout);
  estado.marcadas.length = 0;
  estado.fechouSetup = 0;
  estado.feriados = [];
  envios.pdfs = 0;
  envios.textos = 0;
  process.env.CS_TEAM_GROUP_JID = "equipe@g.us";
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("task-reminders › só em dia útil (B13)", () => {
  it("o erro original: sábado 9h (12h UTC) mandava a cobrança. Agora não manda, não marca e não fecha setup", async () => {
    const r = await chamar("2026-11-28T12:00:00Z"); // sábado
    expect(r).toMatchObject({ ok: true, skip: "fora de dia útil", dia: "2026-11-28" });
    expect(envios.pdfs + envios.textos).toBe(0);
    expect(estado.marcadas).toEqual([]);
    expect(estado.fechouSetup).toBe(0);
  });

  it("domingo 10h (13h UTC) também não", async () => {
    const r = await chamar("2026-11-29T13:00:00Z");
    expect(r.skip).toBe("fora de dia útil");
    expect(envios.pdfs + envios.textos).toBe(0);
  });

  it("o dia é o de São Paulo: domingo 23h30 em SP já é segunda 02h30 em UTC — e continua sendo domingo", async () => {
    const r = await chamar("2026-11-30T02:30:00Z");
    expect(r).toMatchObject({ skip: "fora de dia útil", dia: "2026-11-29" });
  });

  it("feriado nacional em dia de semana: não cobra", async () => {
    estado.feriados = [{ date: "2026-12-25" }];
    const r = await chamar("2026-12-25T12:00:00Z"); // sexta, Natal
    expect(r.skip).toBe("fora de dia útil");
    expect(envios.pdfs + envios.textos).toBe(0);
  });

  it("segunda 9h: cobra normalmente", async () => {
    const r = await chamar("2026-11-30T12:00:00Z");
    expect(r.ok).toBe(true);
    expect(envios.pdfs).toBe(1);
    expect(estado.marcadas).toEqual(["t1"]);
  });

  it("no fim de semana o ensaio (?preview) continua respondendo, sem enviar", async () => {
    const r = await chamar("2026-11-28T12:00:00Z", "?preview=1");
    expect(r.skip).toBeUndefined();
    expect(r.cobrar).toBe(1);
    expect(envios.pdfs + envios.textos).toBe(0);
  });
});
