// @vitest-environment node
// tests/programador-avulso-server.test.ts — 23/12/2026. A aba Programar no servidor: envio da mídia, programar o
// post avulso (prévia sem gravar, confirmar grava os dois destinos juntos), a fila agrupada e as ações por grupo.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Banco } from "./apoio/banco";

const { banco, arquivos } = vi.hoisted(() => ({ banco: {} as Banco, arquivos: new Map<string, Uint8Array<ArrayBuffer>>() }));

vi.mock("@/lib/supabase/server", async () => {
  const base = (await import("./apoio/banco")).criarBanco(banco);
  return {
    supabaseAdmin: {
      ...base,
      storage: {
        from: (bucket: string) => ({
          upload: async (path: string, bytes: Uint8Array) => { arquivos.set(path, new Uint8Array(bytes)); return { data: { path }, error: null }; },
          download: async (path: string) => (arquivos.has(path) ? { data: new Blob([arquivos.get(path)!]), error: null } : { data: null, error: { message: "não achei" } }),
          getPublicUrl: (path: string) => ({ data: { publicUrl: `https://painel.lonemidia.com/supabase/storage/v1/object/public/${bucket}/${path}` } }),
        }),
      },
    },
  };
});

import { zerar } from "./apoio/banco";
import { cancelarGrupo, guardarMidia, lerFila, pastaDoCliente, programarAvulso, reprogramarGrupo } from "@/lib/conteudo/programador-avulso-server";
import { mp4 } from "./apoio/mp4";

const CLI = "11111111-1111-4111-8111-111111111111";
const OUTRO = "22222222-2222-4222-8222-222222222222";
const CARD = "33333333-3333-4333-8333-333333333333";
const AGORA = Date.parse("2026-12-23T14:30:00.000Z");
const amanha = new Date(AGORA + 86_400_000).toISOString();

function cenario() {
  arquivos.clear();
  zerar(banco, {
    clients: [
      { id: CLI, name: "Loja Exemplo", nome_fantasia: null, ig_business_account_id: "ig1", fb_page_id: "pg1", active: true },
      { id: OUTRO, name: "Loja Vizinha", nome_fantasia: null, ig_business_account_id: "ig2", fb_page_id: null, active: true },
    ],
    content_cards: [{ id: CARD, title: "Reels da obra", client_id: CLI, archived_at: null }],
    publicacoes: [],
    ops_log: [],
  });
}
beforeEach(cenario);

const pedido = (extra: Record<string, unknown> = {}) => ({
  clientId: CLI, destinos: ["instagram", "facebook"] as ("instagram" | "facebook")[], publicarEm: amanha, legenda: "Reels novo! (21) 2000-1000 #obra",
  imagens: [] as string[], video: null as string | null, operationId: "op-aaaaaaaa", quem: "Social A", papel: "social", agora: AGORA, ...extra,
});

async function videoGuardado(clientId = CLI, duracaoSeg = 20) {
  const r = await guardarMidia({ clientId, nome: "reels.mp4", bytes: Buffer.from(mp4({ duracaoSeg })) });
  if (!r.ok) throw new Error(r.erro);
  return r.midia;
}

describe("guardarMidia", () => {
  it("vídeo: confere pelos bytes e guarda na pasta do cliente como MP4", async () => {
    const m = await videoGuardado();
    expect(m).toMatchObject({ tipo: "video", duracaoSeg: 20, largura: 1080, altura: 1920, aviso: null });
    expect(m.path.startsWith(pastaDoCliente(CLI))).toBe(true);
    expect(m.path.endsWith(".mp4")).toBe(true);
    expect(arquivos.has(m.path)).toBe(true);
  });

  it("vídeo deitado passa com aviso; curto demais é recusado sem guardar nada", async () => {
    const deitado = await guardarMidia({ clientId: CLI, nome: "d.mov", bytes: Buffer.from(mp4({ marca: "qt  ", largura: 1920, altura: 1080 })) });
    expect(deitado.ok && deitado.midia.tipo === "video" && deitado.midia.aviso).toMatch(/deitado/);
    expect(deitado.ok && deitado.midia.path.endsWith(".mov")).toBe(true);
    arquivos.clear();
    const curto = await guardarMidia({ clientId: CLI, nome: "c.mp4", bytes: Buffer.from(mp4({ duracaoSeg: 1 })) });
    expect(curto).toMatchObject({ ok: false, status: 422, erro: expect.stringMatching(/"c\.mp4": .*pelo menos 3 s/) });
    expect(arquivos.size).toBe(0);
  });

  it("arquivo que não é imagem nem vídeo, ou sem cliente, é recusado com o que fazer", async () => {
    expect(await guardarMidia({ clientId: CLI, nome: "x.pdf", bytes: Buffer.from("%PDF-1.7 conteudo qualquer") })).toMatchObject({ ok: false, status: 415 });
    expect(await guardarMidia({ clientId: "", nome: "x.mp4", bytes: Buffer.from(mp4()) })).toMatchObject({ ok: false, erro: expect.stringMatching(/cliente/) });
  });
});

describe("programarAvulso", () => {
  it("sem confirmar: só a prévia, nada gravado", async () => {
    const v = await videoGuardado();
    const r = await programarAvulso(pedido({ video: v.path }), false);
    expect(r).toMatchObject({ ok: true, previa: true, resumo: { cliente: "Loja Exemplo", midia: "video", destinos: ["instagram", "facebook"], card: null } });
    expect(banco.t.publicacoes).toHaveLength(0);
  });

  it("confirmar: os dois destinos juntos, avulso, sem card, mídia vídeo, foto congelada", async () => {
    const v = await videoGuardado();
    const r = await programarAvulso(pedido({ video: v.path }), true);
    expect(r).toMatchObject({ ok: true, previa: false, repetido: false });
    expect(banco.t.publicacoes).toHaveLength(2);
    for (const p of banco.t.publicacoes) {
      expect(p).toMatchObject({ card_id: null, origem: "avulso", midia: "video", estado: "programado", programado_por: "Social A" });
      expect((p.foto as { video: { path: string } }).video.path).toBe(v.path);
    }
    expect(banco.t.ops_log.some((l) => l.action === "publicacao:programar_avulso")).toBe(true);
    // Clique repetido devolve o que o primeiro gravou.
    const de_novo = await programarAvulso(pedido({ video: v.path }), true);
    expect(de_novo).toMatchObject({ ok: true, repetido: true });
    expect(banco.t.publicacoes).toHaveLength(2);
  });

  it("mídia de outro cliente (caminho trocado) é recusada", async () => {
    const v = await videoGuardado(OUTRO);
    expect(await programarAvulso(pedido({ video: v.path }), false)).toMatchObject({ ok: false, status: 400, erro: expect.stringMatching(/não é deste cliente/) });
  });

  it("designer não programa; destino sem conta é recusado; hora cedo demais é recusada", async () => {
    const v = await videoGuardado();
    expect(await programarAvulso(pedido({ video: v.path, papel: "designer" }), false)).toMatchObject({ ok: false, status: 422 });
    expect(await programarAvulso(pedido({ clientId: OUTRO, video: (await videoGuardado(OUTRO)).path }), false)).toMatchObject({ ok: false, erro: expect.stringMatching(/Página do Facebook/) });
    expect(await programarAvulso(pedido({ video: v.path, publicarEm: new Date(AGORA + 5 * 60_000).toISOString() }), false)).toMatchObject({ ok: false, erro: expect.stringMatching(/15 minutos/) });
  });

  it("ligado a card: confere o cliente do card e grava o card_id", async () => {
    const v = await videoGuardado();
    expect(await programarAvulso(pedido({ clientId: OUTRO, destinos: ["instagram"], cardId: CARD, video: (await videoGuardado(OUTRO)).path }), false))
      .toMatchObject({ ok: false, erro: expect.stringMatching(/outro cliente/) });
    const r = await programarAvulso(pedido({ video: v.path, cardId: CARD, destinos: ["instagram"] }), true);
    expect(r.ok).toBe(true);
    expect(banco.t.publicacoes[0]).toMatchObject({ card_id: CARD, origem: "avulso" });
  });
});

describe("imagem e carrossel", () => {
  const png = async (w: number, h: number) => (await import("sharp")).default({ create: { width: w, height: h, channels: 4, background: { r: 10, g: 80, b: 200, alpha: 1 } } }).png().toBuffer();

  it("imagem vira JPEG do feed; carrossel com proporções diferentes é recusado ao programar", async () => {
    const a = await guardarMidia({ clientId: CLI, nome: "a.png", bytes: await png(1080, 1350) });
    const b = await guardarMidia({ clientId: CLI, nome: "b.png", bytes: await png(1080, 1080) });
    expect(a).toMatchObject({ ok: true, midia: { tipo: "imagem", largura: 1080, altura: 1350 } });
    if (!a.ok || !b.ok) throw new Error("não guardou");
    expect(a.midia.path.endsWith(".jpg")).toBe(true);
    expect(await programarAvulso(pedido({ imagens: [a.midia.path, b.midia.path] }), false)).toMatchObject({ ok: false, erro: expect.stringMatching(/outra proporção/) });
    expect(await programarAvulso(pedido({ imagens: [a.midia.path] }), false)).toMatchObject({ ok: true, resumo: { midia: "imagem", qtdImagens: 1 } });
  });

  it("imagem fora da proporção do feed é recusada no envio", async () => {
    expect(await guardarMidia({ clientId: CLI, nome: "story.png", bytes: await png(1080, 1920) })).toMatchObject({ ok: false, status: 422, erro: expect.stringMatching(/4:5/) });
  });
});

describe("fila e ações por grupo", () => {
  async function programado() {
    const v = await videoGuardado();
    const r = await programarAvulso(pedido({ video: v.path }), true);
    if (!r.ok || r.previa) throw new Error("não programou");
    // O banco de verdade dá UUID; o de teste dá outro formato: troca para o formato real.
    const ids = ["44444444-4444-4444-8444-444444444441", "44444444-4444-4444-8444-444444444442"];
    banco.t.publicacoes.forEach((p, i) => { (p as Record<string, unknown>).id = ids[i]; });
    return ids;
  }

  it("lerFila junta Instagram e Facebook do mesmo clique num item", async () => {
    await programado();
    const f = await lerFila({ de: new Date(AGORA).toISOString(), ate: new Date(AGORA + 5 * 86_400_000).toISOString() });
    expect(f.ok && f.itens).toHaveLength(1);
    expect(f.ok && f.itens[0]).toMatchObject({ grupo: "op-aaaaaaaa", cliente: "Loja Exemplo", cardId: null, midia: "video", destinos: expect.any(Array) });
    expect(f.ok && f.itens[0].destinos.map((d) => d.destino).sort()).toEqual(["facebook", "instagram"]);
  });

  it("reprogramar e cancelar o grupo; ids de posts diferentes são recusados", async () => {
    const ids = await programado();
    const novo = new Date(AGORA + 2 * 86_400_000).toISOString();
    expect(await reprogramarGrupo({ ids, publicarEm: novo, quem: "Social A", operationId: "op-bbbbbbbb", agora: AGORA })).toMatchObject({ ok: true, publicarEm: novo });
    expect(banco.t.publicacoes.every((p) => p.publicar_em === novo)).toBe(true);
    expect(await reprogramarGrupo({ ids, publicarEm: "", quem: "Social A", operationId: "op-cccccccc", agoraMesmo: true, agora: AGORA })).toMatchObject({ ok: false, status: 409 });

    (banco.t.publicacoes[1] as Record<string, unknown>).operation_id = "outro:facebook";
    expect(await cancelarGrupo({ ids, quem: "Social A", operationId: "op-dddddddd" })).toMatchObject({ ok: false, status: 400 });
    (banco.t.publicacoes[1] as Record<string, unknown>).operation_id = "op-aaaaaaaa:facebook";
    expect(await cancelarGrupo({ ids, quem: "Social A", operationId: "op-eeeeeeee" })).toMatchObject({ ok: true, cancelados: 2 });
    expect(banco.t.publicacoes.every((p) => p.estado === "cancelado")).toBe(true);
  });

  it("enviado à Meta (publicando) não deixa mexer", async () => {
    const ids = await programado();
    for (const p of banco.t.publicacoes) (p as Record<string, unknown>).estado = "publicando";
    expect(await cancelarGrupo({ ids, quem: "Social A", operationId: "op-ffffffff" })).toMatchObject({ ok: false, status: 409, erro: expect.stringMatching(/em dobro/) });
  });
});
