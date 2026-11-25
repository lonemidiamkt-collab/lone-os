// @vitest-environment node
// Criar card: repetir o envio não duplica, e dois cards de verdade não viram um (Onda 2, 2.3).
import { beforeEach, describe, expect, it, vi } from "vitest";

const b = vi.hoisted(() => ({ cards: [] as Record<string, unknown>[], erroInsert: [] as string[], lento: 0, erroLer: null as null | string, n: 0 }));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ id: "u", email: "s@x.co" }) }));
vi.mock("@/lib/conteudo/producao-server", () => ({ executarTransicao: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseAdmin: { from: (t: string) => {
    let novo: Record<string, unknown> | null = null; const filtros: [string, unknown][] = [];
    const lista = () => (b.erroLer ? { data: null, error: { message: b.erroLer } }
      : { data: b.cards.filter((c) => filtros.every(([k, v]) => (c[k] ?? null) === v)), error: null });
    const c: Record<string, unknown> = {
      select: () => c, order: () => c, gte: () => c,
      eq: (k: string, v: unknown) => { filtros.push([k, v]); return c; }, is: (k: string, v: unknown) => { filtros.push([k, v]); return c; },
      insert: (l: Record<string, unknown>) => { novo = l; return t === "content_cards" ? c : Promise.resolve({ error: null }); },
      limit: async () => lista(),
      maybeSingle: async () => { const r = lista(); return { data: r.data?.[0] ?? null, error: r.error }; },
      single: async () => {
        if (b.lento) await new Promise((ok) => setTimeout(ok, b.lento));
        const erro = b.erroInsert.shift();
        if (erro === "EXPLODE") throw new Error("rede");
        if (erro) return { data: null, error: { message: erro } };
        const linha = { id: `c${++b.n}`, archived_at: null, ...novo }; b.cards.push(linha); return { data: { id: linha.id }, error: null };
      },
    };
    return c;
  } },
}));
const { POST } = await import("@/app/api/content-cards/create/route");
const { chaveDoEnvio } = await import("@/lib/conteudo/chave-envio");
const criar = async (c: object) => { const r = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ clientId: "k", title: "Promoção", format: "Post", ...c }) }) as never); return { status: r.status, ...(await r.json()) }; };
let serie = 0; const chave = () => `t-${++serie}`;
beforeEach(() => { Object.assign(b, { cards: [], erroInsert: [], lento: 0, erroLer: null, n: 0 }); });

describe("sem chave", () => {
  it("mesmo título com data, hora ou formato diferente são cards diferentes (antes: um só, com 'Criado!')", async () => {
    await criar({ dueDate: "2026-12-07", dueTime: "10:00" });
    await criar({ dueDate: "2026-12-09", dueTime: "10:00" });
    await criar({ dueDate: "2026-12-09", dueTime: "18:00" });
    await criar({ dueDate: "2026-12-09", dueTime: "18:00", format: "Story" });
    expect(b.cards).toHaveLength(4);
  });
  it("tudo igual: devolve o existente e diz por quê (hora do banco vem com segundos)", async () => {
    b.cards.push({ id: "v", client_id: "k", title: "Promoção", format: "Post", due_date: "2026-12-07", due_time: "10:00:00", archived_at: null });
    expect(await criar({ dueDate: "2026-12-07", dueTime: "10:00" })).toMatchObject({ id: "v", dedupe: true, motivo: "igual" });
    expect(b.cards).toHaveLength(1);
  });
  it("não conseguiu conferir: erro, não cria às cegas", async () => {
    b.erroLer = "timeout";
    expect(await criar({})).toMatchObject({ status: 500 });
    expect(b.cards).toEqual([]);
  });
});

describe("com a chave do formulário", () => {
  it("dois pedidos JUNTOS = um card", async () => {
    b.lento = 15; const k = chave();
    const [a, c] = await Promise.all([criar({ idempotencyKey: k }), criar({ idempotencyKey: k })]);
    expect(b.cards).toHaveLength(1);
    expect(a.id).toBe(c.id);
  });
  it("a primeira falhou: a nova tentativa cria; a primeira explodiu: não fica presa", async () => {
    for (const falha of ["timeout", "EXPLODE"]) {
      b.cards = []; b.erroInsert = [falha]; const k = chave();
      expect((await criar({ idempotencyKey: k })).status).toBe(500);
      expect((await criar({ idempotencyKey: k })).status).toBe(200);
      expect(b.cards).toHaveLength(1);
    }
  });
  it("o card foi arquivado: a chave antiga não devolve um card que não está no quadro", async () => {
    const k = chave(); const a = await criar({ idempotencyKey: k });
    b.cards[0].archived_at = "2026-11-25";
    const c = await criar({ idempotencyKey: k });
    expect(c.id).not.toBe(a.id);
  });
  it("mudar o conteúdo e reenviar é outro envio; espaço e caixa do título não são", () => {
    const base = { clientId: "k", title: "Oi", dueDate: "2026-12-01", dueTime: "10:00", format: "Post" };
    expect(chaveDoEnvio("f", base)).toBe(chaveDoEnvio("f", { ...base, title: " oi " }));
    expect(chaveDoEnvio("f", base)).not.toBe(chaveDoEnvio("f", { ...base, dueDate: "2026-12-02" }));
    expect(chaveDoEnvio("f", base)).not.toBe(chaveDoEnvio("g", base));
  });
});
