// @vitest-environment node
// Criar card: repetir o envio não duplica, e dois cards de verdade não viram um (Onda 2, 2.3).
import { beforeEach, describe, expect, it, vi } from "vitest";

const b = vi.hoisted(() => ({ cards: [] as Record<string, unknown>[], erroInsert: [] as string[], lento: 0, erroLer: null as null | string, n: 0 }));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ id: "u", email: "s@x.co", papel: "social" }) }));
vi.mock("@/lib/conteudo/producao-server", () => ({ executarTransicao: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseAdmin: { from: (t: string) => {
    let novo: Record<string, unknown> | null = null; let mudar: Record<string, unknown> | null = null; const filtros: [string, unknown][] = [];
    const lista = () => (b.erroLer ? { data: null, error: { message: b.erroLer } }
      : { data: b.cards.filter((c) => filtros.every(([k, v]) => (c[k] ?? null) === v)).map((x) => (mudar ? Object.assign(x, mudar) : x)), error: null });
    const c: Record<string, unknown> = {
      select: () => c, order: () => c, gte: () => c,
      eq: (k: string, v: unknown) => { filtros.push([k, v]); return c; }, is: (k: string, v: unknown) => { filtros.push([k, v]); return c; },
      update: (p: Record<string, unknown>) => { mudar = p; return c; },
      then: (ok: (v: unknown) => unknown) => Promise.resolve(lista()).then(ok),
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
const { chaveDoEnvio, envioDaBarra } = await import("@/lib/conteudo/chave-envio");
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
  it("corrigiu e reenviou: atualiza o card do formulário (antes: a correção sumia calada ou nascia outro card)", async () => {
    const k = chave(); const a = await criar({ idempotencyKey: k, title: "Promoçao", dueDate: "2026-12-07" });
    const c = await criar({ idempotencyKey: k, title: "Promoção de verão", dueDate: "2026-12-09" });
    expect(c).toMatchObject({ id: a.id, motivo: "atualizado" });
    expect(c.card).toMatchObject({ title: "Promoção de verão", dueDate: "2026-12-09" });
    expect(b.cards).toHaveLength(1);
  });
  it("a correção não desfaz o que outra pessoa gravou no card no meio", async () => {
    const k = chave(); await criar({ idempotencyKey: k, briefing: "v1" });
    b.cards[0].caption = "legenda do social";
    await criar({ idempotencyKey: k, briefing: "v2" });
    expect(b.cards[0]).toMatchObject({ briefing: "v2", caption: "legenda do social" });
  });
  it("mesma chave com outro cliente: nunca reescreve o card do primeiro cliente", async () => {
    const k = chave(); await criar({ idempotencyKey: k, title: "Dia das Mães", briefing: "b" });
    expect(await criar({ idempotencyKey: k, clientId: "clinica", title: "Black Friday" })).toMatchObject({ status: 409, error: expect.stringMatching(/Dia das Mães.*Abra-o no quadro/) });
    expect(b.cards).toMatchObject([{ client_id: "k", title: "Dia das Mães", briefing: "b" }]);
  });
  it("outra pessoa mexeu no MESMO campo: recusa e mantém o dela", async () => {
    const k = chave(); await criar({ idempotencyKey: k, briefing: "v1" });
    b.cards[0].briefing = "v1 + AJUSTE DO CLIENTE";
    expect(await criar({ idempotencyKey: k, briefing: "v2" })).toMatchObject({ status: 409 });
    expect(b.cards[0].briefing).toBe("v1 + AJUSTE DO CLIENTE");
  });
  it("hora e data que o banco devolve em outro formato não contam como mexidas", async () => {
    const k = chave(); await criar({ idempotencyKey: k, dueDate: "2026-12-07", dueTime: "10:00" });
    b.cards[0].due_time = "10:00:00";
    expect(await criar({ idempotencyKey: k, dueDate: "2026-12-07", dueTime: "11:00" })).toMatchObject({ motivo: "atualizado" });
  });
  it("pedido de arte explodiu depois do card nascer: reenviar não cria outro e tenta o pedido de novo", async () => {
    const { executarTransicao } = await import("@/lib/conteudo/producao-server");
    vi.mocked(executarTransicao).mockRejectedValueOnce(new Error("rede"));
    const k = chave(); const n = vi.mocked(executarTransicao).mock.calls.length;
    expect((await criar({ idempotencyKey: k, status: "in_production" })).status).toBe(500);
    expect((await criar({ idempotencyKey: k, status: "in_production" })).status).toBe(200);
    expect(b.cards).toHaveLength(1);
    expect(vi.mocked(executarTransicao).mock.calls.length).toBe(n + 2);
  });
  it("corrigiu a etapa, mas outra pessoa já moveu o card: avisa, não volta", async () => {
    const k = chave(); await criar({ idempotencyKey: k, status: "ideas" });
    b.cards[0].status = "scheduled";
    expect(await criar({ idempotencyKey: k, status: "script" })).toMatchObject({ status: 409 });
    expect(b.cards[0].status).toBe("scheduled");
  });
  it("outro formulário (ou servidor reiniciado) com tudo igual: aponta o existente, e a chave não fica com ele", async () => {
    const a = await criar({ idempotencyKey: chave() }); const k = chave();
    expect(await criar({ idempotencyKey: k })).toMatchObject({ id: a.id, motivo: "igual" });
    // Corrigir o segundo formulário cria outro; não reescreve o card alheio.
    const c = await criar({ idempotencyKey: k, title: "Outro" });
    expect(c.id).not.toBe(a.id);
    expect(b.cards.map((x) => x.title)).toEqual(["Promoção", "Outro"]);
  });
  it("duas abas com tudo igual, ao mesmo tempo: um card", async () => {
    b.lento = 15;
    await Promise.all([criar({ idempotencyKey: chave() }), criar({ idempotencyKey: chave() })]);
    expect(b.cards).toHaveLength(1);
  });
  it("lote: duas linhas iguais são dois cards; repetir uma linha não vira terceiro; cliente não troca", async () => {
    const l = chave();
    await criar({ idempotencyKey: `lote|${l}|1` }); await criar({ idempotencyKey: `lote|${l}|2` });
    await criar({ idempotencyKey: `lote|${l}|2` });
    expect(b.cards).toHaveLength(2);
    expect(await criar({ idempotencyKey: `lote|${l}|2`, clientId: "z" })).toMatchObject({ status: 409 });
  });
  it("barra rápida: repetir é o mesmo envio; outro cliente ou título é outro", () => {
    const um = envioDaBarra({ formulario: "f", assunto: null }, "k", "Oi");
    expect(um.formulario).toBe("f");
    expect(envioDaBarra(um, "k", " oi ").formulario).toBe("f");
    expect(envioDaBarra(um, "z", "Oi").formulario).not.toBe("f");
    expect(envioDaBarra(um, "k", "Outro").formulario).not.toBe("f");
  });
  it("a chave é do formulário: não muda com o conteúdo", () => {
    expect(chaveDoEnvio("f")).toBe(chaveDoEnvio("f"));
    expect(chaveDoEnvio("f")).not.toBe(chaveDoEnvio("g"));
  });
});
