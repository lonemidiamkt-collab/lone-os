import { describe, it, expect } from "vitest";
import { conferirLegenda, aberturasParecidas, chaveTelefone, primeiraLinha, telefonesDoTexto } from "@/lib/conteudo/conferir-legenda";

const contato = "Rua das Flores, 100, Centro, Cidade Exemplo/RJ · (21) 2000-1000";
const nivel = (r: ReturnType<typeof conferirLegenda>, codigo: string) => r.itens.find((i) => i.codigo === codigo)?.nivel;

describe("conferirLegenda", () => {
  it("legenda limpa passa sem erro", () => {
    const r = conferirLegenda({
      legenda: "Piso Areia por R$ 29,90 o m² no PIX. ☀️\n\nVem ver no showroom.\n\n📍 Rua das Flores, 100, Centro\n📲 (21) 2000-1000",
      contato, palavrasProibidas: ["quarto"], aberturasRecentes: ["QUER TROCAR O PISO AINDA ESTE ANO?"],
    });
    expect(r.temErro).toBe(false);
    expect(nivel(r, "contato")).toBe("ok");
    expect(nivel(r, "abertura_repetida")).toBe("ok");
  });

  it("asterisco de formatação é erro, inclusive solto", () => {
    expect(nivel(conferirLegenda({ legenda: "🔥 **Black da Loja** chegou", contato }), "asteriscos")).toBe("erro");
    expect(nivel(conferirLegenda({ legenda: "Oferta *válida* até sexta", contato }), "asteriscos")).toBe("erro");
  });

  it("sobra de modelo entre colchetes é erro", () => {
    const r = conferirLegenda({ legenda: "Caibro por [PREÇO DA ARTE]. Válido até [DATA].", contato });
    expect(r.temErro).toBe(true);
    expect(r.itens.find((i) => i.codigo === "colchetes")?.texto).toContain("[PREÇO DA ARTE]");
  });

  it("telefone de outro cliente é erro e diz de quem é", () => {
    const r = conferirLegenda({
      legenda: "Guarda-roupa Siena.\n📲 (22) 99000-0001",
      contato: "Av. Central, 50, Bairro Novo · (22) 99000-0002",
      telefonesDeOutros: [{ cliente: "Loja Vizinha", telefones: ["(22) 99000-0001"] }],
    });
    const item = r.itens.find((i) => i.codigo === "telefone_alheio");
    expect(item?.nivel).toBe("erro");
    expect(item?.texto).toContain("Loja Vizinha");
  });

  it("telefone desconhecido é só aviso", () => {
    const r = conferirLegenda({ legenda: "Chama no (22) 91234-5678", contato });
    expect(nivel(r, "telefone_fora_da_ficha")).toBe("aviso");
    expect(r.temErro).toBe(false);
  });

  it("sem contato no fim avisa e mostra o da ficha", () => {
    const r = conferirLegenda({ legenda: "Piso novo para o verão.", contato });
    const item = r.itens.find((i) => i.codigo === "contato");
    expect(item?.nivel).toBe("aviso");
    expect(item?.texto).toContain("2000-1000");
  });

  it("aceita o endereço sem telefone como contato", () => {
    const r = conferirLegenda({ legenda: "Vem ver.\n📍 Rua das Flores, 100", contato });
    expect(nivel(r, "contato")).toBe("ok");
  });

  it("ficha sem contato não finge que conferiu", () => {
    expect(nivel(conferirLegenda({ legenda: "Oi", contato: "" }), "contato")).toBe("aviso");
  });

  it("palavra proibida ignora acento e maiúscula, mas não pega pedaço de palavra", () => {
    expect(nivel(conferirLegenda({ legenda: "Piso para o seu QUARTO", contato, palavrasProibidas: ["quarto"] }), "palavra_proibida")).toBe("erro");
    expect(nivel(conferirLegenda({ legenda: "Porcelanato novo", contato, palavrasProibidas: ["porcelanato"] }), "palavra_proibida")).toBe("erro");
    expect(nivel(conferirLegenda({ legenda: "Quartos amplos", contato, palavrasProibidas: ["quarto"] }), "palavra_proibida")).toBe("ok");
  });

  it("abertura repetida vira aviso", () => {
    const r = conferirLegenda({
      legenda: "🔥 QUER TROCAR O PISO SEM GASTAR MUITO?\n\nTexto.",
      contato,
      aberturasRecentes: ["🚨 QUER TROCAR O PISO DA SUA CASA AINDA ESTE ANO?", "Sala bonita é conjunto."],
    });
    expect(nivel(r, "abertura_repetida")).toBe("aviso");
  });
});

describe("apoio", () => {
  it("telefone em formatos diferentes vira a mesma chave", () => {
    expect(chaveTelefone("(22) 99999-1234")).toBe(chaveTelefone("22999991234"));
    expect(telefonesDoTexto("(22) 2000-1417 / (22) 2000-7106")).toEqual(["20001417", "20007106"]);
  });
  it("primeira linha pula linha só de emoji", () => {
    expect(primeiraLinha("🎄✨\nAchadinho de Natal")).toBe("Achadinho de Natal");
  });
  it("aberturas diferentes não casam", () => {
    expect(aberturasParecidas("Sala bonita é conjunto.", "Piso novo por menos de R$ 25")).toBe(false);
  });
});
