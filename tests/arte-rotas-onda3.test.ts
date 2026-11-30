// @vitest-environment node
// Onda 3 (3.3/3.4): as rotas da arte. Leitura que falha nunca vira gravação; e-mail nunca vira responsável; assumir é de um só.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Linha = Record<string, unknown>;
const b = vi.hoisted(() => ({ papel: "designer", db: {} as Record<string, Linha[]>, falha: new Set<string>(), noMeio: null as null | (() => void), escritas: [] as string[] }));
vi.mock("@/lib/api/require-role", () => ({
  GESTAO: ["admin", "manager"],
  requireRole: async () => ({ user: { email: "zoe@exemplo.com" }, papel: b.papel }), papelDoUsuario: async () => b.papel,
}));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ email: "zoe@exemplo.com" }) }));
vi.mock("@/lib/design/atribuir-server", () => ({ designerDaDemanda: async () => null }));
vi.mock("@/lib/cs/briefing-design-card", () => ({ briefingDesignDoCard: async () => null }));
vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: { rpc: async () => { b.escritas.push("rpc"); return { data: null, error: { message: "x" } }; }, from: (t: string) => {
  let op = "select", dados: Linha = {}; const f: ((r: Linha) => boolean)[] = [];
  const exec = () => {
    if (op === "select" && b.falha.has(t)) return { data: null, error: { message: `${t} fora do ar` } };
    if (op !== "select" && t !== "ops_log") { b.escritas.push(`${op}:${t}`); const g = b.noMeio; b.noMeio = null; g?.(); }
    const alvo = (b.db[t] ??= []).filter((r) => f.every((x) => x(r)));
    if (op === "update") alvo.forEach((r) => Object.assign(r, dados));
    return { data: alvo.map((r) => ({ ...r })), error: null };
  };
  const c: Record<string, unknown> = {};
  for (const m of ["select", "order", "limit", "not", "or", "in"]) c[m] = () => c;
  c.update = (d: Linha) => { op = "update"; dados = d; return c; }; c.insert = (d: Linha) => { op = "insert"; dados = d; return c; }; c.delete = () => { op = "delete"; return c; };
  c.eq = (k: string, v: unknown) => { f.push((r) => r[k] === v); return c; }; c.is = (k: string, v: unknown) => { f.push((r) => (r[k] ?? null) === v); return c; };
  c.maybeSingle = async () => { const r = exec(); return { ...r, data: r.data?.[0] ?? null }; };
  c.then = (ok: (v: unknown) => unknown) => Promise.resolve(exec()).then(ok);
  return c;
} } }));

const design = (await import("@/app/api/conteudo/design/route")).POST;
const pedidoUpdate = (await import("@/app/api/design-requests/update/route")).POST;
const cardUpdate = (await import("@/app/api/content-cards/update/route")).POST;
const entregar = (await import("@/app/api/ops/entregar-arte/route")).POST;
const ir = async (rota: (r: NextRequest) => Promise<Response>, corpo: object) => { const r = await rota(new NextRequest("http://x/api", { method: "POST", body: JSON.stringify(corpo) })); return { status: r.status, ...(await r.json()) as { error?: string } }; };
const pedido = () => b.db.design_requests[0];

beforeEach(() => {
  b.papel = "designer"; b.falha.clear(); b.noMeio = null; b.escritas.length = 0;
  b.db = {
    team_members: [{ email: "zoe@exemplo.com", name: "Zoé" }], clients: [{ id: "k", assigned_designer: null }],
    content_cards: [{ id: "c", status: "in_production", client_id: "k", design_request_id: "p", archived_at: null, updated_at: "1" }],
    design_requests: [{ id: "p", content_card_id: "c", client_id: "k", status: "queued", assigned_designer: null }],
  };
});

describe("quem é a pessoa", () => {
  it("equipe fora do ar: não pega e não entrega (o e-mail não vira responsável)", async () => {
    b.falha.add("team_members");
    expect((await ir(design, { cardId: "c", acao: { tipo: "iniciar" } })).status).toBe(500);
    expect((await ir(entregar, { cardId: "c", operationId: "ent-12345678", attachmentIds: ["a"] })).status).toBe(500);
    expect(b.escritas).toEqual([]);
  });
  it("fora da equipe: recusa dizendo por quê", async () => {
    b.db.team_members = [];
    expect(await ir(design, { cardId: "c", acao: { tipo: "iniciar" } })).toMatchObject({ status: 403, error: expect.stringMatching(/Não achei seu nome/) });
    expect(pedido().assigned_designer).toBeNull();
  });
  it("na equipe: pega e fica com o nome", async () => {
    expect((await ir(design, { cardId: "c", acao: { tipo: "iniciar" } })).status).toBe(200);
    expect(pedido()).toMatchObject({ status: "in_progress", assigned_designer: "Zoé" });
  });
});

describe("não li não é 'não existe'", () => {
  it("arrastar o card com o pedido ilegível: 500 e nada gravado", async () => {
    b.papel = "social"; b.falha.add("design_requests");
    expect(await ir(cardUpdate, { id: "c", status: "scheduled" })).toMatchObject({ status: 500, error: expect.stringMatching(/Nada mudou/) });
    expect(b.db.content_cards[0].status).toBe("in_production");
    expect(b.escritas).toEqual([]);
  });
  it("card apagado: 404", async () => {
    b.papel = "social"; b.db.content_cards = [];
    expect((await ir(cardUpdate, { id: "c", status: "scheduled" })).status).toBe(404);
  });
  it("cancelar com o pedido ilegível não diz que não há pedido", async () => {
    b.papel = "social"; b.falha.add("design_requests");
    expect(await ir(design, { cardId: "c", acao: { tipo: "cancelar_pedido" } })).toMatchObject({ status: 500 });
  });
});

describe("assumir é de um só", () => {
  const assumir = () => ir(pedidoUpdate, { id: "p", assignedDesigner: "Zoé" });
  it("outra pessoa assumiu no meio: 409 com o nome, e continua com ela", async () => {
    b.noMeio = () => { pedido().assigned_designer = "Ana"; };
    expect(await assumir()).toMatchObject({ status: 409, error: expect.stringMatching(/Ana/) });
    expect(pedido().assigned_designer).toBe("Ana");
  });
  it("clique duplo da mesma pessoa não é erro; pedido cancelado no meio é", async () => {
    b.noMeio = () => { pedido().assigned_designer = "Zoé"; };
    expect((await assumir()).status).toBe(200);
    pedido().assigned_designer = null;
    b.noMeio = () => { b.db.design_requests = []; };
    expect(await assumir()).toMatchObject({ status: 409, error: expect.stringMatching(/cancelada/) });
  });
});
