// tests/regras-limpeza.test.ts — o código acha as regras que estragam a ficha (13/12/2026).
//
// Os casos são as regras de verdade da base (cs_client_rules, 13/12/2026) que o teste do Cérebro do
// cliente apontou — e os falsos positivos que apareceram na primeira passada sobre as 592 ativas.

import { describe, it, expect } from "vitest";
import {
  analisarRegras, confirmarDuvidas, contarRepetidas, datasExplicitas, detectarContradicoes, detectarPontual,
  detectarVencida, frasesDaFicha, horarios, montarRelatorio, pascoa, polaridades, promptConfirmacao, casosParaIa,
  type Achado, type RegraParaRevisar,
} from "@/lib/cs/regras-limpeza";

const HOJE = new Date("2026-12-13T12:00:00Z");
let seq = 0;
const regra = (texto: string, createdAt = "2026-10-11T12:00:00Z", cliente = "Cliente X", clientId = "c1"): RegraParaRevisar =>
  ({ id: `r${++seq}`, clientId, cliente, texto, createdAt });

describe("vencida: data ou evento que já passou", () => {
  it("Engetec: 'data do sorteio: será dia 28/10' venceu em 28/10", () => {
    const a = detectarVencida(regra("Incluir a data do sorteio: será dia 28/10.", "2026-10-18T12:00:00Z", "Engetec"), HOJE);
    expect(a?.grupo).toBe("vencida");
    expect(a?.certeza).toBe("alta");
    expect(a?.venceuEm).toBe("2026-10-28");
  });

  it("vale a MAIOR data do texto, e data no futuro não vence", () => {
    expect(detectarVencida(regra("Fechados no feriado de 07/09 e retornamos no dia 08/09."), HOJE)?.venceuEm).toBe("2026-09-08");
    expect(detectarVencida(regra("Promoção de Natal válida até 30/12.", "2026-12-01T12:00:00Z"), HOJE)).toBeNull();
  });

  it("'28 de outubro' e 'dia 15' sem mês (o mês de quando a regra nasceu)", () => {
    expect(detectarVencida(regra("Postar o convite do evento de 28 de outubro."), HOJE)?.venceuEm).toBe("2026-10-28");
    expect(detectarVencida(regra("Não postar o café de terça dia 15.", "2026-10-04T12:00:00Z"), HOJE)?.venceuEm).toBe("2026-10-15");
  });

  it("dia e mês sem ano dito em dezembro sobre janeiro é o janeiro que vem", () => {
    const d = datasExplicitas("inauguracao em 10/01", new Date("2026-12-05T12:00:00Z"));
    expect(d[0].data.toISOString().slice(0, 10)).toBe("2027-01-10");
  });

  it("data que se repete não vence: 'todo dia 10', 'dia 5 de cada mês', '24/7'", () => {
    expect(detectarVencida(regra("Postar o lembrete de pagamento todo dia 10."), HOJE)).toBeNull();
    expect(detectarVencida(regra("Postar o informativo no dia 5 de cada mês."), HOJE)).toBeNull();
    expect(detectarVencida(regra("Destacar o atendimento 24/7 no WhatsApp."), HOJE)).toBeNull();
  });

  it("data citada como EXEMPLO entre aspas fica em dúvida (UNAFER)", () => {
    const a = detectarVencida(regra("Não mencionar promoções com prazo, como 'válida até dia 20 de setembro'.", "2026-09-06T12:00:00Z", "UNAFER"), HOJE);
    expect(a?.certeza).toBe("duvida");
  });

  it("tempo relativo à criação: 'para segunda-feira', 'nesta sexta', 'este mês'", () => {
    expect(detectarVencida(regra("Informar sobre a rota para segunda-feira em Saquarema nas peças.", "2026-10-04T12:00:00Z", "Engetec"), HOJE)?.certeza).toBe("alta");
    expect(detectarVencida(regra("Fazer post de café da manhã da Coral nesta sexta-feira.", "2026-10-25T12:00:00Z"), HOJE)?.certeza).toBe("alta");
    expect(detectarVencida(regra("Fechamos 2 sistemas pela internet este mês.", "2026-07-19T12:00:00Z"), HOJE)?.grupo).toBe("vencida");
  });

  it("dia que se repete e 'a partir de hoje' não são data: horário de segunda a sexta, aos sábados", () => {
    expect(detectarVencida(regra("Horário: segunda a sexta das 8h às 18h."), HOJE)).toBeNull();
    expect(detectarVencida(regra("Postar enquete aos sábados."), HOJE)).toBeNull();
    expect(detectarVencida(regra("A partir de hoje, usar o logo novo em todas as artes.", "2026-08-01T12:00:00Z"), HOJE)).toBeNull();
  });

  it("data comercial que já passou é DÚVIDA (pode ser regra de todo ano); 'sempre no Natal' não entra", () => {
    const bf = detectarVencida(regra("Destacar o selo da Black Friday nas artes de oferta.", "2026-11-02T12:00:00Z"), HOJE);
    expect(bf?.certeza).toBe("duvida");
    expect(bf?.venceuEm).toBe("2026-11-27");
    expect(detectarVencida(regra("Sempre no Natal, usar a paleta vermelha.", "2026-08-01T12:00:00Z"), HOJE)).toBeNull();
    // Natal de 2026 ainda não chegou em 13/12.
    expect(detectarVencida(regra("Arte de Natal com a família.", "2026-11-20T12:00:00Z"), HOJE)).toBeNull();
  });

  it("validade gravada (expires_at) que passou", () => {
    const r = { ...regra("Fechado para balanço."), expiresAt: "2026-11-01T00:00:00Z" };
    expect(detectarVencida(r, HOJE)?.venceuEm).toBe("2026-11-01");
  });

  it("Páscoa pelo calendário (Meeus)", () => {
    expect(pascoa(2026).toISOString().slice(0, 10)).toBe("2026-04-05");
    expect(pascoa(2027).toISOString().slice(0, 10)).toBe("2027-03-28");
  });
});

describe("pontual: ajuste de uma peça só", () => {
  it("Madereira D'Aldeia: 'Remover alisar e caixonete da imagem da Porta Lisa'", () => {
    const a = detectarPontual(regra("Remover alisar e caixonete da imagem da Porta Lisa.", undefined, "Madereira D´Aldeia"));
    expect(a?.grupo).toBe("pontual");
    expect(a?.certeza).toBe("alta");
  });

  it("troca de valor de uma oferta e 'refazer o encarte'", () => {
    expect(detectarPontual(regra("Conferir os valores: usar 3,50 por 2,90."))?.certeza).toBe("alta");
    expect(detectarPontual(regra("Conferir os valores do refletor: usar 45 por 40,50."))?.certeza).toBe("alta");
    expect(detectarPontual(regra("Refazer o encarte seguindo o estilo visual padrão da Reformar."))?.certeza).toBe("alta");
  });

  it("o que vale para as próximas NÃO é pontual", () => {
    expect(detectarPontual(regra("Refazer artes sempre que o formato for solicitado pelo cliente."))).toBeNull();
    expect(detectarPontual(regra("Remover preços promocionais do anúncio quando o estoque estiver baixo."))).toBeNull();
    expect(detectarPontual(regra("Trocar o logo antigo pelo novo em todas as artes."))).toBeNull();
    expect(detectarPontual(regra("Usar a nova foto da frente da loja, não a antiga."))).toBeNull();
  });

  it("substantivo não é verbo: 'troca de óleo', 'base de troca'", () => {
    expect(detectarPontual(regra("Conferir a imagem para remeter ao serviço específico na arte de troca de óleo."))).toBeNull();
    expect(detectarPontual(regra("Manter a informação de valor a base de troca na imagem."))).toBeNull();
  });

  it("'o correto é <dado>' carrega o dado: é regra; 'o correto é o atualizado' é dúvida", () => {
    expect(detectarPontual(regra("Conferir o endereço na arte: o correto é Loja Principal, Av. Brasil 120."))).toBeNull();
    expect(detectarPontual(regra("conferir o número na arte: o correto é o número atualizado."))?.certeza).toBe("duvida");
  });
});

describe("contradição no mesmo cliente", () => {
  const veneza = [
    regra("Usar as cores verde escuro ou claro e branco nas artes.", "2026-08-31T12:00:00Z", "Veneza Estofados", "ven"),
    regra("Usar a identidade visual do cliente: cores verde escuro ou claro e branco.", "2026-09-06T12:00:00Z", "Veneza Estofados", "ven"),
    regra("Não usar a cor verde nas artes, escolha outra cor.", "2026-10-11T12:00:00Z", "Veneza Estofados", "ven"),
  ];

  it("Veneza: 'verde e branco' × 'não usar verde' — sugere tirar as mais antigas", () => {
    const a = detectarContradicoes(veneza);
    expect(a).toHaveLength(3);
    expect(a.every((x) => x.conflito === "cor:verde" && x.certeza === "alta")).toBe(true);
    expect(a.filter((x) => x.sugerida).map((x) => x.texto)).toEqual([veneza[0].texto, veneza[1].texto]);
    const nova = a.find((x) => !x.sugerida)!;
    expect(nova.texto).toBe(veneza[2].texto);
    expect(nova.outras?.map((o) => o.texto).sort()).toEqual([veneza[0].texto, veneza[1].texto].sort());
  });

  it("cliente diferente não briga", () => {
    const a = detectarContradicoes([
      regra("Usar a cor verde nas artes.", "2026-08-01T12:00:00Z", "A", "a"),
      regra("Não usar a cor verde nas artes.", "2026-09-01T12:00:00Z", "B", "b"),
    ]);
    expect(a).toEqual([]);
  });

  it("negação local: 'padrão azul, nunca laranja' usa azul e proíbe laranja", () => {
    const p = polaridades("Usar o padrão de post azul, nunca laranja.");
    expect(p.get("cor:azul")).toBe("usa");
    expect(p.get("cor:laranja")).toBe("proibe");
  });

  it("'cores que não sejam azul' RESTRINGE ao azul: não briga com 'usar só azul'", () => {
    expect(polaridades("Usar sempre a identidade visual da Edumar, evitando cores que não sejam azul Classic.").get("cor:azul")).toBe("usa");
    expect(detectarContradicoes([
      regra("Usar sempre a identidade visual da Edumar, evitando cores que não sejam azul Classic.", "2026-10-01T12:00:00Z"),
      regra("Usar apenas a cor azul Classic nas artes.", "2026-09-01T12:00:00Z"),
    ])).toEqual([]);
  });

  it("cor do PRODUTO não é paleta: 'telha esmaltada branca' não briga com 'não usar branco'", () => {
    expect(polaridades("usar sempre a telha esmaltada branca nas artes").has("cor:branco")).toBe(false);
  });

  it("'conferir os preços' não manda mostrar nem esconder preço", () => {
    expect(polaridades("Conferir os preços corretos dos produtos antes de publicar.").has("preco")).toBe(false);
    expect(polaridades("Não incluir preços nas artes.").get("preco")).toBe("proibe");
  });

  it("Reformar: horário de sábado 7:30–17:00 × 7:30–13:00", () => {
    const a = detectarContradicoes([
      regra("Conferir o horário de funcionamento: Segunda a sexta das 7:30 às 18:00, sábado das 7:30 às 17:00, domingo fechado e feriados das 7:30 às 13:00.", "2026-09-06T12:00:00Z", "Reformar construção", "ref"),
      regra("O horário de funcionamento é de 07:30 às 13:00 aos sábados.", "2026-10-11T12:00:00Z", "Reformar construção", "ref"),
    ]);
    expect(a.map((x) => x.conflito)).toEqual(["horario:sábado", "horario:sábado"]);
    expect(a.find((x) => x.sugerida)?.texto).toMatch(/^Conferir o horário/);
  });

  it("horário por dia e por unidade: duas lojas não brigam", () => {
    expect(horarios("Segunda a sexta das 7:30 às 18:00, sábado das 7:30 às 17:00")).toEqual([
      { dia: "segunda a sexta", valor: "07:30-18:00" }, { dia: "sábado", valor: "07:30-17:00" },
    ]);
    expect(detectarContradicoes([
      regra("O horário de funcionamento em Maricá é das 8h às 14h.", "2026-09-01T12:00:00Z"),
      regra("O horário de funcionamento em Saquarema é das 8h às 13:30h.", "2026-10-01T12:00:00Z"),
    ])).toEqual([]);
    // "1 a 3 produtos" não é horário
    expect(horarios("Abrir o carrossel com 1 a 3 produtos")).toEqual([]);
  });

  it("Reformar: 'conteúdo estático para cada produto' briga com a ficha fixa ('muitos itens numa arte = carrossel'), que nunca é proposta", () => {
    const r = regra("Criar conteúdo estático para cada produto no encarte.", "2026-08-31T12:00:00Z", "Reformar construção", "ref");
    const fixas = frasesDaFicha("ref", "Reformar construção", "FICHA DO CLIENTE — Reformar\n• Observar: Tem sistema tintométrico. Muitos itens numa arte = carrossel.", "guia-legendas");
    const a = detectarContradicoes([r], fixas);
    expect(a).toHaveLength(1);
    expect(a[0].ruleId).toBe(r.id);
    expect(a[0].conflito).toBe("formato");
    expect(a[0].motivo).toMatch(/ficha fixa/);
    expect(a[0].outras?.[0].texto).toMatch(/carrossel\. \(ficha fixa do cliente\)/);
  });

  it("CTA obrigatório diferente em duas regras é dúvida para a IA", () => {
    const a = detectarContradicoes([
      regra("Incluir sempre o CTA 'Vem pra Portuga!' em postagens de serviços.", "2026-09-01T12:00:00Z"),
      regra("Incluir sempre o CTA 'Agende agora' em postagens de serviços.", "2026-10-01T12:00:00Z"),
    ]);
    expect(a).toHaveLength(2);
    expect(a.every((x) => x.certeza === "duvida" && x.conflito === "frase:CTA")).toBe(true);
  });
});

describe("juntando tudo", () => {
  it("cada regra cai num grupo só; a vencida não entra na briga", () => {
    const rs = [
      regra("Usar a cor verde nas artes até 10/10.", "2026-09-01T12:00:00Z"),
      regra("Não usar a cor verde nas artes.", "2026-11-01T12:00:00Z"),
      regra("Remover alisar e caixonete da imagem da Porta Lisa."),
      regra("Usar o logo em todas as peças."),
    ];
    const a = analisarRegras(rs, HOJE);
    expect(a.map((x) => x.grupo)).toEqual(["vencida", "pontual"]);
    expect(new Set(a.map((x) => x.ruleId)).size).toBe(a.length);
  });

  it("repetidas são contadas, não propostas", () => {
    const r = contarRepetidas([
      regra("Usar o padrão de post azul para todos os encartes, nunca laranja.", "2026-09-13T12:00:00Z"),
      regra("Usar sempre o padrão de post azul, nunca laranja.", "2026-10-18T12:00:00Z"),
      regra("Conferir o endereço."),
    ]);
    expect(r.total).toBe(1);
  });
});

describe("IA só para a dúvida", () => {
  const duvida = (id: string, grupo: Achado["grupo"] = "vencida", extra: Partial<Achado> = {}): Achado =>
    ({ grupo, ruleId: id, clientId: "c1", cliente: "X", texto: `regra ${id}`, createdAt: "2026-10-01T00:00:00Z", motivo: "m", certeza: "duvida", ...extra });
  const alta: Achado = { ...duvida("a"), certeza: "alta" };

  it("alta passa direto; dúvida confirmada entra; recusada sai; sem resposta fica NÃO CONFERIDA", async () => {
    const r = await confirmarDuvidas([alta, duvida("d1"), duvida("d2"), duvida("d3")], async (casos) => ({
      ok: true as const, itens: casos.flatMap((c, i): { i: number; confirma: boolean; motivo: string }[] => (c.chave === "d1" ? [{ i, confirma: true, motivo: "já passou" }] : c.chave === "d2" ? [{ i, confirma: false, motivo: "vale todo ano" }] : [])),
    }));
    expect(r.finais.map((a) => a.ruleId)).toEqual(["a", "d1"]);
    expect(r.finais[1].motivo).toMatch(/IA: já passou/);
    expect(r.recusadasPelaIa.map((a) => a.ruleId)).toEqual(["d2"]);
    expect(r.naoConferidas.map((a) => a.ruleId)).toEqual(["d3"]);
  });

  it("IA fora do ar: nenhuma dúvida vira proposta, e o erro aparece", async () => {
    const r = await confirmarDuvidas([alta, duvida("d1")], async () => ({ ok: false, erro: "429" }));
    expect(r.finais.map((a) => a.ruleId)).toEqual(["a"]);
    expect(r.naoConferidas).toHaveLength(1);
    expect(r.erros).toEqual(["429"]);
    const sem = await confirmarDuvidas([duvida("d1")], null);
    expect(sem.naoConferidas).toHaveLength(1);
  });

  it("contradição vai à IA como UM caso com os dois lados", () => {
    const lado1 = duvida("x", "contradicao", { conflito: "preco", outras: [{ id: "y", texto: "regra y", createdAt: "" }] });
    const lado2 = duvida("y", "contradicao", { conflito: "preco", outras: [{ id: "x", texto: "regra x", createdAt: "" }] });
    const casos = casosParaIa([lado1, lado2]);
    expect(casos).toHaveLength(1);
    expect(casos[0].textos).toEqual(["regra x", "regra y"]);
    expect(promptConfirmacao(casos, HOJE).user).toMatch(/A\) regra x\n {3}B\) regra y/);
  });
});

describe("relatório", () => {
  it("conta por grupo e ordena os piores clientes", () => {
    const a = (cliente: string, grupo: Achado["grupo"], conflito?: string): Achado =>
      ({ grupo, ruleId: `${cliente}-${++seq}`, clientId: cliente, cliente, texto: "t", createdAt: "", motivo: "", certeza: "alta", conflito });
    const finais = [a("B", "vencida"), a("A", "contradicao", "cor:verde"), a("A", "contradicao", "cor:verde"), a("A", "pontual"), a("C", "pontual")];
    const r = montarRelatorio(finais, [regra("x", undefined, "A", "A"), regra("y", undefined, "A", "A")], 2);
    expect(r.porGrupo).toEqual({ contradicao: 2, vencida: 1, pontual: 2 });
    expect(r.conflitos).toBe(1);
    expect(r.piores.map((p) => p.cliente)).toEqual(["A", "B"]);
    expect(r.piores[0].ativas).toBe(2);
  });
});
