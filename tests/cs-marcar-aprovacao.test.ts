// @vitest-environment node
// Revisão da Onda 4: o "aprovado" do WhatsApp em card "Com o cliente" sem entrega gravava a entrega, não a aprovação,
// e ninguém era avisado. Só há dois desfechos: marcou, ou a frase de por que não marcou.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Banco } from "./apoio/banco";
import { zerar } from "./apoio/banco";

const { banco } = vi.hoisted(() => ({ banco: {} as Banco }));
vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(banco) }));

import { marcarAprovacaoDoCliente, voltouDoCliente } from "@/lib/cs/marcar-aprovacao";

const ENTREGA = "2026-11-24T10:00:00Z";
const linha = () => banco.t.content_cards[0];
const semEntrega = { id: "c", title: "Post", status: "client_approval", designerDeliveredAt: null };
const entregue = { ...semEntrega, designerDeliveredAt: ENTREGA };
beforeEach(() => zerar(banco, {
  content_cards: [{ id: "c", title: "Post", client_id: "k", client_name: "Padaria", status: "client_approval", archived_at: null, designer_delivered_at: null, client_approved_at: null, column_entered_at: {} }],
  design_requests: [], ops_log: [],
}));

describe("marcarAprovacaoDoCliente", () => {
  it("Com o cliente sem entrega: grava a entrega E a aprovação, e agenda", async () => {
    expect(await marcarAprovacaoDoCliente(semEntrega, { inferirEntrega: true, designer: "Zoé" })).toEqual({ ok: true });
    expect(linha()).toMatchObject({ status: "scheduled", designer_delivered_by: "Zoé" });
    expect(linha().designer_delivered_at).toBeTruthy();
    expect(linha().client_approved_at).toBeTruthy();
  });
  it("com o designer, sem entrega: idem, e fecha o pedido", async () => {
    Object.assign(linha(), { status: "in_production", design_request_id: "p" });
    banco.t.design_requests = [{ id: "p", status: "in_progress", content_card_id: "c" }];
    expect(await marcarAprovacaoDoCliente({ ...semEntrega, status: "in_production" }, { inferirEntrega: true, designer: "Zoé" })).toEqual({ ok: true });
    expect(linha().status).toBe("scheduled");
    expect(banco.t.design_requests[0].status).toBe("done");
  });
  it("já entregue: aprova sem mexer na entrega", async () => {
    linha().designer_delivered_at = ENTREGA;
    expect(await marcarAprovacaoDoCliente(entregue, { inferirEntrega: false, designer: null })).toEqual({ ok: true });
    expect(linha()).toMatchObject({ status: "scheduled", designer_delivered_at: ENTREGA });
  });
  it("a entrega inferida falha: diz, e não aprova", async () => {
    banco.falha.add("update:content_cards");
    const r = await marcarAprovacaoDoCliente(semEntrega, { inferirEntrega: true, designer: null });
    expect(r).toMatchObject({ ok: false, erro: expect.stringMatching(/não consegui registrar a entrega/) });
    expect(linha().client_approved_at).toBeNull();
  });
  it("a aprovação falha depois da entrega: diz que a entrega ficou", async () => {
    let n = 0;
    const antes = banco.escritas.push.bind(banco.escritas);
    banco.escritas.push = (...e: string[]) => { if (e[0] === "update:content_cards" && ++n === 2) banco.falha.add("update:content_cards"); return antes(...e); };
    const r = await marcarAprovacaoDoCliente(semEntrega, { inferirEntrega: true, designer: null });
    expect(r).toMatchObject({ ok: false, erro: expect.stringMatching(/A entrega ficou registrada/) });
  });
  it("o card já saiu dali (semEfeito): diz onde está, não dá por aprovado", async () => {
    Object.assign(linha(), { status: "approval", designer_delivered_at: ENTREGA });
    const r = await marcarAprovacaoDoCliente(entregue, { inferirEntrega: false, designer: null });
    expect(r).toMatchObject({ ok: false, erro: expect.stringMatching(/já estava em Revis/) });
    expect(linha().client_approved_at).toBeNull();
  });
  it("a arte foi trocada no meio: não aprova a que o cliente não viu", async () => {
    linha().designer_delivered_at = "2026-11-25T10:00:00Z";
    expect(await marcarAprovacaoDoCliente(entregue, { inferirEntrega: false, designer: null })).toMatchObject({ ok: false });
    expect(linha().status).toBe("client_approval");
  });
});

it("voltouDoCliente: só da Revisão, e só até 21 dias", () => {
  const agora = new Date("2026-11-25T10:00:00Z");
  expect(voltouDoCliente("approval", { client_approval: "2026-11-20T10:00:00Z" }, agora)).toBe(true);
  expect(voltouDoCliente("approval", { client_approval: "2026-10-01T10:00:00Z" }, agora)).toBe(false);
  expect(voltouDoCliente("in_production", { client_approval: "2026-11-20T10:00:00Z" }, agora)).toBe(false);
  expect(voltouDoCliente("approval", null, agora)).toBe(false);
});
