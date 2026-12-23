import { describe, expect, it } from "vitest";
import {
  aprendizadoParaPrompt, fonteDoAutor, lerCategorias, lerCausa, lerClassificacao, mensagemClassificar, resumirAprendizado,
  CATEGORIAS_AJUSTE, SCHEMA_CLASSIFICAR, type AjusteLido,
} from "@/lib/conteudo/ajustes";
import { efeitoDaReferencia, numerosDaEntrega, type LinhaRegistro } from "@/lib/conteudo/qualidade";
import { lerAcao } from "@/lib/conteudo/producao";

describe("ajustes: categorias e causa", () => {
  it("só aceita categoria conhecida, sem repetir, até 3", () => {
    expect(lerCategorias(["info_errada", "x", "info_errada", "texto", "elemento", "marca"])).toEqual(["info_errada", "texto", "elemento"]);
    expect(lerCategorias("info_errada")).toEqual([]);
    expect(lerCategorias(null)).toEqual([]);
  });
  it("causa desconhecida vira nula", () => {
    expect(lerCausa("pedido_incompleto")).toBe("pedido_incompleto");
    expect(lerCausa("culpa_do_designer")).toBeNull();
  });
  it("o schema da IA só deixa as categorias da lista", () => {
    const enumCats = SCHEMA_CLASSIFICAR.properties.itens.items.properties.categorias.items.enum;
    expect([...enumCats]).toEqual(CATEGORIAS_AJUSTE.map((c) => c.id));
  });
  it("quem pediu: cliente pelo nome gravado; papel que não é social vira CS", () => {
    expect(fonteDoAutor("Maria (cliente)")).toBe("cliente");
    expect(fonteDoAutor("Cliente")).toBe("cliente");
    expect(fonteDoAutor("Ana", "social")).toBe("social");
    expect(fonteDoAutor("Bruno", "manager")).toBe("cs");
    expect(fonteDoAutor(null)).toBe("social");
  });
});

describe("ajustes: classificação pela IA", () => {
  const itens = [
    { id: "aaa", texto: "trocar o número do rodapé", fonte: "social" as const, pedido: "Promo de piso — R$ 39,90" },
    { id: "bbb", texto: "o 2027 está cortado", fonte: "cliente" as const },
  ];
  it("a mensagem numera os ajustes e leva o pedido quando existe", () => {
    const { user, ids } = mensagemClassificar(itens);
    expect(ids).toEqual(["aaa", "bbb"]);
    expect(user).toContain("#1 (pedido de ajuste do social)");
    expect(user).toContain("PEDIDO ORIGINAL AO DESIGNER: Promo de piso");
    expect(user).toContain("#2 (pedido de ajuste do cliente)");
    expect(user).toContain("PEDIDO ORIGINAL: (não registrado)");
    expect(user).not.toContain("aaa");
  });
  it("lê a resposta de volta para os ids reais e descarta o inválido", () => {
    const r = lerClassificacao({ itens: [
      { id: "1", categorias: ["info_errada"], causa: "erro_producao", confianca: 0.9 },
      { id: "#2", categorias: ["acabamento", "inventada"], causa: "???", confianca: 3 },
      { id: "3", categorias: ["texto"], causa: "erro_producao", confianca: 0.5 },   // não existe
      { id: "1", categorias: ["texto"], causa: "erro_producao", confianca: 0.5 },   // repetido
    ] }, ["aaa", "bbb"]);
    expect(r).toEqual([
      { id: "aaa", categorias: ["info_errada"], causa: "erro_producao", confianca: 0.9 },
      { id: "bbb", categorias: ["acabamento"], causa: "indefinida", confianca: 1 },
    ]);
    expect(lerClassificacao(null, ["aaa"])).toEqual([]);
    expect(lerClassificacao({ itens: [{ id: "1", categorias: [], causa: "erro_producao" }] }, ["aaa"])).toEqual([]);
  });
});

describe("ajustes: o que mais volta", () => {
  const aj = (texto: string, categorias: string[] | null, fonte: AjusteLido["fonte"] = "social", em = "2026-12-01T10:00:00Z", causa: string | null = "erro_producao"): AjusteLido =>
    ({ texto, categorias, fonte, em, causa });

  it("conta por categoria, põe o exemplo do cliente primeiro e ignora 'outro'", () => {
    const a = resumirAprendizado([
      aj("telefone errado no rodapé", ["info_errada"]),
      aj("preço não é esse", ["info_errada"], "cliente", "2026-11-01T10:00:00Z", "erro_producao"),
      aj("faltou o endereço", ["info_errada"], "social", "2026-12-02T10:00:00Z", "pedido_incompleto"),
      aj("texto cortado", ["acabamento"]),
      aj("sei lá", ["outro"]),
      aj("sem categoria ainda", null),
    ], { comArte: 10, deprimeira: 7, total: 12 });
    expect(a.primeira).toBeCloseTo(0.7);
    expect(a.ajustes).toBe(6);
    expect(a.semCategoria).toBe(1);
    expect(a.top.map((t) => [t.id, t.n])).toEqual([["info_errada", 3], ["acabamento", 1]]);
    expect(a.top[0].exemplos[0]).toBe("preço não é esse");
    expect(a.causas).toEqual({ erro_producao: 4, pedido_incompleto: 1 });
  });
  it("sem peça com arte, a taxa de primeira é nula (não zero)", () => {
    expect(resumirAprendizado([], { comArte: 0, deprimeira: 0, total: 3 }).primeira).toBeNull();
  });
  it("vira texto para a IA do designer com o que conferir; vazio quando não há o que dizer", () => {
    const a = resumirAprendizado([aj("telefone errado", ["info_errada"])], { comArte: 1, deprimeira: 0, total: 1 });
    const t = aprendizadoParaPrompt(a);
    expect(t).toContain("O QUE MAIS VOLTA PARA AJUSTE NESTE CLIENTE");
    expect(t).toContain("Informação errada (1x)");
    expect(t).toContain("preço, o produto e o contato exatos");
    expect(aprendizadoParaPrompt(resumirAprendizado([], { comArte: 0, deprimeira: 0, total: 0 }))).toBe("");
  });
});

describe("pedir alteração leva a categoria marcada", () => {
  it("lerAcao guarda categorias e causa quando vêm", () => {
    expect(lerAcao({ tipo: "pedir_alteracao", motivo: "preço errado", categorias: ["info_errada"], causa: "erro_producao" }))
      .toEqual({ tipo: "pedir_alteracao", motivo: "preço errado", categorias: ["info_errada"], causa: "erro_producao" });
    expect(lerAcao({ tipo: "pedir_alteracao", motivo: "preço errado" })).toEqual({ tipo: "pedir_alteracao", motivo: "preço errado" });
  });
});

describe("qualidade da entrega", () => {
  const linha = (o: Partial<LinhaRegistro>): LinhaRegistro => ({
    card_id: "c", client_id: "cli-1", client_name: "Loja A", social_media: "Ana", designer: "Davi",
    versoes: 1, ajustes_total: 0, aprovada_de_primeira: true, pedido_em: "2026-12-01T10:00:00Z", primeira_entrega_em: "2026-12-01T20:00:00Z",
    postado_no_dia: true, referencias: 1, pedido_tamanho: 200, ...o,
  });
  const linhas = [
    linha({ card_id: "1" }),
    linha({ card_id: "2", versoes: 2, ajustes_total: 1, aprovada_de_primeira: false, primeira_entrega_em: "2026-12-02T10:00:00Z", postado_no_dia: false, referencias: 0 }),
    linha({ card_id: "3", versoes: 0, aprovada_de_primeira: null, primeira_entrega_em: null, postado_no_dia: null }),
    linha({ card_id: "4", client_id: "cli-2", client_name: "Loja B", social_media: "Bia" }),
  ];
  const ajustes = [{ card_id: "2", categorias: ["info_errada"], causa: "pedido_incompleto" }];

  it("por cliente: % de primeira só sobre peça com arte, mediana do pedido à arte, no dia", () => {
    const [a, b] = numerosDaEntrega(linhas, ajustes, "cliente");
    expect(a.nome).toBe("Loja A");
    expect(a.pecas).toBe(3);
    expect(a.comArte).toBe(2);
    expect(a.primeira).toBe(0.5);
    expect(a.ajustesPorPeca).toBe(0.5);
    expect(a.horasAteArte).toBe(17); // mediana de 10 h e 24 h
    expect(a.noDia).toBe(0.5);
    expect(a.topCategoria).toBe("Informação errada");
    expect(a.causas).toEqual({ pedido_incompleto: 1 });
    expect(b.nome).toBe("Loja B");
  });
  it("por social agrupa pelo nome, sem diferenciar maiúscula", () => {
    const g = numerosDaEntrega([...linhas, linha({ card_id: "5", social_media: "ANA" })], [], "social");
    expect(g.find((x) => x.nome === "Ana")?.pecas).toBe(4);
  });
  it("com × sem referência", () => {
    const r = efeitoDaReferencia(linhas);
    expect(r.com).toEqual({ n: 2, primeira: 1 });
    expect(r.sem).toEqual({ n: 1, primeira: 0 });
  });
});
