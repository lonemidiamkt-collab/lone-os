// Onda 4 (4.9 e 4.10): arte pronta é entrega, e o prazo se compara com a 1ª entrega.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { artePronta, primeiraEntrega, primeiraEntregaPorCard, situacaoDoPrazo } from "@/lib/conteudo/arte-pronta";
import DailyClosePanel from "@/components/social/DailyClosePanel";
import type { ContentCard } from "@/lib/types";

describe("arte pronta", () => {
  it("só referência não é; entregue, agendado e no ar são", () => {
    expect(artePronta({ status: "in_production", imageUrl: "https://cdn/ref.png" } as never)).toBe(false);
    expect(artePronta({ status: "approval", designerDeliveredAt: "2026-11-20T10:00:00Z" })).toBe(true);
    expect(artePronta({ status: "scheduled" })).toBe(true);
    expect(artePronta({ status: "published" })).toBe(true);
  });
});

describe("prazo", () => {
  it("no prazo, atrasada e sem prazo (neutro)", () => {
    expect(situacaoDoPrazo("2026-11-20", "2026-11-20T23:00:00Z")).toBe("no_prazo");
    expect(situacaoDoPrazo("2026-11-20", "2026-11-21T12:00:00Z")).toBe("atrasada");
    expect(situacaoDoPrazo("2026-11-20", "2026-11-21T02:30:00Z")).toBe("no_prazo"); // 23h30 do dia 20 em SP
    expect(situacaoDoPrazo(null, "2026-11-21T12:00:00Z")).toBe("sem_prazo");
    expect(situacaoDoPrazo("2026-11-20", null)).toBeNull();
  });
  it("o ajuste pedido depois não vira atraso: vale a 1ª entrega", () => {
    const primeira = primeiraEntregaPorCard([
      { card_id: "c", version: 2, delivered_at: "2026-11-25T10:00:00Z" },
      { card_id: "c", version: 1, delivered_at: "2026-11-19T10:00:00Z" },
    ]).get("c")!;
    expect(primeira).toBe("2026-11-19T10:00:00Z");
    expect(situacaoDoPrazo("2026-11-20", primeiraEntrega({ primeiraEntregaEm: primeira, designerDeliveredAt: "2026-11-25T10:00:00Z" }))).toBe("no_prazo");
    expect(primeiraEntrega({ designerDeliveredAt: "2026-11-25T10:00:00Z" })).toBe("2026-11-25T10:00:00Z"); // card antigo
  });
});

describe("fechamento do dia", () => {
  beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-23T15:00:00Z")); }); // segunda
  afterAll(() => { vi.useRealTimers(); });
  const c = (id: string, p: object) => ({ id, clientId: id, clientName: `Cliente ${id}`, title: "Post", dueDate: "2026-11-23", status: "in_production", ...p }) as unknown as ContentCard;
  const clientes = ["a", "b"].map((id) => ({ id, name: `Cliente ${id}` }));
  it("card só com referência conta como NÃO pronto", () => {
    render(<DailyClosePanel carregado cards={[c("a", { imageUrl: "https://cdn/ref.png" }), c("b", { designerDeliveredAt: "2026-11-22T10:00:00Z" })]} clientes={clientes} />);
    expect(document.body.textContent).toMatch(/1\s*\/\s*2/);
    expect(document.body.textContent).not.toMatch(/2\s*\/\s*2/);
  });
  it("antes da carga não afirma nada", () => {
    const { container } = render(<DailyClosePanel carregado={false} cards={[]} clientes={clientes} />);
    expect(container.textContent).toBe("");
  });
  it("carregado e sem card: aí sim diz que falta", () => {
    render(<DailyClosePanel carregado cards={[]} clientes={clientes} />);
    fireEvent.click(screen.getAllByRole("button")[0]);
    expect(document.body.textContent).toMatch(/sem card/i);
  });
});
