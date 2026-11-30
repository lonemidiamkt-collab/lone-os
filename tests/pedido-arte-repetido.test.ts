// @vitest-environment node
// Pedir arte sem card: o formulário que tenta de novo não cria outra tarefa (Onda 2, 2.3).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const pedir = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/require-role", () => ({ GESTAO: [], requireRole: async () => ({ user: { id: "u", email: "d@x.co" }, papel: "designer" }) }));
vi.mock("@/lib/conteudo/producao-server", () => ({ executarTransicao: vi.fn(), nomeDoMembro: async () => "Zoé", pedirArteSemCard: pedir }));
vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) } }));
const { POST } = await import("@/app/api/design-requests/create/route");
let serie = 0;
const criar = async (c: object) => { const r = await POST(new NextRequest("http://x/api", { method: "POST", body: JSON.stringify({ clientId: "k", title: "Capa", briefing: "b", priority: "medium", ...c }) })); return { status: r.status, ...(await r.json()) }; };
beforeEach(() => { pedir.mockReset(); pedir.mockImplementation(async () => ({ ok: true, pedidoId: `p${++serie}`, cardId: "c", card: null, designer: null })); });

describe("chave do formulário", () => {
  it("repetir igual (mesmo junto) devolve o mesmo pedido", async () => {
    const [a, b] = await Promise.all([criar({ idempotencyKey: "f1" }), criar({ idempotencyKey: "f1" })]);
    expect(a.id).toBe(b.id);
    expect(await criar({ idempotencyKey: "f1" })).toMatchObject({ id: a.id, motivo: "mesmo_envio" });
    expect(pedir).toHaveBeenCalledTimes(1);
  });
  it("repetir com algo mudado (até a prioridade) avisa que já foi criada; não cria outra nem finge que mudou", async () => {
    await criar({ idempotencyKey: "f2" });
    expect(await criar({ idempotencyKey: "f2", priority: "critical" })).toMatchObject({ status: 409, error: expect.stringMatching(/já tinha sido criada/) });
    expect(pedir).toHaveBeenCalledTimes(1);
  });
  it("a primeira falhou ou explodiu: a nova tentativa cria", async () => {
    pedir.mockResolvedValueOnce({ ok: false, status: 500, erro: "x" }).mockRejectedValueOnce(new Error("rede"));
    expect((await criar({ idempotencyKey: "f3" })).status).toBe(500);
    expect((await criar({ idempotencyKey: "f3" })).status).toBe(500);
    expect((await criar({ idempotencyKey: "f3" })).status).toBe(200);
  });
  it("sem chave não lembra nada", async () => {
    await criar({}); await criar({});
    expect(pedir).toHaveBeenCalledTimes(2);
  });
});
