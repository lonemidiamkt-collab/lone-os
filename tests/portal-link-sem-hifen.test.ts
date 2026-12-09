// tests/portal-link-sem-hifen.test.ts — 09/12/2026. Os links cortados no iPhone paravam sempre onde começava um
// trecho com cara de telefone ("…-1234-5678…"). O link passa a sair sem hífens; os antigos continuam abrindo.
// UUIDs inventados.
import { describe, expect, it } from "vitest";
import { urlDoPortal } from "@/lib/portal/link";
import { motivoDoInvalido, pareceLinkCortado, uuidComSobra } from "@/lib/portal/token";

const U = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const SEM = U.replace(/-/g, "");

describe("link sem hífens", () => {
  it("o link que sai não tem hífen", () => {
    expect(urlDoPortal(U, "https://resultados.exemplo.com")).toBe(`https://resultados.exemplo.com/portal/${SEM}`);
    expect(urlDoPortal(U.toUpperCase(), "https://r.exemplo.com")).toBe(`https://r.exemplo.com/portal/${SEM}`);
    expect(urlDoPortal("abc", "https://r.exemplo.com/")).toBe("https://r.exemplo.com/portal/abc");
  });
  it("a página leva o link sem hífens (com ou sem sobra) ao UUID", () => {
    expect(uuidComSobra(SEM)).toBe(U);
    expect(uuidComSobra(SEM.toUpperCase())).toBe(U);
    expect(uuidComSobra(`${SEM}.`)).toBe(U);
    expect(uuidComSobra(`${SEM}%20`)).toBe(U);
  });
  it("link antigo, com hífens e sem sobra, abre direto (sem redirecionar)", () => {
    expect(uuidComSobra(U)).toBeNull();
  });
  it("hexadecimal comprido demais não vira UUID", () => {
    expect(uuidComSobra(`${SEM}ab`)).toBeNull();
  });
  it("o começo do link sem hífens é link cortado", () => {
    expect(pareceLinkCortado(SEM.slice(0, 10))).toBe(true);
    expect(pareceLinkCortado(SEM.slice(0, 31))).toBe(true);
    expect(motivoDoInvalido(SEM.slice(0, 12))).toBe("cortado");
    expect(pareceLinkCortado("abc")).toBe(false);
    expect(pareceLinkCortado("zzzzzzzz")).toBe(false);
  });
});
