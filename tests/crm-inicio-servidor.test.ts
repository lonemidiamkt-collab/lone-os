// tests/crm-inicio-servidor.test.ts — a leitura do CRM (lib/crm-externo/servidor.ts) com o banco e o Âncora
// simulados, nas três situações de 01/12/2026: CRM sem uso, primeiro período com histórico importado e cliente que
// ainda não registra vendas. O que importa: a data de início é guardada e usada; Âncora mudo não quebra a leitura;
// falha continua falha; a leitura extra de vendas passa pelo cache (crm_leituras). Ids e números inventados.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ancora = vi.hoisted(() => ({
  ancoraLigada: vi.fn(() => true),
  lerEstadosNoAncora: vi.fn(),
  lerMetricasNoAncora: vi.fn(),
}));
vi.mock("@/lib/integracoes/ancora-server", () => ancora);

type Op = { tabela: string; op: "select" | "update" | "upsert" | "insert"; dados?: unknown; filtros: [string, unknown][] };
const banco = vi.hoisted(() => ({ ops: [] as Op[], conexao: null as Record<string, unknown> | null, existentes: [] as unknown[] }));
vi.mock("@/lib/supabase/server", () => {
  function query(tabela: string) {
    const op: Op = { tabela, op: "select", filtros: [] };
    banco.ops.push(op);
    const resultado = () => {
      if (op.op !== "select") return { data: null, error: null };
      if (tabela === "crm_conexoes" && op.filtros.some(([c]) => c === "client_id")) {
        return { data: op.filtros.some(([, v]) => Array.isArray(v)) ? banco.existentes : banco.conexao, error: null };
      }
      if (tabela === "crm_conexoes") return { data: [{ id: "x" }], error: null };
      return { data: null, error: null };
    };
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    for (const m of ["order", "limit", "gte", "range"]) chain[m] = () => chain;
    chain.eq = (c: string, v: unknown) => { op.filtros.push([c, v]); return chain; };
    chain.in = (c: string, v: unknown) => { op.filtros.push([c, v]); return chain; };
    chain.update = (d: unknown) => { op.op = "update"; op.dados = d; return chain; };
    chain.upsert = (d: unknown) => { op.op = "upsert"; op.dados = d; return chain; };
    chain.insert = (d: unknown) => { op.op = "insert"; op.dados = d; return chain; };
    chain.maybeSingle = async () => resultado();
    chain.then = (r: (v: unknown) => unknown, f?: (e: unknown) => unknown) => Promise.resolve(resultado()).then(r, f);
    return chain;
  }
  return { supabaseAdmin: { from: (t: string) => query(t) } };
});

const { lerRelatorioCrm, detectarAncora, _esquecerTabelasCrm } = await import("@/lib/crm-externo/servidor");
const { janelaDoRelatorio, janelaAnterior } = await import("@/lib/reports/relatorioCliente");

const CLIENTE = "cliente-inventado-1";
const semana = janelaDoRelatorio("2026-11-23", "2026-11-29");

function respostaAncora(o: { leads?: number; vendas?: number; respondidas?: number } = {}) {
  const r = o.respondidas ?? 0;
  return {
    resumo: { receita_janela: (o.vendas ?? 0) * 50_000, vendas_janela: o.vendas ?? 0, leads_janela: o.leads ?? 0,
      coorte: { leads: o.leads ?? 0, convertidos: 0 }, funil_por_etapa: [] },
    atendimento: { sla: { mediana_secs: r ? 90 : null, p90_secs: r ? 300 : null, respondidas: r, faixas: { boa: r, atencao: 0, estourada: 0 } } },
    recuperadas: { reversao: { negocios: 0, receita_cents: 0 }, reconquista: { negocios: 0, receita_cents: 0 } },
    vendas: { periodo: { ciclo_mediana_horas: null, ciclos_contados: 0, perdidos: 0, orcamentos_criados: 0, orcamentos_criados_cents: 0 },
      agora: { abertos: 0, pipeline_cents: 0 } },
    etapas: [],
  };
}

/** O Âncora responde por janela: chave "AAAA-MM-DD..AAAA-MM-DD". */
function metricasPorJanela(mapa: Record<string, unknown>) {
  ancora.lerMetricasNoAncora.mockImplementation(async (_id: string, de: string, ate: string) => {
    const k = `${de.slice(0, 10)}..${ate.slice(0, 10)}`;
    return k in mapa ? { ok: true, status: 200, data: mapa[k] } : { ok: false, motivo: "recusado", status: 500, mensagem: `janela inesperada ${k}` };
  });
}
const janelasLidas = () => ancora.lerMetricasNoAncora.mock.calls.map(([, de, ate]) => `${String(de).slice(0, 10)}..${String(ate).slice(0, 10)}`);

function estadoAncora(o: { cadastrou_em?: string | null; whatsapp?: boolean } = {}) {
  return {
    ref_externa: CLIENTE, estado: "cadastrou" as const, link: null, expira_em: null, gerado_em: null,
    cadastrou_em: o.cadastrou_em === undefined ? "2026-11-24T15:00:00.000Z" : o.cadastrou_em, plano: "base", parceria: false,
    empresa: { nome: "Empresa Inventada", assinatura: null, whatsapp_conectado: o.whatsapp ?? true, acesso_da_agencia: true },
  };
}

function conexao(config: Record<string, unknown> = {}) {
  banco.conexao = {
    id: "conexao-1", client_id: CLIENTE, provedor: "ancora", ativa: true, config, segredo: null, token_prefixo: null,
    origem: "automatica", criado_em: "2026-11-24T15:00:00Z", criado_por: null, ultima_leitura_em: null, ultimo_erro: null,
  };
}
const gravacoesDeInicio = () => banco.ops.filter((o) => o.tabela === "crm_conexoes" && o.op === "update" && (o.dados as { config?: unknown })?.config);

beforeEach(() => {
  vi.clearAllMocks();
  banco.ops = [];
  banco.existentes = [];
  _esquecerTabelasCrm();
  ancora.ancoraLigada.mockReturnValue(true);
  ancora.lerEstadosNoAncora.mockResolvedValue({ ok: true, status: 200, data: [estadoAncora()] });
});

describe("A. CRM sem uso", () => {
  it("tudo zero nas duas janelas: bloco sem dados, aviso para o time com o motivo do WhatsApp", async () => {
    conexao({ inicio: "2026-10-01" });
    ancora.lerEstadosNoAncora.mockResolvedValue({ ok: true, status: 200, data: [estadoAncora({ whatsapp: false })] });
    metricasPorJanela({ "2026-11-23..2026-11-29": respostaAncora(), "2026-11-16..2026-11-22": respostaAncora() });
    const b = (await lerRelatorioCrm(CLIENTE, semana, { fresco: true }))!;
    expect(b.indisponivel).toBe(false);
    expect(b.relatorio!.semUso).toBe(true);
    expect(b.relatorio!.semDados).toBe(true);
    expect(b.avisos.join(" ")).toMatch(/Âncora sem atividade no período: o cliente se cadastrou, mas não conectou o WhatsApp/);
  });

  it("sem saber do WhatsApp (Âncora mudo): o aviso pergunta se está conectado", async () => {
    conexao({ inicio: "2026-10-01" });
    ancora.lerEstadosNoAncora.mockResolvedValue({ ok: false, motivo: "rede", status: 0, mensagem: "fora" });
    metricasPorJanela({ "2026-11-23..2026-11-29": respostaAncora(), "2026-11-16..2026-11-22": respostaAncora() });
    const b = (await lerRelatorioCrm(CLIENTE, semana, { fresco: true }))!;
    expect(b.relatorio!.semUso).toBe(true);
    expect(b.avisos.join(" ")).toMatch(/Âncora sem atividade no período — o WhatsApp do cliente está conectado ao CRM\?/);
  });

  it("portal (com cache): não faz chamada extra ao Âncora só para o aviso", async () => {
    conexao({ inicio: "2026-10-01" });
    metricasPorJanela({ "2026-11-23..2026-11-29": respostaAncora(), "2026-11-16..2026-11-22": respostaAncora() });
    const b = (await lerRelatorioCrm(CLIENTE, semana, { anterior: janelaAnterior(semana) }))!;
    expect(b.relatorio!.semUso).toBe(true);
    expect(ancora.lerEstadosNoAncora).not.toHaveBeenCalled();
  });

  it("falha continua falha: o Âncora não respondeu ≠ sem atividade", async () => {
    conexao({ inicio: "2026-10-01" });
    metricasPorJanela({});
    const b = (await lerRelatorioCrm(CLIENTE, semana, { fresco: true }))!;
    expect(b.indisponivel).toBe(true);
    expect(b.relatorio).toBeNull();
    expect(b.avisos.join(" ")).not.toMatch(/sem atividade/);
  });
});

describe("B. data de início do CRM", () => {
  it("sem a data guardada: pergunta ao Âncora, grava em config.inicio (SP) e não compara com o histórico", async () => {
    conexao({});
    metricasPorJanela({ "2026-11-23..2026-11-29": respostaAncora({ leads: 227, respondidas: 40, vendas: 1 }), "2026-11-16..2026-11-22": respostaAncora({ leads: 1 }) });
    const b = (await lerRelatorioCrm(CLIENTE, semana, { fresco: true }))!;
    expect(ancora.lerEstadosNoAncora).toHaveBeenCalledWith([CLIENTE]);
    expect(ancora.lerEstadosNoAncora).toHaveBeenCalledTimes(1);
    const g = gravacoesDeInicio();
    expect(g).toHaveLength(1);
    expect(g[0].dados).toEqual({ config: { inicio: "2026-11-24" } });
    expect(g[0].filtros).toEqual([["id", "conexao-1"]]);
    const r = b.relatorio!;
    expect(r.anterior).toBeNull();
    expect(r.frase).not.toMatch(/%/);
    expect(r.frase).toMatch(/O CRM começou a ser usado em 24\/11/);
  });

  it("com a data guardada: não pergunta ao Âncora e nem lê o anterior que começa antes dela", async () => {
    conexao({ inicio: "2026-11-24" });
    metricasPorJanela({ "2026-11-23..2026-11-29": respostaAncora({ leads: 227, vendas: 1 }) });
    const b = (await lerRelatorioCrm(CLIENTE, semana, { fresco: true }))!;
    expect(ancora.lerEstadosNoAncora).not.toHaveBeenCalled();
    expect(janelasLidas()).toEqual(["2026-11-23..2026-11-29"]);
    expect(b.relatorio!.anterior).toBeNull();
    expect(b.avisos.join(" ")).not.toMatch(/sem comparação/);
  });

  it("Âncora mudo na pergunta da data: a leitura segue sem ela, com comparação normal e sem gravar", async () => {
    conexao({});
    ancora.lerEstadosNoAncora.mockResolvedValue({ ok: false, motivo: "rede", status: 0, mensagem: "fora" });
    metricasPorJanela({ "2026-11-23..2026-11-29": respostaAncora({ leads: 20, vendas: 1 }), "2026-11-16..2026-11-22": respostaAncora({ leads: 10, vendas: 1 }) });
    const b = (await lerRelatorioCrm(CLIENTE, semana, { fresco: true }))!;
    expect(b.indisponivel).toBe(false);
    expect(b.relatorio!.anterior).not.toBeNull();
    expect(b.relatorio!.frase).toMatch(/100% a mais que na semana anterior/);
    expect(gravacoesDeInicio()).toHaveLength(0);
  });

  it("a detecção grava o dia do cadastro na conexão nova e completa a conexão antiga sem ele", async () => {
    banco.existentes = [{ id: "conexao-antiga", client_id: "cliente-inventado-2", provedor: "ancora", config: {} }];
    ancora.lerEstadosNoAncora.mockResolvedValue({ ok: true, status: 200, data: [
      estadoAncora(),
      { ...estadoAncora({ cadastrou_em: "2026-11-02T13:00:00.000Z" }), ref_externa: "cliente-inventado-2" },
    ] });
    const d = await detectarAncora([CLIENTE, "cliente-inventado-2"]);
    expect(d).toEqual({ criadas: 1, esperandoWhatsapp: 0, reativadas: 0, ligados: [CLIENTE], erro: null });
    const nova = banco.ops.find((o) => o.tabela === "crm_conexoes" && o.op === "upsert")!;
    expect(nova.dados).toEqual([expect.objectContaining({ client_id: CLIENTE, provedor: "ancora", config: { inicio: "2026-11-24" } })]);
    const completa = gravacoesDeInicio();
    expect(completa).toHaveLength(1);
    expect(completa[0].dados).toEqual({ config: { inicio: "2026-11-02" } });
    expect(completa[0].filtros).toEqual([["id", "conexao-antiga"]]);
  });
});

describe("B2. sincronia do Âncora (dez/2026)", () => {
  it("pausada esperando o WhatsApp volta quando ele conecta — só se continuar pausada — e sem WhatsApp nasce pausada", async () => {
    banco.existentes = [{ id: "conexao-pausada", client_id: "cliente-inventado-2", provedor: "ancora", ativa: false,
      config: { inicio: "2026-11-02", pausa: "sem_whatsapp" } }];
    const estados = [
      estadoAncora({ whatsapp: false }),
      { ...estadoAncora({ cadastrou_em: "2026-11-02T13:00:00.000Z", whatsapp: true }), ref_externa: "cliente-inventado-2" },
    ];
    // Estados já em mãos (aba Âncora, ficha): não pergunta de novo ao Âncora.
    const d = await detectarAncora([CLIENTE, "cliente-inventado-2"], { estados });
    expect(ancora.lerEstadosNoAncora).not.toHaveBeenCalled();
    expect(d).toMatchObject({ criadas: 1, esperandoWhatsapp: 1, reativadas: 1, ligados: ["cliente-inventado-2"], erro: null });
    const volta = banco.ops.find((o) => o.tabela === "crm_conexoes" && o.op === "update")!;
    expect(volta.filtros).toEqual([["id", "conexao-pausada"], ["ativa", false]]);
    expect((volta.dados as { ativa: boolean; config: Record<string, unknown> }).ativa).toBe(true);
    expect((volta.dados as { config: Record<string, unknown> }).config).not.toHaveProperty("pausa");
    const nova = banco.ops.find((o) => o.tabela === "crm_conexoes" && o.op === "upsert")!;
    expect(nova.dados).toEqual([expect.objectContaining({ client_id: CLIENTE, ativa: false, config: { inicio: "2026-11-24", pausa: "sem_whatsapp" } })]);
  });

  it("dry: só conta, não grava nada", async () => {
    banco.existentes = [];
    const d = await detectarAncora([CLIENTE], { estados: [estadoAncora()], dry: true });
    expect(d).toMatchObject({ criadas: 1, ligados: [CLIENTE], erro: null });
    expect(banco.ops.filter((o) => o.tabela === "crm_conexoes" && o.op !== "select")).toEqual([]);
  });

  it("Âncora fora do ar: volta erro, nunca 'nada a ligar'", async () => {
    ancora.lerEstadosNoAncora.mockResolvedValue({ ok: false, motivo: "rede", status: 0, mensagem: "Não consegui falar com o Âncora agora." });
    const d = await detectarAncora([CLIENTE]);
    expect(d.erro).toMatch(/Âncora: Não consegui falar/);
    expect(d.criadas).toBe(0);
  });
});

describe("C. vendas só depois da primeira venda", () => {
  it("zero venda no período e desde o início: uma leitura extra (pelo cache) e sem os números de venda", async () => {
    conexao({ inicio: "2026-11-01" });
    metricasPorJanela({
      "2026-11-23..2026-11-29": respostaAncora({ leads: 18, respondidas: 12 }),
      "2026-11-16..2026-11-22": respostaAncora({ leads: 15 }),
      "2026-11-01..2026-11-29": respostaAncora({ leads: 50 }),
    });
    const b = (await lerRelatorioCrm(CLIENTE, semana, { fresco: true }))!;
    expect(janelasLidas()).toContain("2026-11-01..2026-11-29");
    const cache = banco.ops.filter((o) => o.tabela === "crm_leituras" && o.op === "upsert").map((o) => (o.dados as { de: string }).de);
    expect(cache).toContain("2026-11-01");
    const r = b.relatorio!;
    expect(r.semVendasRegistradas).toBe(true);
    expect(r.kpis.some((k) => k.chave === "vendas" || k.chave === "faturamento" || k.chave === "conversao")).toBe(false);
    expect(r.frase).toMatch(/As vendas aparecem aqui quando começarem a ser registradas no CRM\./);
    expect(r.frase).not.toMatch(/nenhuma venda/);
  });

  it("já houve venda desde o início: o zero do período continua aparecendo", async () => {
    conexao({ inicio: "2026-11-01" });
    metricasPorJanela({
      "2026-11-23..2026-11-29": respostaAncora({ leads: 18 }),
      "2026-11-16..2026-11-22": respostaAncora({ leads: 15, vendas: 2 }),
      "2026-11-01..2026-11-29": respostaAncora({ leads: 50, vendas: 2 }),
    });
    const r = (await lerRelatorioCrm(CLIENTE, semana, { fresco: true }))!.relatorio!;
    expect(r.kpis.find((k) => k.chave === "vendas")!.valor).toBe(0);
    expect(r.frase).toMatch(/nenhuma venda foi fechada/);
  });

  it("leitura extra falhou: comportamento de sempre (nada de esconder as vendas por palpite)", async () => {
    conexao({ inicio: "2026-11-01" });
    metricasPorJanela({ "2026-11-23..2026-11-29": respostaAncora({ leads: 18 }), "2026-11-16..2026-11-22": respostaAncora({ leads: 15 }) });
    const r = (await lerRelatorioCrm(CLIENTE, semana, { fresco: true }))!.relatorio!;
    expect(r.semVendasRegistradas).toBe(false);
    expect(r.kpis.some((k) => k.chave === "vendas")).toBe(true);
  });

  it("período com venda: nenhuma leitura extra", async () => {
    conexao({ inicio: "2026-11-01" });
    metricasPorJanela({ "2026-11-23..2026-11-29": respostaAncora({ leads: 18, vendas: 1 }), "2026-11-16..2026-11-22": respostaAncora({ leads: 15 }) });
    await lerRelatorioCrm(CLIENTE, semana, { fresco: true });
    expect(janelasLidas()).toHaveLength(2);
  });
});
