// Segredo do webhook /api/cs/inbound (auditoria 01/12/2026): só o header x-cs-secret, em tempo constante.
// A URL (?secret=) deixou de valer em 03/12/2026. Segredos inventados.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  conferirSegredoInbound, segredoConfere, avisarSegredoNaUrl, _zerarAvisoParaTeste, HEADER_SEGREDO,
} from "@/lib/cs/segredo-inbound";

const ESPERADO = "segredo-de-teste-123";
const h = (v?: string) => new Headers(v === undefined ? {} : { [HEADER_SEGREDO]: v });

describe("conferirSegredoInbound", () => {
  it("header certo passa", () => {
    expect(conferirSegredoInbound(h(ESPERADO), ESPERADO)).toEqual({ ok: true });
  });

  it("header errado, ausente ou segredo não configurado: recusa", () => {
    expect(conferirSegredoInbound(h("outro"), ESPERADO)).toEqual({ ok: false, motivo: "errado" });
    expect(conferirSegredoInbound(h(), ESPERADO)).toEqual({ ok: false, motivo: "ausente" });
    expect(conferirSegredoInbound(h(ESPERADO), undefined)).toEqual({ ok: false, motivo: "sem_config" });
    expect(conferirSegredoInbound(h(ESPERADO), "")).toEqual({ ok: false, motivo: "sem_config" });
  });

  it("a rota não lê mais o segredo da URL (?secret= certo não passa)", () => {
    const rota = readFileSync("app/api/cs/inbound/route.ts", "utf8");
    expect(rota).toMatch(/conferirSegredoInbound\(req\.headers, process\.env\.CS_INBOUND_SECRET\)/);
    expect(rota).not.toMatch(/searchParams\.get\("secret"\)/);
    const lib = readFileSync("lib/cs/segredo-inbound.ts", "utf8");
    expect(lib).not.toMatch(/query\.get\("secret"\)/);
  });
});

describe("segredoConfere", () => {
  it("compara inclusive tamanhos diferentes sem lançar", () => {
    expect(segredoConfere(ESPERADO, ESPERADO)).toBe(true);
    expect(segredoConfere("curto", ESPERADO)).toBe(false);
    expect(segredoConfere(ESPERADO + "x", ESPERADO)).toBe(false);
    expect(segredoConfere("", ESPERADO)).toBe(false);
  });
});

describe("avisarSegredoNaUrl", () => {
  beforeEach(() => _zerarAvisoParaTeste());

  it("aviso de pedido recusado com segredo na URL: uma vez a cada 10 minutos, sem o segredo no texto", () => {
    const log = vi.fn();
    expect(avisarSegredoNaUrl(1_000_000, log)).toBe(true);
    expect(avisarSegredoNaUrl(1_000_000 + 60_000, log)).toBe(false);
    expect(avisarSegredoNaUrl(1_000_000 + 11 * 60_000, log)).toBe(true);
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls[0][0]).toContain("x-cs-secret");
    expect(log.mock.calls[0][0]).not.toContain(ESPERADO);
  });
});
