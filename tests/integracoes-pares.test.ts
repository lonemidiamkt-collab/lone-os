// Completar o par Instagram ↔ Página (lib/integracoes/pares.ts, 23/12/2026). Ids inventados.
import { describe, it, expect } from "vitest";
import { completarPares, type ClienteDoPar } from "@/lib/integracoes/pares";
import type { Recurso } from "@/lib/integracoes/casamento";

const ig = (chave: string, pageId: string | null, username: string): Recurso => ({ tipo: "instagram", chave, nome: username, arroba: username, extra: { pageId, username } });
const cli = (id: string, o: Partial<ClienteDoPar> = {}): ClienteDoPar => ({ id, ativo: true, ig: null, pagina: null, arrobaPublica: null, ...o });

describe("completarPares", () => {
  const recursos = [ig("ig1", "pg1", "lojaum"), ig("ig2", "pg2", "lojadois"), ig("ig3", null, "semPagina")];

  it("IG sem Página: completa com a Página dona daquele IG", () => {
    expect(completarPares([cli("a", { ig: "ig1" })], recursos)).toEqual([
      { clientId: "a", campo: "fb_page_id", valor: "pg1", arroba: "lojaum", motivo: "Página do Instagram @lojaum já ligado" },
    ]);
  });

  it("Página sem IG: completa com o IG daquela Página", () => {
    const r = completarPares([cli("b", { pagina: "pg2" })], recursos);
    expect(r).toMatchObject([{ clientId: "b", campo: "ig_business_account_id", valor: "ig2", arroba: "lojadois" }]);
  });

  it("não completa quando a outra metade já é de outro cliente, quando há duplicata ou quando não sabe a Página", () => {
    expect(completarPares([cli("a", { ig: "ig1" }), cli("x", { ig: "outro", pagina: "pg1" })], recursos)).toEqual([]);
    expect(completarPares([cli("b", { pagina: "pg2" }), cli("y", { ig: "ig2", pagina: "pgY" })], recursos)).toEqual([]);
    expect(completarPares([cli("a", { ig: "ig1" }), cli("a2", { ig: "ig1" })], recursos)).toEqual([]);
    expect(completarPares([cli("c", { ig: "ig3" })], recursos)).toEqual([]);
    expect(completarPares([cli("d", { pagina: "pgNada" })], recursos)).toEqual([]);
  });

  it("Página com dois IGs: ambíguo, não escolhe", () => {
    expect(completarPares([cli("b", { pagina: "pg9" })], [ig("i1", "pg9", "um"), ig("i2", "pg9", "dois")])).toEqual([]);
  });

  it("cliente inativo, completo ou sem nada fica como está", () => {
    expect(completarPares([cli("a", { ig: "ig1", ativo: false }), cli("e", { ig: "ig2", pagina: "pg2" }), cli("f")], recursos)).toEqual([]);
  });

  it("@ público diferente do IG da Página: decisão da pessoa; igual: completa", () => {
    expect(completarPares([cli("b", { pagina: "pg2", arrobaPublica: "@outraloja" })], recursos)).toEqual([]);
    expect(completarPares([cli("b", { pagina: "pg2", arrobaPublica: "@LojaDois" })], recursos)).toHaveLength(1);
  });
});
