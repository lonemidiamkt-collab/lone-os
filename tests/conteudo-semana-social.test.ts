import { describe, expect, it } from "vitest";
import { diasNaEtapa, estaParado, filasDoDia, grupoDaFila, mapaDaSemana } from "@/lib/conteudo/semana-social";
import { lacunasDePauta } from "@/lib/conteudo/lacunas";
import { montarItem, type ItemQuadro } from "@/lib/conteudo/quadro";
import type { ContentCard } from "@/lib/types";

// Terça, 22/12/2026. A semana vai de 21/12 a 27/12.
const HOJE = "2026-12-22";
const AGORA = Date.parse("2026-12-22T12:00:00-03:00");
const cli = (id: string, postsGoal: number | null = 12, extra = {}) => ({ id, nome: id, social: "Ana", postsGoal, serviceType: "assessoria_social", ...extra });
const card = (clientId: string, dueDate: string | null, extra = {}) => ({ clientId, dueDate, ...extra });
const mapa = (clientes: ReturnType<typeof cli>[], cards: ReturnType<typeof card>[], segunda = "2026-12-21") => mapaDaSemana({ clientes, cards, segunda, hoje: HOJE });

describe("mapa da semana", () => {
  it("3 por semana sem card: falta nos três dias, e o que já passou não se cria", () => {
    const l = mapa([cli("a")], []).linhas[0];
    expect(l.faltam).toBe(3);
    expect(l.dias.flatMap((d) => (d.falta ? [[d.data, d.falta.passou]] : []))).toEqual([["2026-12-21", true], ["2026-12-23", false], ["2026-12-25", false]]);
  });
  it("post em outro dia da semana conta, e a falta cai no dia que ainda dá tempo", () => {
    const l = mapa([cli("a", 8)], [card("a", "2026-12-24")]).linhas[0];
    expect([l.planejados, l.faltam]).toEqual([1, 1]);
    expect(l.dias.filter((d) => d.falta).map((d) => d.data)).toEqual(["2026-12-25"]);
  });
  it("post a mais de um cliente não cobre a falta de outro", () => {
    const m = mapa([cli("a", 4), cli("b", 4)], [card("a", "2026-12-21"), card("a", "2026-12-23"), card("a", "2026-12-25")]);
    expect([m.contratados, m.cobertos, m.faltam, m.clientesComFalta]).toEqual([2, 1, 1, 1]);
    expect(m.linhas[0].clientId).toBe("b"); // quem tem falta vem primeiro
  });
  it("arquivado, sem data e de outra semana não contam; pausado e meta zero não aparecem", () => {
    const m = mapa([cli("a", 4), cli("p", 12, { pausedAt: "2026-12-01" }), cli("z", 0)],
      [card("a", "2026-12-21", { archivedAt: "x" }), card("a", null), card("a", "2026-12-28")]);
    expect(m.linhas.map((l) => [l.clientId, l.faltam])).toEqual([["a", 1]]);
  });
  it("na semana que vem, bate com lib/conteudo/lacunas", () => {
    const clientes = [cli("a"), cli("b", 8), cli("c", 4)];
    const cards = [card("a", "2026-12-29"), card("b", "2026-12-28")];
    const doMapa = mapa(clientes, cards, "2026-12-28").linhas.flatMap((l) => l.dias.flatMap((d) => (d.falta ? [`${l.clientId}|${d.data}`] : [])));
    const daLib = lacunasDePauta({ clientes, cards, hoje: HOJE }).flatMap((l) => l.lacunas.filter((x) => x.semana === "2026-12-28").map((x) => `${l.clientId}|${x.data}`));
    expect(doMapa.sort()).toEqual(daLib.sort());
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
