import { describe, it, expect } from "vitest";
import { fichaParaPrompt, lerCamposFicha, modelosParaPrompt, planoParaPrompt } from "@/lib/cs/ficha-legenda";

describe("ficha de legenda", () => {
  it("lê o jsonb com tolerância", () => {
    expect(lerCamposFicha(null)).toEqual({});
    expect(lerCamposFicha("texto")).toEqual({});
    expect(lerCamposFicha({ voz: " Direta ", estrutura: ["Preço", "", null, "Contato"] })).toEqual({ voz: "Direta", abre: null, estrutura: ["Preço", "Contato"], fecho: null });
  });

  it("monta o texto com contato, pessoa verbal e pendência marcada como NÃO fato", () => {
    const t = fichaParaPrompt({
      nome: "Loja Exemplo", origem: "cadastro", voz: "Elegante", abre: "Pergunta", estrutura: ["Campanha", "Contato"],
      contato: "Centro · (21) 2000-1000", pessoaVerbal: "voce", usaEmoji: false, hashtags: ["#Cidade"],
      palavrasProibidas: ["quarto"], pendencias: ["Confirmar se o telefone pode ir na legenda"],
    });
    expect(t).toContain("CONTATO (fechar a legenda com isto, exatamente): Centro · (21) 2000-1000");
    expect(t).toContain("Trata o leitor por: você");
    expect(t).toContain("Emojis: não usar");
    expect(t).toContain("NUNCA escrever: quarto");
    expect(t).toMatch(/A CONFIRMAR.*NÃO use como fato/);
    expect(t).toContain("1. Campanha → 2. Contato");
  });

  it("sem contato manda não inventar", () => {
    expect(fichaParaPrompt({ nome: "X", origem: "guia-fixo" })).toContain("sem inventar telefone");
  });

  it("exemplos: até 3, com a ordem de não copiar e não deixar colchete", () => {
    const t = modelosParaPrompt(["a ".repeat(10), "b ".repeat(10), "c ".repeat(10), "d ".repeat(10)]);
    expect(t).toContain("NUNCA deixe nada entre colchetes");
    expect(t).toContain("exemplo 3");
    expect(t).not.toContain("exemplo 4");
    expect(modelosParaPrompt([])).toBe("");
  });

  it("plano do card só aparece quando há plano", () => {
    expect(planoParaPrompt({})).toBe("");
    expect(planoParaPrompt({ objetivo: "Vender piso", temaDoDia: "Área externa" })).toMatch(/Tema do dia.*Área externa[\s\S]*Objetivo do post: Vender piso/);
  });
});
