// @vitest-environment node
// Onda 4 (4.12): excluir anexo é lixeira (ida e volta), e cada rota diz quem pode.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Banco } from "./apoio/banco";
import { zerar } from "./apoio/banco";

const s = vi.hoisted(() => ({ banco: {} as Banco, papel: "social", gravou: [] as { nome: string; args: unknown[] }[] }));
const { banco } = s;
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(s.banco) }));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ id: "u", email: "sol@exemplo.com", papel: s.papel }) }));
vi.mock("@/lib/supabase/queries", async (orig) => {
  const real = await orig<Record<string, unknown>>();
  const gravar = (nome: string) => async (...args: unknown[]) => { s.gravou.push({ nome, args }); };
  return { ...real, ...Object.fromEntries(["insertTimelineEntry", "updateOnboardingItem", "upsertClientAccess", "insertCreativeAsset", "insertMoodEntry", "insertSocialProof", "insertQuinzReport", "insertNotice", "deleteNotice", "upsertContentApproval", "insertCardComment"].map((n) => [n, gravar(n)])) };
});

const anexo = await import("@/app/api/cards/[id]/attachments/[attachmentId]/route");
const lista = (await import("@/app/api/cards/[id]/attachments/route")).GET;
const historico = (await import("@/app/api/cards/[id]/historico-arte/route")).GET;
const upload = (await import("@/app/api/upload-art/route")).POST;
const criar = (await import("@/app/api/content-cards/create/route")).POST;
const conteudo = (await import("@/app/api/data/content/mutations/route")).POST;
const operacao = (await import("@/app/api/data/operational/mutations/route")).POST;

const C = "11111111-1111-4111-8111-111111111111", A = "22222222-2222-4222-8222-222222222222";
const req = (corpo?: object, metodo = "POST") => new NextRequest("http://x/api", { method: metodo, ...(corpo ? { body: JSON.stringify(corpo) } : {}) });
const p = { params: Promise.resolve({ id: C, attachmentId: A }) };
const excluir = () => anexo.DELETE(req(undefined, "DELETE"), p);
const restaurar = () => anexo.PATCH(req({ restaurar: true }, "PATCH"), p);

const linha = { id: A, card_id: C, url: "https://cdn/v1.png", path: "arts/v1.png", position: 2, tipo: "entrega", delivery_id: "d1", created_at: "2026-11-20T10:00:00Z" };
beforeEach(() => {
  s.papel = "social"; s.gravou = [];
  zerar(banco, { card_attachments: [{ ...linha }], content_cards: [{ id: C, title: "Post", client_id: "k", status: "ideas" }], team_members: [{ email: "sol@exemplo.com", name: "Sol" }], ops_log: [] });
});

describe("lixeira do anexo", () => {
  it("excluir guarda a linha inteira e o desfazer devolve igual", async () => {
    expect((await excluir()).status).toBe(200);
    expect(banco.t.card_attachments).toEqual([]);
    expect(banco.t.ops_log[0]).toMatchObject({ action: "anexo:excluir", card_id: C, before: linha });
    expect((await restaurar()).status).toBe(200);
    expect(banco.t.card_attachments[0]).toMatchObject(linha);
    expect((await restaurar()).status).toBe(200); // clique repetido
    expect(banco.t.card_attachments).toHaveLength(1);
  });
  it("sem conseguir guardar na lixeira, não exclui", async () => {
    banco.falha.add("insert:ops_log");
    expect((await excluir()).status).toBe(500);
    expect(banco.t.card_attachments).toHaveLength(1);
  });
  it("o banco recusa a exclusão: erro, não 'removida'", async () => {
    banco.falha.add("delete:card_attachments");
    expect((await excluir()).status).toBe(500);
  });
  it("já não está no card: 404; nada na lixeira: 404; lixeira fora do ar: 500", async () => {
    banco.t.card_attachments = [];
    expect((await excluir()).status).toBe(404);
    expect((await restaurar()).status).toBe(404);
    banco.falha.add("ops_log");
    expect((await restaurar()).status).toBe(500);
  });
  it("card cheio (20): diz para tirar uma antes", async () => {
    await excluir();
    banco.t.card_attachments = Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, card_id: C }));
    expect((await restaurar()).status).toBe(409);
  });
});

describe("arte já conferida ou aprovada (revisão da Onda 4)", () => {
  const classificar = () => anexo.PATCH(req({ tipo: "referencia" }, "PATCH"), p);
  const versoes = (atual: string) => { banco.t.creative_deliveries = [{ id: atual, card_id: C, version: 2, status: "entregue" }]; };
  it.each([[{ social_confirmed_at: "x" }, /conferida/], [{ client_approved_at: "x" }, /aprovada pelo cliente/], [{ status: "client_approval" }, /ao cliente/], [{ status: "published" }, /ao cliente/]] as const)("%o: não tira nem reclassifica", async (estado, frase) => {
    versoes("d1"); Object.assign(banco.t.content_cards[0], estado);
    for (const f of [excluir, classificar]) {
      const r = await f();
      expect(r.status).toBe(409);
      expect(((await r.json()) as { error: string }).error).toMatch(frase);
    }
    expect(banco.t.card_attachments[0]).toMatchObject(linha);
    expect(banco.t.ops_log).toEqual([]);
  });
  it("a versão ANTERIOR sai depois da troca, mesmo com a nova já conferida", async () => {
    versoes("d2"); banco.t.content_cards[0].social_confirmed_at = "x";
    expect((await excluir()).status).toBe(200);
  });
  it("arte sem versão (rascunho, card antigo) e arte ainda não conferida: livres", async () => {
    versoes("d1"); banco.t.content_cards[0].status = "approval";
    expect((await classificar()).status).toBe(200);
    banco.t.content_cards[0].social_confirmed_at = "x"; banco.t.card_attachments[0].delivery_id = null;
    expect((await excluir()).status).toBe(200);
  });
  it.each(["content_cards", "creative_deliveries"])("sem conseguir conferir (%s): 500 e nada muda", async (t) => {
    versoes("d1"); banco.falha.add(t);
    expect((await excluir()).status).toBe(500);
    expect((await classificar()).status).toBe(500);
    expect(banco.t.card_attachments[0]).toMatchObject(linha);
  });
});

describe("Comercial não mexe em card nem em arte", () => {
  beforeEach(() => { s.papel = "comercial"; });
  it.each([
    ["excluir anexo", excluir], ["restaurar anexo", restaurar],
    ["classificar anexo", () => anexo.PATCH(req({ tipo: "entrega" }, "PATCH"), p)],
    ["ver anexos", () => lista(req(undefined, "GET"), p)],
    ["ver histórico", () => historico(req(undefined, "GET"), p)],
    ["criar card", () => criar(req({ title: "x", clientId: "k" }))],
    ["comentar", () => conteudo(req({ action: "addCardComment", cardId: C, text: "x" }))],
    ["aprovar", () => conteudo(req({ action: "upsertContentApproval", approval: { cardId: C, status: "approved" } }))],
  ] as [string, () => Promise<Response>][])("%s: 403", async (_n, f) => {
    expect((await f()).status).toBe(403);
    expect(banco.escritas).toEqual([]);
    expect(s.gravou).toEqual([]);
  });
  it("anexar arte em card: 403", async () => {
    const fd = new FormData();
    fd.append("cardId", C); fd.append("file", new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "a.png", { type: "image/png" }));
    expect((await upload(new NextRequest("http://x/api", { method: "POST", body: fd }))).status).toBe(403);
    expect(banco.escritas).toEqual([]);
  });
});

describe("criar card", () => {
  it.each(["scheduled", "published", "client_approval", "approval"])("não nasce em %s", async (status) => {
    expect((await criar(req({ title: "x", clientId: "k", status }))).status).toBe(400);
    expect(banco.escritas).toEqual([]);
  });
});

describe("aprovação é do social", () => {
  it.each(["designer", "traffic"])("%s: 403", async (papel) => {
    s.papel = papel;
    expect((await conteudo(req({ action: "upsertContentApproval", approval: { cardId: C, status: "approved", reviewedBy: "Sol" } }))).status).toBe(403);
    expect(s.gravou).toEqual([]);
  });
});

describe("operational/mutations: papel e autor da sessão", () => {
  const ir = async (corpo: object) => (await operacao(req(corpo))).status;
  it("quem fez é a sessão, não o corpo", async () => {
    expect(await ir({ action: "insertTimeline", entry: { clientId: "k", description: "x", actor: "Outra pessoa" } })).toBe(200);
    expect(s.gravou[0].args[0]).toMatchObject({ actor: "Sol" });
    expect(await ir({ action: "upsertClientAccess", clientId: "k", access: { instagramLogin: "a" }, actor: "Outra pessoa" })).toBe(200);
    expect(JSON.stringify(s.gravou[1].args)).not.toMatch(/Outra pessoa/);
    expect(s.gravou[1].args).toContain("Sol");
  });
  it.each([["upsertClientAccess", "designer"], ["upsertClientAccess", "comercial"], ["upsertClientAccess", "traffic"], ["insertNotice", "social"], ["deleteNotice", "designer"], ["updateOnboarding", "comercial"], ["insertQuinzReport", "comercial"]])("%s por %s: 403", async (action, papel) => {
    s.papel = papel;
    expect(await ir({ action, clientId: "k", itemId: "i", access: {}, notice: {}, report: {} })).toBe(403);
    expect(s.gravou).toEqual([]);
  });
  it("sem conseguir saber quem é: 500 e nada gravado", async () => {
    banco.falha.add("team_members");
    expect(await ir({ action: "insertTimeline", entry: { clientId: "k" } })).toBe(500);
    expect(s.gravou).toEqual([]);
  });
  it.each(["toString", "__proto__", "nada"])("ação desconhecida (%s): 400", async (action) => {
    expect(await ir({ action })).toBe(400);
  });
});
