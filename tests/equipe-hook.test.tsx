// useTeamMembers: erro não é lista vazia; tentar de novo recupera; conta de teste não vira opção.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const banco = vi.hoisted(() => ({ resposta: { data: [] as unknown[] | null, error: null as null | { message: string } }, leituras: 0 }));
vi.mock("@/lib/supabase/client", () => {
  const q: Record<string, unknown> = {};
  for (const k of ["select", "eq"]) q[k] = () => q;
  q.order = async () => { banco.leituras++; return banco.resposta; };
  return { supabase: { from: () => q } };
});
beforeEach(() => { vi.resetModules(); banco.leituras = 0; });
const pessoa = (name: string, role: string, email = `${name}@x.co`) => ({ id: name, name, role, email, initials: "X" });

describe("useTeamMembers", () => {
  it("falhou: diz o erro; recarregar traz a equipe", async () => {
    banco.resposta = { data: null, error: { message: "timeout" } };
    const { useTeamMembers } = await import("@/lib/hooks/useTeamMembers");
    const { result } = renderHook(() => useTeamMembers());
    await waitFor(() => expect(result.current.erro).toBe("timeout"));
    expect(result.current.loading).toBe(false);
    banco.resposta = { data: [pessoa("Abel", "designer"), pessoa("Robo", "designer", "qa-designer@x.co")], error: null };
    await act(async () => { await result.current.recarregar(); });
    expect(result.current.erro).toBeNull();
    expect(result.current.designer.map((d) => d.name)).toEqual(["Abel"]);
  });
  it("falha depois de carregada não apaga a lista; duas telas fazem uma leitura; esquecer lê de novo", async () => {
    banco.resposta = { data: [pessoa("Abel", "designer")], error: null };
    const { useTeamMembers, esquecerEquipe } = await import("@/lib/hooks/useTeamMembers");
    const a = renderHook(() => useTeamMembers());
    const b = renderHook(() => useTeamMembers());
    await waitFor(() => expect(b.result.current.designer).toHaveLength(1));
    expect(banco.leituras).toBe(1);
    banco.resposta = { data: null, error: { message: "caiu" } };
    await act(async () => { await a.result.current.recarregar(); });
    expect(a.result.current).toMatchObject({ erro: "caiu", loading: false });
    expect(a.result.current.designer).toHaveLength(1);
    banco.resposta = { data: [pessoa("Abel", "designer"), pessoa("Zoé", "designer")], error: null };
    esquecerEquipe();
    const c = renderHook(() => useTeamMembers());
    await waitFor(() => expect(c.result.current.designer).toHaveLength(2));
  });
});
