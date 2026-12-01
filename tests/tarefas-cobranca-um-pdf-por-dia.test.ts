// @vitest-environment node
// Cobrança de tarefas: no máximo UM PDF por pessoa por dia (01/12/2026, auditoria B14). Dados INVENTADOS.
//
// O QUE ACONTECIA: a rodada das 9h cobrava atrasadas e as que vencem hoje; a das 10h cobrava as de véspera. O dedup
// era por tarefa (`last_reminded_at`), então quem tinha uma atrasada E uma de véspera recebia um PDF às 9h e outro
// às 10h. Uma rodada repetida (cron chamado duas vezes, chamada manual) também mandava de novo o que tivesse
// escapado da marca.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

type Linha = Record<string, unknown>;
const banco = vi.hoisted(() => ({
  tasks: [] as Record<string, unknown>[],
  envios: [] as Record<string, unknown>[],
  /** Simula a migration ainda não aplicada: a tabela de envios responde erro. */
  semTabela: false,
}));

// Banco em memória com o pedaço do PostgREST que a rota usa.
vi.mock("@/lib/supabase/server", () => {
  const ERRO_SEM_TABELA = { message: "Could not find the table 'public.tarefas_cobranca_envios'", code: "PGRST205" };
  return {
    supabaseAdmin: {
      from: (tabela: string) => {
        let acao: "select" | "update" | "insert" | "delete" = "select";
        let valores: Linha = {};
        const filtros: ((l: Linha) => boolean)[] = [];
        const q: Record<string, unknown> = {};
        q.select = () => q;
        q.order = () => q;
        q.eq = (c: string, v: unknown) => { filtros.push((l) => l[c] === v); return q; };
        q.neq = (c: string, v: unknown) => { filtros.push((l) => l[c] !== v); return q; };
        q.not = (c: string) => { filtros.push((l) => l[c] != null); return q; };
        q.gte = (c: string, v: string) => { filtros.push((l) => typeof l[c] === "string" && (l[c] as string) >= v); return q; };
        q.in = (c: string, v: unknown[]) => { filtros.push((l) => v.includes(l[c])); return q; };
        q.update = (v: Linha) => { acao = "update"; valores = v; return q; };
        q.delete = () => { acao = "delete"; return q; };
        q.insert = (v: Linha) => { acao = "insert"; valores = v; return q; };
        q.then = (ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) => {
          const exec = () => {
            if (tabela === "tarefas_cobranca_envios") {
              if (banco.semTabela) return { data: null, error: ERRO_SEM_TABELA };
              if (acao === "insert") {
                if (banco.envios.some((l) => l.dia === valores.dia && l.pessoa === valores.pessoa)) {
                  return { data: null, error: { message: "duplicate key value violates unique constraint", code: "23505" } };
                }
                banco.envios.push({ ...valores });
                return { data: null, error: null };
              }
              const alvo = banco.envios.filter((l) => filtros.every((f) => f(l)));
              if (acao === "update") { alvo.forEach((l) => Object.assign(l, valores)); return { data: null, error: null }; }
              if (acao === "delete") { banco.envios = banco.envios.filter((l) => !alvo.includes(l)); return { data: null, error: null }; }
              return { data: alvo, error: null };
            }
            if (tabela === "tasks") {
              const alvo = banco.tasks.filter((l) => filtros.every((f) => f(l)));
              if (acao === "update") { alvo.forEach((l) => Object.assign(l, valores)); return { data: null, error: null }; }
              return { data: alvo.map((l) => ({ ...l })), error: null };
            }
            return { data: [], error: null };
          };
          return Promise.resolve(exec()).then(ok, falha);
        };
        return q;
      },
    },
  };
});
vi.mock("@/lib/api/cron-guard", () => ({ requireCron: () => null }));
vi.mock("@/lib/holidays/brasil-api", () => ({ getHolidays: async () => [] }));
vi.mock("@/lib/cs/setup-fechar-server", () => ({ fecharSetupResolvido: async () => ({ fechadas: [] }) }));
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

/** Cada PDF que saiu para o grupo: o nome do arquivo começa pelo primeiro nome da pessoa. */
const pdfs: string[] = [];
const recusam = new Set<string>();
vi.mock("@/lib/cs/notify", () => ({
  csSendGroupDocument: async (_d: string, _b: string, arquivo: string) => {
    if ([...recusam].some((p) => arquivo.startsWith(p))) return { ok: false, error: "Evolution recusou" };
    pdfs.push(arquivo);
    return { ok: true };
  },
  csSendGroupText: async (_d: string, texto: string) =>
    [...recusam].some((p) => texto.includes(p)) ? { ok: false, error: "Evolution recusou" } : { ok: true },
}));

const rota = await import("@/app/api/system/task-reminders/route");
const rodada = async (iso: string, query = "") => {
  vi.setSystemTime(new Date(iso));
  return (await rota.POST(new NextRequest(`http://x/api/system/task-reminders${query}`, { method: "POST" }))).json();
};
const pdfsDe = (pessoa: string) => pdfs.filter((a) => a.startsWith(pessoa)).length;

// Terça, 01/12/2026 (dia útil): 9h e 10h em SP = 12h e 13h UTC.
const AS_9H = "2026-12-01T12:00:00Z";
const AS_10H = "2026-12-01T13:00:00Z";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void) => { fn(); return 0; }) as unknown as typeof setTimeout);
  pdfs.length = 0;
  recusam.clear();
  banco.envios = [];
  banco.semTabela = false;
  process.env.CS_TEAM_GROUP_JID = "equipe@g.us";
  const t = (id: string, assigned_to: string, due_date: string) =>
    ({ id, title: `Tarefa ${id}`, assigned_to, client_id: null, client_name: "Cliente Exemplo", due_date, priority: "medium", status: "pending", last_reminded_at: null });
  banco.tasks = [
    t("a1", "Bianca Teste", "2026-11-27"), // atrasada
    t("a2", "Bianca Teste", "2026-12-02"), // véspera (vence amanhã)
    t("b1", "Caio Teste", "2026-12-01"), // vence hoje
  ];
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("task-reminders › um PDF por pessoa por dia (B14)", () => {
  it("o erro original: atrasada às 9h + véspera às 10h = dois PDFs. Agora um só, às 9h, com as duas tarefas", async () => {
    const r9 = await rodada(AS_9H);
    expect(r9.ok).toBe(true);
    await rodada(AS_10H);
    expect(pdfsDe("Bianca")).toBe(1);
    expect(pdfsDe("Caio")).toBe(1);
    // A véspera entrou já às 9h, no mesmo PDF da atrasada.
    expect(banco.tasks.find((t) => t.id === "a2")?.last_reminded_at).toBe("2026-12-01T12:00:00.000Z");
  });

  it("tarefa nova entre 9h e 10h não gera o segundo PDF do dia: fica para amanhã", async () => {
    await rodada(AS_9H);
    banco.tasks.push({ id: "a3", title: "Tarefa a3", assigned_to: "Bianca Teste", client_id: null, client_name: null, due_date: "2026-11-30", priority: "high", status: "pending", last_reminded_at: null });
    const r10 = await rodada(AS_10H);
    expect(pdfsDe("Bianca")).toBe(1);
    expect(r10.ja_cobrados_hoje).toContain("Bianca Teste");
    expect(banco.tasks.find((t) => t.id === "a3")?.last_reminded_at).toBeNull();
  });

  it("rodada repetida (cron chamado duas vezes às 9h) não manda de novo", async () => {
    await rodada(AS_9H);
    // Mesmo se a marca das tarefas se perdesse, o registro por pessoa segura.
    banco.tasks.forEach((t) => { t.last_reminded_at = null; });
    await rodada(AS_9H);
    expect(pdfsDe("Bianca")).toBe(1);
    expect(pdfsDe("Caio")).toBe(1);
    expect(banco.envios.map((l) => l.pessoa).sort()).toEqual(["bianca teste", "caio teste"]);
  });

  it("quem não recebeu às 9h recebe às 10h (a reserva que falhou é desfeita)", async () => {
    recusam.add("Caio");
    const r9 = await rodada(AS_9H);
    expect(r9.ok).toBe(false);
    expect(banco.envios.map((l) => l.pessoa)).toEqual(["bianca teste"]);

    recusam.clear();
    await rodada(AS_10H);
    expect(pdfsDe("Caio")).toBe(1);
    expect(pdfsDe("Bianca")).toBe(1);
  });

  it("sem a tabela (migration ainda não aplicada): a marca das tarefas de hoje segura o segundo PDF", async () => {
    banco.semTabela = true;
    await rodada(AS_9H);
    banco.tasks.push({ id: "a3", title: "Tarefa a3", assigned_to: "Bianca Teste", client_id: null, client_name: null, due_date: "2026-11-30", priority: "high", status: "pending", last_reminded_at: null });
    const r10 = await rodada(AS_10H);
    expect(pdfsDe("Bianca")).toBe(1);
    expect(r10.avisos_registro.join(" ")).toMatch(/indisponível/);
  });

  it("no dia seguinte a pessoa volta a ser cobrada", async () => {
    await rodada(AS_9H);
    await rodada("2026-12-02T12:00:00Z");
    expect(pdfsDe("Bianca")).toBe(2);
  });
});
