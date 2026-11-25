// @vitest-environment node
// Revisão da Onda 4 (6, 7, 15): a rota da entrega. O que caiu é dito com a função do banco nova ou antiga; clique
// repetido não ressuscita entrega que deixou de valer; a arte é conferida contra as regras do cliente.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Banco } from "./apoio/banco";
import { zerar } from "./apoio/banco";

const s = vi.hoisted(() => ({ banco: {} as Banco, verificou: [] as string[] }));
const { banco } = s;
vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(s.banco) }));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ id: "u", email: "zoe@exemplo.com", papel: "designer" }) }));
vi.mock("@/lib/design/atribuir-server", () => ({ designerDaDemanda: async () => null }));
vi.mock("@/lib/cs/verificar-arte", () => ({ verificarArteDoCard: async (id: string) => { s.verificou.push(id); return { status: "ok" }; } }));
const { POST } = await import("@/app/api/ops/entregar-arte/route");

const OP = "ent-12345678", V1 = "2026-11-20T10:00:00Z", V2 = "2026-11-24T12:00:00Z";
const card = () => banco.t.content_cards[0];
const ir = async () => {
  const r = await POST(new NextRequest("http://x/api", { method: "POST", body: JSON.stringify({ cardId: "c", operationId: OP, attachmentIds: ["a"] }) }));
  return { http: r.status, ...(await r.json()) as { error?: string; aviso?: string; refazer?: boolean; cardCompleto?: { status: string } } };
};
/** A função do banco: grava a versão; `derruba` = a da migração 20261125141000. */
const entregaNoBanco = (derruba: boolean) => () => {
  const feito = banco.t.ops_log.find((l) => l.operation_id === OP);
  const resposta = { delivery: { id: "d2", version: 2, urls: ["u"] }, card: { id: "c" }, demanda: null };
  if (feito) return { data: { ...resposta, repetida: true }, error: null };
  const { status, social_confirmed_at, client_approved_at } = card();
  banco.t.ops_log.push({ id: "l", action: "entregar_arte", operation_id: OP, before: { card: { status, ...(derruba ? { social_confirmed_at, client_approved_at } : {}) } } });
  banco.t.creative_deliveries.push({ id: "d2", card_id: "c", version: 2, status: "entregue", operation_id: OP, delivered_at: V2 });
  Object.assign(card(), { designer_delivered_at: V2, designer_delivered_by: "Zoé", alteracao_pendente_em: null });
  if (derruba) Object.assign(card(), { status: "approval", social_confirmed_at: null, client_approved_at: null, scheduled_at: null });
  return { data: resposta, error: null };
};
beforeEach(() => {
  s.verificou = [];
  zerar(banco, {
    team_members: [{ email: "zoe@exemplo.com", name: "Zoé" }], clients: [{ id: "k" }], design_requests: [], notifications: [], card_comments: [], ops_log: [],
    creative_deliveries: [],
    content_cards: [{ id: "c", title: "Post", client_id: "k", client_name: "Padaria", social_media: "Sol", status: "scheduled", archived_at: null, designer_delivered_at: V1, social_confirmed_at: V1, client_approved_at: V1, scheduled_at: V1, status_changed_at: V1, column_entered_at: { scheduled: V1 }, updated_at: "t0" }],
  });
});

describe.each([["antes da migração", false], ["depois da migração", true]] as const)("%s", (_n, derruba) => {
  beforeEach(() => { banco.rpc = entregaNoBanco(derruba); });
  it("diz o que caiu, avisa o social uma vez e confere a arte", async () => {
    const r = await ir();
    expect(r).toMatchObject({ http: 200, cardCompleto: { status: "approval" } });
    expect(r.aviso).toMatch(/a conferência do social e a aprovação do cliente deixaram de valer\. O card voltou de Agendado/);
    expect(banco.t.notifications).toEqual([expect.objectContaining({ title: "Arte trocada: confira de novo", target_user: "Sol" })]);
    expect(banco.t.card_comments).toHaveLength(1);
    expect(s.verificou).toEqual(["c"]);
    expect((await ir()).http).toBe(200); // clique repetido
    expect(banco.t.notifications).toHaveLength(1);
    expect(s.verificou).toEqual(["c"]);
  });
  it("a primeira parou antes do aviso: o segundo clique avisa, com o que caiu", async () => {
    banco.rpc("entregar_arte", {});
    expect((await ir()).aviso).toMatch(/aprovação do cliente/);
    expect(banco.t.notifications).toHaveLength(1);
  });
  it.each([
    ["cancelada", () => { banco.t.creative_deliveries = []; card().designer_delivered_at = null; }],
    ["trocada", () => { banco.t.creative_deliveries[0].status = "substituida"; }],
    ["com alteração pedida", () => { Object.assign(card(), { designer_delivered_at: null, alteracao_pendente_em: V2, status: "in_production" }); }],
  ])("repetida de uma entrega %s: 409, pede entrega nova e nada muda", async (_c, mexer) => {
    await ir(); mexer();
    const antes = JSON.stringify(banco.t.content_cards);
    expect(await ir()).toMatchObject({ http: 409, refazer: true, error: expect.stringMatching(/deixou de valer/) });
    expect(JSON.stringify(banco.t.content_cards)).toBe(antes);
  });
  it("repetida sem conseguir conferir: 500, não 'entregue'", async () => {
    await ir(); banco.falha.add("creative_deliveries");
    expect((await ir()).http).toBe(500);
  });
});

it("sem ler o card antes, não entrega", async () => {
  banco.rpc = entregaNoBanco(true); banco.falha.add("content_cards");
  expect(await ir()).toMatchObject({ http: 500, error: expect.stringMatching(/Nada foi entregue/) });
  expect(banco.escritas).not.toContain("rpc:entregar_arte");
});
