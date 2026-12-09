// tests/portal-link-celular.test.ts — 09/12/2026. "Link expirado" no celular: em produção, todos os casos eram o
// link CORTADO (8 caracteres, parando no 1º hífen; 4 caracteres) aberto no Safari do iPhone — o toque longo no
// campo do link, na ficha, seleciona só até o hífen. UUIDs inventados.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { aparelhoDoLog, motivoDoInvalido, uuidComSobra } from "@/lib/portal/token";

const U = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

describe("uuidComSobra", () => {
  it("link inteiro com sobra no fim vira o link limpo", () => {
    expect(uuidComSobra(`${U}.`)).toBe(U);
    expect(uuidComSobra(`${U})`)).toBe(U);
    expect(uuidComSobra(`${U}%20`)).toBe(U);
    expect(uuidComSobra(`${U}%E2%80%8B`)).toBe(U); // caractere invisível
    expect(uuidComSobra(`${U.toUpperCase()}x`)).toBe(U);
  });
  it("link certo, cortado ou errado: nada a corrigir", () => {
    expect(uuidComSobra(U)).toBeNull();
    expect(uuidComSobra(U.slice(0, 8))).toBeNull();
    expect(uuidComSobra("qualquer-coisa")).toBeNull();
    expect(uuidComSobra("")).toBeNull();
  });
});

describe("registro de quem não entrou", () => {
  it("motivo: cortado, formato ou não liberado", () => {
    expect(motivoDoInvalido(U.slice(0, 8))).toBe("cortado");
    expect(motivoDoInvalido(U.slice(0, 4))).toBe("cortado");
    expect(motivoDoInvalido("zzzz")).toBe("formato");
    expect(motivoDoInvalido(U)).toBe("nao_liberado");
  });
  it("aparelho em família, nunca o user-agent inteiro", () => {
    const safari = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1";
    const app = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
    expect(aparelhoDoLog(safari)).toBe("iphone-safari");
    expect(aparelhoDoLog(app)).toBe("iphone-app");
    expect(aparelhoDoLog("Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36")).toBe("android");
    expect(aparelhoDoLog("Mozilla/5.0 (Macintosh) Safari/605")).toBe("computador");
    expect(aparelhoDoLog(null)).toBe("desconhecido");
  });
  it("a página registra o motivo sem o token e redireciona o link com sobra", () => {
    const p = readFileSync("app/portal/[token]/page.tsx", "utf8");
    expect(p).toMatch(/console\.warn\(`\[portal\] link não abriu: motivo=\$\{motivoDoInvalido\(token\)\} tamanho=/);
    expect(p).not.toMatch(/link não abriu[^`]*\$\{token\}/);
    expect(p).toMatch(/if \(limpo\) redirect\(`\/portal\/\$\{limpo\}`\)/);
  });
});

describe("campo do link na ficha (celular)", () => {
  it("seleciona o link inteiro (setSelectionRange) e o botão diz Copiar também no celular", () => {
    const f = readFileSync("components/client/ficha/PortalDoCliente.tsx", "utf8");
    expect(f).toMatch(/el\.setSelectionRange\(0, el\.value\.length\)/);
    expect(f).toMatch(/onFocus=\{selecionarTudo\} onClick=\{selecionarTudo\}/);
    expect(f).not.toMatch(/hidden sm:inline">\{copiado \? "Copiado" : "Copiar"\}/);
  });
});
