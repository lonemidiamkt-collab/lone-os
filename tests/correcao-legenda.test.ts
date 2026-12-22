import { describe, it, expect } from "vitest";
import { compararLegendas, mensagemCorrecao, pareceFatoDoPost } from "@/lib/conteudo/correcao-legenda";

const ia = "🔥 QUER TROCAR O PISO AINDA ESTE ANO?\n\nPiso Areia 60x60 por R$ 29,90 o m² no PIX.\nConfira já na nossa loja!\n\n📍 Rua das Flores, 100";

describe("compararLegendas", () => {
  it("só emoji, espaço e maiúscula não contam", () => {
    const final = "QUER TROCAR O PISO AINDA ESTE ANO?\nPiso Areia 60x60 por R$ 29,90 o m² no PIX.\nConfira já na nossa loja!\n📍 Rua das Flores, 100";
    expect(compararLegendas(ia, final)).toMatchObject({ relevante: false, mudanca: 0 });
  });
  it("trocar só o preço é ajuste do post, não jeito de escrever", () => {
    expect(compararLegendas(ia, ia.replace("29,90", "27,90")).relevante).toBe(false);
  });
  it("reescrever a abertura e o fecho é relevante e diz o que saiu e entrou", () => {
    const final = "Sala nova para o verão.\n\nPiso Areia 60x60 por R$ 29,90 o m² no PIX.\nVem ver de perto.\n\n📍 Rua das Flores, 100";
    const c = compararLegendas(ia, final);
    expect(c.relevante).toBe(true);
    expect(c.tirou.join(" | ")).toContain("quer trocar");
    expect(c.pos.join(" | ")).toContain("vem ver de perto");
  });
  it("texto vazio não compara", () => {
    expect(compararLegendas("", "x").relevante).toBe(false);
  });
});

describe("pareceFatoDoPost", () => {
  it("preço, data, telefone e medida são fato do post", () => {
    for (const t of ["Usar R$ 29,90", "Postar até 10/01", "Chamar no (22) 99999", "Piso 60 m²", "Código 12345"]) expect(pareceFatoDoPost(t)).toBe(true);
  });
  it("jeito de escrever não é", () => {
    expect(pareceFatoDoPost("Não abrir com pergunta em caixa alta")).toBe(false);
  });
});

it("a mensagem para a IA leva as regras atuais e as duas versões", () => {
  const c = compararLegendas(ia, "Sala nova.\n📍 Rua das Flores, 100");
  const m = mensagemCorrecao({ cliente: "Loja Exemplo", ia, final: "Sala nova.", c, regrasAtuais: ["Sem emoji"] });
  expect(m).toContain("Sem emoji");
  expect(m).toContain("LEGENDA DA IA");
  expect(m).toContain("DEPOIS DA CORREÇÃO");
});
