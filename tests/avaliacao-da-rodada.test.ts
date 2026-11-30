import { describe, expect, it } from "vitest";
import { arteEmAvaliacao, avaliacaoDaRodada } from "@/lib/conteudo/avaliacao";
import type { ContentApproval } from "@/lib/types";

const av = (p: Partial<ContentApproval> = {}): ContentApproval[] => [{ id: "1", cardId: "c", status: "rejected", reviewedAt: "2026-11-25T10:00:00Z", reason: "x", ...p }];
const card = (p = {}) => ({ id: "c", status: "client_approval" as const, designerDeliveredAt: "2026-11-25T09:00:00Z", columnEnteredAt: { client_approval: "2026-11-25T09:30:00Z" }, ...p }) as Parameters<typeof avaliacaoDaRodada>[0];

describe("avaliação da rodada (Onda 3, 3.6)", () => {
  it("recusa 10h, entrega 11h: é outra rodada, os botões voltam", () => {
    expect(avaliacaoDaRodada(card({ designerDeliveredAt: "2026-11-25T11:00:00Z" }), av())).toBeNull();
  });
  it("voltou à etapa depois da avaliação: outra rodada", () => {
    expect(avaliacaoDaRodada(card({ columnEnteredAt: { client_approval: "2026-11-25T11:00:00Z" } }), av({ status: "approved" }))).toBeNull();
  });
  it("avaliada nesta rodada: vale (mesmo com fuso escrito de outro jeito)", () => {
    expect(avaliacaoDaRodada(card(), av())?.reason).toBe("x");
    expect(avaliacaoDaRodada(card({ designerDeliveredAt: "2026-11-25T06:30:00-03:00" }), av())).not.toBeNull();
  });
  it("sem data, pendente ou de outro card: não vale", () => {
    expect(avaliacaoDaRodada(card(), av({ reviewedAt: undefined }))).toBeNull();
    expect(avaliacaoDaRodada(card(), av({ status: "pending" }))).toBeNull();
    expect(avaliacaoDaRodada(card(), av({ cardId: "z" }))).toBeNull();
  });
});

describe("a miniatura da Inbox é a arte que será aprovada", () => {
  const an = (id: string, p = {}) => ({ id, card_id: "c", path: id, url: `https://exemplo.com/${id}.png`, position: 0, created_at: "2026-11-25T09:00:00Z", tipo: "entrega" as const, delivery_id: null, ...p });
  it("só referência: sem arte, mesmo com a capa calculada dela", () => {
    const ref = an("ref", { tipo: "referencia" as const });
    expect(arteEmAvaliacao({ cardAttachments: [ref], imageUrl: ref.url })).toBeNull();
  });
  it("duas versões no card: mostra a nova", () => {
    expect(arteEmAvaliacao({ cardAttachments: [an("v1", { delivery_id: "d1" }), an("v2", { delivery_id: "d2", position: 1, created_at: "2026-11-25T11:00:00Z" })] })).toContain("v2");
  });
  it("card antigo, só com a capa: a capa", () => { expect(arteEmAvaliacao({ imageUrl: "https://exemplo.com/x.png" })).toContain("x.png"); });
});
