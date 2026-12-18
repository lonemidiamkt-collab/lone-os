// tests/portal-link-sem-hifen.test.ts — 09/12/2026. Os links cortados no iPhone paravam sempre onde começava um
// trecho com cara de telefone ("…-1234-5678…"). O link passa a sair sem hífens; os antigos continuam abrindo.
// UUIDs inventados.
import { describe, expect, it } from "vitest";
import { urlDoPortal } from "@/lib/portal/link";
import { motivoDoInvalido, pareceLinkCortado, tokenCanonico, uuidComSobra } from "@/lib/portal/token";

const U = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const SEM = U.replace(/-/g, "");

describe("link sem hífens", () => {
  it("o link que sai não tem hífen", () => {
    expect(urlDoPortal(U, "https://resultados.exemplo.com")).toBe(`https://resultados.exemplo.com/portal/${SEM}`);
    expect(urlDoPortal(U.toUpperCase(), "https://r.exemplo.com")).toBe(`https://r.exemplo.com/portal/${SEM}`);
    expect(urlDoPortal("abc", "https://r.exemplo.com/")).toBe("https://r.exemplo.com/portal/abc");
  });
  it("link sem hífens com sobra no fim vai para o link limpo", () => {
    expect(uuidComSobra(`${SEM}.`)).toBe(U);
    expect(uuidComSobra(`${SEM}%20`)).toBe(U);
  });
  it("link antigo, com hífens e sem sobra, abre direto (sem redirecionar)", () => {
    expect(uuidComSobra(U)).toBeNull();
  });
  // 11/12/2026: o 307 do link sem hífens passava dentro do fetch do service worker (public/sw.js), que o WebKit pode
  // tratar mal. Os 32 caracteres abrem direto: a leitura do banco aceita os dois formatos.
  it("link sem hífens e sem sobra abre direto (sem 307) e lê o mesmo cliente", () => {
    expect(uuidComSobra(SEM)).toBeNull();
    expect(uuidComSobra(SEM.toUpperCase())).toBeNull();
    expect(tokenCanonico(SEM)).toBe(U);
    expect(tokenCanonico(SEM.toUpperCase())).toBe(U);
    expect(tokenCanonico(U.toUpperCase())).toBe(U);
    expect(tokenCanonico("abc")).toBe("abc");
    expect(tokenCanonico(`${SEM}ab`)).toBe(`${SEM}ab`);
    expect(motivoDoInvalido(SEM)).toBe("nao_liberado");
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
