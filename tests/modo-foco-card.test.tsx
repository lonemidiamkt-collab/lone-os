// Modo foco segue o CARD, não a posição (Onda 2, 2.2): a fila recarrega e a arte colada não troca de card nem some.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ContentCard, DesignRequest } from "@/lib/types";
import { depoisDeEntregar, destinoNaFila, oQueMudouNaFila } from "@/lib/conteudo/fila-do-foco";

const m = vi.hoisted(() => ({ ops: 0, chamar: vi.fn(), entregar: vi.fn(), converter: vi.fn(), toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
vi.mock("@/lib/api/chamar", () => ({ chamar: m.chamar }));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/lib/obs/trilha", () => ({ trilha: () => {} }));
vi.mock("@/lib/upload/converter-heic", () => ({ heicParaJpeg: m.converter }));
vi.mock("@/lib/supabase/client", () => ({ supabase: {}, REALTIME_ENABLED: false }));
vi.mock("@/lib/ops/entregar-arte", () => ({ entregarArte: m.entregar, novoOperationId: () => `op-${++m.ops}` }));
vi.mock("@/components/shared/SignedImage", () => ({ default: () => null }));
vi.mock("@/components/conteudo/KitDaMarca", () => ({ default: () => null }));
vi.mock("@/components/conteudo/CompararVersoes", () => ({ default: () => null }));
vi.mock("@/components/conteudo/entrega", () => ({ aplicarEntregaNoStore: (c: ContentCard) => tirar(c.id), depoisDaEntrega: () => {}, dizerQueda: () => {} }));
vi.mock("@/components/conteudo/useProducao", () => ({ useProducao: () => ({ acao: vi.fn() }) }));
vi.mock("@/stores/useNotificationsStore", () => ({ useNotificationsStore: (s: (x: unknown) => unknown) => s({ push: vi.fn() }) }));
vi.mock("@/stores/useClientsStore", () => ({ useClientsStore: (s: (x: unknown) => unknown) => s({ clients: CLIENTES }) }));
const CLIENTES = vi.hoisted(() => [{ id: "k", assignedDesigner: "Zoé" }]);
const { useContentStore } = await import("@/stores/useContentStore");
const { default: ModoFoco } = await import("@/components/design/ModoFoco");

const card = (id: string, title: string, dueDate: string) => ({ id, title, dueDate, clientId: "k", clientName: "Padaria", status: "in_production", priority: "medium", format: "Post", designRequestId: `p-${id}` }) as unknown as ContentCard;
const pedido = (id: string) => ({ id: `p-${id}`, contentCardId: id, clientId: "k", status: "queued", title: id, assignedDesigner: "Zoé" }) as unknown as DesignRequest;
const por = (...cs: ContentCard[]) => useContentStore.setState({ contentCards: cs, designRequests: cs.map((c) => pedido(c.id)) });
const tirar = (id: string) => useContentStore.setState((s) => ({ contentCards: s.contentCards.map((c) => c.id === id ? { ...c, status: "approval", designerDeliveredAt: "2026-11-25T10:00:00Z" } as ContentCard : c), designRequests: s.designRequests.map((d) => d.contentCardId === id ? { ...d, status: "done" } as DesignRequest : d) }));
const A = card("a", "Card A", "2026-12-10"), B = card("b", "Card B", "2026-12-11"), ANTES = card("z", "Card Antes", "2026-12-01");
const png = (n: string) => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0, 0])], n, { type: "image/png" });
const colar = async (f: File) => {
  const e = new Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  e.clipboardData = { items: [{ kind: "file", type: f.type, getAsFile: () => f }], files: [f] };
  await act(async () => { window.dispatchEvent(e); await new Promise((r) => setTimeout(r, 20)); });
};
const titulo = () => screen.getByRole("heading", { level: 2 }).textContent;
const artes = () => screen.queryAllByAltText(/^Arte \d/).length;
const abrir = async () => { const fechar = vi.fn(); render(<ModoFoco pessoa="Zoé" onClose={fechar} />); await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); return fechar; };

beforeEach(() => {
  for (const f of [m.chamar, m.entregar, m.converter, m.toast.error, m.toast.info, m.toast.success, m.toast.warning]) f.mockReset();
  URL.createObjectURL = vi.fn(() => `blob:${Math.random()}`); URL.revokeObjectURL = vi.fn();
  m.chamar.mockImplementation(async (u: string) => u === "/api/upload-art"
    ? { ok: true, status: 200, erro: null, data: { attachments: [{ id: "n1", url: "u", tipo: "entrega" }] } }
    : { ok: true, status: 200, erro: null, data: { attachments: [] } });
  m.entregar.mockResolvedValue({ ok: true, data: { card: {} } });
  por(A, B);
});

describe("a fila recarrega com o foco aberto", () => {
  it("entra um card antes do atual: mesmo card, mesma arte, e a tela avisa", async () => {
    await abrir();
    await colar(png("a.png"));
    expect([titulo(), artes()]).toEqual(["Card A", 1]);
    act(() => por(ANTES, A, B));
    expect([titulo(), artes()]).toEqual(["Card A", 1]);
    expect(screen.getByText(/A fila mudou: entrou 1 arte/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Entregar 1 arte" }));
    await waitFor(() => expect(m.entregar).toHaveBeenCalled());
    expect(m.entregar.mock.calls[0][0]).toMatchObject({ cardId: "a" });
  });

  it("o card atual sai da fila por outra pessoa: continua na tela com a arte, sem entregar por engano", async () => {
    await abrir();
    await colar(png("a.png"));
    act(() => tirar("a"));
    expect([titulo(), artes()]).toEqual(["Card A", 1]);
    expect(screen.getByRole("alert")).toHaveTextContent(/saiu da sua fila/);
    expect(screen.getByRole("link", { name: "Baixar arte 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Entregar 1 arte" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Ir para a fila" }));
    expect(titulo()).toBe("Card B");
  });

  it("o card some do quadro (arquivado): a arte colada continua na tela", async () => {
    await abrir();
    await colar(png("a.png"));
    act(() => por(B));
    expect([titulo(), artes()]).toEqual(["Card A", 1]);
  });
});

describe("o colado nunca é descartado", () => {
  it("ir ao próximo e voltar encontra a arte; ela não aparece no outro card", async () => {
    await abrir();
    await colar(png("a.png"));
    fireEvent.click(screen.getByRole("button", { name: "Próximo card" }));
    expect([titulo(), artes()]).toEqual(["Card B", 0]);
    fireEvent.click(screen.getByRole("button", { name: /Arte colada e não entregue em/ }));
    expect([titulo(), artes()]).toEqual(["Card A", 1]);
  });

  it("foto que termina de converter depois da troca fica no card em que foi colada", async () => {
    let soltar: (f: File) => void = () => {};
    m.converter.mockImplementation(() => new Promise<File>((ok) => { soltar = ok; }));
    await abrir();
    const heic = new File([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0, 0x6d, 0x69, 0x66, 0x31, 0x68, 0x65, 0x69, 0x63])], "f.heic", { type: "" });
    await colar(heic);
    fireEvent.click(screen.getByRole("button", { name: "Próximo card" }));
    await act(async () => { soltar(png("f.jpg")); await new Promise((r) => setTimeout(r, 20)); });
    expect([titulo(), artes()]).toEqual(["Card B", 0]);
    fireEvent.click(screen.getByRole("button", { name: "Card anterior" }));
    expect([titulo(), artes()]).toEqual(["Card A", 1]);
  });

  it("sair com arte colada pergunta; sem arte sai direto", async () => {
    const perguntar = vi.spyOn(window, "confirm").mockReturnValue(false);
    const fechar = await abrir();
    await colar(png("a.png"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(perguntar).toHaveBeenCalledTimes(1);
    expect(fechar).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Limpar" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(fechar).toHaveBeenCalledTimes(1);
    perguntar.mockRestore();
  });
});

describe("depois de entregar", () => {
  it("vai ao próximo; entrega que falha mantém card e arte", async () => {
    m.entregar.mockResolvedValueOnce({ ok: false, erro: "caiu", data: null });
    await abrir();
    await colar(png("a.png"));
    const entregar = () => fireEvent.click(screen.getByRole("button", { name: "Entregar 1 arte" }));
    entregar();
    await waitFor(() => expect(m.toast.error).toHaveBeenCalled());
    expect([titulo(), artes()]).toEqual(["Card A", 1]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Entregar 1 arte" })).toBeEnabled());
    entregar();
    await waitFor(() => expect(titulo()).toBe("Card B"));
    expect(artes()).toBe(0);
    expect(m.chamar.mock.calls.filter((c) => c[0] === "/api/upload-art")).toHaveLength(1); // não subiu de novo
    expect(screen.queryByText(/A fila mudou/)).not.toBeInTheDocument(); // foi a própria pessoa
  });

  it("colar no meio da entrega: recusa com aviso, e a arte não some nem vai para outro card", async () => {
    let soltar!: (v: unknown) => void;
    m.entregar.mockImplementationOnce(() => new Promise((f) => { soltar = f; }));
    await abrir();
    await colar(png("a.png"));
    fireEvent.click(screen.getByRole("button", { name: "Entregar 1 arte" }));
    await waitFor(() => expect(m.entregar).toHaveBeenCalled());
    await colar(png("outra.png"));
    expect(m.toast.warning.mock.calls[0][0]).toMatch(/Espere terminar e cole de novo/);
    expect(artes()).toBe(1);
    expect(screen.getByRole("button", { name: "Tirar a arte 1" })).toBeDisabled();
    await act(async () => { soltar({ ok: true, data: { card: {} } }); });
    await waitFor(() => expect([titulo(), artes()]).toEqual(["Card B", 0]));
  });
  it("falhou, colou mais uma e tentou: sobe só a nova, entrega as duas, com outra operação", async () => {
    let n = 0;
    m.chamar.mockImplementation(async (u: string) => u === "/api/upload-art"
      ? { ok: true, status: 200, erro: null, data: { attachments: [{ id: `n${++n}`, url: "u", tipo: "entrega" }] } }
      : { ok: true, status: 200, erro: null, data: { attachments: [] } });
    m.entregar.mockResolvedValueOnce({ ok: false, erro: "caiu", data: null });
    await abrir();
    await colar(png("a.png"));
    fireEvent.click(screen.getByRole("button", { name: "Entregar 1 arte" }));
    await waitFor(() => expect(m.toast.error).toHaveBeenCalled());
    await colar(png("b.png"));
    fireEvent.click(await screen.findByRole("button", { name: "Entregar 2 artes" }));
    await waitFor(() => expect(m.entregar).toHaveBeenCalledTimes(2));
    const uploads = m.chamar.mock.calls.filter((c) => c[0] === "/api/upload-art").map((c) => (c[1] as FormData).getAll("file").map((f) => (f as File).name));
    expect(uploads).toEqual([["a.png"], ["b.png"]]);
    const [um, dois] = m.entregar.mock.calls.map((c) => c[0]);
    expect(dois.attachmentIds).toEqual(["n1", "n2"]);
    expect(dois.operationId).not.toBe(um.operationId);
  });
  it("entregou o último: fila vazia", async () => {
    por(A);
    await abrir();
    await colar(png("a.png"));
    fireEvent.click(screen.getByRole("button", { name: "Entregar 1 arte" }));
    expect(await screen.findByText("Nada na fila")).toBeInTheDocument();
  });
});

describe("regras puras", () => {
  it("destino", () => {
    expect(destinoNaFila(["a", "b"], "a", 1, 0)).toBe("b");
    expect(destinoNaFila(["a", "b"], "b", 1, 1)).toBe("b");
    expect(destinoNaFila(["a", "c"], "b", 1, 1)).toBe("c");
    expect(destinoNaFila(["a", "c"], "b", -1, 1)).toBe("a");
    expect(destinoNaFila([], "b", 1, 0)).toBe("b");
  });
  it("depois de entregar e o que mudou", () => {
    expect(depoisDeEntregar(["a", "b", "c"], "b", 1)).toBe("c");
    expect(depoisDeEntregar(["a", "b"], "b", 1)).toBe("a");
    expect(depoisDeEntregar(["a"], "a", 0)).toBeNull();
    expect(oQueMudouNaFila(["a", "b"], ["a", "b"])).toBeNull();
    expect(oQueMudouNaFila(["a", "b"], ["b", "a"])).toMatch(/ordem/);
    expect(oQueMudouNaFila(["a"], ["b", "c"])).toMatch(/entraram 2 artes e saiu 1 arte/);
  });
});

describe("clicar num aviso com o foco aberto (Onda 3, 3.7)", () => {
  const abrirPedindo = async () => {
    const fechar = vi.fn(), ficar = vi.fn();
    const tela = (p: boolean) => <ModoFoco pessoa="Zoé" onClose={fechar} pedeSair={p} onFicar={ficar} />;
    const { rerender } = render(tela(false));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    return { fechar, ficar, pedir: () => act(() => rerender(tela(true))) };
  };
  it("sem nada colado: sai e deixa o card abrir", async () => {
    const t = await abrirPedindo(); t.pedir();
    expect([t.fechar.mock.calls.length, t.ficar.mock.calls.length]).toEqual([1, 0]);
  });
  it("com arte colada: pergunta; 'não' fica com a arte", async () => {
    const pergunta = vi.spyOn(window, "confirm").mockReturnValue(false);
    const t = await abrirPedindo(); await colar(png("a.png")); t.pedir();
    expect([pergunta.mock.calls.length, t.fechar.mock.calls.length, t.ficar.mock.calls.length, artes()]).toEqual([1, 0, 1, 1]);
    pergunta.mockRestore();
  });
});
