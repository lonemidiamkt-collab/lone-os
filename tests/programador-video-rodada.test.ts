// @vitest-environment node
// tests/programador-video-rodada.test.ts — 23/12/2026. A rodada da fila com vídeo e com post avulso (sem card).
//
// Vídeo: Reels no Instagram (media_type REELS, preparo mais longo), /{page}/videos no Facebook. Avulso: não há card
// para conferir nem para fechar; o cliente tem de continuar ativo e com a mesma conta.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Banco } from "./apoio/banco";

const { banco, troca } = vi.hoisted(() => ({ banco: {} as Banco, troca: { chamadas: [] as string[] } }));

vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(banco) }));
vi.mock("@/lib/traffic/sync-core", () => ({ getMetaToken: async () => "tk" }));
vi.mock("@/lib/conteudo/producao-server", () => ({
  trocarEtapa: async (cardId: string) => { troca.chamadas.push(cardId); return { ok: true, semEfeito: false }; },
}));

import { zerar } from "./apoio/banco";
import { rodada } from "@/lib/conteudo/programador-rodada";
import { hashDaFoto } from "@/lib/conteudo/programador-hash";
import { limparCacheDePaginas } from "@/lib/meta/publicar-fb";
import type { Buscar } from "@/lib/meta/publicar-ig";

const AGORA = Date.parse("2026-12-23T14:30:00.000Z");
const iso = (min: number) => new Date(AGORA + min * 60_000).toISOString();
const VIDEO = { path: "publicacoes/avulso/cli1/v.mp4", url: "https://painel.lonemidia.com/supabase/storage/v1/object/public/arts/publicacoes/avulso/cli1/v.mp4", duracaoSeg: 20 };
const FOTO = { legenda: "Reels da semana #obra", deliveryId: null, artes: [], video: VIDEO };

type Resp = { status?: number; json?: unknown } | "cai";
function meta(rota: (m: string, c: string, corpo: URLSearchParams) => Resp | undefined) {
  const chamadas: { m: string; c: string; corpo: URLSearchParams }[] = [];
  const buscar: Buscar = async (entrada, init) => {
    const url = new URL(String(entrada));
    const m = init?.method ?? "GET";
    const c = url.pathname.replace(/^\/v[\d.]+\//, "");
    const corpo = init?.body ? new URLSearchParams(String(init.body)) : url.searchParams;
    chamadas.push({ m, c, corpo });
    const r = rota(m, c, corpo) ?? { status: 500, json: { error: { message: `rota não prevista: ${m} ${c}` } } };
    if (r === "cai") throw new Error("socket hang up");
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status ?? 200 });
  };
  return { buscar, chamadas };
}

const metaBoa = (status = "FINISHED") => (m: string, c: string): Resp | undefined =>
  c.endsWith("/content_publishing_limit") ? { json: { data: [{ quota_usage: 1, config: { quota_total: 100 } }] } }
  : m === "POST" && c === "ig1/media" ? { json: { id: "contv" } }
  : m === "GET" && c === "contv" ? { json: { status_code: status } }
  : m === "POST" && c === "ig1/media_publish" ? { json: { id: "reel1" } }
  : m === "GET" && c === "reel1" ? { json: { permalink: "https://instagram.com/reel/1" } }
  : m === "GET" && c === "pg1" ? { json: { access_token: "tkpg" } }
  : m === "POST" && c === "pg1/videos" ? { json: { id: "vid1" } }
  : m === "GET" && c === "vid1" ? { json: { permalink_url: "/loja/videos/vid1/" } }
  : undefined;

function pub(extra: Record<string, unknown> = {}) {
  const destino = (extra.destino as string) ?? "instagram";
  const conta = destino === "instagram" ? "ig1" : "pg1";
  return {
    id: `p-${destino}`, card_id: null, client_id: "cli1", destino, conta_id: conta, publicar_em: iso(0), estado: "programado",
    origem: "avulso", midia: "video", foto: FOTO, foto_hash: hashDaFoto(FOTO, destino as "instagram", conta), operation_id: `op:${destino}`,
    tentativas: 0, proxima_tentativa_em: null, reservado_ate: null, container_id: null, container_em: null, post_id: null, permalink: null, erro: null,
    ...extra,
  };
}

function cenario(pubs: Record<string, unknown>[], cliente: Record<string, unknown> = {}) {
  zerar(banco, {
    publicacoes: pubs,
    content_cards: [],
    clients: [{ id: "cli1", ig_business_account_id: "ig1", fb_page_id: "pg1", active: true, ...cliente }],
    programador_pausas: [], programador_estado: [{ id: 1 }], client_ig_posts: [], ops_log: [], avisos: [],
  });
  banco.rpc = () => ({ data: (banco.t.publicacoes as Record<string, unknown>[]).filter((p) => !["cancelado", "no_ar", "falhou", "segurado"].includes(p.estado as string)).map((p) => ({ ...p })), error: null });
  troca.chamadas = [];
  limparCacheDePaginas();
}
const linha = (d = "instagram") => (banco.t.publicacoes as Record<string, unknown>[]).find((p) => p.destino === d)!;

beforeEach(() => cenario([]));

describe("vídeo no Instagram (Reels)", () => {
  it("25 min antes: cria o container REELS com o endereço do vídeo e não publica", async () => {
    cenario([pub({ publicar_em: iso(25) })]);
    const m = meta(metaBoa());
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    const criar = m.chamadas.find((x) => x.m === "POST" && x.c === "ig1/media")!;
    expect(criar.corpo.get("media_type")).toBe("REELS");
    expect(criar.corpo.get("video_url")).toBe(VIDEO.url);
    expect(criar.corpo.get("share_to_feed")).toBe("true");
    expect(criar.corpo.get("image_url")).toBeNull();
    expect(linha()).toMatchObject({ estado: "preparando", container_id: "contv" });
    expect(m.chamadas.some((x) => x.c === "ig1/media_publish")).toBe(false);
  });

  it("na hora com o vídeo ainda processando (40 min de preparo): espera, não falha", async () => {
    cenario([pub({ estado: "preparando", container_id: "contv", container_em: iso(-40) })]);
    const m = meta(metaBoa("IN_PROGRESS"));
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha().estado).toBe("preparando");
  });

  it("preparo passou de 90 min: falha com a frase do vídeo", async () => {
    cenario([pub({ estado: "preparando", container_id: "contv", container_em: iso(-95) })]);
    await rodada({ agora: AGORA, buscar: meta(metaBoa("IN_PROGRESS")).buscar, token: "tk" });
    expect(linha()).toMatchObject({ estado: "falhou", erro: expect.stringMatching(/o vídeo em 90 minutos/) });
  });

  it("pronto: publica, entra no mapa como VIDEO sem miniatura, e não há card para fechar", async () => {
    cenario([pub({ estado: "preparando", container_id: "contv", container_em: iso(-30) })]);
    const r = await rodada({ agora: AGORA, buscar: meta(metaBoa()).buscar, token: "tk" });
    expect(r.publicadas).toBe(1);
    expect(linha()).toMatchObject({ estado: "no_ar", post_id: "reel1" });
    expect(banco.t.client_ig_posts[0]).toMatchObject({ tipo: "VIDEO", thumb: null });
    expect(troca.chamadas).toEqual([]);
  });
});

describe("vídeo no Facebook", () => {
  it("publica em /{page}/videos com file_url e completa o link relativo", async () => {
    cenario([pub({ destino: "facebook" })]);
    const m = meta(metaBoa());
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    const v = m.chamadas.find((x) => x.c === "pg1/videos")!;
    expect(v.corpo.get("file_url")).toBe(VIDEO.url);
    expect(v.corpo.get("description")).toBe(FOTO.legenda);
    expect(m.chamadas.some((x) => x.c === "pg1/photos")).toBe(false);
    expect(linha("facebook")).toMatchObject({ estado: "no_ar", post_id: "vid1", permalink: "https://www.facebook.com/loja/videos/vid1/" });
  });
});

describe("post avulso: conferências sem card", () => {
  it("cliente trocou o Instagram no cadastro depois de programar: segura sem chamar a Meta", async () => {
    cenario([pub({ publicar_em: iso(25) })], { ig_business_account_id: "ig-outro" });
    const m = meta(metaBoa());
    await rodada({ agora: AGORA, buscar: m.buscar, token: "tk" });
    expect(linha()).toMatchObject({ estado: "segurado", motivo_segurado: expect.stringMatching(/Instagram ligado/) });
    expect(m.chamadas.filter((x) => x.m === "POST")).toEqual([]);
  });

  it("cliente inativo: segura", async () => {
    cenario([pub({ destino: "facebook" })], { active: false });
    await rodada({ agora: AGORA, buscar: meta(metaBoa()).buscar, token: "tk" });
    expect(linha("facebook")).toMatchObject({ estado: "segurado", motivo_segurado: expect.stringMatching(/inativo/) });
  });

  it("avulso ligado a card: quando sai, o card vai para No ar", async () => {
    cenario([pub({ destino: "facebook", card_id: "card9" })]);
    (banco.t.content_cards as Record<string, unknown>[]).push({ id: "card9", status: "scheduled" });
    await rodada({ agora: AGORA, buscar: meta(metaBoa()).buscar, token: "tk" });
    expect(linha("facebook").estado).toBe("no_ar");
    expect(troca.chamadas).toEqual(["card9"]);
  });
});
