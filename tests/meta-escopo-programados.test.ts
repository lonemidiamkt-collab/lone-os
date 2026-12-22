// @vitest-environment node
// tests/meta-escopo-programados.test.ts — 22/12/2026.
//
// Ler os posts programados das Páginas precisa de pages_manage_posts. Em 09/08 a Meta recusou essa permissão
// ("Invalid Scopes") e, como ela estava no login principal, ninguém conseguia reconectar a Meta. Por isso ela
// é pedida num botão à parte. Este teste trava a volta dela ao login de sempre.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ESCOPO_PROGRAMADOS, ESCOPOS_LOGIN, descreverEscopos } from "@/lib/meta/troca-token";

describe("permissão dos programados", () => {
  it("fica fora do login principal", () => {
    expect(ESCOPO_PROGRAMADOS).toBe("pages_manage_posts");
    expect(ESCOPOS_LOGIN as readonly string[]).not.toContain(ESCOPO_PROGRAMADOS);
    const hook = readFileSync("lib/meta/useMetaAds.ts", "utf8");
    const scopes = hook.match(/const SCOPES = "([^"]+)"/)?.[1] ?? "";
    expect(scopes.split(",")).not.toContain(ESCOPO_PROGRAMADOS);
  });

  it("tem frase para o que segura", () => {
    expect(descreverEscopos([ESCOPO_PROGRAMADOS])).toContain("programados");
  });

  it("a leitura trata a falta da permissão como falha, não como zero", () => {
    const leitura = readFileSync("lib/meta/agendados-server.ts", "utf8");
    expect(leitura).toMatch(/permissaoNegada\(token\)/);
  });
});
