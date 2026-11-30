// @vitest-environment node
// Onda 4 (4.2, 4.13): uma resposta só para "qual é a arte deste card", e leitura que falha nunca vira "sem arte".
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import JSZip from "jszip";
import type { Banco } from "./apoio/banco";
import { zerar } from "./apoio/banco";

const { banco } = vi.hoisted(() => ({ banco: {} as Banco }));
vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(banco) }));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ id: "u", email: "sol@exemplo.com", papel: "social" }) }));

import { artesDaEntrega, entregaAtualPorCard } from "@/lib/conteudo/artes-da-entrega";
import { lerArtesDaEntrega } from "@/lib/conteudo/artes-da-entrega-server";
import { entregaAtualDoCard } from "@/lib/conteudo/avaliacao";
const zip = (await import("@/app/api/conteudo/artes-zip/route")).POST;
const versoes = (await import("@/app/api/conteudo/versoes/route")).GET;
const kit = (await import("@/app/api/conteudo/kit-marca/route")).GET;
const historico = (await import("@/app/api/cards/[id]/historico-arte/route")).GET;

const ID = "11111111-1111-4111-8111-111111111111";
const an = (id: string, p: object = {}) => ({ id, card_id: ID, url: `https://cdn/${id}.png`, path: null, position: 0, tipo: "entrega" as const, delivery_id: null as string | null, ...p });
const urls = (r: { artes: { url: string }[] }) => r.artes.map((a) => a.url);

describe("artesDaEntrega (pura)", () => {
  it("V1, V2 e um anexo sem entrega: só a V2, e o resto é contado", () => {
    const r = artesDaEntrega([an("ref", { tipo: "referencia" }), an("v1", { delivery_id: "d1" }), an("v2b", { delivery_id: "d2", position: 3 }), an("v2a", { delivery_id: "d2", position: 2 }), an("solta")], "d2", "https://cdn/v2a.png");
    expect(urls(r)).toEqual(["https://cdn/v2a.png", "https://cdn/v2b.png"]);
    expect(r.fora).toEqual({ referencias: 1, versaoAnterior: 1, naoEntregues: 1, semClassificacao: 0 });
  });
  it("entrega por link: a capa do card; V1 anexada não volta", () => {
    expect(urls(artesDaEntrega([an("v1", { delivery_id: "d1" })], "d2", "https://cdn/link.png"))).toEqual(["https://cdn/link.png"]);
  });
  it("referência nunca é arte, nem disfarçada de capa", () => {
    const ref = an("ref", { tipo: "referencia" });
    expect(artesDaEntrega([ref], null, ref.url).artes).toEqual([]);
    expect(artesDaEntrega([ref], "d1", ref.url).artes).toEqual([]);
  });
  it("card antigo, sem versão registrada: entregas; na falta, os sem classificação", () => {
    expect(urls(artesDaEntrega([an("e"), an("x", { tipo: null })], null, null))).toEqual(["https://cdn/e.png"]);
    expect(artesDaEntrega([an("x", { tipo: null })], null, null)).toMatchObject({ legado: true });
  });
  it("a versão que vale é a maior; a do servidor manda sobre o anexo mais novo", () => {
    expect(entregaAtualPorCard([{ id: "d2", card_id: "c", version: 2 }, { id: "d1", card_id: "c", version: 1 }]).get("c")).toBe("d2");
    const anexos = [{ ...an("a", { delivery_id: "d1" }), created_at: "2026-11-25T10:00:00Z" }] as never;
    expect(entregaAtualDoCard({ cardAttachments: anexos, entregaAtualId: "d2" })).toBe("d2");
    expect(entregaAtualDoCard({ cardAttachments: anexos, entregaAtualId: null })).toBeNull();
    expect(entregaAtualDoCard({ cardAttachments: anexos })).toBe("d1");
  });
});

describe("só sai arte ENTREGUE (revisão da Onda 4)", () => {
  const rascunho = { entregueEm: null, status: "in_production", criadoEm: "2026-11-20T10:00:00Z" };
  const novo = { created_at: "2026-11-24T10:00:00Z" }, velho = { created_at: "2026-09-01T10:00:00Z" };
  it("rascunho sem Entregar arte: nada sai, e é contado", () => {
    const r = artesDaEntrega([an("a", novo), an("b", { tipo: null, ...novo })], null, "https://cdn/a.png", rascunho);
    expect(r).toMatchObject({ artes: [], legado: false, fora: { naoEntregues: 1, semClassificacao: 1 } });
  });
  it("a capa que é o próprio rascunho não vale, nem em card antigo", () => {
    expect(artesDaEntrega([an("a", novo)], null, "https://cdn/a.png", { ...rascunho, criadoEm: "2026-08-01T10:00:00Z" }).artes).toEqual([]);
  });
  it.each(["in_production", "approval", "published"])("versão recusada ou cancelada (%s): nada sai", (status) => {
    expect(artesDaEntrega([an("v1", { delivery_id: "d1", ...velho })], "d1", "https://cdn/link.png", { ...rascunho, status }).artes).toEqual([]);
  });
  it("card de antes do registro de versões: o que está nele vale", () => {
    expect(urls(artesDaEntrega([an("e", velho), an("novo", novo)], null, null, rascunho))).toEqual(["https://cdn/e.png"]);
    expect(artesDaEntrega([an("x", { tipo: null, ...velho })], null, null, rascunho)).toMatchObject({ legado: true, artes: [{ id: "x" }] });
    expect(urls(artesDaEntrega([], null, "https://cdn/capa.png", { ...rascunho, criadoEm: "2026-08-01T10:00:00Z" }))).toEqual(["https://cdn/capa.png"]);
    expect(artesDaEntrega([], null, "https://cdn/capa.png", rascunho).artes).toEqual([]);
  });
  it("entregue, ou no ar sem versão registrada: como antes", () => {
    expect(urls(artesDaEntrega([an("a", novo)], null, null, { ...rascunho, entregueEm: "2026-11-24T12:00:00Z" }))).toEqual(["https://cdn/a.png"]);
    expect(urls(artesDaEntrega([an("a", novo)], null, null, { ...rascunho, status: "published" }))).toEqual(["https://cdn/a.png"]);
  });
});

beforeEach(() => zerar(banco, {
  content_cards: [{ id: ID, title: "Post", client_id: "k", client_name: "Padaria", status: "client_approval", due_date: "2026-12-01", caption: "Oi", hashtags: null, image_url: "data:image/png;base64,AA==", designer_delivered_at: "2026-11-24T10:00:00Z", client_approved_at: null, alteracao_pendente_em: null, archived_at: null }],
  card_attachments: [an("ref", { tipo: "referencia" }), an("v1", { delivery_id: "d1" }), an("v2", { delivery_id: "d2" }), an("solta")],
  creative_deliveries: [{ id: "d1", card_id: ID, version: 1, status: "substituida" }, { id: "d2", card_id: ID, version: 2, status: "entregue" }],
  clients: [{ id: "k", name: "Padaria" }],
}));

describe("lerArtesDaEntrega", () => {
  it("lê a V2", async () => {
    const r = await lerArtesDaEntrega([{ id: ID, image_url: null }]);
    expect(r.ok && urls(r.porCard.get(ID)!)).toEqual(["https://cdn/v2.png"]);
  });
  it("sem a data da entrega no card: nenhuma arte, mesmo que quem chama não diga", async () => {
    banco.t.content_cards[0].designer_delivered_at = null;
    const r = await lerArtesDaEntrega([{ id: ID, image_url: "https://cdn/v2.png" }]);
    expect(r.ok && r.porCard.get(ID)!.artes).toEqual([]);
  });
  it.each(["card_attachments", "creative_deliveries", "content_cards"])("%s fora do ar: erro, não 'nenhuma arte'", async (t) => {
    banco.falha.add(t);
    expect(await lerArtesDaEntrega([{ id: ID }])).toMatchObject({ ok: false, erro: expect.stringMatching(/não consegui ler as artes/) });
  });
  it("mais de mil anexos: lê todas as páginas", async () => {
    banco.t.card_attachments = Array.from({ length: 1500 }, (_, i) => an(`a${String(i).padStart(4, "0")}`, { delivery_id: "d2", position: i }));
    const r = await lerArtesDaEntrega([{ id: ID }]);
    expect(r.ok && r.porCard.get(ID)!.artes.length).toBe(1500);
  });
});

describe("quem usa", () => {
  const req = (corpo: object) => new NextRequest("http://x/api", { method: "POST", body: JSON.stringify(corpo) });
  const get = (u: string) => new NextRequest(`http://x/api?${u}`);
  it("o zip do mLabs leva só a V2 e diz o que ficou de fora", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async (u) => new Response(`bytes de ${String(u)}`, { headers: { "content-type": "image/png" } }));
    const r = await zip(req({ cardIds: [ID] }));
    expect(r.status).toBe(200);
    expect(f.mock.calls.map((c) => String(c[0]))).toEqual(["https://cdn/v2.png"]);
    const z = await JSZip.loadAsync(await r.arrayBuffer());
    expect(Object.keys(z.files).filter((n) => n.startsWith("arte-"))).toEqual(["arte-01.png"]);
    expect(await z.file("LEIA-ME.txt")!.async("string")).toMatch(/vers(ão|ões) anterior/);
    f.mockRestore();
  });
  it("zip com alteração pedida: a arte recusada não entra", async () => {
    banco.t.content_cards[0].alteracao_pendente_em = "2026-11-25T10:00:00Z";
    expect((await zip(req({ cardIds: [ID] }))).status).toBe(404);
  });
  it("zip com arte sem entrega que valha: diz por quê", async () => {
    Object.assign(banco.t.content_cards[0], { designer_delivered_at: null, status: "in_production" });
    const r = await zip(req({ cardIds: [ID] }));
    expect(r.status).toBe(404);
    expect(((await r.json()) as { error: string }).error).toMatch(/há 3 artes no card sem entrega que valha/);
  });
  it.each(["card_attachments", "creative_deliveries"])("zip com %s fora do ar: 500, não 'nenhuma arte entregue'", async (t) => {
    banco.falha.add(t);
    const r = await zip(req({ cardIds: [ID] }));
    expect(r.status).toBe(500);
  });
  it.each(["creative_deliveries", "card_attachments"])("versões com %s fora do ar: erro", async (t) => {
    banco.falha.add(t);
    expect((await versoes(get(`cardId=${ID}`))).status).toBeGreaterThanOrEqual(500);
  });
  it.each(["creative_deliveries", "cs_rework_events", "ops_log"])("histórico com %s fora do ar: erro, não lista vazia", async (t) => {
    banco.falha.add(t);
    const r = await historico(get(""), { params: Promise.resolve({ id: ID }) });
    expect(r.status).toBe(500);
  });
  it.each([["card_attachments", /aprovadas/], ["client_brand_assets", /logos/], ["client_briefings", /briefing/]] as const)("kit da marca com %s fora do ar: diz o que não carregou", async (t, parte) => {
    banco.t.clients = [{ id: ID, name: "Padaria" }];
    banco.t.content_cards[0].client_id = ID;
    expect(((await (await kit(get(`clientId=${ID}`))).json()) as { naoCarregou: string[] }).naoCarregou).toEqual([]);
    banco.falha.add(t);
    expect(((await (await kit(get(`clientId=${ID}`))).json()) as { naoCarregou: string[] }).naoCarregou.join()).toMatch(parte);
  });
});
