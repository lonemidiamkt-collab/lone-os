// @vitest-environment node
// Onda 4 (4.11): cancelar a própria entrega até o social conferir. A transação é a função do banco; aqui, a regra e a rota.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Banco } from "./apoio/banco";
import { zerar } from "./apoio/banco";

const s = vi.hoisted(() => ({ banco: {} as Banco, papel: "designer", email: "zoe@exemplo.com" }));
const { banco } = s;
vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(s.banco) }));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ id: "u", email: s.email, papel: s.papel }) }));

import { porQueNaoCancela } from "@/lib/conteudo/cancelar-entrega";
const { POST } = await import("@/app/api/ops/cancelar-entrega/route");

const ok = { status: "approval", designerDeliveredAt: "2026-11-25T10:00:00Z", designerDeliveredBy: "Zoé", entregaAtualId: "d2" };
describe("quem e até quando", () => {
  it("quem entregou (ou a gestão), até o social conferir", () => {
    expect(porQueNaoCancela(ok, "designer", "Zoé")).toBeNull();
    expect(porQueNaoCancela(ok, "designer", "ZOE")).toBeNull();
    expect(porQueNaoCancela(ok, "manager", "Ana")).toBeNull();
    expect(porQueNaoCancela(ok, "designer", "Ana")).toMatch(/Quem entregou foi Zoé/);
    for (const papel of ["social", "traffic", "comercial", null]) expect(porQueNaoCancela(ok, papel, "Zoé"), String(papel)).toMatch(/designer que entregou/);
  });
  it.each([
    ["conferida", { socialConfirmedAt: "x" }], ["aprovada", { clientApprovedAt: "x" }], ["com o cliente", { status: "client_approval" }],
    ["alteração pedida", { alteracaoPendenteEm: "x" }], ["sem entrega", { designerDeliveredAt: null }], ["antiga, sem versão", { entregaAtualId: null }],
  ])("%s: não", (_n, p) => { expect(porQueNaoCancela({ ...ok, ...p }, "admin", "Ana")).toBeTruthy(); });
});

describe("a rota", () => {
  const ir = async (corpo: object = { cardId: "c", entregaId: "d2", operationId: "ent-12345678" }) => {
    const r = await POST(new NextRequest("http://x/api", { method: "POST", body: JSON.stringify(corpo) }));
    return { http: r.status, ...(await r.json()) as { error?: string; frase?: string; entregaAtualId?: string; card?: { status: string } } };
  };
  beforeEach(() => {
    s.papel = "designer"; s.email = "zoe@exemplo.com";
    zerar(banco, {
      team_members: [{ email: "zoe@exemplo.com", name: "Zoé" }, { email: "ana@exemplo.com", name: "Ana" }],
      content_cards: [{ id: "c", title: "Post", client_id: "k", client_name: "Padaria", social_media: "Sol", status: "approval", designer_delivered_at: "2026-11-25T10:00:00Z", designer_delivered_by: "Zoé" }],
      ops_log: [], card_attachments: [], design_requests: [],
    });
    banco.rpc = () => { banco.t.content_cards[0].status = "in_production"; return { data: { versao: 1, valia_anterior: false, versao_anterior: null, entrega_atual: null, demanda: null }, error: null }; };
  });
  it("cancela, avisa o social e deixa no card", async () => {
    expect(await ir()).toMatchObject({ http: 200, entregaAtualId: null, card: { status: "in_production" }, frase: expect.stringMatching(/voltou para o designer/) });
    expect(banco.t.notifications[0]).toMatchObject({ target_user: "Sol", card_id: "c" });
    expect(banco.t.card_comments[0]).toMatchObject({ author: "Zoé" });
  });
  it("repetida: mesma resposta, sem segundo aviso", async () => {
    banco.t.ops_log = [{ id: "o", action: "cancelar_entrega", operation_id: "ent-12345678" }];
    banco.t.content_cards[0].designer_delivered_at = null; // já cancelada
    banco.rpc = () => ({ data: { repetida: true, versao: 1, valia_anterior: false, versao_anterior: null, entrega_atual: null, demanda: null }, error: null });
    expect((await ir()).http).toBe(200);
    expect(banco.t.notifications ?? []).toEqual([]);
  });
  it("a anterior está incompleta: diz que não volta a valer", async () => {
    banco.rpc = () => ({ data: { versao: 2, valia_anterior: false, versao_anterior: 1, entrega_atual: "d1", demanda: null, faltam: 1 }, error: null });
    expect((await ir()).frase).toMatch(/A versão 1 não volta a valer: 1 arte dela/);
  });
  it("outra pessoa, ou já conferida: 409 sem chamar o banco", async () => {
    s.email = "ana@exemplo.com";
    expect(await ir()).toMatchObject({ http: 409, error: expect.stringMatching(/Quem entregou foi Zoé/) });
    s.email = "zoe@exemplo.com"; banco.t.content_cards[0].social_confirmed_at = "x";
    expect((await ir()).http).toBe(409);
    expect(banco.escritas.filter((e) => e !== "insert:agent_runs")).toEqual([]);
  });
  it("social não cancela: 403", async () => { s.papel = "social"; expect((await ir()).http).toBe(403); });
  it.each([["PGRST202", "Could not find the function", 503, /falta aplicar a migração/], ["P0005", "a arte já foi conferida", 409, /conferida/], ["P0002", "card não encontrado", 404, /não encontrado/], ["57014", "timeout", 500, /timeout/]])("banco responde %s", async (code, message, http, frase) => {
    banco.rpc = () => ({ data: null, error: { code, message } });
    expect(await ir()).toMatchObject({ http, error: expect.stringMatching(frase) });
    expect(banco.t.card_comments ?? []).toEqual([]);
  });
  it.each(["team_members", "content_cards", "ops_log"])("%s fora do ar: 500 e nada muda", async (t) => {
    banco.falha.add(t);
    expect((await ir()).http).toBe(500);
    expect(banco.escritas.filter((e) => e !== "insert:agent_runs")).toEqual([]);
  });
});
