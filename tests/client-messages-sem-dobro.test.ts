// @vitest-environment node
// tests/client-messages-sem-dobro.test.ts — mensagens de segunda, quarta e sexta não saem em dobro
// (auditoria 01/12/2026, B8).
//
// Dois caminhos mandavam a mesma mensagem duas vezes no grupo do cliente:
//   1. o registro de envio não pôde ser lido → a rota tratava como "ninguém recebeu ainda";
//   2. ?refazer=1 rodado enquanto a rodada do dia ainda enviava → as duas liam "ainda não recebeu"
//      juntas (o registro só é gravado depois do envio).
// A trava aqui é a de verdade (lib/system/trava-rodada.ts) sobre um routine_runs falso com chave
// primária, como o Postgres.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ligarRelogioFalso, esperarComRelogioFalso } from "./fixtures/relogio-falso";

type Linha = Record<string, unknown>;
const db: Record<string, Linha[]> = {};
let leituraDoLogFalha = false;

class Consulta {
  private filtros: ((r: Linha) => boolean)[] = [];
  private op: "select" | "insert" | "update" = "select";
  private dados: Linha | Linha[] | null = null;
  constructor(private tabela: string) { db[tabela] ??= []; }
  select() { return this; }
  eq(c: string, v: unknown) { this.filtros.push((r) => r[c] === v); return this; }
  in(c: string, vs: unknown[]) { this.filtros.push((r) => vs.includes(r[c])); return this; }
  not(c: string, _op: string, v: unknown) { this.filtros.push((r) => (r[c] ?? null) !== v); return this; }
  order() { return this; }
  limit() { return this; }
  insert(d: Linha | Linha[]) { this.op = "insert"; this.dados = d; return this; }
  update(d: Linha) { this.op = "update"; this.dados = d; return this; }
  maybeSingle() { return this.exec().then((r) => ({ data: r.data?.[0] ?? null, error: r.error })); }
  then<T>(ok: (r: { data: Linha[] | null; error: { code?: string; message: string } | null }) => T, erro?: (e: unknown) => T) {
    return this.exec().then(ok, erro);
  }
  private async exec(): Promise<{ data: Linha[] | null; error: { code?: string; message: string } | null }> {
    const t = db[this.tabela];
    if (this.op === "insert") {
      const novas = [this.dados as Linha | Linha[]].flat();
      if (this.tabela === "routine_runs") {
        for (const n of novas) {
          if (t.some((r) => r.routine === n.routine && r.date_key === n.date_key)) {
            return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint routine_runs_pkey" } };
          }
        }
        novas.forEach((n) => t.push({ started_at: new Date().toISOString(), finished_at: null, ...n }));
      } else {
        t.push(...novas);
      }
      return { data: novas, error: null };
    }
    if (this.op === "select" && this.tabela === "client_group_message_log" && leituraDoLogFalha) {
      return { data: null, error: { message: "canceling statement due to statement timeout" } };
    }
    const alvo = t.filter((r) => this.filtros.every((f) => f(r)));
    if (this.op === "update") { alvo.forEach((r) => Object.assign(r, this.dados)); return { data: alvo, error: null }; }
    return { data: alvo, error: null };
  }
}

vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: { from: (t: string) => new Consulta(t) } }));
vi.mock("@/lib/api/cron-guard", () => ({ requireCron: () => null }));
vi.mock("@/lib/crm-externo/servidor", () => ({ detectarAncora: async () => ({ criadas: 0, erro: null }) }));
vi.mock("@/lib/email/emailService", () => ({ sendEmail: async () => ({}) }));
vi.mock("@/lib/traffic/sync-core", () => ({ getMetaToken: async () => "tok" }));
vi.mock("@/lib/whatsapp/saude", () => ({ gestorResponde: async () => ({ vivo: true }) }));
vi.mock("@/lib/cs/entregas", () => ({ conferirEAvisar: async () => null }));
vi.mock("@/lib/cs/mensagem-cliente", () => ({ montarMensagemCliente: async () => ({ texto: "", origem: "neutro", sinaisUsados: [] }) }));
vi.mock("@/lib/whatsapp/evolution", () => ({ sendGroupText: async () => ({ ok: true }) }));

const clientes = [
  { id: "c-1", name: "Padaria Inventada", nome_fantasia: null, service_type: "assessoria_trafego", meta_ad_account_id: "act_1", whatsapp_group_jid: "g1@g.us" },
  { id: "c-2", name: "Oficina Fictícia", nome_fantasia: null, service_type: "assessoria_trafego", meta_ad_account_id: "act_2", whatsapp_group_jid: "g2@g.us" },
];
let ativos = clientes;
vi.mock("@/lib/traffic/weekly-report", () => ({
  selectActiveClientsWithGroup: async (id?: string | null) => (id ? ativos.filter((c) => c.id === id) : ativos),
  buildClientPdf: async () => ({ ok: true, buffer: Buffer.from("pdf") }),
  slug: (s: string) => s,
  clientDisplayName: (c: { nome_fantasia: string | null; name: string }) => c.nome_fantasia || c.name,
}));

// O relatório de segunda: conta cada envio e, quando pedido, segura o PRIMEIRO até o teste soltar.
const relatorios: string[] = [];
let segurarPrimeiro: Promise<void> | null = null;
vi.mock("@/lib/whatsapp/relatorio-envio", () => ({
  enviarRelatorioPdf: async (p: { jid: string }) => {
    relatorios.push(p.jid);
    if (relatorios.length === 1 && segurarPrimeiro) await segurarPrimeiro;
    return resultadoRelatorio(p.jid);
  },
}));
let resultadoRelatorio: (jid: string) => { ok: boolean; error?: string; via?: string } = () => ({ ok: true, via: "gestor" });

// Suporte de quarta (pelo agente) e avisos internos.
const textos: string[] = [];
vi.mock("@/lib/cs/notify", () => ({
  csSendGroupText: async (jid: string) => { textos.push(jid); return { ok: true }; },
}));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/system/client-messages/route";

vi.setConfig({ testTimeout: 30_000 });

const chamar = (qs: string) => POST(new NextRequest(`http://localhost/api/system/client-messages?${qs}`, { method: "POST" }));
const rodar = async (qs: string) => (await esperarComRelogioFalso(chamar(qs))).json() as Promise<Record<string, unknown>>;

beforeEach(() => {
  for (const k of Object.keys(db)) delete db[k];
  db.agency_settings = [{ key: "traffic_client_msgs_enabled", value: "true" }];
  leituraDoLogFalha = false;
  ativos = clientes;
  relatorios.length = 0;
  textos.length = 0;
  segurarPrimeiro = null;
  resultadoRelatorio = () => ({ ok: true, via: "gestor" });
  delete process.env.CS_INTERNAL_GROUP_JID;
  ligarRelogioFalso();
});
afterEach(() => { vi.useRealTimers(); });

describe("registro que não dá para ler não vira 'ninguém recebeu'", () => {
  it("quarta: sem ler o registro, não manda o suporte e relata a falha", async () => {
    leituraDoLogFalha = true;
    const r = await rodar("kind=wed");
    expect(textos.filter((j) => j.startsWith("g"))).toEqual([]);
    expect(r.ok).toBe(false);
    expect(r.support).toEqual({ sent: 0, failed: 2 });
    expect(String((r.errors as string[])[0])).toMatch(/não consegui conferir se já tinha recebido hoje .*não enviei/);
  });

  it("segunda: sem ler o registro, não manda o relatório e relata a falha", async () => {
    leituraDoLogFalha = true;
    const r = await rodar("kind=monday");
    expect(relatorios).toEqual([]);
    expect(r.ok).toBe(false);
    expect((r.report as { failed: number }).failed).toBe(2);
  });
});

describe("refazer não corre junto com a rodada do dia", () => {
  it("refazer pedido enquanto a rodada envia não manda nada; cada grupo recebe uma vez", async () => {
    ativos = [clientes[0]];
    let soltar!: () => void;
    segurarPrimeiro = new Promise<void>((r) => { soltar = r; });
    vi.useRealTimers();

    const rodada = chamar("kind=monday");
    // Espera a rodada chegar ao envio (ela fica presa nele até o teste soltar).
    for (let i = 0; i < 200 && relatorios.length === 0; i++) await new Promise((r) => setImmediate(r));
    expect(relatorios).toEqual(["g1@g.us"]);

    const refazer = await (await chamar("kind=monday&refazer=1")).json();
    expect(refazer).toMatchObject({ executado: false, status: "skip" });
    expect(String(refazer.motivo)).toMatch(/ainda está rodando/);

    soltar();
    const r = await (await rodada).json();
    expect(r.report).toMatchObject({ sent: 1, failed: 0 });
    expect(relatorios).toEqual(["g1@g.us"]);   // uma vez só
  });

  it("depois que a rodada terminou, o refazer manda só para quem falhou", async () => {
    resultadoRelatorio = (jid) => (jid === "g2@g.us" ? { ok: false, error: "HTTP 400: recusado" } : { ok: true, via: "gestor" });
    const r1 = await rodar("kind=monday");
    expect(r1.report).toMatchObject({ sent: 1, failed: 1 });

    relatorios.length = 0;
    resultadoRelatorio = () => ({ ok: true, via: "gestor" });
    const r2 = await rodar("kind=monday&refazer=1");
    expect(relatorios).toEqual(["g2@g.us"]);
    expect(r2).toMatchObject({ ok: true, jaTinham: 1 });

    // Um terceiro refazer não acha ninguém de fora: não manda e não é falha.
    relatorios.length = 0;
    const r3 = await rodar("kind=monday&refazer=1");
    expect(relatorios).toEqual([]);
    expect(r3).toMatchObject({ ok: true, status: "skipped", jaTinham: 2 });
  });
});
