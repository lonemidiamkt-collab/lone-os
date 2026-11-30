// Renomear em Equipe leva o trabalho junto, ou não renomeia (Onda 1.2).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const b = vi.hoisted(() => ({ rpc: vi.fn(), linhas: [] as Record<string, string>[], erroContagem: null as null | { message: string } }));
vi.mock("@/lib/supabase/server", () => {
  const q: Record<string, unknown> = {};
  for (const k of ["select", "eq", "neq", "is", "order", "range"]) q[k] = () => q;
  q.then = (ok: (v: unknown) => unknown) => ok({ data: b.linhas, count: b.linhas.length, error: b.erroContagem });
  return { supabaseAdmin: { rpc: b.rpc, from: () => q } };
});
const { fraseDaRenomeacao, renomearPessoa } = await import("@/lib/equipe/renomear-server");
const pedido = { id: "u1", de: "Bruno", para: "Bruno Reis", iniciais: "BR", por: "g@x.co" };
beforeEach(() => { b.rpc.mockReset(); b.linhas = []; b.erroContagem = null; });

describe("renomear", () => {
  it("com a função: muda tudo e diz quantos", async () => {
    b.rpc.mockResolvedValue({ data: { clientes: 2, pedidos: 1, cards: 0, tarefas: 3, demandas: 0 }, error: null });
    const r = await renomearPessoa(pedido);
    expect(b.rpc).toHaveBeenCalledWith("renomear_pessoa_equipe", { p_id: "u1", p_nome: "Bruno Reis", p_iniciais: "BR", p_por: "g@x.co" });
    expect(r.ok && r.mudou && fraseDaRenomeacao(r.mudou)).toBe("2 carteiras de cliente, 1 pedido de arte, 3 tarefas");
  });
  it("sem a função e com trabalho no nome antigo: recusa, nada muda", async () => {
    b.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "x" } });
    // outra grafia do mesmo nome também conta; outra pessoa não
    b.linhas = [{ assigned_designer: "BRÚNO " }, { assigned_designer: "Bruna" }];
    const r = await renomearPessoa(pedido);
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(!r.ok && r.erro).toMatch(/2 registros.*Nada mudou/);
  });
  it("sem a função e sem nada no nome: segue; contagem que falha não vira 'sem nada'", async () => {
    b.rpc.mockResolvedValue({ data: null, error: { code: "42883", message: "x" } });
    expect(await renomearPessoa(pedido)).toEqual({ ok: true, mudou: null });
    b.erroContagem = { message: "timeout" };
    expect(await renomearPessoa(pedido)).toMatchObject({ ok: false, status: 503 });
  });
  it("homônimo e erro do banco viram frase", async () => {
    b.rpc.mockResolvedValue({ data: null, error: { code: "P0003", message: "x" } });
    expect(await renomearPessoa(pedido)).toMatchObject({ ok: false, status: 409 });
    b.rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "timeout" } });
    expect(await renomearPessoa(pedido)).toMatchObject({ ok: false, status: 500 });
  });
});

describe("a migração", () => {
  const sql = readFileSync("supabase/migrations/20261125120000_renomear_pessoa_equipe.sql", "utf8");
  it("não toca histórico e só o servidor executa", () => {
    expect(sql).toMatch(/update design_requests[\s\S]*?status::text <> 'done'/);
    expect(sql).toMatch(/update content_cards[\s\S]*?archived_at is null and status::text <> 'published'/);
    expect(sql).toMatch(/update tasks[\s\S]*?status::text <> 'done'/);
    expect(sql).toMatch(/revoke all on function .* from public, anon, authenticated/);
    expect(sql).toMatch(/set search_path = public/);
  });
});
