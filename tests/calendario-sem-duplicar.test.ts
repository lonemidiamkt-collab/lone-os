// @vitest-environment node
// Onda 2 (2.4): "Criar no board" de novo não duplica o mês; o que falha é nomeado; geração parada vira erro.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Linha = Record<string, unknown>;
const b = vi.hoisted(() => ({ db: {} as Record<string, Linha[]>, seq: 0, falhar: new Set<string>(), erroLer: null as string | null, erroPlano: false }));
class Consulta {
  private filtros: ((r: Linha) => boolean)[] = []; private op = "select"; private dados: Linha = {};
  constructor(private t: string) { b.db[t] ??= []; }
  select() { return this; }
  eq(c: string, v: unknown) { this.filtros.push((r) => r[c] === v); return this; }
  is(c: string, v: unknown) { this.filtros.push((r) => (r[c] ?? null) === v); return this; }
  in(c: string, vs: unknown[]) { this.filtros.push((r) => vs.includes(r[c])); return this; }
  insert(d: Linha) { this.op = "insert"; this.dados = d; return this; }
  upsert(d: Linha) { this.op = "upsert"; this.dados = d; return this; }
  update(d: Linha) { this.op = "update"; this.dados = d; return this; }
  maybeSingle() { return this.exec().then((r) => ({ ...r, data: r.data?.[0] ?? null })); }
  then<T>(ok: (r: { data: Linha[] | null; error: { message: string } | null }) => T) { return this.exec().then(ok); }
  private async exec(): Promise<{ data: Linha[] | null; error: { message: string } | null }> {
    await new Promise((r) => setTimeout(r, 1));
    const t = b.db[this.t];
    if (this.op === "upsert") return { data: null, error: b.erroPlano ? { message: "sem permissão" } : null };
    if (this.op === "insert") {
      if (this.t === "content_cards" && b.falhar.has(this.dados.due_date as string)) return { data: null, error: { message: "valor inválido" } };
      const nova = { id: `${this.t}-${++b.seq}`, archived_at: null, ...this.dados };
      t.push(nova); return { data: [nova], error: null };
    }
    const alvo = t.filter((r) => this.filtros.every((f) => f(r)));
    if (this.op === "update") { alvo.forEach((r) => Object.assign(r, this.dados)); return { data: alvo, error: null }; }
    if (this.t === "content_cards" && b.erroLer) return { data: null, error: { message: b.erroLer } };
    return { data: alvo.map((r) => structuredClone(r)), error: null };
  }
}
vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: { from: (t: string) => new Consulta(t) } }));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ id: "u", email: "s@x.co", papel: "social" }) }));
vi.mock("@/lib/cs/motor", () => ({ pecaParaTexto: () => "texto da peça", planejarPeriodo: vi.fn(), executarPlano: vi.fn(), datasDoPeriodo: () => ({ periodo: "p", datas: [] }) }));
const { GET, POST } = await import("@/app/api/cs/calendario/route");

const dec = (data: string, tema = `tema ${data}`) => ({ clienteId: "k", data, formato: "post", pilar: "autoridade", objetivo: "x", posicaoFunil: "topo", tema, angulo: "a", dorAlvo: "d", porQueAgora: "p" });
const DIAS = ["2026-12-07", "2026-12-11", "2026-12-14"];
const criar = async (decisoes = DIAS.map((d) => dec(d)), jobId: string | null = "job1", extra: object = {}) => {
  const r = await POST(new NextRequest("http://x/api", { method: "POST", body: JSON.stringify({ clientId: "k", criar: true, jobId, periodo: "dezembro", objetivo: { objetivoPrincipal: "o", narrativa: "n", mixPilares: {} }, decisoes, pecas: [], ...extra }) }));
  return { status: r.status, corpo: await r.json() };
};
const ler = async () => { const r = await GET(new NextRequest("http://x/api?jobId=job1")); return { status: r.status, corpo: await r.json() }; };
const cards = () => b.db.content_cards.filter((c) => !c.archived_at);
beforeEach(() => {
  b.seq = 0; b.falhar.clear(); b.erroLer = null; b.erroPlano = false;
  b.db = { clients: [{ id: "k", name: "Padaria" }], content_cards: [], content_calendar_jobs: [{ id: "job1", client_id: "k", status: "done", result: { cliente: "Padaria", plano: {} }, created_at: new Date().toISOString() }] };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("criar no board", () => {
  it("dois POST = mesmo total", async () => {
    expect((await criar()).corpo.criados).toHaveLength(3);
    const dois = await criar();
    expect(dois.corpo).toMatchObject({ criados: [], falharam: [] });
    expect(dois.corpo.jaExistiam).toHaveLength(3);
    expect(cards()).toHaveLength(3);
  });
  it("dois POST ao mesmo tempo também", async () => {
    await Promise.all([criar(), criar()]);
    expect(cards()).toHaveLength(3);
  });
  it("1 de 3 falha: é nomeado com o motivo, e tentar de novo cria só ele", async () => {
    b.falhar.add(DIAS[1]);
    const r = await criar();
    expect(r.status).toBe(200);
    expect(r.corpo.criados).toHaveLength(2);
    expect(r.corpo.falharam).toEqual([{ data: DIAS[1], titulo: `tema ${DIAS[1]}`, motivo: "valor inválido" }]);
    b.falhar.clear();
    expect((await criar([dec(DIAS[1])])).corpo.criados).toHaveLength(1);
    expect(cards()).toHaveLength(3);
  });
  it("card movido de dia pelo time continua sendo o do plano", async () => {
    await criar();
    b.db.content_cards[0].due_date = "2026-12-08";
    expect((await criar()).corpo.jaExistiam).toHaveLength(3);
    expect(cards()).toHaveLength(3);
  });
  it("plano NOVO na mesma data (outro título): não diz que criou, não anota o card velho, e cria se a pessoa pedir", async () => {
    await criar();
    b.db.content_calendar_jobs.push({ id: "job2", client_id: "k", status: "done", result: {} });
    const novo = [dec(DIAS[0], "assunto novo")];
    const r = await criar(novo, "job2");
    expect(r).toMatchObject({ status: 200, corpo: { criados: [], jaExistiam: [], ocupadas: [{ data: DIAS[0], titulo: "assunto novo", tituloAtual: `tema ${DIAS[0]}` }] } });
    expect(b.db.content_calendar_jobs[1].result).toEqual({ cardsPorData: {} });
    expect(cards()).toHaveLength(3);
    expect((await criar(novo, "job2", { mesmoOcupado: true })).corpo.criados).toHaveLength(1);
    expect((await criar(novo, "job2", { mesmoOcupado: true })).corpo.jaExistiam).toHaveLength(1);
    expect(cards()).toHaveLength(4);
  });
  it("plano do mesmo conteúdo em outro job (a anotação se perdeu) não duplica; card solto do dia não conta", async () => {
    b.db.content_cards.push({ id: "solto", client_id: "k", due_date: DIAS[0], pilar: null, archived_at: null });
    await criar();
    expect(cards()).toHaveLength(4);
    expect((await criar(undefined, null)).corpo.jaExistiam).toHaveLength(3);
    expect(cards()).toHaveLength(4);
  });
  it("arquivado não conta: pode criar outro", async () => {
    await criar();
    b.db.content_cards[0].archived_at = "x";
    expect((await criar()).corpo.criados).toHaveLength(1);
  });
  it("duas peças no mesmo dia são dois cards, uma vez só", async () => {
    const duas = [dec(DIAS[0], "manhã"), dec(DIAS[0], "tarde")];
    expect((await criar(duas)).corpo.criados).toHaveLength(2);
    expect((await criar(duas)).corpo.criados).toHaveLength(0);
  });
  it("sem conseguir conferir o que existe, não cria nada; nada criado = 500", async () => {
    b.erroLer = "timeout";
    const r = await criar();
    expect(r.status).toBe(500);
    expect(r.corpo.error).toMatch(/Nada foi criado/);
    b.erroLer = null;
    DIAS.forEach((d) => b.falhar.add(d));
    expect((await criar()).status).toBe(500);
    expect(cards()).toHaveLength(0);
  });
  it("objetivo do período que não gravou sai como aviso", async () => {
    b.erroPlano = true;
    expect((await criar()).corpo.aviso).toMatch(/objetivo do período não foi guardado/);
  });
});

describe("acompanhar a geração", () => {
  it("parada há mais de 10 min vira erro; recente segue em andamento", async () => {
    const job = b.db.content_calendar_jobs[0];
    Object.assign(job, { status: "running", created_at: new Date(Date.now() - 11 * 60_000).toISOString() });
    expect((await ler()).corpo).toMatchObject({ status: "error", error: expect.stringMatching(/parou no meio/) });
    job.created_at = new Date().toISOString();
    expect((await ler()).corpo.status).toBe("running");
  });
  it("plano cujos cards foram arquivados volta como não criado", async () => {
    await criar();
    b.db.content_cards.forEach((c) => { c.archived_at = "x"; });
    expect((await ler()).corpo.result.cardsPorData).toEqual({});
  });
});
