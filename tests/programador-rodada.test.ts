// @vitest-environment node
// tests/programador-rodada.test.ts — 22/12/2026.
//
// A rodada da fila que publica de verdade. O que se trava aqui: nunca publicar duas vezes (resposta que não vem é
// dúvida e é conferida na conta), pausa e card mudado seguram antes de chamar a Meta, erro temporário tenta de
// novo, token caído pausa tudo, e uma falha não derruba as outras.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Banco } from "./apoio/banco";

const { banco, troca } = vi.hoisted(() => ({ banco: {} as Banco, troca: { chamadas: [] as { cardId: string; extras: Record<string, unknown> }[] } }));

vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(banco) }));
vi.mock("@/lib/traffic/sync-core", () => ({ getMetaToken: async () => "tk" }));
vi.mock("@/lib/conteudo/producao-server", () => ({
  trocarEtapa: async (cardId: string, _para: string, op: { extras?: (c: unknown, a: string) => Record<string, unknown> }) => {
    troca.chamadas.push({ cardId, extras: op.extras?.({}, "agora") ?? {} });
    return { ok: true, semEfeito: false };
  },
}));

import { zerar } from "./apoio/banco";
import { rodada } from "@/lib/conteudo/programador-rodada";
import { hashDaFoto } from "@/lib/conteudo/programador-hash";
import { limparCacheDePaginas } from "@/lib/meta/publicar-fb";
import type { Buscar } from "@/lib/meta/publicar-ig";

const AGORA = Date.parse("2026-12-23T14:30:00.000Z");
const iso = (minDepois: number) => new Date(AGORA + minDepois * 60_000).toISOString();

const FOTO = { legenda: "Feliz Natal\n\n#natal", deliveryId: "2026-12-21T10:00:00+00:00", artes: [{ anexoId: "a1", url: "https://painel/arts/1.jpg" }] };

type Resp = { status?: number; json?: unknown } | "cai";
type Rota = (metodo: string, caminho: string, corpo: URLSearchParams) => Resp | undefined;

function meta(rota: Rota) {
  const chamadas: string[] = [];
  const buscar: Buscar = async (entrada, init) => {
    const url = new URL(String(entrada));
    const metodo = init?.method ?? "GET";
    const caminho = url.pathname.replace(/^\/v[\d.]+\//, "");
    const corpo = init?.body ? new URLSearchParams(String(init.body)) : url.searchParams;
    chamadas.push(`${metodo} ${caminho}`);
    const r = rota(metodo, caminho, corpo) ?? { status: 500, json: { error: { message: `rota não prevista: ${metodo} ${caminho}` } } };
    if (r === "cai") throw new Error("socket hang up");
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status ?? 200 });
  };
  return { buscar, chamadas };
}

/** Meta que aceita tudo: cota livre, container pronto, publica. */
const metaBoa = (extra: Rota = () => undefined): Rota => (m, c, corpo) =>
  extra(m, c, corpo) ??
  (c.endsWith("/content_publishing_limit") ? { json: { data: [{ quota_usage: 1, config: { quota_total: 100 } }] } }
  : m === "POST" && c === "ig1/media" ? { json: { id: "cont1" } }
  : m === "GET" && c === "cont1" ? { json: { status_code: "FINISHED" } }
  : m === "POST" && c === "ig1/media_publish" ? { json: { id: "midia1" } }
  : m === "GET" && c === "midia1" ? { json: { permalink: "https://instagram.com/p/1" } }
  : m === "GET" && c === "pg1" ? { json: { access_token: "tkpg" } }
  : m === "POST" && c === "pg1/photos" ? { json: { id: "foto1", post_id: "pg1_post1" } }
  : m === "GET" && c === "pg1_post1" ? { json: { permalink_url: "https://facebook.com/p/1" } }
  : undefined);

function pub(extra: Record<string, unknown> = {}) {
  const destino = (extra.destino as string) ?? "instagram";
  const conta = destino === "instagram" ? "ig1" : "pg1";
  return {
    id: `p-${destino}`,
    card_id: "card1",
    client_id: "cli1",
    destino,
    conta_id: conta,
    publicar_em: iso(0),
    estado: "programado",
    origem: "manual",
    foto: FOTO,
    foto_hash: hashDaFoto(FOTO, destino as "instagram" | "facebook", conta),
    operation_id: `op:${destino}`,
    tentativas: 0,
    proxima_tentativa_em: null,
    reservado_ate: null,
    container_id: null,
    container_em: null,
    post_id: null,
    permalink: null,
    erro: null,
    ...extra,
  };
}

function cenario(pubs: Record<string, unknown>[], card: Record<string, unknown> = {}, pausas: Record<string, unknown>[] = []) {
  zerar(banco, {
    publicacoes: pubs,
    content_cards: [{ id: "card1", status: "scheduled", caption: "Feliz Natal", hashtags: "#natal", designer_delivered_at: FOTO.deliveryId, archived_at: null, alteracao_pendente_em: null, ...card }],
    clients: [{ id: "cli1", ig_business_account_id: "ig1", fb_page_id: "pg1", active: true }],
    programador_pausas: pausas,
    programador_estado: [{ id: 1 }],
    client_ig_posts: [],
    ops_log: [],
  });
  // A reserva devolve cópias de tudo que está vivo (o filtro de hora é do SQL, testado na migration).
  banco.rpc = () => ({ data: (banco.t.publicacoes as Record<string, unknown>[]).filter((p) => !["cancelado", "no_ar", "falhou", "segurado", "precisa_reconfirmar", "sugerido"].includes(p.estado as string)).map((p) => ({ ...p })), error: null });
  troca.chamadas = [];
  limparCacheDePaginas();
}

const linha = (destino = "instagram") => (banco.t.publicacoes as Record<string, unknown>[]).find((p) => p.destino === destino)!;

beforeEach(() => cenario([]));

describe("Instagram", () => {
  it("10 minutos antes: prepara a mídia e não publica", async () => {
    cenario([pub({ publicar_em: iso(8) })]);
    const m = meta(metaBoa());
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha()).toMatchObject({ estado: "preparando", container_id: "cont1", reservado_ate: null });
    expect(m.chamadas).not.toContain("POST ig1/media_publish");
  });

  it("na hora: publica, grava o post, põe no mapa e fecha o card", async () => {
    cenario([pub({ estado: "preparando", container_id: "cont1", container_em: iso(-10) })]);
    const m = meta(metaBoa());
    const r = await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(r.publicadas).toBe(1);
    expect(linha()).toMatchObject({ estado: "no_ar", post_id: "midia1", permalink: "https://instagram.com/p/1" });
    expect(banco.t.client_ig_posts).toHaveLength(1);
    expect(troca.chamadas[0].extras).toMatchObject({ ig_media_id: "midia1", publish_verified_by: "Programador (Lone OS)" });
    expect(banco.t.ops_log.some((l) => l.action === "publicacao:publicar")).toBe(true);
  });

  it("resposta que não chega vira dúvida; a rodada seguinte acha o post e NÃO publica de novo", async () => {
    cenario([pub({ estado: "preparando", container_id: "cont1", container_em: iso(-10) })]);
    const caiu = meta(metaBoa((m, c) => (m === "POST" && c === "ig1/media_publish" ? "cai" : undefined)));
    await rodada({ agora: AGORA, buscar: caiu.buscar, token: "tk" });
    expect(linha().estado).toBe("duvida");

    linha().proxima_tentativa_em = null;
    const depois = meta(metaBoa((m, c) =>
      c === "cont1" ? { json: { status_code: "PUBLISHED" } }
      : m === "GET" && c === "ig1/media" ? { json: { data: [{ id: "midia1", caption: "Feliz Natal\n\n#natal", timestamp: iso(0), permalink: "https://instagram.com/p/1" }] } }
      : undefined));
    await rodada({ agora: AGORA + 60_000, buscar: depois.buscar, token: "tk" });
    expect(linha()).toMatchObject({ estado: "no_ar", post_id: "midia1" });
    expect(depois.chamadas).not.toContain("POST ig1/media_publish");
  });

  it("dúvida conferida (mídia pronta, post não está na conta) volta para preparando, sem publicar nessa rodada", async () => {
    cenario([pub({ estado: "duvida", container_id: "cont1", container_em: iso(-10) })]);
    const m = meta(metaBoa((mt, c) => (mt === "GET" && c === "ig1/media" ? { json: { data: [] } } : undefined)));
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha().estado).toBe("preparando");
    expect(m.chamadas).not.toContain("POST ig1/media_publish");
  });

  it("app que caiu no meio (linha em publicando) é conferido antes de qualquer coisa", async () => {
    cenario([pub({ estado: "publicando", container_id: "cont1", container_em: iso(-10) })]);
    const m = meta(metaBoa((mt, c) =>
      c === "cont1" ? { json: { status_code: "PUBLISHED" } }
      : mt === "GET" && c === "ig1/media" ? { json: { data: [{ id: "midia1", caption: "Feliz Natal #natal", timestamp: iso(0) }] } }
      : undefined));
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha()).toMatchObject({ estado: "no_ar", post_id: "midia1" });
    expect(m.chamadas).not.toContain("POST ig1/media_publish");
  });

  it("preparo com ERROR na Meta falha dito, sem publicar", async () => {
    cenario([pub({ estado: "preparando", container_id: "cont1", container_em: iso(-10) })]);
    const m = meta(metaBoa((mt, c) => (c === "cont1" ? { json: { status_code: "ERROR", status: "download failed" } } : undefined)));
    const r = await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(r.falhas).toBe(1);
    expect(linha().estado).toBe("falhou");
    expect(String(linha().erro)).toMatch(/download failed/);
    expect(m.chamadas).not.toContain("POST ig1/media_publish");
  });

  it("erro temporário: tenta de novo em 2 minutos; na quarta vez, falha", async () => {
    cenario([pub({ publicar_em: iso(5) })]);
    const m = meta(metaBoa((mt, c) => (mt === "POST" && c === "ig1/media" ? { status: 400, json: { error: { message: "limite", code: 4 } } } : undefined)));
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha()).toMatchObject({ estado: "programado", tentativas: 1, proxima_tentativa_em: iso(2) });
    Object.assign(linha(), { tentativas: 3, proxima_tentativa_em: null });
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha().estado).toBe("falhou");
  });

  it("token caído pausa tudo e o post volta para a fila", async () => {
    cenario([pub({ publicar_em: iso(5) })]);
    const m = meta(metaBoa((mt, c) => (mt === "POST" && c === "ig1/media" ? { status: 400, json: { error: { message: "Session expired", code: 190 } } } : undefined)));
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(banco.t.programador_pausas).toHaveLength(1);
    expect(banco.t.programador_pausas[0]).toMatchObject({ client_id: null, causa: "token", automatica: true });
    expect(linha().estado).toBe("programado");
  });

  it("cota da conta esgotada segura o post", async () => {
    cenario([pub({ publicar_em: iso(5) })]);
    const m = meta(metaBoa((_m, c) => (c.endsWith("/content_publishing_limit") ? { json: { data: [{ quota_usage: 100, config: { quota_total: 100 } }] } } : undefined)));
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha().estado).toBe("segurado");
    expect(m.chamadas).not.toContain("POST ig1/media");
  });
});

describe("travas antes de chamar a Meta", () => {
  it("pausa geral: post vencido fica segurado e a Meta não é chamada", async () => {
    cenario([pub()], {}, [{ client_id: null, motivo: "manutenção", retomado_em: null }]);
    const m = meta(metaBoa());
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha().estado).toBe("segurado");
    expect(m.chamadas).toHaveLength(0);
  });

  it("pausa do cliente: post que ainda não venceu só espera", async () => {
    cenario([pub({ publicar_em: iso(5) })], {}, [{ client_id: "cli1", motivo: "cliente pediu", retomado_em: null }]);
    const m = meta(metaBoa());
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha().estado).toBe("programado");
    expect(m.chamadas).toHaveLength(0);
  });

  it("legenda mudada depois de programar: precisa reconfirmar, nada é publicado", async () => {
    cenario([pub()], { caption: "Feliz Natal e Ano-Novo" });
    const m = meta(metaBoa());
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha().estado).toBe("precisa_reconfirmar");
    expect(m.chamadas).toHaveLength(0);
  });

  it("arte nova (outra entrega) também", async () => {
    cenario([pub()], { designer_delivered_at: "2026-12-22T18:00:00+00:00" });
    await rodada({ agora: AGORA, buscar: meta(metaBoa()).buscar, token: "tk" });
    expect(linha().estado).toBe("precisa_reconfirmar");
  });

  it("card já em No ar (publicado à mão) segura em vez de publicar em dobro", async () => {
    cenario([pub()], { status: "published" });
    const m = meta(metaBoa());
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha().estado).toBe("segurado");
    expect(m.chamadas).toHaveLength(0);
  });

  it("mais de 30 minutos atrasado espera alguém decidir", async () => {
    cenario([pub({ publicar_em: iso(-31) })]);
    const m = meta(metaBoa());
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha().estado).toBe("segurado");
    expect(m.chamadas).toHaveLength(0);
  });
});

describe("Facebook", () => {
  it("publica a foto na Página com o token da Página", async () => {
    cenario([pub({ destino: "facebook" })]);
    const m = meta(metaBoa());
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha("facebook")).toMatchObject({ estado: "no_ar", post_id: "pg1_post1", permalink: "https://facebook.com/p/1" });
    expect(m.chamadas).toContain("POST pg1/photos");
  });

  it("o card só vai para No ar quando os dois destinos saíram", async () => {
    cenario([pub({ destino: "facebook" }), pub({ estado: "preparando", container_id: "cont1", container_em: iso(-10), publicar_em: iso(5) })]);
    await rodada({ agora: AGORA, buscar: meta(metaBoa()).buscar, token: "tk" });
    expect(linha("facebook").estado).toBe("no_ar");
    expect(troca.chamadas).toHaveLength(0);
  });

  it("sem resposta: confere a Página antes de publicar de novo", async () => {
    cenario([pub({ destino: "facebook", estado: "duvida" })]);
    const m = meta(metaBoa((mt, c) =>
      mt === "GET" && c === "pg1/published_posts" ? { json: { data: [{ id: "pg1_post1", message: "Feliz  Natal\n\n#natal", permalink_url: "https://facebook.com/p/1" }] } } : undefined));
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha("facebook")).toMatchObject({ estado: "no_ar", post_id: "pg1_post1" });
    expect(m.chamadas).not.toContain("POST pg1/photos");
  });
});

describe("rodada", () => {
  it("erro inesperado numa publicação não derruba as outras", async () => {
    cenario([pub({ destino: "facebook" }), pub({ estado: "preparando", container_id: "cont1", container_em: iso(-10) })]);
    const m = meta(metaBoa((mt, c) => (mt === "GET" && c === "pg1" ? "cai" : undefined)));
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha("instagram").estado).toBe("no_ar");
  });

  it("grava a batida de vida", async () => {
    cenario([]);
    await rodada({ agora: AGORA, buscar: meta(metaBoa()).buscar, token: "tk" });
    expect(banco.t.programador_estado[0]).toMatchObject({ ultima_rodada: iso(0), ultimo_ok: true });
  });
});

describe("Avisos e pausa por falhas", () => {
  const avisos = () => (banco.t.ops_log as Record<string, unknown>[]).filter((l) => String(l.action).startsWith("publicacao:aviso_")).map((l) => l.action);
  const erroDaImagem = (mt: string, c: string) => (mt === "POST" && c === "ig1/media" ? { status: 400, json: { error: { message: "imagem inválida", code: 100 } } } : undefined);

  it("post que falha avisa uma vez, mesmo com rodadas seguidas", async () => {
    cenario([pub({ publicar_em: iso(5) })]);
    const m = meta(metaBoa(erroDaImagem));
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha().estado).toBe("falhou");
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(avisos()).toEqual(["publicacao:aviso_falhou"]);
  });

  it("três falhas seguidas do mesmo cliente pausam o cliente e avisam", async () => {
    const velhas = [1, 2].map((n) => pub({ id: `velha${n}`, estado: "falhou", atualizado_em: iso(-60 * n), operation_id: `op-v${n}` }));
    cenario([...velhas, pub({ publicar_em: iso(5) })]);
    await rodada({ agora: AGORA, buscar: meta(metaBoa(erroDaImagem)).buscar, token: "tk" });
    expect(banco.t.programador_pausas).toHaveLength(1);
    expect(banco.t.programador_pausas[0]).toMatchObject({ client_id: "cli1", causa: "falhas", automatica: true });
    expect(avisos()).toEqual(["publicacao:aviso_falhou", "publicacao:aviso_pausa_cliente"]);
  });

  it("um post no ar no meio das falhas não pausa", async () => {
    const antes = [pub({ id: "v1", estado: "falhou", atualizado_em: iso(-30), operation_id: "o1" }), pub({ id: "v2", estado: "no_ar", atualizado_em: iso(-20), operation_id: "o2" })];
    cenario([...antes, pub({ publicar_em: iso(5) })]);
    await rodada({ agora: AGORA, buscar: meta(metaBoa(erroDaImagem)).buscar, token: "tk" });
    expect(banco.t.programador_pausas).toHaveLength(0);
  });

  it("token caído avisa a pausa geral", async () => {
    cenario([pub({ publicar_em: iso(5) })]);
    const m = meta(metaBoa((mt, c) => (mt === "POST" && c === "ig1/media" ? { status: 400, json: { error: { message: "Session expired", code: 190 } } } : undefined)));
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(avisos()).toEqual(["publicacao:aviso_pausa_token"]);
  });

  it("card mudado avisa que precisa reconfirmar", async () => {
    cenario([pub()], { caption: "Outra legenda" });
    await rodada({ agora: AGORA, buscar: meta(metaBoa()).buscar, token: "tk" });
    expect(linha().estado).toBe("precisa_reconfirmar");
    expect(avisos()).toEqual(["publicacao:aviso_reconfirmar"]);
  });

  it("publicar no horário não avisa nada", async () => {
    cenario([pub()]);
    await rodada({ agora: AGORA, buscar: meta(metaBoa()).buscar, token: "tk" });
    expect(linha().estado).toBe("no_ar");
    expect(avisos()).toEqual([]);
  });
});
