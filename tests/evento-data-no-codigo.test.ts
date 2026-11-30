// A data do evento do cliente sai do código, não da IA (30/11/2026).
//
// Casos de produção em cs_client_events (mensagens reais, sem nome de cliente):
//   • segunda 16/11 15:00 "Sexta feira 7:30 as 13hs"   → a IA gravou 18/11 (quarta). Era 20/11.
//   • terça 10/11 14:38   "Entre sábado e domingo"     → a IA gravou 12/11 (quinta). Era 14/11.
//   • quarta 04/11 e 11/11 "Black Friday"              → a IA gravou 25/11. Foi 27/11.
//   • quarta 11/11 09:08  "Do dia 23 ao dia 28"         → 23/11 (a IA acertou; continua igual).
//   • segunda 30/11 10:33 "É pq encerra dia 10 ne"      → 10/12.
import { describe, it, expect } from "vitest";
import { lerDia, lerHorario } from "@/lib/cs/parse-horario";
import { resolverDataDoEvento, calendarioParaOModelo } from "@/lib/cs/evento";

const brt = (s: string) => new Date(`${s}-03:00`);

describe("os casos reais: a IA errou o dia, o código acerta", () => {
  it("'Sexta feira' dita numa segunda 16/11 é 20/11", () => {
    const agora = brt("2026-11-16T15:00:00");
    expect(resolverDataDoEvento({ trecho_data: "Sexta feira", data: "2026-11-18" }, agora)).toEqual({ ymd: "2026-11-20", fonte: "codigo" });
  });

  it("'Entre sábado e domingo' numa terça 10/11 começa no sábado 14/11", () => {
    const agora = brt("2026-11-10T14:38:00");
    expect(resolverDataDoEvento({ trecho_data: "Entre sábado e domingo", data: "2026-11-12" }, agora)?.ymd).toBe("2026-11-14");
  });

  it("'Black Friday' em 2026 é sexta 27/11, não 25 nem 26", () => {
    for (const quando of ["2026-11-04T15:14:00", "2026-11-11T11:14:00", "2026-11-13T15:16:00"]) {
      expect(resolverDataDoEvento({ trecho_data: "Black Friday", data: "2026-11-25" }, brt(quando))?.ymd).toBe("2026-11-27");
    }
  });

  it("intervalo: 'Do dia 23 ao dia 28' é o dia 23", () => {
    expect(resolverDataDoEvento({ trecho_data: "Do dia 23 ao dia 28", data: "2026-11-23" }, brt("2026-11-11T09:08:00"))?.ymd).toBe("2026-11-23");
  });

  it("'encerra dia 10' no dia 30/11 é 10/12 (vira o mês)", () => {
    expect(resolverDataDoEvento({ trecho_data: "dia 10", data: "2026-12-10" }, brt("2026-11-30T10:33:00"))?.ymd).toBe("2026-12-10");
  });
});

describe("sem dia confiável, não vira evento", () => {
  it("trecho vazio e data inventada pela IA: descarta", () => {
    expect(resolverDataDoEvento({ trecho_data: "", data: "2026-12-05" }, brt("2026-11-30T10:00:00"))).toBeNull();
  });
  it("trecho que o código não lê, mas com o número do dia: aceita a sugestão da IA", () => {
    expect(resolverDataDoEvento({ trecho_data: "no próximo 12", data: "2026-12-12" }, brt("2026-11-30T10:00:00"))).toEqual({ ymd: "2026-12-12", fonte: "ia" });
  });
  it("trecho que o código não lê e a IA põe outro dia: descarta", () => {
    expect(resolverDataDoEvento({ trecho_data: "no próximo 12", data: "2026-12-15" }, brt("2026-11-30T10:00:00"))).toBeNull();
  });
  it("data que já passou não é evento futuro", () => {
    expect(resolverDataDoEvento({ trecho_data: "28/11", data: "2026-11-28" }, brt("2026-11-30T10:00:00"))).toBeNull();
  });
});

describe("lerDia: virada de mês e de ano, dia que não existe", () => {
  it("em dezembro, '05/01' e 'dia 5 de janeiro' são do ano que vem", () => {
    const agora = brt("2026-12-28T10:00:00");
    expect(lerDia("05/01", agora)?.ymd).toBe("2027-01-05");
    expect(lerDia("dia 5 de janeiro", agora)?.ymd).toBe("2027-01-05");
    expect(lerDia("5 de janeiro", agora)?.ymd).toBe("2027-01-05");
    expect(lerDia("dia 3", agora)?.ymd).toBe("2027-01-03");
  });
  it("data passada há pouco continua no ano (quem chama recusa por estar no passado)", () => {
    expect(lerDia("28/11", brt("2026-11-30T10:00:00"))?.ymd).toBe("2026-11-28");
  });
  it("'31/11' e 'dia 31' em novembro não existem: null, não 01/12", () => {
    expect(lerDia("31/11", brt("2026-11-10T10:00:00"))).toBeNull();
    expect(lerDia("dia 31", brt("2026-11-10T10:00:00"))).toBeNull();
  });
  it("'2 de desconto' não é data; a data de verdade na mesma frase vale", () => {
    expect(lerDia("2 de desconto", brt("2026-11-10T10:00:00"))).toBeNull();
    expect(lerDia("2 de desconto no dia 18", brt("2026-11-10T10:00:00"))?.ymd).toBe("2026-11-18");
  });
  it("o dia é o de São Paulo: segunda 22h (01h UTC de terça), 'amanhã' é terça", () => {
    expect(lerDia("amanhã", new Date("2026-12-01T01:00:00Z"))?.ymd).toBe("2026-12-01");
  });
  it("Natal e Dia das Mães", () => {
    expect(lerDia("natal", brt("2026-11-30T10:00:00"), { comemorativas: true })?.ymd).toBe("2026-12-25");
    expect(lerDia("dia das mães", brt("2026-11-30T10:00:00"), { comemorativas: true })?.ymd).toBe("2027-05-09");
    // Sem a opção, nome de data comemorativa não é lido (a reunião não marca no "Natal às 10h").
    expect(lerDia("natal", brt("2026-11-30T10:00:00"))).toBeNull();
  });
  it("Black Friday que já passou é a do ano que vem", () => {
    expect(lerDia("black friday", brt("2026-11-30T10:00:00"), { comemorativas: true })?.ymd).toBe("2027-11-26");
  });
});

describe("a reunião também vira o ano", () => {
  it("'05/01 às 10h' dito em dezembro marca janeiro do ano que vem", () => {
    expect(lerHorario("pode ser 05/01 às 10h", brt("2026-12-20T10:00:00"))?.iso).toBe("2027-01-05T10:00:00-03:00");
  });
});

describe("o modelo recebe o calendário pronto", () => {
  it("dia da semana calculado no código, com hoje e amanhã", () => {
    const cal = calendarioParaOModelo(brt("2026-11-16T15:00:00"), 5).split("\n");
    expect(cal[0]).toBe("segunda 2026-11-16 (hoje)");
    expect(cal[1]).toBe("terça 2026-11-17 (amanhã)");
    expect(cal[4]).toBe("sexta 2026-11-20");
  });
});
