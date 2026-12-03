// @vitest-environment node
// tests/contrato-pdf-link-assinado.test.ts — 03/12/2026.
// O card do contrato abria `pdf_url` direto ("/storage/v1/object/public/contracts/…"). O bucket `contracts` é
// privado: o servidor devolvia o JSON "Bucket not found" e o navegador baixava "contrato-v1-….json". Agora os
// botões PDF e baixar pedem um link assinado (5 min, com registro no vault_access_log), como a página Contratos.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolveRef } from "@/lib/storage/ref";

const fonte = readFileSync("components/ContractGenerator.tsx", "utf8");

describe("PDF do contrato no card da ficha", () => {
  it("não abre mais o pdf_url direto (endereço público de bucket privado)", () => {
    expect(fonte).not.toMatch(/href=\{c\.pdfUrl\}/);
  });

  it("PDF e baixar passam pelo link assinado, o baixar com download", () => {
    expect(fonte).toMatch(/handleViewSigned\(c\.pdfUrl!, \{ rotulo: "o PDF do contrato" \}\)/);
    expect(fonte).toMatch(/handleViewSigned\(c\.pdfUrl!, \{ download: true, rotulo: "o PDF do contrato" \}\)/);
    expect(fonte).toMatch(/body: JSON\.stringify\(\{ path: signedPath, download: !!o\.download \}\)/);
  });

  it("o formato gravado vira o bucket privado contracts, que a rota de link assinado aceita", () => {
    const ref = resolveRef("/storage/v1/object/public/contracts/cliente-teste/contrato-v1-1700000000000.pdf");
    expect(ref).toEqual({ bucket: "contracts", path: "cliente-teste/contrato-v1-1700000000000.pdf" });
    const rota = readFileSync("app/api/storage/signed-url/route.ts", "utf8");
    expect(rota).toMatch(/ALLOWED_BUCKETS = new Set\(\[[^\]]*"contracts"/);
  });
});
