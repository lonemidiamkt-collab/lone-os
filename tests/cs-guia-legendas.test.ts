/**
 * QA: Guia de Legendas (lib/cs/guia-legendas) — o matcher de ficha por cliente e o método.
 * Garante que a ficha certa (voz + CONTATO) casa pelo nome, sem trocar cliente parecido.
 */

import { describe, it, expect } from "vitest";
import { METODO_LEGENDA, fichaDoCliente, acharFicha } from "@/lib/cs/guia-legendas";

describe("METODO_LEGENDA", () => {
  it("tem as âncoras do guia (contato sempre + anatomia)", () => {
    expect(METODO_LEGENDA).toContain("FECHA COM CONTATO");
    expect(METODO_LEGENDA).toContain("Gancho");
    expect(METODO_LEGENDA).toContain("CONTATO");
  });
});

describe("fichaDoCliente", () => {
  it("casa por nome e traz o contato exato", () => {
    const f = fichaDoCliente("Imperio dos Pisos");
    expect(f).toContain("Império dos Pisos");
    expect(f).toContain("99610-3383");
    expect(f).toContain("CONTATO");
  });

  it("Engetec → simulação/energia solar", () => {
    expect(fichaDoCliente("Engetec")).toContain("99715-7096");
  });

  it("não confunde Madeirão Móveis com Madeirão Madeiras (telefones diferentes)", () => {
    const moveis = fichaDoCliente("Madeirão Móveis");
    expect(moveis).toContain("99974-7847");
    expect(moveis).not.toContain("99751-8669");
  });

  it("cliente sem ficha → null", () => {
    expect(fichaDoCliente("Cliente Aleatório XPTO")).toBeNull();
  });
});

describe("acharFicha: casamento de nomes (22/12/2026)", () => {
  // Nomes inventados com as mesmas armadilhas dos nomes reais do cadastro.
  const fichas = {
    lojaazulpisos: { nome: "Loja Azul" },
    oteroautopecas: { nome: "Otero (autopeças)" },
    tero: { nome: "Tero" },
    boticalismanipulacao: { nome: "Botica Lis Manipulação" },
    madeirasul: { nome: "Madeira Sul Madeiras" },
    madeirasulmoveis: { nome: "Madeira Sul Móveis" },
  };
  const casos: Array<[string, string | null]> = [
    ["Loja Azul Decorações", "Loja Azul"], // o cadastro tem mais palavras que a ficha
    ["Tero Distribuidora e Logística", "Tero"], // nome curto: não pode cair na ficha que o contém no meio
    ["Tero", "Tero"],
    ["OTERO AUTO PEÇAS", "Otero"],
    ["Drogaria - Botica Lis Manipulação", "Botica Lis"], // nome longo no meio
    ["Madeira Sul Madeira", "Madeira Sul Madeiras"],
    ["MADEIRA SUL MÓVEIS", "Madeira Sul Móveis"], // o casamento mais longo ganha
    ["Cliente Sem Ficha", null],
    ["Ab", null],
  ];
  it.each(casos)("%s → %s", (nome, esperado) => {
    const f = acharFicha(nome, fichas);
    if (esperado === null) expect(f).toBeNull();
    else expect(f?.nome.startsWith(esperado)).toBe(true);
  });
});
