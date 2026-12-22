// @vitest-environment node
// tests/programador-server.test.ts — 22/12/2026.
//
// Programar, reprogramar, cancelar e reconfirmar com um banco em memória. O que se trava aqui: prévia não grava,
// clique repetido não duplica, card com publicação viva não ganha outra, falha na arte não deixa nada pela metade,
// post já enviado à Meta não é mexido pela tela.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Banco } from "./apoio/banco";

const { banco, artes, jpeg, troca } = vi.hoisted(() => ({
  banco: {} as Banco,
  artes: { lista: [] as { id: string | null; url: string; path: string | null }[], legado: false, falha: null as string | null },
  jpeg: { falhaNa: 0 },
  troca: { chamadas: [] as unknown[] },
}));

vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(banco) }));
vi.mock("@/lib/conteudo/artes-da-entrega-server", () => ({
  lerArtesDaEntrega: async (cards: { id: string }[]) =>
    artes.falha
      ? { ok: false, erro: artes.falha }
      : {
          ok: true,
          porCard: new Map(
            cards.map((c) => [c.id, { artes: artes.lista, legado: artes.legado, fora: { referencias: 0, versaoAnterior: 0, naoEntregues: 0, semClassificacao: 0 } }]),
          ),
        },
}));
vi.mock("@/lib/meta/jpeg", () => ({
  paraJpegDoFeed: async () => {
    jpeg.falhaNa--;
    return jpeg.falhaNa === 0 ? { ok: false, erro: "proporção fora do feed" } : { ok: true, jpeg: Buffer.from("x"), largura: 1080, altura: 1350 };
  },
  conferirCarrossel: () => null,
}));
vi.mock("@/lib/conteudo/producao-server", () => ({
  trocarEtapa: async (...a: unknown[]) => {
    troca.chamadas.push(a);
    return { ok: true, semEfeito: false };
  },
}));
// Arte baixada do link (o card não tem path): não precisa de rede.
vi.stubGlobal("fetch", async () => new Response(Buffer.from("png")));

import { zerar } from "./apoio/banco";
import { cancelar, programar, reconfirmar, reprogramar } from "@/lib/conteudo/programador-server";

const AGORA = Date.parse("2026-12-22T15:00:00.000Z");
const AMANHA = "2026-12-23T14:30:00.000Z";

function cenario(card: Record<string, unknown> = {}) {
  zerar(banco, {
    content_cards: [
      {
        id: "card1",
        client_id: "cli1",
        status: "scheduled",
        caption: "Feliz Natal",
        hashtags: "#natal",
        image_url: null,
        client_approved_at: "2026-12-22T10:00:00Z",
        alteracao_pendente_em: null,
        archived_at: null,
        designer_delivered_at: "2026-12-21T10:00:00Z",
        due_date: "2026-12-23",
        due_time: "11:30:00",
        ...card,
      },
    ],
    clients: [{ id: "cli1", name: "Cliente A", nome_fantasia: null, ig_business_account_id: "ig1", fb_page_id: "pg1", active: true }],
    publicacoes: [],
    ops_log: [],
  });
  artes.lista = [{ id: "a1", url: "https://painel.lonemidia.com/supabase/storage/v1/object/public/arts/a1.png", path: null }];
  artes.legado = false;
  artes.falha = null;
  jpeg.falhaNa = 0;
  troca.chamadas = [];
}

const pedido = (extra: Partial<Parameters<typeof programar>[0]> = {}) => ({
  cardId: "card1",
  publicarEm: AMANHA,
  destinos: ["instagram", "facebook"] as ("instagram" | "facebook")[],
  operationId: "op-11111111",
  quem: "Social A",
  papel: "social",
  agora: AGORA,
  ...extra,
});

const pubs = () => banco.t.publicacoes as Record<string, unknown>[];

beforeEach(() => cenario());

describe("programar", () => {
  it("sem confirmar é só prévia: não grava nem converte", async () => {
    const r = await programar(pedido(), false);
    expect(r.ok && r.previa).toBe(true);
    expect(pubs()).toHaveLength(0);
    expect(banco.escritas.some((e) => e.startsWith("upload:"))).toBe(false);
  });

  it("confirmado grava uma publicação por destino, com a foto e o registro", async () => {
    const r = await programar(pedido(), true);
    expect(r.ok && !r.previa).toBe(true);
    expect(pubs().map((p) => p.destino).sort()).toEqual(["facebook", "instagram"]);
    for (const p of pubs()) {
      expect(p.estado).toBe("programado");
      expect(p.publicar_em).toBe(AMANHA);
      expect(p.operation_id).toBe(`op-11111111:${p.destino}`);
      expect(p.conta_id).toBe(p.destino === "instagram" ? "ig1" : "pg1");
      expect((p.foto as { legenda: string }).legenda).toBe("Feliz Natal\n\n#natal");
      expect((p.foto as { artes: { url: string }[] }).artes[0].url).toMatch(/\/arts\/publicacoes\/card1\/op-11111111\/1\.jpg$/);
    }
    expect(banco.t.ops_log.map((l) => l.action)).toEqual(["publicacao:programar"]);
  });

  it("clique repetido devolve o que já foi gravado", async () => {
    await programar(pedido(), true);
    const r = await programar(pedido(), true);
    expect(r.ok && !r.previa && r.repetido).toBe(true);
    expect(pubs()).toHaveLength(2);
  });

  it("outro clique com publicação viva é recusado", async () => {
    await programar(pedido(), true);
    const r = await programar(pedido({ operationId: "op-22222222" }), true);
    expect(!r.ok && r.status).toBe(409);
    expect(pubs()).toHaveLength(2);
  });

  it("código de operação estranho é recusado antes de ler qualquer coisa", async () => {
    const r = await programar(pedido({ operationId: "%" }), true);
    expect(!r.ok && r.status).toBe(400);
  });

  it("social não programa post que o cliente não aprovou", async () => {
    cenario({ client_approved_at: null });
    const r = await programar(pedido(), true);
    expect(!r.ok && r.erro).toMatch(/não aprovou/);
    expect(pubs()).toHaveLength(0);
  });

  it("arte que a Meta recusaria não deixa nada programado pela metade", async () => {
    artes.lista = [artes.lista[0], { id: "a2", url: "https://x/a2.png", path: null }];
    jpeg.falhaNa = 2; // a segunda arte falha
    const r = await programar(pedido(), true);
    expect(!r.ok && r.erro).toMatch(/Arte 2: proporção/);
    expect(pubs()).toHaveLength(0);
  });

  it("card com anexo sem classificação não adivinha a arte", async () => {
    artes.legado = true;
    const r = await programar(pedido(), true);
    expect(!r.ok && r.erro).toMatch(/sem classificação/);
  });

  it("card em Com o cliente, já aprovado, vai para Agendado", async () => {
    cenario({ status: "client_approval" });
    await programar(pedido(), true);
    expect(troca.chamadas).toHaveLength(1);
  });

  it("sem o Programador instalado no banco, diz isso", async () => {
    banco.falha.add("publicacoes");
    const r = await programar(pedido(), true);
    expect(r.ok).toBe(false);
  });
});

describe("depois de programado", () => {
  beforeEach(async () => {
    await programar(pedido(), true);
  });

  it("cancelar libera o card para programar de novo", async () => {
    const c = await cancelar({ cardId: "card1", quem: "Social A", operationId: "op-33333333" });
    expect(c.ok).toBe(true);
    expect(pubs().every((p) => p.estado === "cancelado")).toBe(true);
    const r = await programar(pedido({ operationId: "op-44444444" }), true);
    expect(r.ok).toBe(true);
  });

  it("cancelar um destino só mexe nele", async () => {
    await cancelar({ cardId: "card1", destino: "facebook", quem: "Social A", operationId: "op-33333333" });
    expect(pubs().find((p) => p.destino === "facebook")!.estado).toBe("cancelado");
    expect(pubs().find((p) => p.destino === "instagram")!.estado).toBe("programado");
  });

  it("post já enviado à Meta não é cancelado nem reprogramado pela tela", async () => {
    pubs()[0].estado = "publicando";
    expect((await cancelar({ cardId: "card1", quem: "Social A", operationId: "op-33333333" })).ok).toBe(false);
    const r = await reprogramar({ cardId: "card1", publicarEm: "2026-12-24T14:30:00.000Z", quem: "Social A", operationId: "op-55555555", agora: AGORA });
    expect(!r.ok && r.status).toBe(409);
  });

  it("reprogramar uma falha volta para a fila do zero", async () => {
    Object.assign(pubs()[0], { estado: "falhou", tentativas: 3, erro: "x", container_id: "c1" });
    const r = await reprogramar({ cardId: "card1", publicarEm: "2026-12-24T14:30:00.000Z", quem: "Social A", operationId: "op-55555555", agora: AGORA });
    expect(r.ok).toBe(true);
    expect(pubs()[0]).toMatchObject({ estado: "programado", tentativas: 0, erro: null, container_id: null, publicar_em: "2026-12-24T14:30:00.000Z" });
  });

  it("publicar agora: segurado sai em 2 minutos, sem a regra dos 15", async () => {
    for (const p of pubs()) Object.assign(p, { estado: "segurado", motivo_segurado: "pausa" });
    const r = await reprogramar({ cardId: "card1", publicarEm: "", quem: "Social A", operationId: "op-77777777", agora: AGORA, agoraMesmo: true });
    expect(r.ok).toBe(true);
    expect(pubs()[0]).toMatchObject({ estado: "programado", motivo_segurado: null, publicar_em: new Date(AGORA + 2 * 60_000).toISOString() });
  });

  it("publicar agora não vale para post só programado", async () => {
    const r = await reprogramar({ cardId: "card1", publicarEm: "", quem: "Social A", operationId: "op-77777777", agora: AGORA, agoraMesmo: true });
    expect(!r.ok && r.status).toBe(409);
    expect(pubs()[0].estado).toBe("programado");
  });

  it("reprogramar para o passado é recusado", async () => {
    const r = await reprogramar({ cardId: "card1", publicarEm: "2026-12-22T15:05:00.000Z", quem: "Social A", operationId: "op-55555555", agora: AGORA });
    expect(r.ok).toBe(false);
  });

  it("reconfirmar refaz a foto com a legenda de agora", async () => {
    const hashAntes = pubs()[0].foto_hash;
    for (const p of pubs()) p.estado = "precisa_reconfirmar";
    banco.t.content_cards[0].caption = "Feliz Natal e Ano-Novo";
    const r = await reconfirmar({ cardId: "card1", quem: "Social A", papel: "social", operationId: "op-66666666", agora: AGORA });
    expect(r.ok).toBe(true);
    expect(pubs().every((p) => p.estado === "programado")).toBe(true);
    expect(pubs()[0].foto_hash).not.toBe(hashAntes);
    expect((pubs()[0].foto as { legenda: string }).legenda).toMatch(/Ano-Novo/);
  });
});
