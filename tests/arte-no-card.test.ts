import { describe, expect, it } from "vitest";
import { arteNoCard } from "@/lib/conteudo/arte-no-card";
import type { ContentCard } from "@/lib/types";

const card = (x: Partial<ContentCard>) => ({ status: "in_production", entregaAtualId: null, ...x }) as ContentCard;
const anexo = (url: string, tipo: "referencia" | "entrega" | null, delivery_id: string | null = null) =>
  ({ id: url, card_id: "c", url, path: url, position: 0, created_at: "2026-12-10T12:00:00Z", tipo, delivery_id });

describe("a miniatura diz se a arte foi feita", () => {
  it("entregue: mostra a arte e quantas são", () => {
    const r = arteNoCard(card({ status: "approval", designerDeliveredAt: "2026-12-20T12:00:00Z", entregaAtualId: "v1", imageUrl: "https://x/1.png",
      cardAttachments: [anexo("https://x/ref.png", "referencia"), anexo("https://x/1.png", "entrega", "v1"), anexo("https://x/2.png", "entrega", "v1")] }));
    expect(r).toEqual({ situacao: "pronta", url: "https://x/1.png", total: 2 });
  });
  it("referência e rascunho não passam por arte pronta", () => {
    expect(arteNoCard(card({ imageUrl: "https://x/ref.png", cardAttachments: [anexo("https://x/ref.png", "referencia")] })).situacao).toBe("referencia");
    expect(arteNoCard(card({ imageUrl: "https://x/1.png", cardAttachments: [anexo("https://x/1.png", "entrega")] })).situacao).toBe("rascunho");
  });
  it("entregue por link do Drive está pronta, sem prévia", () => {
    expect(arteNoCard(card({ status: "approval", designerDeliveredAt: "2026-12-20T12:00:00Z", imageUrl: "https://drive.google.com/x" }))).toMatchObject({ situacao: "sem_previa", url: null });
  });
  it("entregue, mas no card só há referência: não mostra a referência como arte", () => {
    expect(arteNoCard(card({ status: "scheduled", imageUrl: "https://x/ref.png", cardAttachments: [anexo("https://x/ref.png", "referencia")] }))).toMatchObject({ situacao: "sem_previa", url: null });
  });
  it("alteração pedida mostra a versão antiga como refazendo; sem nada é sem arte", () => {
    expect(arteNoCard(card({ alteracaoPendenteEm: "2026-12-21T12:00:00Z", entregaAtualId: "v1", imageUrl: "https://x/1.png", cardAttachments: [anexo("https://x/1.png", "entrega", "v1")] })))
      .toMatchObject({ situacao: "refazendo", url: "https://x/1.png" });
    expect(arteNoCard(card({})).situacao).toBe("sem_arte");
  });
});
