// @vitest-environment node
// tests/programador-avisos.test.ts — 22/12/2026.
//
// Falha do Programador nunca fica calada e nunca é avisada duas vezes: o sininho vai para o social do cliente,
// a gestão entra quando é grave, e a mesma chave não repete o aviso.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Banco } from "./apoio/banco";

const { banco } = vi.hoisted(() => ({ banco: {} as Banco }));
vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(banco) }));

import { zerar } from "./apoio/banco";
import { avisar, textoDoAviso } from "@/lib/conteudo/programador-avisos";

beforeEach(() => {
  delete process.env.CS_INTERNAL_GROUP_JID;
  zerar(banco, {
    clients: [{ id: "c1", name: "Cliente Um", nome_fantasia: null, assigned_social: "Social A" }],
    team_members: [
      { name: "Gestor A", role: "admin", is_active: true, deleted_at: null },
      { name: "Social A", role: "social", is_active: true, deleted_at: null },
    ],
  });
});

describe("texto do aviso", () => {
  it("diz o dia e a hora de São Paulo e onde", () => {
    const t = textoDoAviso("falhou", { cliente: "Cliente Um", destino: "instagram", publicarEm: "2026-12-23T21:00:00.000Z", detalhe: "Imagem recusada." });
    expect(t.title).toBe("Post não saiu: Cliente Um");
    expect(t.body).toContain("de 23/12 às 18:00 no Instagram");
    expect(t.body).toContain("Imagem recusada.");
    expect(t.grave).toBe(true);
  });

  it("atraso só vai pro sininho, sem WhatsApp", () => {
    expect(textoDoAviso("atrasado", { cliente: "X" }).whatsapp).toBe(false);
    expect(textoDoAviso("pausa_token", { cliente: "X" }).grave).toBe(true);
  });
});

describe("avisar", () => {
  it("grave: social do cliente e gestão no sininho", async () => {
    expect(await avisar("falhou", "p1:falhou", { clientId: "c1", cardId: "k1", destino: "facebook" })).toBe(true);
    const para = (banco.t.notifications ?? []).map((n) => n.target_user).sort();
    expect(para).toEqual(["Gestor A", "Social A"]);
    expect(banco.t.notifications?.[0]?.title).toBe("Post não saiu: Cliente Um");
  });

  it("não grave: só o social", async () => {
    await avisar("reconfirmar", "p1:reconfirmar:h1", { clientId: "c1" });
    expect((banco.t.notifications ?? []).map((n) => n.target_user)).toEqual(["Social A"]);
  });

  it("cliente sem social: a gestão fica sabendo", async () => {
    banco.t.clients![0]!.assigned_social = null;
    await avisar("segurado", "p1:segurado", { clientId: "c1" });
    expect((banco.t.notifications ?? []).map((n) => n.target_user)).toEqual(["Gestor A"]);
  });

  it("a mesma chave não avisa duas vezes", async () => {
    expect(await avisar("falhou", "p1:falhou", { clientId: "c1" })).toBe(true);
    expect(await avisar("falhou", "p1:falhou", { clientId: "c1" })).toBe(false);
    expect(banco.t.notifications).toHaveLength(2);
  });

  it("registro fora do ar: não avisa (melhor um a menos do que em laço) e não derruba", async () => {
    banco.falha.add("insert:ops_log");
    expect(await avisar("falhou", "p1:falhou", { clientId: "c1" })).toBe(false);
    expect(banco.t.notifications ?? []).toHaveLength(0);
  });

  it("sininho fora do ar não derruba quem avisou", async () => {
    banco.falha.add("insert:notifications");
    await expect(avisar("falhou", "p1:falhou", { clientId: "c1" })).resolves.toBe(true);
  });
});
