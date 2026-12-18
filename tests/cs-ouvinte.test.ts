// MODO OUVINTE (decisão do dono, 18/12/2026): grupo de cliente ATIVO fora da allowlist do piloto é lido
// para contexto (cs_message_corpus, com o cliente certo) e o Loninho NÃO responde nem age nele.
// Este teste roda a rota de verdade (POST de /api/cs/inbound) com banco e WhatsApp falsos e falha se
// qualquer envio, IA, card ou etapa for tocado no caminho do ouvinte. JIDs e ids inventados.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// ── Espiões: tudo que manda mensagem, chama IA ou mexe em card ──────────────────────────────────────
const h = vi.hoisted(() => {
  const ENVIO = {
    csSendGroupText: vi.fn(async () => ({ ok: true, id: "x" })),
    csSendGroupDocument: vi.fn(async () => ({ ok: true })),
    csSendGroupImage: vi.fn(async () => ({ ok: true })),
    sendText: vi.fn(async () => ({ ok: true })),
    sendGroupText: vi.fn(async () => ({ ok: true })),
    sendMediaDocument: vi.fn(async () => ({ ok: true })),
    sendMediaImage: vi.fn(async () => ({ ok: true })),
  };
  const IA = {
    chatJson: vi.fn(async () => ({ ok: false, error: "teste" })),
    ouvirAudio: vi.fn(async () => ({ ok: false, motivo: "ia", detalhe: "teste" })),
    describeImage: vi.fn(async () => null),
    classifyBlock: vi.fn(async () => { throw new Error("classificou no teste"); }),
  };
  const ACAO = {
    confirmarDemanda: vi.fn(async () => { throw new Error("criou card no teste"); }),
    executarTransicao: vi.fn(async () => { throw new Error("mexeu em etapa no teste"); }),
    moverCard: vi.fn(async () => { throw new Error("mexeu em etapa no teste"); }),
    trocarEtapa: vi.fn(async () => { throw new Error("mexeu em etapa no teste"); }),
  };
  const podeAgir = vi.fn(async () => ({ ok: false, autor: null, naoConferi: false }));
  const tratarRespostaNps = vi.fn(async () => ({ consumir: false }));
  // Banco falso: guarda os inserts e conta as leituras de `clients`.
  const banco = {
    inserts: [] as { tabela: string; linha: Record<string, unknown> }[],
    leiturasClientes: 0,
    falharClientes: false,
    clientes: [] as Record<string, unknown>[],
  };
  const builder = (tabela: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "neq", "not", "or", "in", "is", "gte", "gt", "lte", "lt", "order", "limit", "update", "delete", "ilike", "filter"]) {
      b[m] = () => b;
    }
    b.insert = (linha: Record<string, unknown>) => {
      banco.inserts.push({ tabela, linha });
      return Promise.resolve({ data: null, error: null });
    };
    b.maybeSingle = () => Promise.resolve({ data: null, error: null });
    b.single = () => Promise.resolve({ data: null, error: null });
    b.then = (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) => {
      if (tabela === "clients") banco.leiturasClientes++;
      if (tabela === "clients" && banco.falharClientes) return Promise.resolve({ data: null, error: { message: "falha de teste" } }).then(ok, erro);
      return Promise.resolve({ data: tabela === "clients" ? banco.clientes : [], error: null }).then(ok, erro);
    };
    return b;
  };
  return { ENVIO, IA, ACAO, podeAgir, tratarRespostaNps, banco, builder };
});

vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: { from: (t: string) => h.builder(t) } }));
vi.mock("@/lib/cs/notify", async (orig) => ({
  ...(await orig<typeof import("@/lib/cs/notify")>()),
  csSendGroupText: h.ENVIO.csSendGroupText,
  csSendGroupDocument: h.ENVIO.csSendGroupDocument,
  csSendGroupImage: h.ENVIO.csSendGroupImage,
}));
vi.mock("@/lib/whatsapp/evolution", async (orig) => ({
  ...(await orig<typeof import("@/lib/whatsapp/evolution")>()),
  sendText: h.ENVIO.sendText,
  sendGroupText: h.ENVIO.sendGroupText,
  sendMediaDocument: h.ENVIO.sendMediaDocument,
  sendMediaImage: h.ENVIO.sendMediaImage,
}));
vi.mock("@/lib/ai/openai", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/openai")>()),
  chatJson: h.IA.chatJson,
  isOpenAIConfigured: () => true,
}));
vi.mock("@/lib/cs/transcribe", async (orig) => ({ ...(await orig<typeof import("@/lib/cs/transcribe")>()), ouvirAudio: h.IA.ouvirAudio }));
vi.mock("@/lib/cs/vision", async (orig) => ({ ...(await orig<typeof import("@/lib/cs/vision")>()), describeImage: h.IA.describeImage }));
vi.mock("@/lib/cs/classifier", async (orig) => ({ ...(await orig<typeof import("@/lib/cs/classifier")>()), classifyBlock: h.IA.classifyBlock }));
vi.mock("@/lib/cs/confirmar-demanda-server", () => ({ confirmarDemanda: h.ACAO.confirmarDemanda }));
vi.mock("@/lib/conteudo/producao-server", async (orig) => ({
  ...(await orig<typeof import("@/lib/conteudo/producao-server")>()),
  executarTransicao: h.ACAO.executarTransicao, moverCard: h.ACAO.moverCard, trocarEtapa: h.ACAO.trocarEtapa,
}));
vi.mock("@/lib/cs/autoridade", async (orig) => ({
  ...(await orig<typeof import("@/lib/cs/autoridade")>()),
  podeAgir: h.podeAgir,
  numerosDaEquipe: async () => [],
}));
vi.mock("@/lib/cs/nps-server", () => ({ tratarRespostaNps: h.tratarRespostaNps }));
vi.mock("@/lib/agentes/loninho-server", () => ({ loninhoPodeLer: async () => ({ ler: true, motivo: "" }) }));
vi.mock("@/lib/obs/correlacao", async (orig) => ({
  ...(await orig<typeof import("@/lib/obs/correlacao")>()),
  comExecucao: (_o: unknown, fn: () => unknown) => fn(),
  definirAtor: () => {},
  anotar: () => {},
}));

import { POST } from "@/app/api/cs/inbound/route";
import { _zerarCacheOuvinte, clienteAtivoDoGrupo, montarMapaGrupos, textoDoOuvinte, CACHE_OUVINTE_MS } from "@/lib/cs/ouvinte";

const PILOTO = "120363000000000001@g.us";
const INTERNO = "120363000000000009@g.us";
const OUVINTE = "120363000000000002@g.us";
const SEM_CLIENTE = "120363000000000003@g.us";
const SO_INATIVO = "120363000000000004@g.us";
const SEGREDO = "segredo-de-teste";

let seq = 0;
function pedido(groupJid: string, message: Record<string, unknown>) {
  const corpo = {
    event: "messages.upsert",
    data: {
      key: { remoteJid: groupJid, id: `MSG-TESTE-${++seq}`, fromMe: false, participant: "5500000000001@s.whatsapp.net" },
      pushName: "Pessoa Teste",
      messageTimestamp: 1_800_000_000,
      message,
    },
  };
  return new Request("http://localhost/api/cs/inbound", {
    method: "POST",
    headers: { "content-type": "application/json", "x-cs-secret": SEGREDO },
    body: JSON.stringify(corpo),
  }) as unknown as Parameters<typeof POST>[0];
}

const fetchEspiao = vi.fn(async () => { throw new Error("rede no teste"); });
const todosOsEnvios = () => Object.values(h.ENVIO);
const nenhumEnvio = () => { for (const f of todosOsEnvios()) expect(f).not.toHaveBeenCalled(); };
const nenhumaIaNemAcao = () => {
  for (const f of [...Object.values(h.IA), ...Object.values(h.ACAO)]) expect(f).not.toHaveBeenCalled();
  expect(fetchEspiao).not.toHaveBeenCalled();
};
const corpus = () => h.banco.inserts.filter((i) => i.tabela === "cs_message_corpus").map((i) => i.linha);
const tabelasEscritas = () => [...new Set(h.banco.inserts.map((i) => i.tabela))].sort();

beforeEach(() => {
  vi.clearAllMocks();
  _zerarCacheOuvinte();
  h.banco.inserts = [];
  h.banco.leiturasClientes = 0;
  h.banco.falharClientes = false;
  h.banco.clientes = [
    { id: "cli-piloto", whatsapp_group_jid: PILOTO, active: true, churned_at: null, draft_status: null, created_at: "2026-01-01" },
    // Grupo do ouvinte: o cliente antigo saiu (churn); o ativo é o novo. O trigger pegaria o antigo.
    { id: "cli-antigo-churn", whatsapp_group_jid: OUVINTE, active: true, churned_at: "2026-06-01", draft_status: null, created_at: "2025-01-01" },
    { id: "cli-ouvinte", whatsapp_group_jid: OUVINTE, active: null, churned_at: null, draft_status: null, created_at: "2026-02-01" },
    { id: "cli-inativo", whatsapp_group_jid: SO_INATIVO, active: false, churned_at: null, draft_status: null, created_at: "2026-02-01" },
  ];
  vi.stubGlobal("fetch", fetchEspiao);
  vi.stubEnv("CS_INBOUND_SECRET", SEGREDO);
  vi.stubEnv("CS_PILOT_GROUP_JIDS", PILOTO);
  vi.stubEnv("CS_INTERNAL_GROUP_JID", INTERNO);
  vi.stubEnv("CS_TRAFFIC_GROUP_JID", "");
  vi.stubEnv("CS_TEAM_GROUP_JID", "");
  vi.stubEnv("CS_CADASTRO_GROUP_JID", "");
  vi.stubEnv("CS_TEST_GROUP_JIDS", "");
  vi.stubEnv("PROSPECCAO_SDR", "");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("modo ouvinte: grupo de cliente ativo fora da allowlist", () => {
  it("guarda o texto no corpus com o cliente ATIVO e não envia, não chama IA, não cria card", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const r = await POST(pedido(OUVINTE, { conversation: "Lone, faz um post da promoção de sábado?" }));
    const j = await r.json();

    // Primeiro o que é proibido: envio a qualquer grupo, IA, card, etapa.
    nenhumEnvio();
    nenhumaIaNemAcao();
    expect(j).toEqual({ ok: true, skip: "ouvinte: só contexto" });
    expect(corpus()).toEqual([expect.objectContaining({
      group_jid: OUVINTE, client_id: "cli-ouvinte", text: "Lone, faz um post da promoção de sábado?", is_team: false,
    })]);
    // Só o claim e o corpus: nenhuma demanda, card ou outra escrita.
    expect(tabelasEscritas()).toEqual(["cs_message_corpus", "cs_processed_messages"]);
    // Nada depois do portão da allowlist rodou (a autoridade é a primeira coisa depois dele).
    expect(h.podeAgir).not.toHaveBeenCalled();

    const linhas = log.mock.calls.map((c) => String(c[0]));
    const ouvinte = linhas.find((l) => l.includes("[CS/inbound] ouvinte"));
    expect(ouvinte).toBe(`[CS/inbound] ouvinte grupo=${OUVINTE} cliente=cli-ouvinte`);
    expect(linhas.join("\n")).not.toContain("promoção");
    log.mockRestore();
  });

  it("áudio vira só o marcador [áudio], sem transcrever", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const j = await (await POST(pedido(OUVINTE, { audioMessage: { seconds: 12 } }))).json();
    expect(j.skip).toBe("ouvinte: só contexto");
    expect(corpus()).toEqual([expect.objectContaining({ client_id: "cli-ouvinte", text: "[áudio]" })]);
    nenhumEnvio();
    nenhumaIaNemAcao();
  });

  it("imagem vira [imagem] (com a legenda, se houver), sem descrever", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await POST(pedido(OUVINTE, { imageMessage: { caption: "" } }));
    await POST(pedido(OUVINTE, { imageMessage: { caption: "assim ficou bom" } }));
    expect(corpus().map((c) => c.text)).toEqual(["[imagem]", "[imagem] assim ficou bom"]);
    nenhumEnvio();
    nenhumaIaNemAcao();
  });

  it("o mapa grupo → cliente é lido uma vez e serve várias mensagens (cache)", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await POST(pedido(OUVINTE, { conversation: "primeira mensagem" }));
    await POST(pedido(OUVINTE, { conversation: "segunda mensagem" }));
    await POST(pedido(SEM_CLIENTE, { conversation: "terceira mensagem" }));
    expect(h.banco.leiturasClientes).toBe(1);
  });
});

describe("fora da allowlist SEM cliente ativo: ignorado como antes", () => {
  it.each([["grupo sem cliente", SEM_CLIENTE], ["grupo só de cliente inativo", SO_INATIVO]])("%s", async (_n, jid) => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const j = await (await POST(pedido(jid, { conversation: "mensagem qualquer aqui" }))).json();
    expect(j).toEqual({ ok: true, skip: "fora da allowlist do piloto" });
    // O corpus continua recebendo o texto como sempre (sem client_id: o trigger resolve, como hoje).
    expect(corpus()).toEqual([expect.not.objectContaining({ client_id: expect.anything() })]);
    expect(corpus()[0].text).toBe("mensagem qualquer aqui");
    nenhumEnvio();
    nenhumaIaNemAcao();
  });

  it("áudio de grupo sem cliente não vira marcador (nada muda)", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await POST(pedido(SEM_CLIENTE, { audioMessage: { seconds: 3 } }));
    expect(corpus()).toEqual([]);
  });
});

describe("allowlist e grupo interno: comportamento de hoje", () => {
  it.each([["grupo do piloto", PILOTO], ["grupo interno", INTERNO]])("%s passa do portão, sem consultar o mapa do ouvinte", async (_n, jid) => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    // Para o fluxo logo depois do portão: a autoridade é a primeira coisa que roda depois dele.
    h.podeAgir.mockImplementationOnce(async () => { throw new Error("passou do portão"); });
    const r = await POST(pedido(jid, { conversation: "Lone, faz um post da promoção de sábado?" }));
    expect(r.status).toBe(500);
    expect(h.podeAgir).toHaveBeenCalledTimes(1);
    expect(h.banco.leiturasClientes).toBe(0);
    expect(corpus()).toEqual([{
      group_jid: jid, is_team: false, author_jid: "5500000000001@s.whatsapp.net", author_name: "Pessoa Teste",
      text: "Lone, faz um post da promoção de sábado?",
    }]);
  });

  it("áudio do piloto segue para a transcrição (o ouvinte não o transforma em marcador)", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await POST(pedido(PILOTO, { audioMessage: { seconds: 3 } }));
    expect(h.IA.ouvirAudio).toHaveBeenCalledTimes(1);
    expect(corpus()).toEqual([]);
  });
});

describe("lib/cs/ouvinte", () => {
  it("montarMapaGrupos: só ativo (active != false, sem churn, sem rascunho); grupo compartilhado fica com o mais antigo ativo", () => {
    const mapa = montarMapaGrupos([
      { id: "b", whatsapp_group_jid: "g1@g.us", active: true, created_at: "2026-03-01" },
      { id: "a", whatsapp_group_jid: "g1@g.us", active: true, created_at: "2026-01-01" },
      { id: "c", whatsapp_group_jid: "g2@g.us", active: false },
      { id: "d", whatsapp_group_jid: "g3@g.us", churned_at: "2026-05-01" },
      { id: "e", whatsapp_group_jid: "g4@g.us", draft_status: "rascunho" },
      { id: "f", whatsapp_group_jid: null },
    ]);
    expect([...mapa.entries()]).toEqual([["g1@g.us", "a"]]);
  });

  it("textoDoOuvinte: texto, [áudio], [imagem] e [imagem] com legenda", () => {
    expect(textoDoOuvinte({ text: "oi, tudo bem?" })).toBe("oi, tudo bem?");
    expect(textoDoOuvinte({ text: "", isAudio: true })).toBe("[áudio]");
    expect(textoDoOuvinte({ text: "", isImage: true })).toBe("[imagem]");
    expect(textoDoOuvinte({ text: "olha", isImage: true })).toBe("[imagem] olha");
  });

  it("cache vence em 60 s e leitura que falha não fica guardada", async () => {
    await clienteAtivoDoGrupo(OUVINTE, 1_000);
    await clienteAtivoDoGrupo(OUVINTE, 1_000 + CACHE_OUVINTE_MS);
    expect(h.banco.leiturasClientes).toBe(1);
    expect(await clienteAtivoDoGrupo(OUVINTE, 1_000 + CACHE_OUVINTE_MS + 1)).toBe("cli-ouvinte");
    expect(h.banco.leiturasClientes).toBe(2);

    // Leitura que falha: devolve null (grupo ignorado, como antes) e a próxima mensagem tenta de novo.
    _zerarCacheOuvinte();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    h.banco.falharClientes = true;
    expect(await clienteAtivoDoGrupo(OUVINTE, 5_000)).toBeNull();
    h.banco.falharClientes = false;
    expect(await clienteAtivoDoGrupo(OUVINTE, 5_001)).toBe("cli-ouvinte");
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
