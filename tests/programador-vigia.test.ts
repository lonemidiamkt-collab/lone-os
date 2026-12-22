// @vitest-environment node
// tests/programador-vigia.test.ts — 22/12/2026.
//
// Fila parada com post para sair avisa (uma vez por hora); fila sem nada para sair não incomoda; post marcado para
// reconfirmar pelo gatilho do banco é avisado uma vez só.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Banco } from "./apoio/banco";

const { banco } = vi.hoisted(() => ({ banco: {} as Banco }));
vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(banco) }));

import { zerar } from "./apoio/banco";
import { vigiar } from "@/lib/conteudo/programador-vigia";

const AGORA = Date.parse("2026-12-23T14:30:00.000Z");
const iso = (min: number) => new Date(AGORA + min * 60_000).toISOString();
const avisos = () => (banco.t.ops_log ?? []).map((l) => l.action);

function cenario(ultimaRodadaMin: number | null, pubs: Record<string, unknown>[]) {
  zerar(banco, {
    programador_estado: [{ id: 1, ultima_rodada: ultimaRodadaMin === null ? null : iso(ultimaRodadaMin) }],
    publicacoes: pubs,
    clients: [{ id: "c1", name: "Cliente Um", assigned_social: "Social A" }],
    team_members: [{ name: "Gestor A", role: "admin", is_active: true, deleted_at: null }],
    ops_log: [],
  });
}

describe("vigia do Programador", () => {
  it("fila parada com post para sair avisa, uma vez por hora", async () => {
    cenario(-12, [{ id: "p1", estado: "programado", publicar_em: iso(5) }]);
    const r = await vigiar({ agora: AGORA });
    expect(r).toMatchObject({ ok: true, parada: true, esperando: 1, avisados: 1 });
    await vigiar({ agora: AGORA + 5 * 60_000 });
    expect(avisos()).toEqual(["publicacao:aviso_fila_parada"]);
  });

  it("fila parada sem nada para sair não avisa", async () => {
    cenario(-120, [{ id: "p1", estado: "programado", publicar_em: iso(600) }]);
    expect((await vigiar({ agora: AGORA })).parada).toBe(false);
    expect(avisos()).toEqual([]);
  });

  it("fila rodando não avisa", async () => {
    cenario(-1, [{ id: "p1", estado: "programado", publicar_em: iso(5) }]);
    expect((await vigiar({ agora: AGORA })).parada).toBe(false);
  });

  it("ensaio só conta", async () => {
    cenario(-12, [{ id: "p1", estado: "programado", publicar_em: iso(5) }]);
    expect((await vigiar({ agora: AGORA, ensaio: true })).parada).toBe(true);
    expect(avisos()).toEqual([]);
  });

  it("post para reconfirmar é avisado uma vez", async () => {
    cenario(-1, [{ id: "p1", card_id: "k1", client_id: "c1", estado: "precisa_reconfirmar", publicar_em: iso(60), foto_hash: "h1" }]);
    await vigiar({ agora: AGORA });
    await vigiar({ agora: AGORA + 5 * 60_000 });
    expect(avisos()).toEqual(["publicacao:aviso_reconfirmar"]);
    expect(banco.t.notifications?.map((n) => n.target_user)).toEqual(["Social A"]);
  });

  it("banco fora do ar é falha, não silêncio", async () => {
    cenario(-1, []);
    banco.falha.add("publicacoes");
    expect((await vigiar({ agora: AGORA })).ok).toBe(false);
  });
});
