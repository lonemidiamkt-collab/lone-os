import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useCardAberto } from "@/lib/hooks/useCardAberto";
import type { ContentCard } from "@/lib/types";

vi.mock("sonner", () => ({ toast: { info: vi.fn() } }));
const c = (id: string) => ({ id, title: id }) as ContentCard;

describe("aviso clicado com um card aberto (Onda 3, 3.7)", () => {
  it("não abre por cima: espera fechar; sem nada aberto, abre direto", () => {
    const { result } = renderHook(() => useCardAberto());
    act(() => result.current.abrirPeloLink(c("a")));
    expect(result.current.card?.id).toBe("a");
    act(() => result.current.abrirPeloLink(c("b")));
    expect(result.current.card?.id).toBe("a");
    act(() => result.current.fechar());
    expect(result.current.card?.id).toBe("b");
    act(() => result.current.fechar());
    expect(result.current.card).toBeNull();
  });
});
