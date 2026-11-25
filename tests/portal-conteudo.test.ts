// @vitest-environment node
// Onda 4 (4.3, D1): o cliente só vê a arte depois da revisão do social, e a que espera por ele nunca sai no corte.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Banco } from "./apoio/banco";
import { zerar } from "./apoio/banco";

const { banco } = vi.hoisted(() => ({ banco: {} as Banco }));
vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(banco) }));
vi.mock("@/lib/portal/token", () => ({ FRASE_INDISPONIVEL: "tente de novo", lerLinkDoPortal: async () => ({ estado: "ok", linha: { id: "k", name: "Padaria" } }) }));

import { clientePodeVer, esperaOCliente, itensDoPortal } from "@/lib/portal/conteudo";
const { GET } = await import("@/app/api/portal/[token]/content/route");

const entregue = { designer_delivered_at: "2026-11-20T10:00:00Z" };
const capas = (ids: string[]) => new Map(ids.map((i) => [i, `https://cdn/${i}.png`]));

describe("o que o cliente vê", () => {
  it("em revisão (ou antes) não é dele, mesmo entregue; a partir de 'Com o cliente', é", () => {
    for (const status of ["ideas", "in_production", "blocked", "approval"]) expect(clientePodeVer({ id: "a", status, ...entregue }), status).toBe(false);
    for (const status of ["client_approval", "scheduled", "published"]) expect(clientePodeVer({ id: "a", status, ...entregue }), status).toBe(true);
  });
  it("arquivado sem ter ido ao ar não aparece", () => {
    expect(clientePodeVer({ id: "a", status: "client_approval", archived_at: "x" })).toBe(false);
    expect(clientePodeVer({ id: "a", status: "published", archived_at: "x" })).toBe(true);
  });
  it("pendente: com o cliente, entregue, sem aprovação e sem alteração", () => {
    expect(esperaOCliente({ id: "a", status: "client_approval", ...entregue })).toBe(true);
    expect(esperaOCliente({ id: "a", status: "approval", ...entregue })).toBe(false);
    expect(esperaOCliente({ id: "a", status: "client_approval", ...entregue, alteracao_pendente_em: "x" })).toBe(false);
    expect(esperaOCliente({ id: "a", status: "client_approval", ...entregue, client_approved_at: "x" })).toBe(false);
    expect(esperaOCliente({ id: "a", status: "client_approval" })).toBe(false);
  });
  it("13 itens: a pendente com a data mais antiga vem primeiro e não sai no corte", () => {
    const cards = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, status: "published", due_date: `2026-11-${10 + i}`, ...entregue }));
    const r = itensDoPortal([...cards, { id: "velha", status: "client_approval", due_date: "2026-10-01", ...entregue }], capas([...cards.map((c) => c.id), "velha"]));
    expect(r).toHaveLength(12);
    expect(r[0]).toMatchObject({ id: "velha", pendente: true });
    expect(r.map((i) => i.id)).not.toContain("p0");
  });
  it("13 pendentes: aparecem todas", () => {
    const cards = Array.from({ length: 13 }, (_, i) => ({ id: `c${i}`, status: "client_approval", ...entregue }));
    expect(itensDoPortal(cards, capas(cards.map((c) => c.id)))).toHaveLength(13);
  });
});

describe("a rota", () => {
  beforeEach(() => zerar(banco, {
    content_cards: [
      { id: "rev", client_id: "k", title: "Em revisão", status: "approval", image_url: "https://cdn/ref.png", due_date: "2026-11-30", archived_at: null, client_approved_at: null, ...entregue },
      { id: "cli", client_id: "k", title: "Com o cliente", status: "client_approval", image_url: "https://cdn/ref.png", due_date: "2026-11-20", archived_at: null, client_approved_at: null, ...entregue },
    ],
    card_attachments: [
      { id: "a0", card_id: "cli", url: "https://cdn/ref.png", tipo: "referencia", position: 0 },
      { id: "a1", card_id: "cli", url: "https://cdn/v1.png", tipo: "entrega", delivery_id: "d1", position: 1 },
      { id: "a2", card_id: "cli", url: "https://cdn/v2.png", tipo: "entrega", delivery_id: "d2", position: 2 },
    ],
    creative_deliveries: [{ id: "d1", card_id: "cli", version: 1, status: "substituida" }, { id: "d2", card_id: "cli", version: 2, status: "entregue" }],
  }));
  const ir = async () => { const r = await GET(new NextRequest("http://x/api"), { params: Promise.resolve({ token: "t" }) }); return { status: r.status, items: ((await r.json()) as { items?: { id: string; imageUrl: string; pendente: boolean }[] }).items }; };
  it("card em revisão não vai; o do cliente vai com a versão atual", async () => {
    expect(await ir()).toMatchObject({ status: 200, items: [{ id: "cli", imageUrl: "https://cdn/v2.png", pendente: true }] });
  });
  it.each(["content_cards", "card_attachments", "creative_deliveries"])("%s fora do ar: 503, não 'nenhuma arte'", async (t) => {
    banco.falha.add(t);
    expect((await ir()).status).toBe(503);
  });
});
