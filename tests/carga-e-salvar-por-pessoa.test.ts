// Revisão da Onda 1: carga do designer por pessoa, e salvar o cliente sem interromper o que vem depois.
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ chamar: vi.fn(), warning: vi.fn() }));
vi.mock("@/lib/api/chamar", () => ({ chamar: m.chamar }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { warning: m.warning, error: vi.fn(), success: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ supabase: {}, REALTIME_ENABLED: false }));
vi.mock("@/lib/supabase/authed-fetch", () => ({ authedFetch: vi.fn() }));
const { cargaPorDesigner } = await import("@/lib/conteudo/capacidade");
const { useClientsStore } = await import("@/stores/useClientsStore");

describe("carga por designer", () => {
  it("'José', 'Jose ' e 'JOSÉ' são uma linha só, e o limite do dia soma as três", () => {
    const item = (designer: string) => ({ designer, estado: "na_fila", prazoArte: "2026-11-25" }) as never;
    const r = cargaPorDesigner([item("José"), item("Jose "), item("JOSÉ")], "2026-11-25", { designers: ["José"], limite: 2 });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ designer: "José", maxDia: 3, acima: true });
  });
});

describe("salvar cliente", () => {
  beforeEach(() => { m.chamar.mockReset(); m.warning.mockReset(); useClientsStore.setState({ clients: [{ id: "c1", assignedSocial: "Sol" }] as never }); });
  it("o banco guardou outro responsável: avisa, mostra o real e NÃO lança (as senhas vêm depois)", async () => {
    m.chamar.mockResolvedValue({ ok: true, data: { client: { assigned_social: null } } });
    const r = await useClientsStore.getState().updateClient("c1", { assignedSocial: "Sol" });
    expect(r.aviso).toMatch(/Social Media ficou "ninguém"/);
    expect(m.warning).toHaveBeenCalledTimes(1);
    expect(useClientsStore.getState().clients[0].assignedSocial).toBe("");
  });
  it("recusa de verdade continua lançando e desfaz", async () => {
    m.chamar.mockResolvedValue({ ok: false, erro: "sem permissão" });
    await expect(useClientsStore.getState().updateClient("c1", { assignedSocial: "Lia" })).rejects.toThrow("sem permissão");
    expect(useClientsStore.getState().clients[0].assignedSocial).toBe("Sol");
  });
});
