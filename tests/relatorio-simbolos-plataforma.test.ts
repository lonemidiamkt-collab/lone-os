// 01/12/2026, pedido da direção: cada página do relatório mensal com o símbolo da plataforma no título
// (Meta, Google Ads, Perfil da Empresa no Google/Maps e Instagram).

import { describe, it, expect } from "vitest";
import { olhoComSimbolo, simboloPlataforma, CSS_SIMBOLOS } from "@/lib/reports/simbolosPlataforma";

describe("símbolos das plataformas", () => {
  it("cada plataforma tem o seu desenho, sem depender de arquivo de fora", () => {
    for (const p of ["meta", "google", "maps", "instagram"] as const) {
      const html = simboloPlataforma(p);
      expect(html).toContain(`data-plataforma="${p}"`);
      expect(html).toContain("<svg");
      expect(html).not.toMatch(/https?:\/\//);
    }
  });

  it("o título mantém o texto inteiro e a cor da página", () => {
    const html = olhoComSimbolo("google", "Google Ads · 9 a 15 nov 2026", "olho-google");
    expect(html).toContain("Google Ads · 9 a 15 nov 2026");
    expect(html).toContain("olho-google");
    expect(html).toContain('data-plataforma="google"');
    expect(CSS_SIMBOLOS).toContain(".olho-simbolo");
  });
});
