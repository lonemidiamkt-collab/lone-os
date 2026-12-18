// @vitest-environment node
// tests/portal-lembrar-aparelho.test.ts — a rota que grava a memória do aparelho (app/portal/[token]/lembrar/route.ts,
// 11/12/2026). O cookie só se grava em route handler (a página é Server Component): aqui se confere o cookie de
// verdade que sai na resposta. UUIDs inventados.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const banco = vi.hoisted(() => ({ validos: new Set<string>(), fora: false }));

vi.mock("@/lib/supabase/server", () => ({
  supabaseAdmin: {
    from: () => {
      let token = "";
      const q = {
        select: () => q,
        eq: (_c: string, v: unknown) => { token = String(v); return q; },
        maybeSingle: async () => banco.fora
          ? { data: null, error: { message: "fora", code: "08006" } }
          : { data: banco.validos.has(token) ? { id: "c1", public_report_enabled: true, active: true } : null, error: null },
      };
      return q;
    },
  },
}));

const { POST } = await import("@/app/portal/[token]/lembrar/route");
const { COOKIE_APARELHO, COOKIE_APARELHO_SEGUNDOS } = await import("@/lib/portal/link-cortado");

const LINK_A = "5b0c6a2e-8f1d-4c3a-9e7b-2d4f6a8c0e1f";
const LINK_C = "9d8e7f60-1a2b-4c3d-8e4f-5a6b7c8d9e0f";
const sem = (u: string) => u.replace(/-/g, "");

let ip = 0;
function chamar(token: string, extra: { cookie?: string; site?: string } = {}) {
  const headers: Record<string, string> = { "x-forwarded-for": `10.0.0.${++ip}` };
  if (extra.cookie) headers.cookie = `${COOKIE_APARELHO}=${extra.cookie}`;
  if (extra.site) headers["sec-fetch-site"] = extra.site;
  return POST(new NextRequest(`https://r.exemplo.com/portal/${token}/lembrar`, { method: "POST", headers }), { params: Promise.resolve({ token }) });
}

beforeEach(() => {
  banco.validos = new Set([LINK_A, LINK_C]);
  banco.fora = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("rota da memória do aparelho", () => {
  it("link inteiro e válido grava o cookie httpOnly, Secure, Lax, só em /portal, por 1 ano, sem cache", async () => {
    const r = await chamar(sem(LINK_A));
    expect(r.status).toBe(204);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const sc = r.headers.get("set-cookie") || "";
    expect(sc).toContain(`${COOKIE_APARELHO}=${sem(LINK_A)}`);
    expect(sc).toMatch(/HttpOnly/i);
    expect(sc).toMatch(/Secure/i);
    expect(sc).toMatch(/SameSite=lax/i);
    expect(sc).toMatch(/Path=\/portal(;|$)/);
    expect(sc).toContain(`Max-Age=${COOKIE_APARELHO_SEGUNDOS}`);
  });

  it("com hífens também, e o novo vai para a frente da lista que já estava", async () => {
    const r = await chamar(LINK_C, { cookie: sem(LINK_A) });
    expect(r.status).toBe(204);
    expect(r.headers.get("set-cookie")).toContain(`${COOKIE_APARELHO}=${sem(LINK_C)}.${sem(LINK_A)}`);
  });

  it("link que não abre, pedaço ou lixo não entram (404, sem cookie)", async () => {
    for (const t of ["5b0c6a2e-0000-4111-8222-333344445555", "9d8e7f60", "wp-login.php"]) {
      const r = await chamar(t);
      expect(r.status).toBe(404);
      expect(r.headers.get("set-cookie")).toBeNull();
      expect(r.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("outro site não planta código no aparelho (403); banco fora = 503 sem cookie", async () => {
    expect((await chamar(sem(LINK_A), { site: "cross-site" })).status).toBe(403);
    expect((await chamar(sem(LINK_A), { site: "same-origin" })).status).toBe(204);
    banco.fora = true;
    const r = await chamar(sem(LINK_A));
    expect(r.status).toBe(503);
    expect(r.headers.get("set-cookie")).toBeNull();
  });
});
