// @vitest-environment node
// tests/programador-sugerir.test.ts — 22/12/2026.
//
// Pré-programar quando o cliente aprova: só nos clientes com a chave ligada, só o que foi aprovado depois de
// ligar, entra como "sugerido" (não publica), uma vez por entrega, e quem cancelou não ganha outra sugestão.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Banco } from "./apoio/banco";

const { banco, troca } = vi.hoisted(() => ({ banco: {} as Banco, troca: { chamadas: [] as unknown[] } }));

vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(banco) }));
vi.mock("@/lib/conteudo/artes-da-entrega-server", () => ({
  lerArtesDaEntrega: async (cards: { id: string }[]) => ({
    ok: true,
    porCard: new Map(cards.map((c) => [c.id, { artes: [{ id: "a1", url: "https://painel.lonemidia.com/supabase/storage/v1/object/public/arts/a1.png", path: null }], legado: false, fora: { referencias: 0, versaoAnterior: 0, naoEntregues: 0, semClassificacao: 0 } }])),
  }),
}));
vi.mock("@/lib/meta/jpeg", () => ({
  paraJpegDoFeed: async () => ({ ok: true, jpeg: Buffer.from("x"), largura: 1080, altura: 1350 }),
  conferirCarrossel: () => null,
}));
vi.mock("@/lib/conteudo/producao-server", () => ({
  trocarEtapa: async (...a: unknown[]) => { troca.chamadas.push(a); return { ok: true, semEfeito: false }; },
}));
vi.stubGlobal("fetch", async () => new Response(Buffer.from("png")));

import { zerar } from "./apoio/banco";
import { sugerirAprovados, operacaoDaSugestao } from "@/lib/conteudo/programador-sugerir";
import { reconfirmar } from "@/lib/conteudo/programador-server";
import { proximoHorarioDoPadrao } from "@/lib/conteudo/programador";

const AGORA = Date.parse("2026-12-22T15:00:00.000Z");
const pubs = () => (banco.t.publicacoes ?? []) as Record<string, unknown>[];

function cenario(card: Record<string, unknown> = {}, padrao: Record<string, unknown> = {}) {
  zerar(banco, {
    client_padroes_post: [{ client_id: "cli1", pre_programar: true, pre_programar_desde: "2026-12-22T09:00:00Z", destinos: ["instagram", "facebook"], horarios: [], ...padrao }],
    content_cards: [{
      id: "card1", client_id: "cli1", status: "client_approval", caption: "Feliz Natal", hashtags: "#natal", image_url: null,
      client_approved_at: "2026-12-22T10:00:00Z", alteracao_pendente_em: null, archived_at: null,
      designer_delivered_at: "2026-12-21T10:00:00Z", due_date: "2026-12-23", due_time: "11:30:00", ...card,
    }],
    clients: [{ id: "cli1", name: "Cliente A", nome_fantasia: null, ig_business_account_id: "ig1", fb_page_id: "pg1", active: true, assigned_social: "Social A" }],
    team_members: [],
    publicacoes: [],
    ops_log: [],
  });
  troca.chamadas = [];
}

beforeEach(() => cenario());

describe("pré-programar ao aprovar", () => {
  it("card aprovado vira sugerido na data de postagem, sem mover o card e sem publicar", async () => {
    const r = await sugerirAprovados({ agora: AGORA });
    expect(r).toMatchObject({ ok: true, sugeridos: 1 });
    expect(pubs().map((p) => p.estado)).toEqual(["sugerido", "sugerido"]);
    expect(pubs()[0]).toMatchObject({ origem: "pre_programado", publicar_em: "2026-12-23T14:30:00.000Z", operation_id: `${operacaoDaSugestao("card1", "2026-12-21T10:00:00Z")}:instagram` });
    expect(troca.chamadas).toHaveLength(0);
    expect((banco.t.notifications ?? []).map((n) => n.target_user)).toEqual(["Social A"]);
  });

  it("rodar de novo não duplica", async () => {
    await sugerirAprovados({ agora: AGORA });
    await sugerirAprovados({ agora: AGORA + 300_000 });
    expect(pubs()).toHaveLength(2);
  });

  it("quem cancelou não ganha outra sugestão", async () => {
    await sugerirAprovados({ agora: AGORA });
    for (const p of pubs()) p.estado = "cancelado";
    expect((await sugerirAprovados({ agora: AGORA + 300_000 })).sugeridos).toBe(0);
    expect(pubs()).toHaveLength(2);
  });

  it("aprovado antes de ligar a chave fica de fora (pode estar no mLabs)", async () => {
    cenario({ client_approved_at: "2026-12-22T08:00:00Z" });
    expect((await sugerirAprovados({ agora: AGORA })).sugeridos).toBe(0);
  });

  it("cliente com a chave desligada não ganha nada", async () => {
    cenario({}, { pre_programar: false });
    expect((await sugerirAprovados({ agora: AGORA })).sugeridos).toBe(0);
    expect(pubs()).toHaveLength(0);
  });

  it("sem hora no card usa o próximo horário fixo do cliente", async () => {
    cenario({ due_time: null }, { horarios: [{ dia: 3, hora: "18:00" }] }); // 23/12/2026 é quarta
    await sugerirAprovados({ agora: AGORA });
    expect(pubs()[0].publicar_em).toBe("2026-12-23T21:00:00.000Z");
  });

  it("sem hora e sem horário fixo: pula e diz por quê", async () => {
    cenario({ due_time: null });
    const r = await sugerirAprovados({ agora: AGORA });
    expect(r.sugeridos).toBe(0);
    expect(r.pulados[0].motivo).toMatch(/sem horário/);
  });

  it("ensaio só conta", async () => {
    expect((await sugerirAprovados({ agora: AGORA, ensaio: true })).sugeridos).toBe(1);
    expect(pubs()).toHaveLength(0);
  });

  it("confirmar o sugerido programa e leva o card para Agendado", async () => {
    await sugerirAprovados({ agora: AGORA });
    const r = await reconfirmar({ cardId: "card1", quem: "Social A", papel: "social", operationId: "op-99999999", agora: AGORA });
    expect(r.ok).toBe(true);
    expect(pubs().map((p) => p.estado)).toEqual(["programado", "programado"]);
    expect(troca.chamadas).toHaveLength(1);
  });
});

describe("próximo horário fixo", () => {
  it("respeita a antecedência e acha o próximo dia", () => {
    const h = [{ dia: 2, hora: "11:00" }, { dia: 4, hora: "09:00" }]; // terça e quinta
    expect(proximoHorarioDoPadrao(h, "2026-12-22", AGORA)).toBe("2026-12-24T12:00:00.000Z"); // terça 11h já passou (12h SP agora)
    expect(proximoHorarioDoPadrao([], "2026-12-22", AGORA)).toBeNull();
  });
});
