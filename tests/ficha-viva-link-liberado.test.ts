// Ficha Viva com a mesma regra de link do portal (auditoria 01/12/2026): ex-cliente, arquivado, pausado,
// ficha desligada ou revogada não abrem. Dados inventados.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const estado: { cliente: Record<string, unknown> | null } = { cliente: null };
vi.mock("@/lib/supabase/server", () => {
  const consulta = {
    select: () => consulta,
    or: () => consulta,
    eq: () => consulta,
    order: () => consulta,
    limit: () => consulta,
    single: async () => ({ data: estado.cliente, error: estado.cliente ? null : { code: "PGRST116", message: "no rows" } }),
    maybeSingle: async () => ({ data: null, error: null }),
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok),
  };
  return { supabaseAdmin: { from: () => consulta } };
});

import { fichaLiberada } from "@/lib/fichaViva/link";
import { POST as access } from "@/app/api/ficha/[token]/access/route";
import { POST as growth } from "@/app/api/ficha/[token]/growth/route";
import { POST as submit } from "@/app/api/ficha/[token]/submit/route";

const TOKEN = "1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d";
const RAIOX = "9f8e7d6c-5b4a-4f3e-8d2c-1b0a9f8e7d6c";
const ativo = {
  id: "c1", name: "Loja Inventada", nome_fantasia: "Loja Inventada",
  ficha_viva_enabled: true, ficha_viva_token_revoked_at: null, ficha_viva_token: TOKEN, ficha_viva_raiox_token: RAIOX,
  active: true, churned_at: null, paused_at: null, paused_until: null,
};

describe("fichaLiberada — mesma regra do portal", () => {
  const agora = new Date("2026-12-01T12:00:00Z");
  it("cliente ativo com a ficha ligada abre", () => {
    expect(fichaLiberada(ativo, agora)).toBe(true);
  });
  it("ex-cliente (arquivado ou com data de saída) não abre", () => {
    expect(fichaLiberada({ ...ativo, active: false }, agora)).toBe(false);
    expect(fichaLiberada({ ...ativo, churned_at: "2026-11-20T10:00:00Z" }, agora)).toBe(false);
  });
  it("ficha desligada ou revogada não abre", () => {
    expect(fichaLiberada({ ...ativo, ficha_viva_enabled: false }, agora)).toBe(false);
    expect(fichaLiberada({ ...ativo, ficha_viva_token_revoked_at: "2026-11-01T00:00:00Z" }, agora)).toBe(false);
  });
  it("pausado não abre; pausa vencida volta sozinha", () => {
    expect(fichaLiberada({ ...ativo, paused_at: "2026-11-25T00:00:00Z", paused_until: null }, agora)).toBe(false);
    expect(fichaLiberada({ ...ativo, paused_at: "2026-11-01T00:00:00Z", paused_until: "2026-11-15" }, agora)).toBe(true);
  });
  it("sem linha não abre", () => {
    expect(fichaLiberada(null)).toBe(false);
  });
});

function pedido(token: string, corpo: Record<string, unknown>, ip: string) {
  return new NextRequest(`http://localhost/api/ficha/${token}/x`, {
    method: "POST", body: JSON.stringify(corpo), headers: { "content-type": "application/json", "cf-connecting-ip": ip },
  });
}
const params = (token: string) => ({ params: Promise.resolve({ token }) });

describe("rotas públicas da ficha recusam ex-cliente", () => {
  beforeEach(() => { estado.cliente = null; });

  it("access: ex-cliente com o PIN certo leva 404, sem dado nenhum", async () => {
    estado.cliente = { ...ativo, active: false, churned_at: "2026-11-20T10:00:00Z" };
    const r = await access(pedido(TOKEN, { code: "loja" }, "198.51.100.1"), params(TOKEN));
    expect(r.status).toBe(404);
    const corpo = await r.json();
    expect(corpo).not.toHaveProperty("clientName");
    expect(corpo).not.toHaveProperty("series");
  });

  it("access: link do vendedor de ex-cliente também não abre", async () => {
    estado.cliente = { ...ativo, active: false };
    const r = await access(pedido(RAIOX, {}, "198.51.100.2"), params(RAIOX));
    expect(r.status).toBe(404);
  });

  it("growth: ex-cliente não lança faturamento", async () => {
    estado.cliente = { ...ativo, churned_at: "2026-11-20T10:00:00Z" };
    const r = await growth(pedido(TOKEN, { code: "loja", month: "2026-11", revenue: 1 }, "198.51.100.3"), params(TOKEN));
    expect(r.status).toBe(404);
  });

  it("submit: cliente pausado não grava o diagnóstico", async () => {
    estado.cliente = { ...ativo, paused_at: "2026-11-25T00:00:00Z", paused_until: null };
    const r = await submit(pedido(TOKEN, { code: "loja", respostas: { a: "b" } }, "198.51.100.4"), params(TOKEN));
    expect(r.status).toBe(404);
  });

  it("access: cliente ativo com o PIN certo continua abrindo", async () => {
    estado.cliente = { ...ativo };
    const r = await access(pedido(TOKEN, { code: "loja" }, "198.51.100.5"), params(TOKEN));
    expect(r.status).toBe(200);
    expect((await r.json()).clientName).toBe("Loja Inventada");
  });
});
