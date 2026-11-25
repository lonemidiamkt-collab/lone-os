// PATCH /api/team com nome novo: passa pela renomeação; se ela recusa, NADA é gravado.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const b = vi.hoisted(() => ({ renomear: vi.fn(), gravou: [] as Record<string, unknown>[], erroGravar: null as null | { message: string } }));
vi.mock("@/lib/equipe/renomear-server", async (orig) => ({ ...(await orig<object>()), renomearPessoa: b.renomear }));
vi.mock("@/lib/supabase/server", () => {
  const membro = { id: "u1", name: "Bruno", email: "b@x.co", role: "designer", is_active: true, deleted_at: null };
  const q = () => {
    let patch: Record<string, unknown> | null = null;
    const r = async () => (patch && b.erroGravar ? { data: null, error: b.erroGravar } : { data: { ...membro, ...(patch ?? {}) }, error: null });
    const c: Record<string, unknown> = { update: (p: Record<string, unknown>) => { patch = p; b.gravou.push(p); return c; }, single: r, maybeSingle: r };
    for (const k of ["select", "eq", "neq", "is", "not", "ilike", "limit", "order"]) c[k] = () => c;
    c.then = (ok: (v: unknown) => unknown) => ok({ data: [membro], error: null });
    return c;
  };
  return { supabaseAdmin: { from: q, auth: { admin: { listUsers: async () => ({ data: { users: [] }, error: null }) } } } };
});
vi.mock("@/lib/api/require-role", () => ({ GESTAO: [], requireRole: async () => ({ user: { email: "g@x.co", isAdmin: true }, papel: "admin" }) }));
vi.mock("@/lib/supabase/auth-server", () => ({ _limparCacheEquipe: () => {} }));
const { PATCH } = await import("@/app/api/team/route");
const patch = (c: object) => PATCH(new NextRequest("http://x/api/team", { method: "PATCH", body: JSON.stringify({ id: "u1", ...c }) }));
const feito = { clientes: 2, pedidos: 0, cards: 0, tarefas: 1, demandas: 0 };
beforeEach(() => { b.renomear.mockReset(); b.gravou = []; b.erroGravar = null; });

describe("renomear pela tela de Equipe", () => {
  it("renomeou: devolve a frase e não grava o nome por fora da função", async () => {
    b.renomear.mockResolvedValue({ ok: true, mudou: feito });
    const r = await patch({ name: "Bruno Reis" });
    expect(r.status).toBe(200);
    expect((await r.json()).renomeados).toBe("2 carteiras de cliente, 1 tarefa");
    expect(b.gravou).toEqual([]);
  });
  it("recusou: 409 e nada gravado, nem a função nova que veio junto", async () => {
    b.renomear.mockResolvedValue({ ok: false, status: 409, erro: "Nada mudou." });
    const r = await patch({ name: "Bruno Reis", role: "social" });
    expect(r.status).toBe(409);
    expect(b.gravou).toEqual([]);
  });
  it("mesmo nome: nem tenta renomear", async () => {
    await patch({ name: "Bruno", role: "social" });
    expect(b.renomear).not.toHaveBeenCalled();
    expect(b.gravou[0]).toMatchObject({ role: "social" });
  });
  it("nome mudou e o resto falhou: diz as duas coisas", async () => {
    b.renomear.mockResolvedValue({ ok: true, mudou: feito });
    b.erroGravar = { message: "caiu" };
    const r = await patch({ name: "Bruno Reis", role: "social" });
    expect((await r.json()).error).toMatch(/O nome mudou.*não foi salvo: caiu/);
  });
});
