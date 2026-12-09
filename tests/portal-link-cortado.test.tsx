import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// 01/12/2026: iPhones abriram o link do painel com só o começo do código (10 caracteres em 16/11, 8 em
// 30/11) e viam "link expirado ou inválido". Começo de UUID é link cortado: a tela pede o link de novo.

vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: {} }));

import { pareceLinkCortado } from "@/lib/portal/token";
import PortalLinkCortado, { PEDIDO_LINK_DE_NOVO } from "@/components/portal/PortalLinkCortado";

const LINK = "5b0c6a2e-8f1d-4c3a-9e7b-2d4f6a8c0e1f";

describe("pareceLinkCortado", () => {
  it("o começo do código, com ou sem hífen no fim, é link cortado", () => {
    expect(pareceLinkCortado(LINK.slice(0, 8))).toBe(true);
    expect(pareceLinkCortado(LINK.slice(0, 9))).toBe(true);
    expect(pareceLinkCortado(LINK.slice(0, 10))).toBe(true);
    expect(pareceLinkCortado(LINK.slice(0, 35))).toBe(true);
    expect(pareceLinkCortado(LINK.slice(0, 4).toUpperCase())).toBe(true);
  });

  it("o link inteiro não é cortado (link inteiro que não abre é inválido de verdade)", () => {
    expect(pareceLinkCortado(LINK)).toBe(false);
  });

  it("texto que não é começo de UUID segue como link inválido", () => {
    // "5b0c6a2e8f1d" (hexadecimal colado) saiu da lista em 09/12/2026: o link agora vai sem hífens, e o começo dele é corte.
    for (const t of ["", "abc", "teste", ".env", "wp-login.php", "5b0c6a2e--8f1d", "5b0c6a2e-8f1dz"]) {
      expect(pareceLinkCortado(t)).toBe(false);
    }
  });
});

describe("PortalLinkCortado", () => {
  it("diz que o link veio incompleto e abre o WhatsApp com o pedido escrito", () => {
    const html = renderToStaticMarkup(<PortalLinkCortado />);
    expect(html).toContain("Esse link chegou incompleto");
    expect(html).not.toContain("expirado");
    expect(html).toContain(`?text=${encodeURIComponent(PEDIDO_LINK_DE_NOVO)}`);
    expect(html).toContain("noindex");
  });
});
