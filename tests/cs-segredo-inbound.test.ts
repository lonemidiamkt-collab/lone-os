// Segredo do webhook /api/cs/inbound (auditoria 01/12/2026): header x-cs-secret em tempo constante;
// a URL (?secret=) segue aceita por enquanto, com aviso no log. Segredos inventados.
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  conferirSegredoInbound, segredoConfere, avisarSegredoNaUrl, _zerarAvisoParaTeste, HEADER_SEGREDO,
} from "@/lib/cs/segredo-inbound";

const ESPERADO = "segredo-de-teste-123";
const h = (v?: string) => new Headers(v === undefined ? {} : { [HEADER_SEGREDO]: v });
const q = (v?: string) => new URLSearchParams(v === undefined ? "" : `secret=${encodeURIComponent(v)}`);

describe("conferirSegredoInbound", () => {
  it("header certo passa, e diz que veio pelo header", () => {
    expect(conferirSegredoInbound(h(ESPERADO), q(), ESPERADO)).toEqual({ ok: true, via: "header" });
  });

  it("header errado é recusado mesmo com a URL certa (o header manda)", () => {
    expect(conferirSegredoInbound(h("outro"), q(ESPERADO), ESPERADO)).toEqual({ ok: false, motivo: "errado" });
  });

  it("FALLBACK (retirar depois da troca na Evolution): URL certa passa, marcada como 'url'", () => {
    expect(conferirSegredoInbound(h(), q(ESPERADO), ESPERADO)).toEqual({ ok: true, via: "url" });
  });

  it("URL errada, nada ou segredo não configurado: recusa", () => {
    expect(conferirSegredoInbound(h(), q("errado"), ESPERADO).ok).toBe(false);
    expect(conferirSegredoInbound(h(), q(), ESPERADO)).toEqual({ ok: false, motivo: "ausente" });
    expect(conferirSegredoInbound(h(ESPERADO), q(), undefined)).toEqual({ ok: false, motivo: "sem_config" });
    expect(conferirSegredoInbound(h(ESPERADO), q(), "")).toEqual({ ok: false, motivo: "sem_config" });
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

  it("avisa uma vez a cada 10 minutos, sem o segredo no texto", () => {
    const log = vi.fn();
    expect(avisarSegredoNaUrl(1_000_000, log)).toBe(true);
    expect(avisarSegredoNaUrl(1_000_000 + 60_000, log)).toBe(false);
    expect(avisarSegredoNaUrl(1_000_000 + 11 * 60_000, log)).toBe(true);
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls[0][0]).toContain("x-cs-secret");
    expect(log.mock.calls[0][0]).not.toContain(ESPERADO);
  });
});
