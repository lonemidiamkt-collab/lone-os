import { describe, it, expect } from "vitest";
import { planejarImportacao, mesmaRegra, type FichaDoMaterial } from "@/lib/cs/importar-ficha";

const base: FichaDoMaterial = {
  cliente: "Loja Exemplo",
  briefing: {
    resumo_estrategico: "Loja de piso.", tom_voz: "informal", pessoa_verbal: "voce", usa_emoji: true,
    produtos: ["Piso", "Revestimento"], contato: "Rua A, 10 · (22) 99999-0000",
    paleta_cores: [{ hex: "#c8102e", nome: "Vermelho" }, { hex: "vermelho", nome: "inválida" }],
  },
  ficha_guia_legendas: { voz: "Direta", abre: "Preço primeiro", estrutura: ["Produto", "Contato"], contato: "Rua A, 10 · (22) 99999-0000" },
  regras_para_cs_client_rules: [{ texto: "Apagar os ** antes de publicar", escopo: "social" }, { texto: "Sempre dizer se o preço é retirando ou entregando", escopo: "social" }],
  legendas_exemplo: { modelo_produto: "Piso por [PREÇO DA ARTE]. Manda a metragem.", modelo_institucional: "Desde 1990 na cidade. Vem conhecer.", publicadas: [{ texto: "**Oferta** imperdível de piso!!", data: "2026-12-01", formato: "Arte", curtidas: 3 }] },
  assuntos: { Piso: 10 },
  pendencias: ["Confirmar o bairro"],
};

describe("planejarImportacao", () => {
  it("cliente sem briefing: entra tudo, sem divergência", () => {
    const p = planejarImportacao(base, null, []);
    expect(p.divergencias).toEqual([]);
    expect(p.briefing.tom_voz).toBe("informal");
    expect(p.briefing.paleta_cores).toEqual([{ hex: "#C8102E", nome: "Vermelho" }]);
    expect(p.briefing.ficha_legenda).toMatchObject({ voz: "Direta", fecho: "Rua A, 10 · (22) 99999-0000" });
    expect(p.briefing.pendencias).toEqual(["Confirmar o bairro"]);
    expect(p.semMudanca).toBe(false);
  });

  it("campo divergente NÃO entra sem escolha e mostra os dois", () => {
    const p = planejarImportacao(base, { tom_voz: "misto", contato: "Rua B, 20 · (22) 98888-1111" }, []);
    expect(p.briefing.tom_voz).toBeUndefined();
    expect(p.divergencias.map((d) => d.campo).sort()).toEqual(["contato", "tom_voz"]);
    expect(p.divergencias.find((d) => d.campo === "tom_voz")).toEqual({ campo: "tom_voz", cadastro: "misto", material: "informal" });
  });

  it("com escolha, o campo segue a escolha", () => {
    const p = planejarImportacao(base, { tom_voz: "misto" }, [], { escolhas: { tom_voz: "material" } });
    expect(p.briefing.tom_voz).toBe("informal");
    const q = planejarImportacao(base, { tom_voz: "misto" }, [], { escolhas: { tom_voz: "cadastro" } });
    expect(q.briefing.tom_voz).toBeUndefined();
    expect(q.divergencias).toEqual([]);
  });

  it("valor conferido em outra fonte vale mais e vira o fecho", () => {
    const p = planejarImportacao(base, { contato: "Rua B" }, [], { fixar: { contato: "Rua A, 10 · (22) 97777-2222" } });
    expect(p.briefing.contato).toBe("Rua A, 10 · (22) 97777-2222");
    expect((p.briefing.ficha_legenda as { fecho: string }).fecho).toBe("Rua A, 10 · (22) 97777-2222");
    expect(p.divergencias.find((d) => d.campo === "contato")).toBeUndefined();
  });

  it("contato 'a confirmar' não vira fato", () => {
    const p = planejarImportacao({ ...base, briefing: { ...base.briefing, contato: "Centro. Telefone a confirmar" }, ficha_guia_legendas: { ...base.ficha_guia_legendas, contato: "Centro. Telefone a confirmar" } }, null, []);
    expect(p.briefing.contato).toBeUndefined();
    expect((p.briefing.ficha_legenda as { fecho: unknown }).fecho).toBeNull();
  });

  it("regra repetida não duplica", () => {
    const p = planejarImportacao(base, null, ["Apagar os asteriscos (**) antes de publicar a legenda"]);
    expect(p.regrasNovas.map((r) => r.texto)).toEqual(["Sempre dizer se o preço é retirando ou entregando"]);
    expect(p.regrasRepetidas).toHaveLength(1);
  });

  it("modelos do guia entram aprovados; publicadas entram desligadas", () => {
    const p = planejarImportacao(base, null, []);
    expect(p.modelos.filter((m) => m.aprovado).map((m) => m.tipo)).toEqual(["produto", "institucional"]);
    expect(p.modelos.find((m) => m.tipo === "publicada")).toMatchObject({ aprovado: false, origem: "publicada", curtidas: 3 });
  });

  it("cliente de saída só entra com ok", () => {
    expect(planejarImportacao(base, null, [], { saida: "2027-01-10" }).bloqueio).toMatch(/10\/01\/2027/);
    expect(planejarImportacao(base, null, [], { saida: "a confirmar" }).bloqueio).toMatch(/a confirmar/);
    expect(planejarImportacao(base, null, [], { saida: "2027-01-10", importarMesmoAssim: true }).bloqueio).toBeUndefined();
    expect(planejarImportacao(base, null, []).bloqueio).toBeUndefined();
  });

  it("nada novo = sem mudança", () => {
    const primeiro = planejarImportacao(base, null, []);
    expect(planejarImportacao(base, primeiro.briefing, []).semMudanca).toBe(true);
  });
});

describe("mesmaRegra", () => {
  it("pega a mesma lição escrita diferente e separa lições diferentes", () => {
    expect(mesmaRegra("Colocar o telefone em todas as legendas", "colocar o telefone em todas as legendas.")).toBe(true);
    expect(mesmaRegra("Nunca prometer resultado, cura ou emagrecimento", "Não prometer cura")).toBe(false);
    expect(mesmaRegra("Apagar os ** antes de publicar", "Usar setas para indicar o produto")).toBe(false);
  });
});

describe("somar e juntar (não é conflito)", () => {
  it("lista do cadastro fica, o novo entra sem repetir", () => {
    const p = planejarImportacao(base, { produtos: ["piso", "Tinta"] }, []);
    expect(p.briefing.produtos).toEqual(["piso", "Tinta", "Revestimento"]);
    expect(p.unidos).toContain("produtos");
    expect(p.divergencias.find((d) => d.campo === "produtos")).toBeUndefined();
  });
  it("texto do cadastro fica e a leitura entra marcada, uma vez só", () => {
    const p = planejarImportacao(base, { resumo_estrategico: "Cliente desde 2025, foco em anúncio." }, []);
    expect(p.briefing.resumo_estrategico).toBe("Cliente desde 2025, foco em anúncio.\n\n[Leitura do Instagram, 22/12/2026] Loja de piso.");
    const de_novo = planejarImportacao(base, { resumo_estrategico: p.briefing.resumo_estrategico }, []);
    expect(de_novo.briefing.resumo_estrategico).toBeUndefined();
  });
});

it("contato-modelo do onboarding conta como vazio", () => {
  const p = planejarImportacao(base, { contato: "Contato: [Informações não fornecidas]" }, []);
  expect(p.briefing.contato).toBe("Rua A, 10 · (22) 99999-0000");
  expect(p.divergencias).toEqual([]);
});
