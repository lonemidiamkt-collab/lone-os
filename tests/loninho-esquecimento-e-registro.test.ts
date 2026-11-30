// Esquecimento e "anotei" sem anotar (30/11/2026). Casos de produção, sem nome de cliente:
//   • 25/11 13:33 grupo de artes: "Reunião [cliente] dia 25 às 14:30 loninho" → papo respondeu
//     "Reunião do [cliente] dia 25 às 14:30 tá anotada 📅". Nada gravado; o combinado era amanhã.
//   • 30/11 11:14–11:17 grupo do time: "tem que configurar o relatorio pra [cliente]" (sem chamar),
//     "beleza, tem mais alguma? adiciona o loninho la" → "Fala, beleza! Nada mais no momento";
//     "loninho ja ta la" → "Show, [colega]! Tô por aqui"; e um status que ninguém pediu.
import { describe, it, expect } from "vitest";
import {
  lerRegistroDeReuniao, textoReuniaoRegistrada, relativoAoDia, afirmaQueRegistrou, textoJaTemReuniao,
} from "@/lib/cs/registro-reuniao-time";
import { chamadoPeloNomeNoPapo, deveFalar } from "@/lib/cs/porta-do-papo";
import { montarHistorico } from "@/lib/cs/historico-grupo";
import { textoCobranca } from "@/lib/cs/reuniao-mensal";

const brt = (s: string) => new Date(`${s}-03:00`);

describe("o time avisa a reunião marcada e ela é gravada com o dia do código", () => {
  const agora = brt("2026-11-25T13:33:35");

  it("caso 25/11: 'Reunião [cliente] dia 25 às 14:30 loninho' vira registro (hoje 14:30)", () => {
    const r = lerRegistroDeReuniao("Reunião Loja Exemplo dia 25 às 14:30 loninho", agora);
    expect(r).toEqual({ tipo: "registrar", iso: "2026-11-25T14:30:00-03:00", trecho: "dia 25" });
  });

  it("a confirmação diz 'hoje' e o dia da semana: o '25 no lugar de 26' fica à vista", () => {
    const t = textoReuniaoRegistrada("Loja Exemplo", "2026-11-25T14:30:00-03:00", "Fulana", "", agora);
    expect(t).toContain("*hoje, quarta-feira, 25 de novembro às 14:30*");
    expect(t).toMatch(/Não mandei nada pro cliente/);
    expect(t).toMatch(/aba Reuniões/);
  });

  it("'amanhã às 14:30' é quinta 26/11 e a resposta diz 'amanhã'", () => {
    const r = lerRegistroDeReuniao("Lone, reunião da Loja Exemplo amanhã às 14:30", agora);
    expect(r?.tipo === "registrar" && r.iso).toBe("2026-11-26T14:30:00-03:00");
    expect(relativoAoDia("2026-11-26T14:30:00-03:00", agora)).toBe("amanhã");
  });

  it("'Lone, anota a reunião do X sexta 10h' é registro, não ata", () => {
    expect(lerRegistroDeReuniao("Lone, anota a reunião do Loja Exemplo sexta 10h", agora)?.tipo).toBe("registrar");
  });

  it("sem hora exata pergunta, não chuta: 'marca a reunião' e 'quinta à tarde'", () => {
    expect(lerRegistroDeReuniao("Lone, marca a reunião do Loja Exemplo", agora)).toEqual({ tipo: "falta_horario" });
    expect(lerRegistroDeReuniao("loninho reunião com a Loja Exemplo quinta à tarde", agora)).toEqual({ tipo: "falta_horario" });
  });

  it("horário no passado não grava", () => {
    expect(lerRegistroDeReuniao("Lone, reunião Loja Exemplo hoje 9h", agora)?.tipo).toBe("horario_invalido");
  });

  it("não é este comando: sem chamar, preparar, resumir, relato, remarcar", () => {
    expect(lerRegistroDeReuniao("reunião Loja Exemplo amanhã 10h", agora)).toBeNull();
    expect(lerRegistroDeReuniao("Lone, prepara a reunião do Loja Exemplo amanhã 10h", agora)).toBeNull();
    expect(lerRegistroDeReuniao("Lone, resumo da reunião do Loja Exemplo: pediu reels", agora)).toBeNull();
    expect(lerRegistroDeReuniao("Lone, a reunião de ontem foi ótima", agora)).toBeNull();
    expect(lerRegistroDeReuniao("Lone, remarca a reunião do Loja Exemplo pra sexta 10h", agora)).toBeNull();
    expect(lerRegistroDeReuniao("Lone, como foi a reunião?", agora)).toBeNull();
  });

  it("cliente que já tem reunião: não cria outra e manda para a tela", () => {
    expect(textoJaTemReuniao("Loja Exemplo", "2026-11-26T14:30:00-03:00", agora)).toMatch(/amanhã, quinta-feira.*Não criei outra/);
  });
});

describe("o papo não diz que anotou o que não gravou", () => {
  it("a frase real de 25/11 é barrada", () => {
    expect(afirmaQueRegistrou("Show, Fulana! Reunião da Loja Exemplo dia 25 às 14:30 tá anotada 📅. Se precisar, só avisar!")).toBe(true);
  });
  it("outras afirmações de escrita", () => {
    for (const r of ["Anotei aqui!", "Já agendei pra sexta", "Marquei no sistema", "Registrei a pendência", "Tá na agenda!", "Coloquei no calendário"]) {
      expect(afirmaQueRegistrou(r), r).toBe(true);
    }
  });
  it("resposta que não afirma escrita passa", () => {
    for (const r of ["Loja Exemplo tá com a arte na fila", "A reunião tá marcada pela aba Reuniões?", "Manda assim: *Lone, raio-x do X*"]) {
      expect(afirmaQueRegistrou(r), r).toBe(false);
    }
  });
});

describe("falar DO loninho não é falar COM o loninho", () => {
  it("caso 30/11: 'adiciona o loninho la' não abre os freios", () => {
    expect(chamadoPeloNomeNoPapo("beleza, tem mais alguma? adiciona o loninho la")).toBe(false);
    // Com o nome contando, o "não era pra mim" do modelo era ignorado:
    expect(deveFalar({ chamadoPeloNome: false, continuacao: false, perguntaOperacional: true }, { ignorar: true, soRecibo: false, marcouTarefa: false })).toBe(false);
  });
  it("terceira pessoa e produtos com o nome da casa", () => {
    for (const t of ["pede pro loninho", "o lone os tá fora?", "subi a aula na lone academy", "proposta do lone growth", "a lone tá crescendo", "mandei pelo Lone Mídia"]) {
      expect(chamadoPeloNomeNoPapo(t), t).toBe(false);
    }
  });
  it("chamado de verdade continua chamado", () => {
    for (const t of ["Loninho, tá aí?", "fala loninho", "valeu lone!", "Reunião Loja Exemplo dia 25 às 14:30 loninho", "lone, raio-x do X", "loninho faz planejamento da semana", "o loninho, me ajuda aqui"]) {
      expect(chamadoPeloNomeNoPapo(t), t).toBe(true);
    }
  });
});

describe("a memória do papo inclui a conversa que não era com ele", () => {
  const agora = brt("2026-11-30T11:16:30");
  const entradas = [
    { quem: "Beto", texto: "tem que configurar o relatorio pra Loja Exemplo", em: "2026-11-30T14:14:28Z" },
    { quem: "Dani", texto: "beleza, tem mais alguma? adiciona o loninho la", em: "2026-11-30T14:16:28Z" },
    { quem: "Velho", texto: "mensagem de ontem", em: "2026-11-29T14:00:00Z" },
  ];

  it("a mensagem anterior entre colegas entra, com hora; a atual e a velha não", () => {
    const h = montarHistorico(entradas, [], { agora, atual: "beleza, tem mais alguma? adiciona o loninho la", autorAtual: "Dani" });
    expect(h).toBe("11:14 Beto: tem que configurar o relatorio pra Loja Exemplo");
  });

  it("intercala o que o agente disse, em ordem", () => {
    const h = montarHistorico(entradas, [{ texto: "Bom dia, time", em: "2026-11-30T14:15:00Z" }], { agora, atual: "x" }).split("\n");
    expect(h).toEqual([
      "11:14 Beto: tem que configurar o relatorio pra Loja Exemplo",
      "11:15 Você (Lone): Bom dia, time",
      "11:16 Dani: beleza, tem mais alguma? adiciona o loninho la",
    ]);
  });

  it("balões juntados pelo debounce também ficam fora", () => {
    const h = montarHistorico([
      { quem: "Ana", texto: "raio x da", em: "2026-11-30T14:16:20Z" },
      { quem: "Ana", texto: "Loja Exemplo", em: "2026-11-30T14:16:25Z" },
    ], [], { agora, atual: "raio x da. Loja Exemplo", autorAtual: "Ana" });
    expect(h).toBe("");
  });

  it("guarda só as últimas", () => {
    const muitas = Array.from({ length: 20 }, (_, i) => ({ quem: "A", texto: `m${i}`, em: new Date(agora.getTime() - (20 - i) * 60_000).toISOString() }));
    expect(montarHistorico(muitas, [], { agora, max: 3 }).split("\n").map((l) => l.split(": ")[1])).toEqual(["m17", "m18", "m19"]);
  });
});

describe("a cobrança aponta o comando que existe", () => {
  it("não promete 'eu ofereço horário pro cliente'", () => {
    const t = textoCobranca({ pessoa: "Fulana", pendentes: ["Loja Exemplo"], propostasSemResposta: [], agendadas: 0, intensidade: 1 },
      { mes: "2026-11", abre: "2026-11-16", fecha: "2026-11-20", aberta: true, diasParaFechar: 3 }, "");
    expect(t).not.toMatch(/ofereço horário/);
    expect(t).toMatch(/Lone, reunião do \[cliente\] quinta 15h/);
  });
});

import { timeConduzindoAReuniao, lerIntencaoReuniao } from "@/lib/cs/agendar-reuniao";

describe("no grupo do cliente, o agente não fala por cima de quem já está combinando", () => {
  // 25/11: a social perguntou às 10:24 e às 10:34; às 13:29 o cliente pediu "amanhã" e o agente
  // respondeu "me confirma só o horário" por cima dela.
  const agora = brt("2026-11-25T13:29:39");
  const doTime = [
    { texto: "Bom dia pessoal, vocês teriam disponibilidade para nossa reunião de alinhamento, amanhã pela parte da tarde?", em: "2026-11-25T13:24:53Z" },
    { texto: "Podem às 14:30?", em: "2026-11-25T13:34:21Z" },
  ];

  it("o pedido do cliente seria lido como 'perguntar horário'…", () => {
    expect(lerIntencaoReuniao("olá boa tarde podemos deixar para amanhã a reunião ?", agora).tipo).toBe("perguntar_horario");
  });
  it("…mas a social falou de reunião há 3 horas: a conversa é dela", () => {
    expect(timeConduzindoAReuniao(doTime, agora)).toBe(true);
  });
  it("conversa do time sobre outra coisa, ou de ontem, não segura", () => {
    expect(timeConduzindoAReuniao([{ texto: "As artes estão prontas!", em: "2026-11-25T13:38:42Z" }], agora)).toBe(false);
    expect(timeConduzindoAReuniao([{ texto: "Podemos marcar a reunião?", em: "2026-11-24T13:00:00Z" }], agora)).toBe(false);
  });
});
