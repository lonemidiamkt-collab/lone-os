// @vitest-environment node
// Onda 4 (4.4–4.8, 4.11, 4.12): a etapa muda por uma função, com carimbo completo, trava e papel. Pela rota de verdade.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Banco } from "./apoio/banco";
import { zerar } from "./apoio/banco";

const s = vi.hoisted(() => ({ banco: {} as Banco, papel: "social" as string, email: "sol@exemplo.com" }));
const { banco } = s;
vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(s.banco) }));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ id: "u", email: s.email, papel: s.papel }) }));
vi.mock("@/lib/design/atribuir-server", () => ({ designerDaDemanda: async () => null }));
vi.mock("@/lib/cs/briefing-design-card", () => ({ briefingDesignDoCard: async () => null }));

const { POST } = await import("@/app/api/content-cards/update/route");
const design = (await import("@/app/api/conteudo/design/route")).POST;
const { trocarEtapa, executarTransicao } = await import("@/lib/conteudo/producao-server");
const { noArPeloInstagram } = await import("@/lib/conteudo/dados");
const { comOClienteDesde } = await import("@/lib/conteudo/cobrar-cliente");

type Corpo = { error?: string; precisa?: string; card?: Record<string, unknown>; comecou?: boolean; assumiu?: boolean };
const ir = async (corpo: object, rota: (r: NextRequest) => Promise<Response> = POST) => {
  const r = await rota(new NextRequest("http://x/api", { method: "POST", body: JSON.stringify(corpo) }));
  return { http: r.status, ...(await r.json()) as Corpo };
};
const V1 = "2026-11-20T10:00:00+00:00", V2 = "2026-11-25T11:00:00+00:00";
const card = () => banco.t.content_cards[0];
const por = (p: object) => Object.assign(card(), p);
const entregue = { status: "approval", designer_delivered_at: V1, designer_delivered_by: "Zoé", design_request_id: "p" };

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-25T13:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => {
  s.papel = "social"; s.email = "sol@exemplo.com";
  zerar(banco, {
    team_members: [{ email: "sol@exemplo.com", name: "Sol" }, { email: "zoe@exemplo.com", name: "Zoé" }],
    clients: [{ id: "k", assigned_designer: "Zoé" }],
    content_cards: [{ id: "c", title: "Post", client_id: "k", client_name: "Padaria", status: "ideas", due_date: "2026-12-01", archived_at: null, design_request_id: null, designer_delivered_at: null, alteracao_pendente_em: null, social_confirmed_at: null, client_approved_at: null, scheduled_at: null, publish_verified_at: null, publish_verified_by: null, column_entered_at: { ideas: "2026-11-01T00:00:00Z", client_approval: "2026-11-10T00:00:00Z" }, updated_at: "t0" }],
    design_requests: [{ id: "p", content_card_id: "c", client_id: "k", status: "done", assigned_designer: "Zoé", created_at: "2026-11-19" }],
  });
});

describe("4.4: aprovar a arte", () => {
  it("na revisão vai para 'Com o cliente', com conferência e relógio — não para Agendado", async () => {
    por(entregue);
    const r = await ir({ id: "c", contentApproval: { status: "approved" }, statusVisto: "approval", entregaVista: V1 });
    expect(r.http).toBe(200);
    expect(card()).toMatchObject({ status: "client_approval", social_confirmed_by: "Sol", client_approved_at: null, scheduled_at: null });
    expect(card().social_confirmed_at).toBeTruthy();
    expect(r.card).toMatchObject({ status: "client_approval" });
    expect(banco.t.content_approvals).toEqual([expect.objectContaining({ card_id: "c", status: "approved", reviewed_by: "Sol" })]);
  });
  it("com o cliente é o aceite dele: Agendado, com os dois carimbos", async () => {
    por({ ...entregue, status: "client_approval" });
    expect((await ir({ id: "c", contentApproval: { status: "approved" }, statusVisto: "client_approval" })).http).toBe(200);
    expect(card().status).toBe("scheduled");
    expect(card().client_approved_at).toBeTruthy();
    expect(card().scheduled_at).toBeTruthy();
  });
  it("clique repetido não anda duas casas", async () => {
    por(entregue);
    const corpo = { id: "c", contentApproval: { status: "approved" }, statusVisto: "approval", entregaVista: V1 };
    await ir(corpo);
    expect((await ir(corpo)).http).toBe(200);
    expect(card().status).toBe("client_approval");
    expect(banco.t.content_approvals).toHaveLength(1);
  });
  it("chegou arte nova depois que a pessoa abriu: 409 e nada muda", async () => {
    por({ ...entregue, designer_delivered_at: V2 });
    expect(await ir({ id: "c", contentApproval: { status: "approved" }, statusVisto: "approval", entregaVista: V1 })).toMatchObject({ http: 409, error: expect.stringMatching(/arte nova/) });
    expect(card().status).toBe("approval");
  });
  it("a hora e o nome do carimbo são do servidor, não do corpo", async () => {
    por(entregue);
    await ir({ id: "c", status: "client_approval", statusVisto: "approval", socialConfirmedBy: "Outra pessoa", socialConfirmedAt: "2020-01-01T00:00:00Z" });
    expect(card().social_confirmed_by).toBe("Sol");
    expect(String(card().social_confirmed_at)).not.toMatch(/^2020/);
  });
});

describe("4.5: o relógio da segunda rodada", () => {
  it("volta a 'Com o cliente': dias na etapa = 0, não 15", async () => {
    por(entregue);
    await trocarEtapa("c", "client_approval", { quem: "Sol", visto: { status: "approval", entrega: V1 } });
    const desde = comOClienteDesde({ ...card(), columnEnteredAt: card().column_entered_at, statusChangedAt: card().status_changed_at } as never)!;
    expect(Math.floor((Date.now() - new Date(desde).getTime()) / 86_400_000)).toBe(0);
  });
});

describe("4.6: quem chegou depois", () => {
  it("dois movem o mesmo card: o segundo recebe 409 e nada é sobrescrito", async () => {
    por(entregue);
    expect((await ir({ id: "c", status: "client_approval", statusVisto: "approval" })).http).toBe(200);
    expect(await ir({ id: "c", status: "scheduled", statusVisto: "approval" })).toMatchObject({ http: 409, error: expect.stringMatching(/já está em/) });
    expect(card().status).toBe("client_approval");
  });
  it("mexeram entre a leitura e a gravação: 409", async () => {
    por(entregue);
    banco.noMeio = { tabela: "content_cards", f: () => por({ status: "in_production" }) };
    expect((await ir({ id: "c", status: "client_approval", statusVisto: "approval" })).http).toBe(409);
    expect(card().status).toBe("in_production");
  });
  it("entrou arte nova entre a leitura e a gravação: 409", async () => {
    por(entregue);
    banco.noMeio = { tabela: "content_cards", f: () => por({ designer_delivered_at: V2 }) };
    expect((await ir({ id: "c", status: "client_approval", statusVisto: "approval" })).http).toBe(409);
    expect(card().status).toBe("approval");
  });
  it("conferir: arte trocada é 409; conferida por outra pessoa não troca o nome", async () => {
    por({ ...entregue, designer_delivered_at: V2 });
    expect((await ir({ id: "c", socialConfirmedAt: "x", entregaVista: V1 })).http).toBe(409);
    expect(card().social_confirmed_at).toBeNull();
    expect((await ir({ id: "c", socialConfirmedAt: "x", entregaVista: V2 })).http).toBe(200);
    expect(card().social_confirmed_by).toBe("Sol");
    por({ social_confirmed_by: "Ana" });
    expect((await ir({ id: "c", socialConfirmedAt: "x", entregaVista: V2 })).http).toBe(200);
    expect(card().social_confirmed_by).toBe("Ana");
  });
  it("banco fora do ar: 500 dizendo que nada mudou", async () => {
    por(entregue);
    banco.falha.add("update:content_cards");
    expect(await ir({ id: "c", status: "client_approval", statusVisto: "approval" })).toMatchObject({ http: 500, error: expect.stringMatching(/Nada mudou/) });
  });
});

describe("4.7: sem arte", () => {
  const semPedido = () => { banco.t.design_requests = []; };
  it.each(["scheduled", "published"])("para %s pede o motivo; com motivo vai e fica no card", async (para) => {
    semPedido();
    expect(await ir({ id: "c", status: para, statusVisto: "ideas" })).toMatchObject({ http: 409, precisa: "sem_arte" });
    expect(card().status).toBe("ideas");
    expect((await ir({ id: "c", status: para, statusVisto: "ideas", semArteMotivo: "Post só de texto" })).http).toBe(200);
    expect(card().status).toBe(para);
    expect(banco.t.card_comments).toEqual([expect.objectContaining({ author: "Sol", text: expect.stringMatching(/sem arte: Post só de texto/) })]);
  });
  it("com arte entregue não pergunta", async () => {
    por({ ...entregue, status: "client_approval" });
    expect((await ir({ id: "c", status: "scheduled", statusVisto: "client_approval" })).http).toBe(200);
  });
  it("aprovar sem arte também pede", async () => {
    semPedido();
    por({ status: "client_approval" });
    expect(await ir({ id: "c", contentApproval: { status: "approved" }, statusVisto: "client_approval" })).toMatchObject({ http: 409, precisa: "sem_arte" });
  });
});

describe("4.8: o robô não fecha de novo o card reaberto", () => {
  const POST_EM = "2026-11-24T15:00:00+00:00";
  beforeEach(() => {
    por({ ...entregue, status: "published", format: "Post", platform: "instagram", due_date: "2026-11-24", publish_verified_at: POST_EM, publish_verified_by: "Instagram (automático)" });
    banco.t.client_ig_posts = [{ media_id: "m1", client_id: "k", posted_at: POST_EM, tipo: "IMAGE", permalink: "https://ig/p/1" }];
  });
  const robo = () => noArPeloInstagram({ ensaio: false, dias: 30 });
  it("reabrir guarda o par; o mesmo post não fecha este card, e outro post fecha", async () => {
    expect((await ir({ id: "c", status: "client_approval", statusVisto: "published" })).http).toBe(200);
    expect(banco.t.ops_log).toEqual([expect.objectContaining({ action: "no_ar:post_recusado", card_id: "c", before: { posted_at: POST_EM } })]);
    expect(card()).toMatchObject({ status: "client_approval", publish_verified_at: null });
    expect(await robo()).toMatchObject({ aFechar: 0, fechados: 0 });
    expect(card().status).toBe("client_approval");
    banco.t.client_ig_posts.push({ media_id: "m2", client_id: "k", posted_at: "2026-11-24T20:00:00+00:00", tipo: "IMAGE", permalink: "https://ig/p/2" });
    expect(await robo()).toMatchObject({ fechados: 1 });
    expect(card()).toMatchObject({ status: "published", publish_verified_at: "2026-11-24T20:00:00+00:00" });
  });
  it("sem recusa, o robô fecha normalmente", async () => {
    por({ status: "scheduled", publish_verified_at: null, publish_verified_by: null });
    expect(await robo()).toMatchObject({ fechados: 1 });
  });
  it("se não deu para guardar o par, o card não sai de No ar", async () => {
    banco.falha.add("insert:ops_log");
    expect((await ir({ id: "c", status: "client_approval", statusVisto: "published" })).http).toBe(500);
    expect(card().status).toBe("published");
  });
  it("sem conseguir ler as recusas, o robô não fecha nada", async () => {
    por({ status: "scheduled", publish_verified_at: null });
    banco.falha.add("ops_log");
    expect((await robo()).erro).toMatch(/recusas/);
  });
});

describe("4.11: desfazer pegar e devolver", () => {
  beforeEach(() => {
    s.papel = "designer"; s.email = "zoe@exemplo.com";
    por({ status: "in_production", design_request_id: "p" });
    Object.assign(banco.t.design_requests[0], { status: "queued", assigned_designer: null });
  });
  const pedido = () => banco.t.design_requests[0];
  it("pegar grava a pessoa; o desfazer devolve à fila e solta", async () => {
    expect(await ir({ cardId: "c", acao: { tipo: "iniciar" } }, design)).toMatchObject({ http: 200, comecou: true, assumiu: true });
    expect(pedido()).toMatchObject({ status: "in_progress", assigned_designer: "Zoé" });
    expect((await ir({ cardId: "c", acao: { tipo: "soltar" }, desassumir: true }, design)).http).toBe(200);
    expect(pedido()).toMatchObject({ status: "queued", assigned_designer: null });
  });
  it("quem já era dono continua dono", async () => {
    pedido().assigned_designer = "Zoé";
    expect(await ir({ cardId: "c", acao: { tipo: "iniciar" } }, design)).toMatchObject({ comecou: true, assumiu: false });
    await ir({ cardId: "c", acao: { tipo: "soltar" } }, design);
    expect(pedido()).toMatchObject({ status: "queued", assigned_designer: "Zoé" });
  });
  it("já entregue não volta para a fila; social não solta", async () => {
    pedido().status = "done"; pedido().assigned_designer = "Zoé";
    expect((await ir({ cardId: "c", acao: { tipo: "soltar" } }, design)).http).toBe(409);
    s.papel = "social"; s.email = "sol@exemplo.com";
    expect((await ir({ cardId: "c", acao: { tipo: "soltar" } }, design)).http).toBe(403);
  });
  it("devolver e desfazer: volta para o designer, sem a marca de devolvido", async () => {
    pedido().assigned_designer = "Zoé";
    expect((await ir({ cardId: "c", acao: { tipo: "bloquear", motivo: "falta texto" } }, design)).http).toBe(200);
    expect(card()).toMatchObject({ status: "blocked", blocked_reason: "falta texto" });
    expect((await ir({ cardId: "c", acao: { tipo: "desbloquear" } }, design)).http).toBe(200);
    expect(card()).toMatchObject({ status: "in_production", blocked_reason: null, blocked_by: null });
  });
});

describe("4.12: papel", () => {
  it("Comercial não mexe no card", async () => {
    s.papel = "comercial";
    expect((await ir({ id: "c", caption: "x" })).http).toBe(403);
    expect(banco.escritas).toEqual([]);
  });
  it("designer escreve legenda, mas não confere, não aprova, não agenda e não grava entrega", async () => {
    s.papel = "designer"; s.email = "zoe@exemplo.com"; por(entregue);
    expect((await ir({ id: "c", caption: "x" })).http).toBe(200);
    for (const corpo of [{ contentApproval: { status: "approved" } }, { socialConfirmedAt: "x" }, { clientApprovedAt: "x" }, { scheduledAt: "x" }, { publishVerifiedAt: "x" }, { designerDeliveredAt: "x" }]) {
      expect((await ir({ id: "c", ...corpo })).http, JSON.stringify(corpo)).toBe(403);
    }
    expect((await ir({ id: "c", status: "client_approval", statusVisto: "approval" })).http).toBe(409);
    expect(card()).toMatchObject({ status: "approval", social_confirmed_at: null, client_approved_at: null });
  });
  it("tráfego escreve e arrasta até a Revisão, mas não confere, não aprova e não manda ao cliente", async () => {
    s.papel = "traffic"; por(entregue);
    expect((await ir({ id: "c", caption: "x" })).http).toBe(200);
    for (const corpo of [{ contentApproval: { status: "approved" } }, { contentApproval: { status: "rejected", reason: "x" } }, { socialConfirmedAt: "x" }, { clientApprovedAt: "x" }, { scheduledAt: "x" }]) {
      expect((await ir({ id: "c", ...corpo })).http, JSON.stringify(corpo)).toBe(403);
    }
    for (const status of ["client_approval", "scheduled", "published"]) expect(await ir({ id: "c", status, statusVisto: "approval" })).toMatchObject({ http: 409, error: expect.stringMatching(/é o social/) });
    expect(card()).toMatchObject({ status: "approval", social_confirmed_at: null, client_approved_at: null });
    por({ status: "ideas", designer_delivered_at: null, design_request_id: null }); banco.t.design_requests = [];
    expect((await ir({ id: "c", status: "in_production", statusVisto: "ideas" })).http).toBe(200);
  });
  it("devolver pela rota do card: só o designer da arte", async () => {
    s.papel = "designer"; s.email = "zoe@exemplo.com";
    por({ status: "in_production", design_request_id: "p" });
    Object.assign(banco.t.design_requests[0], { status: "queued", assigned_designer: "Ana" });
    banco.t.clients[0].assigned_designer = "Ana";
    expect((await ir({ id: "c", status: "blocked", blockedReason: "x" })).http).toBe(403);
    expect(card().status).toBe("in_production");
    banco.t.design_requests[0].assigned_designer = "Zoé";
    expect((await ir({ id: "c", status: "blocked", blockedReason: "x" })).http).toBe(200);
    expect(card()).toMatchObject({ status: "blocked", blocked_by: "Zoé" });
  });
  it("etapa que não existe: 400", async () => {
    expect((await ir({ id: "c", status: "qualquer" })).http).toBe(400);
  });
});

describe("4.1 (D6): arte nova derruba o que era da anterior", () => {
  const nova = (p: object = {}) => { por({ ...entregue, status: "scheduled", designer_delivered_at: V2, social_confirmed_at: "2026-11-21T10:00:00Z", social_confirmed_by: "Sol", client_approved_at: "2026-11-22T10:00:00Z", scheduled_at: "2026-11-22T11:00:00Z", column_entered_at: { scheduled: "2026-11-22T11:00:00Z" }, ...p }); return executarTransicao("c", { tipo: "entregue", quem: "Zoé", arteNova: true }, { quem: "Zoé" }); };
  it("agendado e aprovado: volta à Revisão, sem conferência, aceite nem agendamento", async () => {
    expect((await nova()).ok).toBe(true);
    expect(card()).toMatchObject({ status: "approval", social_confirmed_at: null, social_confirmed_by: null, client_approved_at: null, scheduled_at: null, designer_delivered_at: V2 });
  });
  it("repetir a chamada não derruba a conferência feita depois", async () => {
    await nova();
    por({ status: "client_approval", social_confirmed_at: "2026-11-25T12:00:00Z", column_entered_at: { client_approval: "2026-11-25T12:00:00Z" } });
    expect(await executarTransicao("c", { tipo: "entregue", quem: "Zoé", arteNova: true }, { quem: "Zoé" })).toMatchObject({ ok: true, semEfeito: true });
    expect(card()).toMatchObject({ status: "client_approval", social_confirmed_at: "2026-11-25T12:00:00Z" });
  });
  it("conferiram a arte nova no meio: essa conferência fica", async () => {
    banco.noMeio = { tabela: "content_cards", f: () => por({ social_confirmed_at: "2026-11-25T12:00:00Z" }) };
    expect((await nova({ status: "approval", client_approved_at: null })).ok).toBe(true);
    expect(card().social_confirmed_at).toBe("2026-11-25T12:00:00Z");
  });
  it("já no ar: não volta", async () => {
    await nova({ status: "published" });
    expect(card().status).toBe("published");
  });
});
