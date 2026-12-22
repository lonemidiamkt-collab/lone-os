// @vitest-environment node
// tests/programador-no-ar.test.ts — 22/12/2026.
//
// O "No ar pelo Instagram" (sync-posts) casa post com card por data. Com o Programador, o post que o Lone OS
// publicou é do card que ele publicou: não pode fechar outro card do mesmo cliente no mesmo dia.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Banco } from "./apoio/banco";

const { banco } = vi.hoisted(() => ({ banco: {} as Banco }));
vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(banco) }));

import { zerar } from "./apoio/banco";
import { noArPeloInstagram } from "@/lib/conteudo/dados";

const card = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  client_id: "cli1",
  title: id,
  status: "scheduled",
  format: "post",
  platform: "instagram",
  due_date: "2026-12-21",
  due_time: "11:30",
  scheduled_at: null,
  designer_delivered_at: "2026-12-19T10:00:00Z",
  client_approved_at: "2026-12-20T10:00:00Z",
  publish_verified_at: null,
  status_changed_at: "2026-12-20T10:00:00Z",
  social_media: "Social A",
  archived_at: null,
  column_entered_at: {},
  created_at: "2026-12-15T10:00:00Z",
  ig_media_id: null,
  ...extra,
});

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T15:00:00Z"));
});
afterAll(() => vi.useRealTimers());

describe("No ar pelo Instagram com o Programador", () => {
  it("o post publicado pelo Programador não fecha outro card do mesmo dia", async () => {
    zerar(banco, {
      client_ig_posts: [{ media_id: "m1", client_id: "cli1", posted_at: "2026-12-21T14:30:00Z", tipo: "IMAGE", permalink: "https://instagram.com/p/1" }],
      // A: publicado pelo Programador (a troca para No ar ainda não aconteceu). B: outro card do mesmo dia.
      content_cards: [card("A"), card("B")],
      publicacoes: [{ card_id: "A", destino: "instagram", post_id: "m1", estado: "no_ar" }],
      ops_log: [],
    });
    const r = await noArPeloInstagram({ ensaio: true, dias: 10 });
    expect(r.erro).toBeUndefined();
    expect(r.detalhe.map((d) => d.cardId)).not.toContain("B");
    expect(r.aFechar).toBe(0);
  });

  it("sem publicação no Programador, o casamento por data continua valendo", async () => {
    zerar(banco, {
      client_ig_posts: [{ media_id: "m1", client_id: "cli1", posted_at: "2026-12-21T14:30:00Z", tipo: "IMAGE", permalink: "https://instagram.com/p/1" }],
      content_cards: [card("B")],
      publicacoes: [],
      ops_log: [],
    });
    const r = await noArPeloInstagram({ ensaio: true, dias: 10 });
    expect(r.detalhe.map((d) => d.cardId)).toEqual(["B"]);
  });

  it("leitura das publicações falhando para a rotina em vez de casar às cegas", async () => {
    zerar(banco, { client_ig_posts: [], content_cards: [card("B")], publicacoes: [], ops_log: [] });
    banco.falha.add("publicacoes");
    const r = await noArPeloInstagram({ ensaio: true, dias: 10 });
    expect(r.erro).toMatch(/publicações/);
  });
});
