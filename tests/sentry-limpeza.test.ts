// O que não pode chegar ao Sentry: token de link do cliente, cookie, Authorization e segredo de query
// (auditoria de segurança, 01/12/2026). Dados inventados.
import { describe, it, expect } from "vitest";
import { limparUrl, limparEvento, limparBreadcrumb, OCULTO, TOKEN_OCULTO } from "@/lib/obs/sentry-limpeza";

const UUID = "0f1e2d3c-4b5a-4968-8776-655443322110";
const OB = "ob-00112233445566778899aabbccddeeff";

describe("limparUrl", () => {
  it("tira o token do portal, da ficha e do onboarding", () => {
    expect(limparUrl(`https://painel.exemplo.test/portal/${UUID}`)).toBe(`https://painel.exemplo.test/portal/${TOKEN_OCULTO}`);
    expect(limparUrl(`/ficha/${UUID}`)).toBe(`/ficha/${TOKEN_OCULTO}`);
    expect(limparUrl(`/onboarding/${OB}`)).toBe(`/onboarding/${TOKEN_OCULTO}`);
    expect(limparUrl(`/onboarding/acesso/${OB}`)).toBe(`/onboarding/acesso/${TOKEN_OCULTO}`);
  });

  it("tira o token também das rotas de API e mantém o resto do caminho", () => {
    expect(limparUrl(`/api/portal/${UUID}/snapshot?mes=2026-11`)).toBe(`/api/portal/${TOKEN_OCULTO}/snapshot?mes=2026-11`);
    expect(limparUrl(`/api/ficha/${UUID}/access`)).toBe(`/api/ficha/${TOKEN_OCULTO}/access`);
    expect(limparUrl(`/api/trafego/vendas/portal/${UUID}`)).toBe(`/api/trafego/vendas/portal/${TOKEN_OCULTO}`);
  });

  it("não mexe nas rotas do app que não são token", () => {
    expect(limparUrl("/clients/abc/portal/rotate")).toBe("/clients/abc/portal/rotate");
    expect(limparUrl("/api/onboarding/cnpj")).toBe("/api/onboarding/cnpj");
    expect(limparUrl("/api/onboarding/acesso")).toBe("/api/onboarding/acesso");
    expect(limparUrl("/api/clients/abc/ficha-viva/pdf")).toBe("/api/clients/abc/ficha-viva/pdf");
  });

  it("tira secret, token e access_token da query", () => {
    expect(limparUrl("/api/cs/inbound?secret=s3gr3d0&x=1")).toBe(`/api/cs/inbound?secret=${OCULTO}&x=1`);
    expect(limparUrl("/api/onboarding?token=ob-abc123")).toBe(`/api/onboarding?token=${OCULTO}`);
    expect(limparUrl("https://graph.exemplo.test/v1?fields=a&access_token=EAAxyz")).toBe(`https://graph.exemplo.test/v1?fields=a&access_token=${OCULTO}`);
  });

  it("limpa a URL dentro de uma frase de erro", () => {
    expect(limparUrl(`Falhou ao buscar /api/portal/${UUID}/crm (500)`)).toBe(`Falhou ao buscar /api/portal/${TOKEN_OCULTO}/crm (500)`);
  });
});

describe("limparEvento", () => {
  it("tira cookies, Authorization e o segredo do webhook do request", () => {
    const ev = limparEvento({
      request: {
        url: `https://painel.exemplo.test/onboarding/${OB}`,
        query_string: "secret=abc&pagina=2",
        cookies: { "sb-access-token": "jwt-falso" },
        headers: {
          Cookie: "sb=1", authorization: "Bearer jwt-falso", "x-cs-secret": "abc",
          referer: `https://painel.exemplo.test/portal/${UUID}`, "user-agent": "Teste/1.0",
        },
        data: { contact_cpf: "000.000.000-00", password: "x", nome: "Loja Exemplo" },
      },
    });
    expect(ev.request.url).toBe(`https://painel.exemplo.test/onboarding/${TOKEN_OCULTO}`);
    expect(ev.request.query_string).toBe(`secret=${OCULTO}&pagina=2`);
    expect(ev.request).not.toHaveProperty("cookies");
    expect(ev.request.headers).toEqual({ referer: `https://painel.exemplo.test/portal/${TOKEN_OCULTO}`, "user-agent": "Teste/1.0" });
    expect(ev.request.data).toEqual({ nome: "Loja Exemplo" });
  });

  it("aceita query como objeto e como lista de pares", () => {
    expect(limparEvento({ request: { query_string: { token: "t", a: "1" } } }).request.query_string).toEqual({ token: OCULTO, a: "1" });
    expect(limparEvento({ request: { query_string: [["access_token", "t"], ["a", "1"]] } }).request.query_string)
      .toEqual([["access_token", OCULTO], ["a", "1"]]);
  });

  it("limpa transação, mensagem, exceção, breadcrumbs e spans", () => {
    const ev = limparEvento({
      transaction: `GET /portal/${UUID}`,
      message: `abriu /ficha/${UUID}`,
      exception: { values: [{ type: "Error", value: `fetch /api/portal/${UUID}/google falhou` }] },
      breadcrumbs: [
        { category: "navigation", data: { from: "/", to: `/portal/${UUID}` } },
        { category: "fetch", data: { url: "/api/cs/inbound?secret=abc", method: "POST" } },
      ],
      spans: [{ description: `GET /api/ficha/${UUID}/growth`, data: { url: `/api/ficha/${UUID}/growth`, "http.query": "token=abc" } }],
      contexts: { trace: { data: { url: `/onboarding/${OB}` } } },
      user: { id: "u1", ip_address: "192.0.2.1" },
    });
    expect(ev.transaction).toBe(`GET /portal/${TOKEN_OCULTO}`);
    expect(ev.message).toBe(`abriu /ficha/${TOKEN_OCULTO}`);
    expect(ev.exception.values[0].value).toBe(`fetch /api/portal/${TOKEN_OCULTO}/google falhou`);
    expect(ev.breadcrumbs[0].data.to).toBe(`/portal/${TOKEN_OCULTO}`);
    expect(ev.breadcrumbs[1].data.url).toBe(`/api/cs/inbound?secret=${OCULTO}`);
    expect(ev.spans[0].description).toBe(`GET /api/ficha/${TOKEN_OCULTO}/growth`);
    expect(ev.spans[0].data.url).toBe(`/api/ficha/${TOKEN_OCULTO}/growth`);
    expect(ev.spans[0].data["http.query"]).toBe(`token=${OCULTO}`);
    expect(ev.contexts.trace.data.url).toBe(`/onboarding/${TOKEN_OCULTO}`);
    expect(ev.user).toEqual({ id: "u1" });
  });

  it("não altera o evento original", () => {
    const original = { request: { url: `/portal/${UUID}`, cookies: { a: "1" } } };
    limparEvento(original);
    expect(original.request.url).toBe(`/portal/${UUID}`);
    expect(original.request.cookies).toEqual({ a: "1" });
  });

  it("evento sem request passa sem erro", () => {
    expect(limparEvento({ message: "ok" })).toEqual({ message: "ok" });
    expect(limparEvento(null)).toBeNull();
  });
});

describe("limparBreadcrumb", () => {
  it("limpa a mensagem do console e os dados", () => {
    const b = limparBreadcrumb({ category: "console", message: `abrindo /onboarding/${OB}`, data: { authorization: "Bearer x" } });
    expect(b.message).toBe(`abrindo /onboarding/${TOKEN_OCULTO}`);
    expect(b.data).toEqual({ authorization: OCULTO });
  });
});
