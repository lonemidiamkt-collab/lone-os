// O store e o card que já existia (Onda 2, 2.3): não aparece duas vezes, e a pessoa é avisada.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ContentCard } from "@/lib/types";

const m = vi.hoisted(() => ({ resposta: {} as object, toast: { warning: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn() }, corpos: [] as Record<string, unknown>[] }));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/lib/obs/trilha", () => ({ trilha: () => {} }));
vi.mock("@/lib/supabase/client", () => ({ supabase: {}, REALTIME_ENABLED: false }));
vi.mock("@/lib/supabase/authed-fetch", () => ({ authedFetch: async (_u: string, i: RequestInit) => { m.corpos.push(JSON.parse(i.body as string)); await new Promise((r) => setTimeout(r, 5)); return new Response(JSON.stringify(m.resposta), { status: 200 }); } }));
const { useContentStore } = await import("@/stores/useContentStore");
const novo = (dueDate: string) => ({ title: "Oi", clientId: "k", clientName: "Padaria", status: "ideas", priority: "medium", format: "Post", dueDate }) as unknown as Omit<ContentCard, "id">;
const criar = (c: Omit<ContentCard, "id">, o?: { chave?: string }) => useContentStore.getState().addContentCard(c, o);
beforeEach(() => { m.toast.warning.mockReset(); m.corpos = []; m.resposta = { id: "v" }; useContentStore.setState({ contentCards: [] }); });

describe("addContentCard", () => {
  it("já existia: um card na tela, aviso com Abrir e o retorno marcado", async () => {
    useContentStore.setState({ contentCards: [{ ...novo("2026-12-01"), id: "v", title: "Já estava" } as ContentCard] });
    m.resposta = { id: "v", dedupe: true, motivo: "igual" };
    const r = await criar(novo("2026-12-01"));
    expect(useContentStore.getState().contentCards.map((c) => c.title)).toEqual(["Já estava"]);
    expect(r.jaExistia).toBe(true);
    expect(m.toast.warning.mock.calls[0][1]).toMatchObject({ action: { label: "Abrir" } });
  });
  it("mesmo envio repetido não avisa", async () => {
    m.resposta = { id: "v", dedupe: true, motivo: "mesmo_envio" };
    await criar(novo("2026-12-01"), { chave: "f1" });
    expect(m.toast.warning).not.toHaveBeenCalled();
    expect(useContentStore.getState().contentCards).toHaveLength(1);
  });
  it("já existia com outro conteúdo: a tela mostra o card do servidor, nunca texto não gravado", async () => {
    m.resposta = { id: "v", dedupe: true, motivo: "igual", card: { ...novo("2026-12-01"), id: "v", briefing: "de quem criou" } };
    const r = await criar({ ...novo("2026-12-01"), briefing: "o meu" } as Omit<ContentCard, "id">);
    expect(useContentStore.getState().contentCards.map((c) => c.briefing)).toEqual(["de quem criou"]);
    expect(r.jaExistia).toBe(true);
  });
  it("duplo clique = uma chamada; datas diferentes ao mesmo tempo = duas", async () => {
    await Promise.all([criar(novo("2026-12-01")), criar(novo("2026-12-01"))]);
    expect(m.corpos).toHaveLength(1);
    await Promise.all([criar(novo("2026-12-02")), criar(novo("2026-12-03"))]);
    expect(m.corpos).toHaveLength(3);
  });
});
