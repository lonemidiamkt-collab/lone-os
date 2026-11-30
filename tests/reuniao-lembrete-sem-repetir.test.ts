// O lembrete que só repetia a confirmação (30/11/2026).
//
// Casos de produção (sem nome de cliente; horários de Brasília):
//   • 22/10 09:57:26 "Reunião confirmada — sexta 23/10 10:15" → 10:00:10 "Lembrete: amanhã…";
//   • 30/11 09:25:52 "Reunião confirmada — terça 01/12 09:00" → 10:00:19 "Lembrete: amanhã…";
//   • 30/11 11:13:57 "Reunião confirmada — terça 01/12 15:00" → 12:00:12 "Lembrete: amanhã…".
import { describe, it, expect } from "vitest";
import {
  lembretesDevidos, lembreteRepeteAviso, textoAvisosPrevistos, avisoMaisRecente, ORIGENS_CONFIRMACAO_CLIENTE,
} from "@/lib/cs/reuniao-mensal";
import { textoConviteEquipe } from "@/lib/cs/convite-reuniao";
import { textoFechado } from "@/lib/cs/agendar-reuniao";

const brt = (s: string) => new Date(`${s}-03:00`);

describe("a véspera não sai no mesmo dia da confirmação", () => {
  it("caso 22/10: confirmado às 09:57, a rodada das 10:00 é véspera mas repetiria", () => {
    const agora = brt("2026-10-22T10:00:09");
    const devidos = lembretesDevidos([{
      clientId: "r1", cliente: "Loja Exemplo", responsavel: "Fulana",
      quando: "2026-10-23T10:15:00-03:00", lembrouVespera: false, lembrouUmaHora: false,
    }], agora);
    // A janela da véspera continua dizendo que é hora…
    expect(devidos.map((d) => d.tipo)).toEqual(["vespera"]);
    // …mas quem foi avisado às 09:57 do mesmo dia não recebe de novo.
    expect(lembreteRepeteAviso("vespera", "2026-10-22T12:57:26Z", agora)).toBe(true);
  });

  it("caso 30/11: confirmado 09:25 e 11:13 para terça → nenhuma véspera na segunda", () => {
    expect(lembreteRepeteAviso("vespera", brt("2026-11-30T09:25:52").toISOString(), brt("2026-11-30T10:00:19"))).toBe(true);
    expect(lembreteRepeteAviso("vespera", brt("2026-11-30T11:13:57").toISOString(), brt("2026-11-30T12:00:12"))).toBe(true);
  });

  it("confirmado ontem: a véspera de hoje vale", () => {
    expect(lembreteRepeteAviso("vespera", brt("2026-11-29T16:00:00").toISOString(), brt("2026-11-30T10:00:00"))).toBe(false);
  });

  it("o dia é o de São Paulo: confirmado 22:30 de domingo (01:30 UTC de segunda) não conta como segunda", () => {
    expect(lembreteRepeteAviso("vespera", "2026-11-30T01:30:00Z", brt("2026-11-30T10:00:00"))).toBe(false);
  });

  it("sexta para segunda: confirmado na sexta, a véspera (que é a própria sexta) não sai", () => {
    expect(lembreteRepeteAviso("vespera", brt("2026-11-27T09:00:00").toISOString(), brt("2026-11-27T11:00:00"))).toBe(true);
  });

  it("sem registro do aviso (cliente não foi avisado pela tela), o lembrete sai", () => {
    expect(lembreteRepeteAviso("vespera", null, brt("2026-11-30T10:00:00"))).toBe(false);
  });
});

describe("a uma hora antes respeita 2 horas desde a confirmação", () => {
  it("marcou 12:10 para 14:00: a rodada das 13:00 repetiria", () => {
    expect(lembreteRepeteAviso("uma_hora", brt("2026-11-30T12:10:00").toISOString(), brt("2026-11-30T13:00:00"))).toBe(true);
  });
  it("marcou de manhã para a tarde: o lembrete de uma hora sai", () => {
    expect(lembreteRepeteAviso("uma_hora", brt("2026-11-30T09:00:00").toISOString(), brt("2026-11-30T13:00:00"))).toBe(false);
  });
});

describe("a confirmação promete só o que vai sair", () => {
  it("reunião amanhã: só 'uma hora antes'", () => {
    expect(textoAvisosPrevistos("2026-12-01T09:00:00-03:00", brt("2026-11-30T09:25:00"))).toBe("Aviso uma hora antes.");
  });
  it("reunião depois de amanhã: véspera e uma hora", () => {
    expect(textoAvisosPrevistos("2026-12-02T09:00:00-03:00", brt("2026-11-30T09:25:00"))).toBe("Aviso na véspera e uma hora antes.");
  });
  it("sexta marcando para segunda: a véspera seria hoje", () => {
    expect(textoAvisosPrevistos("2026-11-30T10:00:00-03:00", brt("2026-11-27T15:00:00"))).toBe("Aviso uma hora antes.");
  });
  it("sábado marcando para segunda: o cron não roda no domingo, sem véspera", () => {
    expect(textoAvisosPrevistos("2026-11-30T10:00:00-03:00", brt("2026-11-28T11:00:00"))).toBe("Aviso uma hora antes.");
  });
  it("reunião daqui a 35 minutos (caso 30/11 09:25 → 10:00): nenhum aviso prometido", () => {
    expect(textoAvisosPrevistos("2026-11-30T10:00:00-03:00", brt("2026-11-30T09:25:00"))).toBe("");
  });
  it("o convite e o fechado usam o texto calculado", () => {
    const conv = textoConviteEquipe({
      cliente: "Loja Exemplo", quando: "terça-feira, 01 de dezembro às 09:00", responsavel: "Fulana",
      colaboradores: [], modalidade: "online", link: null, avisos: "Aviso uma hora antes.",
    }, "@Fulana");
    expect(conv).toContain("_Aviso uma hora antes._");
    expect(conv).not.toMatch(/véspera/);
    expect(textoFechado("Loja Exemplo", "terça às 09:00", "")).not.toMatch(/véspera|lembrar/);
    // Sem o campo, o texto de sempre (quem ainda não passa o cálculo não muda).
    expect(textoConviteEquipe({
      cliente: "Loja Exemplo", quando: "x", responsavel: null, colaboradores: [], modalidade: "online", link: null,
    }, "")).toContain("Aviso na véspera e uma hora antes.");
  });
});

describe("de onde vem o 'avisado em'", () => {
  it("o mais recente entre confirmado_em e created_at", () => {
    expect(avisoMaisRecente([null, "2026-11-30T12:25:00Z", "2026-11-28T10:00:00Z"])).toBe("2026-11-30T12:25:00Z");
    expect(avisoMaisRecente([null, undefined, "lixo"])).toBeNull();
  });
  it("as confirmações ao cliente incluem o convite da tela e o fechado da conversa", () => {
    expect(ORIGENS_CONFIRMACAO_CLIENTE).toEqual(expect.arrayContaining(["reuniao-convite-cliente", "cs-reuniao-fechada"]));
  });
});
