import { describe, expect, it } from "vitest";
import { diasNaEtapa, estaParado, filasDoDia, grupoDaFila, mapaDaSemana, resumoDaSemana } from "@/lib/conteudo/semana-social";
import { fimDoMes, validarItens } from "@/lib/conteudo/programacao";
import { montarItem, type ItemQuadro } from "@/lib/conteudo/quadro";
import type { ContentCard } from "@/lib/types";

// Terça, 22/12/2026. A semana vai de 21/12 a 27/12.
const HOJE = "2026-12-22";
const AGORA = Date.parse("2026-12-22T12:00:00-03:00");
const cli = (id: string, postsGoal: number | null = 12, extra = {}) => ({ id, nome: id, social: "Ana", postsGoal, serviceType: "assessoria_social", ...extra });
const card = (clientId: string, dueDate: string | null, extra = {}) => ({ clientId, dueDate, ...extra });
const POSTS = (clientId: string, ...datas: string[]) => datas.map((data) => ({ id: `ig-${clientId}-${data}`, clientId, data, thumb: null, permalink: null }));
/** ate: até quando cada cliente está programado. Instagram de "a" e "b" lido até ontem. */
const mapa = (clientes: ReturnType<typeof cli>[], cards: ReturnType<typeof card>[], ate: Record<string, string> = {}, posts: ReturnType<typeof POSTS> = [], segunda = "2026-12-21", lidoAte: Record<string, string> = { a: "2026-12-21", b: "2026-12-21" }) =>
  mapaDaSemana({ clientes, cards, segunda, hoje: HOJE, programacao: { posts, lidoAte, porCliente: Object.fromEntries(Object.entries(ate).map(([k, v]) => [k, { ate: v, por: null, em: null }])) } });
const situacoes = (l: { dias: { data: string; situacao: string | null }[] }) => l.dias.flatMap((d) => (d.situacao ? [`${d.data.slice(8)} ${d.situacao}`] : []));

describe("mapa da semana", () => {
  it("sem ninguém informar, não acusa falta: diz que não sabe", () => {
    const m = mapa([cli("a")], [], {}, POSTS("a", "2026-12-21"));
    expect([m.faltam, m.clientesSemInformacao, m.linhas[0].semInformacao]).toEqual([0, 1, true]);
    expect(situacoes(m.linhas[0])).toEqual([]);
    expect(resumoDaSemana(m)).toBe("1 de 3 posts da semana no ar");
  });
  it("programado para o mês: a semana inteira está coberta, sem card nenhum", () => {
    const m = mapa([cli("a")], [], { a: "2026-12-31" }, POSTS("a", "2026-12-21"));
    expect(situacoes(m.linhas[0])).toEqual(["23 programado", "25 programado"]);
    expect([m.faltam, m.cobertos, resumoDaSemana(m)]).toEqual([0, 3, "Semana toda programada"]);
  });
  it("depois do programado até, falta; e só dá para criar dia que ainda vem", () => {
    const l = mapa([cli("a")], [], { a: "2026-12-23" }, POSTS("a", "2026-12-21")).linhas[0];
    expect(situacoes(l)).toEqual(["23 programado", "25 falta"]);
    expect([l.faltam, l.dias[4].lacuna?.data]).toEqual([1, "2026-12-25"]);
  });
  it("prazo de arte não é post: card com data não cobre dia sem programação informada", () => {
    const m = mapa([cli("a")], [card("a", "2026-12-21"), card("a", "2026-12-23"), card("a", "2026-12-25")]);
    expect([m.cobertos, m.clientesSemInformacao]).toEqual([0, 1]);
  });
  it("arte em andamento depois da data: continua faltando programar, mas não pede outro card", () => {
    const l = mapa([cli("a")], [card("a", "2026-12-24")], { a: "2026-12-23" }, POSTS("a", "2026-12-21")).linhas[0];
    expect([l.faltam, situacoes(l)]).toEqual([1, ["23 programado"]]);
  });
  it("dia que passou: só diz que não saiu com o Instagram lido, e post em outro dia vale", () => {
    expect(situacoes(mapa([cli("a")], []).linhas[0])).toEqual(["21 nao_saiu"]);
    expect(resumoDaSemana(mapa([cli("a"), cli("b")], []))).toBe("2 posts não saíram em 2 clientes"); // sem ninguém informar nada
    expect(situacoes(mapa([cli("a")], [], {}, [], "2026-12-21", {}).linhas[0])).toEqual([]);
    expect(situacoes(mapa([cli("a")], [], {}, [], "2026-12-21", { a: "2026-12-20" }).linhas[0])).toEqual([]);
    expect(situacoes(mapa([cli("a")], [], {}, POSTS("a", "2026-12-22")).linhas[0])).toEqual([]);
  });
  it("o post ligado a um card aparece uma vez só", () => {
    const l = mapa([cli("a")], [card("a", "2026-12-21", { status: "published", igMediaId: "ig-a-2026-12-21" })], {}, POSTS("a", "2026-12-21")).linhas[0];
    expect([l.publicados, l.dias[0].posts.length, l.dias[0].cards.length, !!l.dias[0].posts[0].card]).toEqual([1, 1, 0, true]);
  });
  it("post a mais de um cliente não cobre a falta de outro", () => {
    const m = mapa([cli("a", 4), cli("b", 8)], [], { a: "2026-12-31", b: "2026-12-22" }, [...POSTS("a", "2026-12-21", "2026-12-22"), ...POSTS("b", "2026-12-21")]);
    expect([m.contratados, m.cobertos, m.faltam, m.clientesComFalta]).toEqual([3, 2, 1, 1]);
    expect(resumoDaSemana({ ...m, faltam: 3, clientesComFalta: 2 })).toBe("Falta programar 3 posts em 2 clientes");
    expect(m.linhas[0].clientId).toBe("b"); // quem tem falta vem primeiro
  });
  it("arquivado não aparece; pausado e meta zero ficam de fora", () => {
    const m = mapa([cli("a", 4), cli("p", 12, { pausedAt: "2026-12-01" }), cli("z", 0)], [card("a", "2026-12-21", { archivedAt: "x" }), card("a", "2026-12-28")], { a: "2026-12-31" });
    expect(m.linhas.map((l) => [l.clientId, l.dias.flatMap((d) => d.cards).length])).toEqual([["a", 0]]);
  });
});

describe("programado até: o que a rota aceita", () => {
  const id = "d5396280-e2bc-5867-810b-9e570d885599";
  it("data real, até 6 meses, ou nula para retirar", () => {
    expect(validarItens([{ clientId: id, ate: "2026-12-31" }], HOJE)).toEqual({ itens: [{ clientId: id, ate: "2026-12-31" }] });
    expect(validarItens([{ clientId: id, ate: null }], HOJE)).toEqual({ itens: [{ clientId: id, ate: null }] });
    for (const ruim of ["2026-02-31", "31/12", "2027-12-31", undefined]) expect(validarItens([{ clientId: id, ate: ruim }], HOJE)).toHaveProperty("erro");
    expect(validarItens([{ clientId: "x", ate: null }], HOJE)).toHaveProperty("erro");
    expect(validarItens([], HOJE)).toHaveProperty("erro");
  });
  it("fim do mês atravessa o ano", () => {
    expect([fimDoMes(HOJE), fimDoMes(HOJE, 1), fimDoMes("2027-01-31", 1)]).toEqual(["2026-12-31", "2027-01-31", "2027-02-28"]);
  });
});

const item = (id: string, status: string, dueDate: string | null, desde: string | null, extra = {}): ItemQuadro =>
  montarItem({ id, title: id, clientId: "a", clientName: "A", status, dueDate, statusChangedAt: desde, ...extra } as unknown as ContentCard, [], []);

describe("parados", () => {
  it("14 dias na etapa sem data pela frente é parado; adiantado, novo ou sem registro não é", () => {
    expect(estaParado(item("1", "approval", "2026-12-02", "2026-12-03T12:00:00Z"), HOJE, AGORA)).toBe(true);
    expect(estaParado(item("2", "scheduled", "2026-12-30", "2026-12-01T12:00:00Z"), HOJE, AGORA)).toBe(false);
    expect(estaParado(item("3", "approval", "2026-12-20", "2026-12-20T12:00:00Z"), HOJE, AGORA)).toBe(false);
    expect(diasNaEtapa(item("4", "approval", null, null).card as never, AGORA)).toBeNull();
    expect(estaParado(item("5", "published", "2026-11-01", "2026-11-01T12:00:00Z"), HOJE, AGORA)).toBe(false);
  });
});

describe("filas do dia", () => {
  it("cada card cai numa fila só, e o que sai hoje vence", () => {
    expect(grupoDaFila(item("h", "approval", HOJE, null), HOJE)).toBe("hoje");
    expect(grupoDaFila(item("b", "blocked", "2026-12-24", null), HOJE)).toBe("travados");
    expect(grupoDaFila(item("d", "in_production", "2026-12-20", null), HOJE)).toBe("travados");
    expect(grupoDaFila(item("e", "in_production", "2026-12-24", null), HOJE)).toBeNull();
    expect(grupoDaFila(item("r", "approval", "2026-12-24", null), HOJE)).toBe("conferir");
    expect(grupoDaFila(item("c", "client_approval", "2026-12-24", null), HOJE)).toBe("cobrar");
    expect(grupoDaFila(item("s", "scheduled", "2026-12-21", null), HOJE)).toBe("confirmar");
    expect(grupoDaFila(item("f", "scheduled", "2026-12-24", null), HOJE)).toBeNull();
    expect(grupoDaFila(item("n", "published", HOJE, null), HOJE)).toBeNull();
  });
  it("os parados vão para o fim e são contados à parte", () => {
    const f = filasDoDia([item("velho", "approval", "2026-12-02", "2026-12-02T12:00:00Z"), item("novo", "approval", "2026-12-24", "2026-12-21T12:00:00Z")], HOJE, AGORA)
      .find((x) => x.id === "conferir")!;
    expect(f.itens.map((i) => i.card.id)).toEqual(["novo", "velho"]);
    expect(f.parados).toBe(1);
  });
});
