// @vitest-environment node
// tests/programador-pausas.test.ts — 22/12/2026.
//
// Pausar e retomar o Programador: geral só a gestão, cliente o social também, motivo obrigatório, retomar não solta
// os segurados, e o painel lista o que está parado esperando gente.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Banco } from "./apoio/banco";

const { banco } = vi.hoisted(() => ({ banco: {} as Banco }));
vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(banco) }));

import { zerar } from "./apoio/banco";
import { lerPainel, pausar, retomar } from "@/lib/conteudo/programador-pausas";

const CLI = "11111111-1111-1111-1111-111111111111";

beforeEach(() => {
  zerar(banco, {
    clients: [{ id: CLI, name: "Cliente Um", nome_fantasia: null }],
    content_cards: [{ id: "card1", title: "Post de Natal" }],
    programador_pausas: [],
    programador_estado: [{ id: 1, ultima_rodada: "2026-12-23T14:29:00.000Z", ultimo_ok: true }],
    publicacoes: [
      { id: "p1", card_id: "card1", client_id: CLI, destino: "instagram", estado: "segurado", publicar_em: "2026-12-23T14:00:00.000Z", erro: null, motivo_segurado: "Pausado." },
      { id: "p2", card_id: "card1", client_id: CLI, destino: "facebook", estado: "programado", publicar_em: "2026-12-23T14:00:00.000Z", erro: null, motivo_segurado: null },
    ],
    ops_log: [],
  });
});

describe("pausar", () => {
  it("social não pausa tudo", async () => {
    const r = await pausar({ clientId: null, motivo: "teste", quem: "Social A", papel: "social", operationId: "op-11111111" });
    expect(!r.ok && r.status).toBe(403);
    expect(banco.t.programador_pausas).toHaveLength(0);
  });

  it("social pausa um cliente, com motivo", async () => {
    expect((await pausar({ clientId: CLI, motivo: "", quem: "Social A", papel: "social", operationId: "op-11111111" })).ok).toBe(false);
    const r = await pausar({ clientId: CLI, motivo: "Cliente pediu para segurar", quem: "Social A", papel: "social", operationId: "op-11111111" });
    expect(r.ok).toBe(true);
    expect(banco.t.programador_pausas[0]).toMatchObject({ client_id: CLI, causa: "manual", automatica: false, pausado_por: "Social A" });
    expect(banco.t.ops_log.map((l) => l.action)).toEqual(["programador:pausar"]);
  });

  it("gestão pausa tudo", async () => {
    expect((await pausar({ clientId: null, motivo: "Meta instável", quem: "Gestor A", papel: "admin", operationId: "op-11111111" })).ok).toBe(true);
    expect(banco.t.programador_pausas[0].client_id).toBeNull();
  });

  it("cliente que não existe é recusado", async () => {
    const r = await pausar({ clientId: "22222222-2222-2222-2222-222222222222", motivo: "x yz", quem: "Social A", papel: "social", operationId: "op-11111111" });
    expect(!r.ok && r.status).toBe(404);
  });
});

describe("retomar", () => {
  it("social não retoma a pausa geral", async () => {
    banco.t.programador_pausas.push({ id: "pz", client_id: null, motivo: "token", retomado_em: null });
    const r = await retomar({ pausaId: "pz", quem: "Social A", papel: "social", operationId: "op-22222222" });
    expect(!r.ok && r.status).toBe(403);
    expect(banco.t.programador_pausas[0].retomado_em).toBeNull();
  });

  it("retomar fecha a pausa e conta os segurados, sem soltar nenhum", async () => {
    banco.t.programador_pausas.push({ id: "pz", client_id: CLI, motivo: "x", retomado_em: null });
    const r = await retomar({ pausaId: "pz", quem: "Social A", papel: "social", operationId: "op-22222222" });
    expect(r.ok && r.segurados).toBe(1);
    expect(banco.t.programador_pausas[0]).toMatchObject({ retomado_por: "Social A" });
    expect(banco.t.publicacoes.find((p) => p.id === "p1")!.estado).toBe("segurado");
  });

  it("retomar duas vezes avisa que já foi", async () => {
    banco.t.programador_pausas.push({ id: "pz", client_id: CLI, motivo: "x", retomado_em: "2026-12-23T10:00:00.000Z" });
    const r = await retomar({ pausaId: "pz", quem: "Gestor A", papel: "admin", operationId: "op-22222222" });
    expect(!r.ok && r.status).toBe(409);
  });
});

describe("painel", () => {
  it("lista o que pede gente com cliente e título", async () => {
    banco.t.programador_pausas.push({ id: "pz", client_id: CLI, motivo: "x", causa: "falhas", automatica: true, pausado_por: "Programador (Lone OS)", pausado_em: "2026-12-23T10:00:00.000Z", retomado_em: null });
    const r = await lerPainel();
    if (!r.ok) throw new Error(r.erro);
    expect(r.painel.pendentes).toHaveLength(1);
    expect(r.painel.pendentes[0]).toMatchObject({ cliente: "Cliente Um", titulo: "Post de Natal", estado: "segurado", motivo: "Pausado." });
    expect(r.painel.pausas[0]).toMatchObject({ cliente: "Cliente Um", automatica: true });
    expect(r.painel.batida?.ultimoOk).toBe(true);
  });

  it("falha ao ler aparece como falha, não como painel vazio", async () => {
    banco.falha.add("publicacoes");
    expect((await lerPainel()).ok).toBe(false);
  });
});
