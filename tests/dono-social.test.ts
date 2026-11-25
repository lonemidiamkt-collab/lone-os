// @vitest-environment node
// Onda 3 (3.1/3.2): o card é do social do cliente; trocar o social leva os abertos.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { cardAberto, clientesDoQuadro, socialDoCard } from "@/lib/conteudo/dono-social";

type Linha = Record<string, unknown>;
const b = vi.hoisted(() => ({ cards: [] as Linha[], avisos: [] as Linha[], erro: null as string | null, noMeio: null as null | (() => void) }));
vi.mock("@/lib/api/require-role", () => ({ GESTAO: ["admin"], requireRole: async () => ({ user: { id: "u" }, papel: "admin" }) }));
vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: { from: (t: string) => {
  let mudar: Linha | null = null; const f: ((r: Linha) => boolean)[] = [];
  const exec = () => {
    if (t === "team_members") return { data: [{ name: "Ana Souza" }, { name: "Bia", is_active: false }], error: null };
    if (b.erro) return { data: null, error: { message: b.erro } };
    if (mudar) { b.noMeio?.(); b.noMeio = null; }
    const alvo = b.cards.filter((r) => f.every((x) => x(r)));
    if (mudar) alvo.forEach((r) => Object.assign(r, mudar));
    return { data: alvo.map((r) => ({ ...r })), error: null };
  };
  const c: Record<string, unknown> = {
    select: () => c, update: (p: Linha) => { mudar = p; return c; }, insert: async (l: Linha) => { b.avisos.push(l); return { error: null }; },
    eq: (k: string, v: unknown) => { f.push((r) => r[k] === v); return c; }, is: (k: string, v: unknown) => { f.push((r) => (r[k] ?? null) === v); return c; },
    in: (k: string, v: unknown[]) => { f.push((r) => v.includes(r[k])); return c; }, not: (k: string) => { f.push((r) => r[k] != null); return c; },
    maybeSingle: async () => { const r = exec(); return { ...r, data: r.data?.[0] ?? null }; },
    then: (ok: (v: unknown) => unknown) => Promise.resolve(exec()).then(ok),
  };
  return c;
} } }));
const { GET, POST } = await import("@/app/api/content-cards/mover-responsavel/route");
const contar = async (de: string) => { const r = await GET(new NextRequest(`http://x/api?clientId=k&de=${encodeURIComponent(de)}`)); return { status: r.status, ...(await r.json()) }; };
const mover = async (c: object) => { const r = await POST(new NextRequest("http://x/api", { method: "POST", body: JSON.stringify(c) })); return { status: r.status, ...(await r.json()) }; };
const card = (id: string, status: string, social: string | null, p: Linha = {}): Linha => ({ id, title: id, client_id: "k", client_name: "Padaria", status, social_media: social, archived_at: null, ...p });
beforeEach(() => {
  Object.assign(b, { avisos: [], erro: null, noMeio: null });
  b.cards = [card("1", "ideas", "José"), card("2", "in_production", "Jose "), card("3", "scheduled", "José"), card("4", "published", "José"),
    card("5", "ideas", "José", { archived_at: "x" }), card("6", "ideas", "Caio"), card("7", "ideas", "José", { client_id: "z" })];
});

describe("de quem é o card", () => {
  it("do social do cliente, mesmo criado por quem cobre; sem social, de quem cria", () => {
    expect(socialDoCard({ assignedSocial: "Ana" }, "Bia")).toBe("Ana");
    expect(socialDoCard({ assignedSocial: " " }, "Bia")).toBe("Bia");
  });
  it("a lista segue o quadro aberto", () => {
    const cs = [{ id: "1", assignedSocial: "Ána ", serviceType: "lone_growth" }, { id: "2", assignedSocial: "Bia", serviceType: "lone_growth" }];
    expect(clientesDoQuadro(cs, "Ana").map((c) => c.id)).toEqual(["1"]);
    expect(clientesDoQuadro(cs, "Todos")).toHaveLength(2);
  });
  it("aberto = não arquivado e não no ar", () => {
    expect([cardAberto({ status: "scheduled" }), cardAberto({ status: "published" }), cardAberto({ status: "ideas", archivedAt: "x" })]).toEqual([true, false, false]);
  });
});

describe("mover os cards abertos", () => {
  it("3 abertos + 1 no ar + 1 arquivado: conta e move 3, avisa a pessoa uma vez", async () => {
    expect(await contar("Jose")).toMatchObject({ total: 3 });
    expect(await mover({ clientId: "k", de: "José", para: "Ana Souza" })).toMatchObject({ movidos: 3, ficaram: 0 });
    expect(b.cards.map((c) => c.social_media)).toEqual(["Ana Souza", "Ana Souza", "Ana Souza", "José", "José", "Caio", "José"]);
    expect(b.avisos).toMatchObject([{ target_user: "Ana Souza", title: "3 cards passaram para você" }]);
  });
  it("outra troca no meio não é desfeita, e a resposta diz", async () => {
    b.noMeio = () => { b.cards[0].social_media = "Caio"; };
    expect(await mover({ clientId: "k", de: "José", para: "Ana Souza" })).toMatchObject({ movidos: 2, aviso: expect.stringMatching(/1 card/) });
    expect(b.cards[0].social_media).toBe("Caio");
  });
  it("um card só; pessoa fora da equipe ou desativada é recusada; banco fora não vira zero", async () => {
    expect(await mover({ cardId: "6", para: "Ana Souza" })).toMatchObject({ movidos: 1, ids: ["6"] });
    expect(await mover({ cardId: "2", de: "Caio", para: "Ana Souza" })).toMatchObject({ status: 409, error: expect.stringMatching(/está com Jose/) });
    b.cards.push(card("8", "ideas", null));
    expect(await mover({ cardId: "8", de: "", para: "Ana Souza" })).toMatchObject({ movidos: 1 }); // sem responsável também troca
    expect(await mover({ cardId: "1", para: "Bia" })).toMatchObject({ status: 409 });
    b.erro = "timeout";
    expect((await contar("José")).status).toBe(500);
    expect((await mover({ clientId: "k", de: "José", para: "Ana Souza" })).status).toBe(500);
  });
});
