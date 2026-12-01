// Cabeçalhos de segurança do next.config (auditoria 01/12/2026).
import { describe, it, expect } from "vitest";
import { cabecalhosDeSeguranca, ROTAS_COM_TOKEN } from "@/lib/seguranca/cabecalhos";

const regras = cabecalhosDeSeguranca();
const geral = regras[0];
const valor = (chave: string) => geral.headers.find((h) => h.key === chave)?.value;

describe("cabeçalhos de segurança", () => {
  it("a regra geral vale para todo caminho e vem primeiro", () => {
    expect(geral.source).toBe("/:path*");
  });

  it("tem nosniff, referrer estrito, frame-ancestors e Permissions-Policy", () => {
    expect(valor("X-Content-Type-Options")).toBe("nosniff");
    expect(valor("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(valor("Content-Security-Policy")).toBe("frame-ancestors 'self'");
    expect(valor("X-Frame-Options")).toBe("SAMEORIGIN");
    const pp = valor("Permissions-Policy") ?? "";
    expect(pp).toContain("camera=()");
    expect(pp).toContain("microphone=()");
    // A aba Rota embute um app com allow="geolocation" e a tela de metas usa tela cheia.
    expect(pp).not.toContain("geolocation");
    expect(pp).not.toContain("fullscreen");
  });

  it("a CSP aplicada só trava o iframe (o CSP completo não entrou)", () => {
    expect(valor("Content-Security-Policy")).not.toMatch(/script-src|default-src/);
    expect(geral.headers.some((h) => h.key === "Content-Security-Policy-Report-Only")).toBe(false);
  });

  it("não manda HSTS (vai na Cloudflare)", () => {
    for (const r of regras) expect(r.headers.some((h) => h.key.toLowerCase() === "strict-transport-security")).toBe(false);
  });

  it("portal, ficha e onboarding saem sem Referer, e DEPOIS da regra geral (a última ganha)", () => {
    for (const rota of ["/portal/:path*", "/ficha/:path*", "/onboarding/:path*"]) {
      const i = regras.findIndex((r) => r.source === rota);
      expect(i).toBeGreaterThan(0);
      expect(regras[i].headers).toEqual([{ key: "Referrer-Policy", value: "no-referrer" }]);
    }
    expect(ROTAS_COM_TOKEN).toContain("/portal-preview/:path*");
  });
});
