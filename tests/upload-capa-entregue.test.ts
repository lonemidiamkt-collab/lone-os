// @vitest-environment node
// Revisão da Onda 4 (5): entrega por link + upload no card. A capa vira anexo e tem que continuar sendo a arte entregue.
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Banco } from "./apoio/banco";
import { zerar } from "./apoio/banco";

const { banco } = vi.hoisted(() => ({ banco: {} as Banco }));
vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: { ...(await import("./apoio/banco")).criarBanco(banco),
  storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({}), getPublicUrl: (p: string) => ({ data: { publicUrl: `https://cdn/${p}` } }) }) } } }));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ id: "u", email: "zoe@exemplo.com", papel: "designer" }) }));
const { POST } = await import("@/app/api/upload-art/route");

const C = "11111111-1111-4111-8111-111111111111", LINK = "https://drive.google.com/v1";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
const subir = async () => {
  const fd = new FormData();
  fd.append("cardId", C); fd.append("tipo", "entrega"); fd.append("file", new File([PNG], "a.png", { type: "image/png" }));
  const r = await POST(new NextRequest("http://x/api", { method: "POST", body: fd }));
  return { http: r.status, ...(await r.json()) as { error?: string } };
};
const daCapa = () => banco.t.card_attachments.filter((a) => a.url === LINK);
beforeEach(() => {
  zerar(banco, {
    content_cards: [{ id: C, image_url: LINK, designer_delivered_at: "2026-11-24T10:00:00Z" }], card_attachments: [],
    creative_deliveries: [{ id: "d1", card_id: C, version: 1, status: "entregue" }],
  });
  banco.rpc = () => {
    banco.t.card_attachments.push({ id: "capa", card_id: C, url: LINK, path: LINK, position: 0, tipo: null, delivery_id: null });
    banco.t.content_cards[0].image_url = null;
    return { data: null, error: null };
  };
});

it("a capa entregue fica ligada à versão", async () => {
  expect((await subir()).http).toBe(200);
  expect(daCapa()).toEqual([expect.objectContaining({ tipo: "entrega", delivery_id: "d1" })]);
});
it("card não entregue: a capa migrada fica sem classificação, como antes", async () => {
  banco.t.content_cards[0].designer_delivered_at = null;
  expect((await subir()).http).toBe(200);
  expect(daCapa()[0]).toMatchObject({ tipo: null, delivery_id: null });
});
it.each(["creative_deliveries", "update:card_attachments"])("não deu para ligar (%s): a capa volta e nada é anexado", async (t) => {
  banco.falha.add(t);
  expect(await subir()).toMatchObject({ http: 500, error: expect.stringMatching(/Nada mudou/) });
  expect(banco.t.content_cards[0].image_url).toBe(LINK);
  expect(banco.t.card_attachments).toEqual([]);
});
it.each(["content_cards", "card_attachments"])("sem ler %s: não anexa às cegas", async (t) => {
  banco.falha.add(t);
  expect((await subir()).http).not.toBe(200);
  expect(banco.escritas).toEqual([]);
});
it("carrossel trocado várias vezes: as posições cabem em 0–19, na mesma ordem", async () => {
  banco.t.content_cards[0].image_url = null;
  banco.t.card_attachments = Array.from({ length: 10 }, (_, i) => ({ id: `a${i}`, card_id: C, url: `u${i}`, position: 10 + i, tipo: "entrega", delivery_id: "d1" }));
  expect((await subir()).http).toBe(200);
  expect(banco.t.card_attachments.map((a) => a.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  expect(banco.t.card_attachments[0].id).toBe("a0");
});
