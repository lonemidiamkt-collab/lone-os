import { describe, expect, it } from "vitest";
import { codigoValido, fraseDoErroDoLink, linkNovaSenha, problemaDaSenha } from "@/lib/auth/nova-senha";

describe("troca de senha por link", () => {
  it("aceita só o código de recuperação inteiro", () => {
    expect(codigoValido("a".repeat(56))).toBe(true);
    expect(codigoValido("abc")).toBe(false);
    expect(codigoValido("zz".repeat(30))).toBe(false);
    expect(codigoValido(undefined)).toBe(false);
  });
  it("monta o link na tela pública", () => {
    expect(linkNovaSenha("https://painel.exemplo.com/", "ab12".repeat(14))).toBe(`https://painel.exemplo.com/nova-senha?t=${"ab12".repeat(14)}`);
  });
  it("confere a senha escolhida", () => {
    expect(problemaDaSenha("curta")).toMatch(/pelo menos 8/);
    expect(problemaDaSenha(" senhaboa1")).toMatch(/espaço/);
    expect(problemaDaSenha("senhaboa1", "senhaboa2")).toMatch(/iguais/);
    expect(problemaDaSenha("x".repeat(73))).toMatch(/72/);
    expect(problemaDaSenha("senhaboa1", "senhaboa1")).toBeNull();
  });
  it("explica o link vencido sem jargão", () => {
    expect(fraseDoErroDoLink("Email link is invalid or has expired")).toMatch(/já foi usado ou venceu/);
    expect(fraseDoErroDoLink("User is banned")).toMatch(/bloqueado/);
    expect(fraseDoErroDoLink(null)).toMatch(/Tente de novo/);
  });
});
