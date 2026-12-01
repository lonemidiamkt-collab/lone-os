// tests/reuniao-lembrete-horario-agente.test.ts — auditoria 01/12/2026, B16.
//
// 1. A confirmação prometia "aviso uma hora antes" para reunião que o cron nunca lembra: o cron roda
//    de hora em hora das 8h às 17h, de segunda a sexta, e a janela da "uma hora" é de 30 a 90 minutos.
//    Reunião das 8:00 às 8:30, depois das 18:30 ou no fim de semana não tem rodada nessa janela.
//    Agora a promessa simula as rodadas reais do cron e só promete o que vai sair.
// 2. O lembrete ao cliente sai pelo número do agente e ignorava `clients.agente_ativo`: com o agente
//    pausado para o cliente, o lembrete ainda aparecia no grupo dele. A equipe continua lembrada.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { CRON_LEMBRETES, lembretesQueVaoSair, textoAvisosPrevistos } from "@/lib/cs/reuniao-mensal";
import { automacaoPorId, cronsDe } from "@/lib/automacoes/registro";

const sp = (s: string) => new Date(`${s}-03:00`);

// 30/11/2026 é segunda; 01/12, terça; 02/12, quarta; 05/12, sábado.
describe("a confirmação não promete lembrete que o cron não manda", () => {
  it("reunião às 8:15 de amanhã: a rodada das 8:00 já está a 15 minutos — nada de 'uma hora antes'", () => {
    expect(textoAvisosPrevistos("2026-12-02T08:15:00-03:00", sp("2026-12-01T10:00:00"))).toBe("");
  });

  it("reunião às 8:15 de depois de amanhã: só a véspera", () => {
    expect(textoAvisosPrevistos("2026-12-02T08:15:00-03:00", sp("2026-11-30T10:00:00"))).toBe("Aviso na véspera.");
  });

  it("8:30 também não: a rodada das 8:00 começa com alguns segundos de atraso e já está a menos de 30 min", () => {
    expect(lembretesQueVaoSair("2026-12-02T08:30:00-03:00", sp("2026-12-01T10:00:00")).umaHora).toBe(false);
  });

  it("reunião às 19:00: a última rodada (17:00) está a 2 horas", () => {
    expect(textoAvisosPrevistos("2026-12-01T19:00:00-03:00", sp("2026-12-01T10:00:00"))).toBe("");
  });

  it("reunião às 18:30 ainda é lembrada na rodada das 17:00", () => {
    expect(textoAvisosPrevistos("2026-12-01T18:30:00-03:00", sp("2026-12-01T10:00:00"))).toBe("Aviso uma hora antes.");
  });

  it("reunião no sábado: véspera na sexta, mas sem rodada no sábado para a 'uma hora'", () => {
    expect(textoAvisosPrevistos("2026-12-05T10:00:00-03:00", sp("2026-12-02T10:00:00"))).toBe("Aviso na véspera.");
  });

  it("horário comum continua prometendo os dois", () => {
    expect(textoAvisosPrevistos("2026-12-02T10:00:00-03:00", sp("2026-11-30T10:00:00"))).toBe("Aviso na véspera e uma hora antes.");
    expect(textoAvisosPrevistos("2026-12-02T09:00:00-03:00", sp("2026-12-01T10:00:00"))).toBe("Aviso uma hora antes.");
  });

  it("a promessa usa o mesmo crontab da Central (que o teste do registro confere com o servidor)", () => {
    const a = automacaoPorId("cs-reuniao-mensal");
    expect(a && cronsDe(a)).toEqual([CRON_LEMBRETES]);
  });
});

// ── A rota do cron, com banco falso (mesmo molde de reuniao-rota-ciclo.test.ts) ──────────────────

type Linha = Record<string, unknown>;
const db: Record<string, Linha[]> = { meetings: [], agency_settings: [], clients: [], cs_outbound: [] };
const enviados: { grupo: string; texto: string }[] = [];

class Consulta {
  private filtros: ((r: Linha) => boolean)[] = [];
  private op: "select" | "update" = "select";
  private dados: Linha | null = null;
  constructor(private tabela: string) { db[tabela] ??= []; }
  select() { return this; }
  eq(c: string, v: unknown) { this.filtros.push((r) => r[c] === v); return this; }
  neq(c: string, v: unknown) { this.filtros.push((r) => r[c] !== v); return this; }
  is(c: string, v: unknown) { this.filtros.push((r) => (r[c] ?? null) === v); return this; }
  in(c: string, vs: unknown[]) { this.filtros.push((r) => vs.includes(r[c])); return this; }
  or() { return this; }
  gte(c: string, v: string) { this.filtros.push((r) => new Date(r[c] as string) >= new Date(v)); return this; }
  lte(c: string, v: string) { this.filtros.push((r) => new Date(r[c] as string) <= new Date(v)); return this; }
  order() { return this; }
  limit() { return this; }
  update(d: Linha) { this.op = "update"; this.dados = d; return this; }
  maybeSingle() { return this.exec().then((r) => ({ data: r.data?.[0] ?? null, error: r.error })); }
  then<T>(ok: (r: { data: Linha[] | null; error: null }) => T) { return this.exec().then(ok); }
  private async exec(): Promise<{ data: Linha[] | null; error: null }> {
    const alvo = db[this.tabela].filter((r) => this.filtros.every((f) => f(r)));
    if (this.op === "update") alvo.forEach((r) => Object.assign(r, this.dados));
    return { data: alvo, error: null };
  }
}

vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: { from: (t: string) => new Consulta(t) } }));
vi.mock("@/lib/api/cron-guard", () => ({ requireCron: () => null }));
vi.mock("@/lib/holidays/brasil-api", () => ({ getHolidays: async () => [] }));
vi.mock("@/lib/cs/mencao", () => ({ mencionar: async (n: string) => ({ trecho: `@${n}`, jids: [] }) }));
vi.mock("@/lib/cs/piloto", () => ({
  lerAbordagem: async () => ({ modo: "todos", clientes: [] }),
  podeAbordar: () => true,
  descrever: () => "todos",
}));
vi.mock("@/lib/cs/notify", () => ({
  csSendGroupText: async (grupo: string, texto: string) => { enviados.push({ grupo, texto }); return { ok: true, id: "w1" }; },
}));

const EQUIPE = "equipe@g.us";
const CLIENTE = "cliente@g.us";

function reuniao(agenteAtivo: boolean | null): Linha {
  return {
    id: "reu-1", client_id: "c1", title: "Reunião", estado: "agendada", responsavel: "Fulana", attendees: [],
    start_at: "2026-11-05T13:00:00+00:00",   // 10:00 em SP
    created_at: "2026-11-02T12:00:00+00:00",
    clients: { name: "Loja Inventada", whatsapp_group_jid: CLIENTE, agente_ativo: agenteAtivo },
  };
}

async function rodarCron(quando: string) {
  vi.setSystemTime(sp(quando));
  const { POST } = await import("@/app/api/system/cs-reuniao-mensal/route");
  return (await POST(new NextRequest("http://x/api/system/cs-reuniao-mensal", { method: "POST" }))).json();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  process.env.CS_INTERNAL_GROUP_JID = EQUIPE;
  for (const k of Object.keys(db)) db[k] = [];
  enviados.length = 0;
});
afterEach(() => { vi.useRealTimers(); });

describe("o lembrete respeita o agente pausado para o cliente", () => {
  it("agente pausado: a equipe é lembrada, o grupo do cliente não", async () => {
    db.meetings.push(reuniao(false));
    const r = await rodarCron("2026-11-05T09:00:00");
    expect(enviados.map((e) => e.grupo)).toEqual([EQUIPE]);
    expect(r.ok).toBe(true);
    expect(r.lembretes).toEqual(expect.arrayContaining([expect.stringMatching(/dispensado: agente pausado/)]));
    // A rodada seguinte não fica tentando o lado do cliente.
    enviados.length = 0;
    await rodarCron("2026-11-05T09:30:00");
    expect(enviados).toEqual([]);
  });

  it("agente ativo (ou sem valor): os dois lados são lembrados, como antes", async () => {
    db.meetings.push(reuniao(null));
    await rodarCron("2026-11-05T09:00:00");
    expect(enviados.map((e) => e.grupo).sort()).toEqual([CLIENTE, EQUIPE].sort());
  });
});
