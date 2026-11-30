// @vitest-environment node
// O ajuste do cliente entra no FIM do briefing sem apagar o que o social gravou no meio e sem ser cortado (Onda 2).
import { beforeEach, describe, expect, it, vi } from "vitest";

const b = vi.hoisted(() => ({ card: {} as Record<string, unknown>, noMeio: null as null | (() => void) }));
vi.mock("@/lib/conteudo/producao-server", () => ({ executarTransicao: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: { from: (t: string) => {
  let mudar: Record<string, unknown> | null = null; const f: [string, unknown][] = [];
  const casa = () => f.every(([k, v]) => (b.card[k] ?? null) === v);
  const c: Record<string, unknown> = {
    select: () => c, eq: (k: string, v: unknown) => { f.push([k, v]); return c; }, is: (k: string, v: unknown) => { f.push([k, v]); return c; },
    update: (p: Record<string, unknown>) => { mudar = p; return c; }, insert: async () => ({ error: null }),
    maybeSingle: async () => { const data = casa() ? { ...b.card } : null; b.noMeio?.(); b.noMeio = null; return { data, error: null }; },
    then: (ok: (v: unknown) => unknown) => { const deu = t === "content_cards" && casa(); if (deu && mudar) Object.assign(b.card, mudar); return Promise.resolve({ data: deu ? [{ id: b.card.id }] : [], error: null }).then(ok); },
  };
  return c;
} } }));
const { aplicarAjusteNoCard } = await import("@/lib/cs/card");
const ajustar = (correcao: string) => aplicarAjusteNoCard({ cardId: "c", correcao, clientId: "k", clienteNome: "Padaria", canal: "portal" });
beforeEach(() => { b.card = { id: "c", title: "Post", briefing: "original", archived_at: null, updated_at: "2026-11-25T10:00:00Z" }; b.noMeio = null; vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("ajuste do cliente no briefing", () => {
  it("o social gravou entre a leitura e a gravação: fica o texto do social E o ajuste", async () => {
    b.noMeio = () => Object.assign(b.card, { briefing: "original + social", updated_at: "2026-11-25T10:00:01Z" });
    expect(await ajustar("trocar o preço")).toBe(true);
    expect(b.card.briefing).toMatch(/^original \+ social[\s\S]*trocar o preço$/);
  });
  it("briefing grande não corta o ajuste do fim", async () => {
    b.card.briefing = "x".repeat(6000);
    await ajustar("trocar a foto");
    expect(b.card.briefing).toMatch(/trocar a foto$/);
  });
  it("card sem updated_at também grava; arquivado não", async () => {
    b.card.updated_at = null;
    expect(await ajustar("a")).toBe(true);
    b.card.archived_at = "x";
    expect(await ajustar("b")).toBe(false);
  });
});
