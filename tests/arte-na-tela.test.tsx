// Onda 4 na tela: aprovar e recusar só depois do sim do servidor; desfazer volta só o que foi enviado; sem arte pergunta;
// pegar e devolver têm "Desfazer"; entrega aplica o card como ficou no banco.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { ContentCard, DesignRequest } from "@/lib/types";

const m = vi.hoisted(() => ({ chamar: vi.fn(), toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }), papel: "social" }));
vi.mock("@/lib/api/chamar", () => ({ chamar: m.chamar }));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/lib/obs/trilha", () => ({ trilha: () => {} }));
vi.mock("@/lib/supabase/client", () => ({ supabase: {}, REALTIME_ENABLED: false }));
vi.mock("@/lib/supabase/authed-fetch", () => ({ authedFetch: async () => new Response("{}") }));
vi.mock("@/lib/context/RoleContext", () => ({ useRole: () => ({ role: m.papel, currentUser: "Zoé" }) }));
vi.mock("@/stores/useNotificationsStore", () => ({ useNotificationsStore: { getState: () => ({ push: vi.fn() }) } }));
const { useContentStore } = await import("@/stores/useContentStore");
const { useProducao } = await import("@/components/conteudo/useProducao");
const { aplicarEntregaNoStore } = await import("@/components/conteudo/entrega");

const V1 = "2026-11-20T10:00:00Z";
const card = { id: "c", title: "Post", clientId: "k", clientName: "Padaria", status: "approval", designerDeliveredAt: V1, socialConfirmedAt: "x", clientApprovedAt: "y", caption: "L1", dueDate: "2026-12-01", designRequestId: "p" } as unknown as ContentCard;
const st = () => useContentStore.getState();
const naTela = () => st().contentCards[0];
const ok = (data: object) => ({ ok: true, data, erro: null, status: 200 });
const nao = (status: number, erro: string, recusa?: object) => ({ ok: false, data: null, erro, status, ...(recusa ? { recusa } : {}) });

beforeEach(() => {
  m.papel = "social"; m.chamar.mockReset(); for (const f of [m.toast, m.toast.success, m.toast.error, m.toast.warning]) f.mockReset();
  useContentStore.setState({ contentCards: [{ ...card }], designRequests: [{ id: "p", contentCardId: "c", clientId: "k", status: "queued", title: "Arte" } as unknown as DesignRequest], contentApprovals: [] });
});

describe("aprovar", () => {
  it("só muda a tela com o card que o servidor devolveu, e manda o que a pessoa via", async () => {
    let solta!: (v: unknown) => void;
    m.chamar.mockReturnValueOnce(new Promise((r) => { solta = r; }));
    const p = st().approveContent("c", "Sol");
    expect(naTela().status).toBe("approval");
    expect(m.chamar.mock.calls[0][1]).toMatchObject({ statusVisto: "approval", entregaVista: V1, contentApproval: { status: "approved" } });
    expect(m.chamar.mock.calls[0][1]).not.toHaveProperty("status");
    solta(ok({ card: { ...card, status: "client_approval" } }));
    expect(await p).toBe(true);
    expect(naTela().status).toBe("client_approval");
    expect(m.toast.success.mock.calls[0][0]).toMatch(/com o cliente/);
  });
  it("falhou: a tela não mexe no que chegou no meio", async () => {
    m.chamar.mockImplementationOnce(async () => { useContentStore.setState((s) => ({ contentCards: s.contentCards.map((c) => ({ ...c, caption: "legenda nova" })) })); return nao(500, "fora do ar"); });
    expect(await st().approveContent("c", "Sol")).toBe(false);
    expect(naTela()).toMatchObject({ status: "approval", caption: "legenda nova" });
    expect(st().contentApprovals).toEqual([]);
  });
  it("sem arte: devolve 'sem_arte' para a tela perguntar o motivo", async () => {
    m.chamar.mockResolvedValueOnce(nao(409, "sem arte", { precisa: "sem_arte" }));
    expect(await st().approveContent("c", "Sol")).toBe("sem_arte");
    expect(m.toast.error).not.toHaveBeenCalled();
  });
});

describe("recusar que falha", () => {
  it("não desfaz o comentário e a legenda que chegaram no meio", async () => {
    m.chamar.mockImplementationOnce(async () => { useContentStore.setState((s) => ({ contentCards: s.contentCards.map((c) => ({ ...c, caption: "legenda nova" })) })); return nao(500, "fora do ar"); });
    expect(await st().rejectContent("c", "Sol", "trocar a foto")).toBe(false);
    expect(naTela()).toMatchObject({ status: "approval", caption: "legenda nova" });
  });
});

describe("mover que falha", () => {
  it("desfaz só os campos enviados", async () => {
    m.chamar.mockImplementationOnce(async () => { useContentStore.setState((s) => ({ contentCards: s.contentCards.map((c) => ({ ...c, caption: "legenda nova" })) })); return nao(500, "fora do ar"); });
    await expect(st().updateContentCard("c", { status: "client_approval" })).rejects.toThrow();
    expect(naTela()).toMatchObject({ status: "approval", caption: "legenda nova" });
  });
});

describe("quadro", () => {
  const usar = () => renderHook(() => useProducao()).result.current;
  it("Agendado sem arte abre a pergunta; com o motivo, manda o motivo", async () => {
    const semArte = { ...card, designerDeliveredAt: undefined, designRequestId: undefined, status: "ideas" } as ContentCard;
    useContentStore.setState({ contentCards: [semArte], designRequests: [] });
    const h0 = usar();
    expect(await h0.mover(semArte, "agendado")).toMatchObject({ tipo: "sem_arte", destino: "agendado" });
    expect(m.chamar).not.toHaveBeenCalled();
    m.chamar.mockResolvedValueOnce(ok({ card: { ...semArte, status: "scheduled" } }));
    const h = usar();
    await act(async () => { await h.moverSemArte(semArte, "agendado", "Post só de texto"); });
    expect(m.chamar.mock.calls[0][1]).toMatchObject({ status: "scheduled", semArteMotivo: "Post só de texto" });
  });
  const comDesigner = { ...card, status: "in_production", designerDeliveredAt: undefined } as ContentCard;
  it("pegar: o Desfazer do aviso solta (e tira o dono que este clique gravou)", async () => {
    m.papel = "designer"; useContentStore.setState({ contentCards: [comDesigner] });
    m.chamar.mockResolvedValue(ok({ card: comDesigner, comecou: true, assumiu: true }));
    const h = usar();
    await act(async () => { await h.acao(comDesigner, { tipo: "iniciar" }); });
    const acao = m.toast.success.mock.calls[0][1].action as { label: string; onClick: () => void };
    expect(acao.label).toBe("Desfazer");
    await act(async () => { acao.onClick(); await new Promise((r) => setTimeout(r, 5)); });
    expect(m.chamar.mock.calls[1][1]).toEqual({ cardId: "c", acao: { tipo: "soltar" }, desassumir: true });
  });
  it("devolver: o Desfazer desbloqueia; pegar que não mudou nada não oferece Desfazer", async () => {
    m.papel = "designer"; useContentStore.setState({ contentCards: [comDesigner] });
    m.chamar.mockResolvedValue(ok({ card: { ...comDesigner, status: "blocked" } }));
    const h = usar();
    await act(async () => { await h.acao(comDesigner, { tipo: "bloquear", motivo: "x" }); });
    await act(async () => { m.toast.success.mock.calls[0][1].action.onClick(); await new Promise((r) => setTimeout(r, 5)); });
    expect(m.chamar.mock.calls[1][1]).toMatchObject({ acao: { tipo: "desbloquear" } });
    m.toast.success.mockReset(); m.chamar.mockResolvedValue(ok({ card: comDesigner, comecou: false }));
    await act(async () => { await h.acao(comDesigner, { tipo: "iniciar" }); });
    expect(m.toast.success.mock.calls[0]?.[1]).toBeUndefined();
  });
});

describe("depois da entrega", () => {
  const estado = { delivery: { id: "d2", version: 2, urls: ["u2"] }, card: { id: "c", status: "approval", designer_delivered_at: V1, designer_delivered_by: "Velho", image_url: "u2", alteracao_pendente_em: null }, demanda: null };
  it("vale o card do banco: conferência e aprovação que caíram somem da tela (D6)", () => {
    const banco = { ...card, status: "approval", designerDeliveredAt: "2026-11-25T10:00:00Z", designerDeliveredBy: "Zoé", socialConfirmedAt: undefined, clientApprovedAt: undefined } as ContentCard;
    aplicarEntregaNoStore({ id: "c" }, { ...estado, cardCompleto: banco });
    expect(naTela()).toMatchObject({ designerDeliveredBy: "Zoé", designerDeliveredAt: "2026-11-25T10:00:00Z", entregaAtualId: "d2", imageUrl: "u2" });
    expect(naTela().socialConfirmedAt).toBeUndefined();
    expect(naTela().clientApprovedAt).toBeUndefined();
  });
  it("a arte entregue passa a ser a da versão nova, sem esperar a próxima busca", () => {
    useContentStore.setState({ contentCards: [{ ...card, entregaAtualId: "d1", cardAttachments: [{ id: "a1", url: "u1", tipo: "entrega", delivery_id: "d1" }, { id: "a2", url: "u2", tipo: "entrega", delivery_id: null }] as never }] });
    aplicarEntregaNoStore({ id: "c" }, { ...estado, cardCompleto: card });
    expect(naTela().cardAttachments!.map((a) => a.delivery_id)).toEqual(["d1", "d2"]);
  });
});
