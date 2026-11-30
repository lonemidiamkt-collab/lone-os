// O título diz um dia, a data de postagem diz outro (lib/conteudo/data-do-titulo.ts).
//
// Produção, 45 dias até 30/11/2026: 405 cards com o dia no começo do título ("QUI 05 - Promoção");
// em 31 a data de postagem era outra, e nenhum teve a data editada depois. O "Novo conteúdo" abre
// com a data de hoje; quem escreve "SEX 13" no título e não mexe na data cria o card — e o pedido de
// arte — para hoje.
import { describe, it, expect } from "vitest";
import { lerDiaDoTitulo, conflitoDataDoTitulo } from "@/lib/conteudo/data-do-titulo";

describe("lerDiaDoTitulo", () => {
  it("lê o dia da semana e o dia do mês no começo do título", () => {
    expect(lerDiaDoTitulo("SEX 13 - Oferta da semana")).toEqual({ diaSemana: 5, dia: 13, mes: null, texto: "SEX 13" });
    expect(lerDiaDoTitulo("qui 05 - aviso")).toEqual({ diaSemana: 4, dia: 5, mes: null, texto: "qui 05" });
    expect(lerDiaDoTitulo("Sábado 7: bastidores")).toMatchObject({ diaSemana: 6, dia: 7 });
    expect(lerDiaDoTitulo("TER 10/11 - Dica")).toMatchObject({ diaSemana: 2, dia: 10, mes: 11 });
    expect(lerDiaDoTitulo("SEG. 3 Promo")).toMatchObject({ diaSemana: 1, dia: 3 });
  });

  it("título sem o padrão não é lido", () => {
    expect(lerDiaDoTitulo("Promoção de tintas")).toBeNull();
    expect(lerDiaDoTitulo("Segunda chance para o cliente")).toBeNull();
    expect(lerDiaDoTitulo("SEXTOU 13")).toBeNull();
    expect(lerDiaDoTitulo("QUI 45 - fora do mês")).toBeNull();
    expect(lerDiaDoTitulo("")).toBeNull();
  });
});

describe("conflitoDataDoTitulo", () => {
  it("título e data batendo: sem aviso", () => {
    expect(conflitoDataDoTitulo("SEX 13 - Oferta", "2026-11-13", "2026-11-12")).toBeNull();
    expect(conflitoDataDoTitulo("Promoção", "2026-11-12", "2026-11-12")).toBeNull();
    expect(conflitoDataDoTitulo("SEX 13 - Oferta", "", "2026-11-12")).toBeNull();
  });

  it("caso real: 'SEX 13' gravado com a data de hoje (qui 12) → avisa e sugere sex 13/11", () => {
    const c = conflitoDataDoTitulo("SEX 13 - Oferta", "2026-11-12", "2026-11-12");
    expect(c).not.toBeNull();
    expect(c!.sugestao).toBe("2026-11-13");
    expect(c!.frase).toBe("O título diz SEX 13, mas a data de postagem está em qui, 12/11. Confira antes de criar.");
    expect(c!.botao).toBe("Usar sex, 13/11");
  });

  it("virada de mês: 'SEX 6' escrito em 30/10 é sexta 06/11", () => {
    expect(conflitoDataDoTitulo("SEX 6 - Aviso", "2026-10-30", "2026-10-30")!.sugestao).toBe("2026-11-06");
  });

  it("'SEG 19' escrito na sexta 16/10 é segunda 19/10", () => {
    expect(conflitoDataDoTitulo("SEG 19 - Dica", "2026-10-16", "2026-10-16")!.sugestao).toBe("2026-10-19");
  });

  it("virada de ano: 'SEX 1' escrito em 30/12 é sexta 01/01", () => {
    expect(conflitoDataDoTitulo("SEX 1 - Ano novo", "2026-12-30", "2026-12-30")!.sugestao).toBe("2027-01-01");
  });

  it("mês escrito no título manda: 'TER 10/11' com data 11/11 sugere 10/11", () => {
    expect(conflitoDataDoTitulo("TER 10/11 - Dica", "2026-11-11", "2026-11-09")!.sugestao).toBe("2026-11-10");
  });

  it("dia certo com dia da semana errado também avisa (o social decide qual está certo)", () => {
    // 13/11/2026 é sexta; o título diz quinta.
    const c = conflitoDataDoTitulo("QUI 13 - Oferta", "2026-11-13", "2026-11-12");
    expect(c).not.toBeNull();
    expect(c!.sugestao).toBeNull();
    expect(c!.frase).toBe("O título diz QUI 13, mas a data de postagem está em sex, 13/11. Confira antes de criar.");
  });

  it("sem uma data que case com o título, avisa sem sugerir", () => {
    // Não existe 31 de novembro nem uma segunda 31 perto.
    const c = conflitoDataDoTitulo("SEG 31 - Fechamento", "2026-11-12", "2026-11-12");
    expect(c).not.toBeNull();
    expect(c!.sugestao).toBeNull();
    expect(c!.botao).toBeNull();
  });
});
