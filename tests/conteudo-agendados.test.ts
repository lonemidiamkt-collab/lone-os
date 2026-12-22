// Posts programados lidos da Meta: leitura da linha, conferência depois da hora e o efeito no mapa.
import { describe, expect, it } from "vitest";
import { chaveDaLegenda, conferir, lerProgramado, textoDoAviso } from "@/lib/conteudo/agendados";
import { mapaDaSemana, resumoDaSemana } from "@/lib/conteudo/semana-social";
import type { AgendadoNoMapa } from "@/lib/conteudo/programacao";

const q = (hm: string, dia = "22") => `2026-12-${dia}T${hm}:00.000Z`;

describe("linha da Meta", () => {
  it("hora em segundos, número ou texto; sem hora não entra", () => {
    expect(lerProgramado({ id: "1_2", scheduled_publish_time: 1798034400, message: " Oferta " })).toEqual({ id: "1_2", quando: "2026-12-23T14:00:00.000Z", legenda: "Oferta", thumb: null });
    expect(lerProgramado({ id: "1_2", scheduled_publish_time: "1798034400" })?.quando).toBe("2026-12-23T14:00:00.000Z");
    expect(lerProgramado({ id: "1_2" })).toBeNull();
  });
});

describe("conferir depois da hora", () => {
  const v = [{ id: "p1", quando: q("13:00") }];
  it("saiu no Instagram com atraso pequeno", () => {
    expect(conferir(v, [{ id: "ig1", quando: q("13:04") }], [])).toEqual([{ id: "p1", estado: "publicado", igMediaId: "ig1" }]);
  });
  it("só no Facebook, pelo id ou pela hora", () => {
    expect(conferir(v, [{ id: "ig1", quando: q("18:00") }], [{ id: "p1", quando: q("13:00") }])[0].estado).toBe("so_facebook");
    expect(conferir(v, [], [{ id: "outro", quando: q("13:01") }])[0].estado).toBe("so_facebook");
  });
  it("em nenhuma das duas", () => expect(conferir(v, [], [])[0].estado).toBe("nao_publicado"));
  it("um post do Instagram não vale por dois programados, nem pelo de uma rodada anterior", () => {
    const dois = [...v, { id: "p2", quando: q("13:10") }];
    expect(conferir(dois, [{ id: "ig1", quando: q("13:01") }], []).map((r) => r.estado)).toEqual(["publicado", "nao_publicado"]);
    expect(conferir(v, [{ id: "ig1", quando: q("13:01") }], [], ["ig1"])[0].estado).toBe("nao_publicado");
  });
  it("aviso diz a rede que faltou e o responsável", () => {
    expect(textoDoAviso("so_facebook", "Loja X", "10:00", "Carlos").body).toBe("O post programado para 10:00 saiu no Facebook, mas não apareceu no Instagram. Responsável: Carlos.");
  });
});

describe("no mapa", () => {
  const cliente = { id: "c1", nome: "Loja", postsGoal: 12, social: "Carlos", perfil: null, serviceType: "lone_growth", active: true, pausedAt: null, draftStatus: null };
  const ag = (data: string, estado: AgendadoNoMapa["estado"] = "programado", legenda: string | null = null): AgendadoNoMapa => ({ id: data + estado, clientId: "c1", data, hora: "10:00", legenda, thumb: null, estado });
  const mapa = (agendados: AgendadoNoMapa[], confiavel: boolean, ate: string | null = null, cards: never[] = []) => mapaDaSemana({
    clientes: [cliente], cards, segunda: "2026-12-21", hoje: "2026-12-21",
    programacao: { posts: [], lidoAte: { c1: "2026-12-20" }, agendados, porCliente: ate ? { c1: { ate, por: null, em: null } } : {}, meta: { c1: { lidoEm: null, programados: 0, erro: null, confiavel } } },
  });
  const sit = (m: ReturnType<typeof mapa>) => m.linhas[0].dias.flatMap((d) => (d.situacao ? [`${d.data.slice(8)} ${d.situacao}`] : []));

  it("vazio sem prova de que a Meta lista este cliente não acusa falta", () => {
    expect(mapa([], false).faltam).toBe(0);
    expect(resumoDaSemana(mapa([], false))).toBe("0 de 3 posts da semana no ar");
  });
  it("leitura confiável: o dia sem programado é falta", () => {
    const m = mapa([ag("2026-12-21"), ag("2026-12-23")], true);
    expect(sit(m)).toEqual(["25 falta"]);
    expect(m.linhas[0].programadoAte).toBe("2026-12-23");
    expect(m.cobertos).toBe(2);
  });
  it("programado em outro dia da semana cobre o contratado", () => {
    const m = mapa([ag("2026-12-22"), ag("2026-12-24"), ag("2026-12-26")], true);
    expect([m.faltam, m.cobertos]).toEqual([0, 3]);
    expect(resumoDaSemana(m)).toBe("Semana toda programada");
  });
  it("o informado completa a Meta sem passar do contratado", () => {
    const m = mapa([ag("2026-12-22"), ag("2026-12-24")], true, "2026-12-31");
    expect(sit(m)).toEqual(["21 programado"]);
    expect([m.faltam, m.cobertos]).toEqual([0, 3]);
  });
  it("saiu só no Facebook conta como não saiu", () => {
    const m = mapa([ag("2026-12-21", "so_facebook"), ag("2026-12-23"), ag("2026-12-25")], true);
    expect(m.naoSairam).toBe(1);
    expect(resumoDaSemana(m)).toMatch(/1 post não saiu em 1 cliente|Falta/);
  });
  it("legenda igual liga o programado ao card, que não aparece duas vezes", () => {
    const legenda = "Oferta da semana: piso retificado 60x60 com preço especial!";
    const card = { id: "k", clientId: "c1", dueDate: "2026-12-22", status: "scheduled", caption: legenda.toUpperCase() } as never;
    const l = mapa([ag("2026-12-24", "programado", legenda)], true, null, [card]).linhas[0];
    expect(l.dias.flatMap((d) => d.cards)).toHaveLength(0);
    expect(l.dias[3].agendados[0].card).toBe(card);
    expect(chaveDaLegenda("Bom dia!")).toBeNull();
  });
  it("programado pelo Lone OS liga pelo card, mesmo com legenda curta ou mudada", () => {
    const card = { id: "k", clientId: "c1", dueDate: "2026-12-22", status: "scheduled", caption: "Bom dia!" } as never;
    const l = mapa([{ ...ag("2026-12-24", "programado", "Bom dia!"), cardId: "k" }], true, null, [card]).linhas[0];
    expect(l.dias.flatMap((d) => d.cards)).toHaveLength(0);
    expect(l.dias[3].agendados[0].card).toBe(card);
  });
});
