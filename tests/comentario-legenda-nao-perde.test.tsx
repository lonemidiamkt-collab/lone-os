// Onda 2 (2.7 e 2.9): comentário e legenda só somem do campo depois de gravados; hashtags apagadas vão como null.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Client, ContentCard } from "@/lib/types";

const m = vi.hoisted(() => ({ chamar: vi.fn(), push: vi.fn(), toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));
vi.mock("@/lib/api/chamar", () => ({ chamar: m.chamar }));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/lib/obs/trilha", () => ({ trilha: () => {} }));
vi.mock("@/lib/supabase/client", () => ({ supabase: {}, REALTIME_ENABLED: false }));
vi.mock("@/lib/supabase/authed-fetch", () => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/context/RoleContext", () => ({ useRole: () => ({ role: "social", currentUser: "Sol" }) }));
vi.mock("@/components/conteudo/ParaAgendar", () => ({ baixarArtesZip: vi.fn() }));
vi.mock("@/lib/hooks/useTeamMembers", () => ({ useTeamMembers: () => ({ designer: [{ id: "1", name: "Zoé Lima", role: "designer" }], social: [] }) }));
vi.mock("@/stores/useNotificationsStore", () => ({ useNotificationsStore: Object.assign((s: (x: unknown) => unknown) => s({ push: m.push }), { getState: () => ({ push: m.push }) }) }));

const { useContentStore } = await import("@/stores/useContentStore");
const { default: ComentariosDoCard } = await import("@/components/conteudo/ComentariosDoCard");
const { default: LegendasEmLote } = await import("@/components/social/LegendasEmLote");
const { todaySP } = await import("@/lib/utils");

const ok = (data: unknown = { ok: true }) => ({ ok: true, status: 200, erro: null, data });
const nao = { ok: false, status: 500, data: null, erro: "o banco não gravou." };
const card = (id: string, p: Partial<ContentCard> = {}) => ({ id, title: `Post ${id}`, clientId: "k", clientName: "Padaria", status: "ideas", format: "Post", comments: [], ...p }) as unknown as ContentCard;
let n = 0;
beforeEach(() => { m.chamar.mockReset(); m.push.mockReset(); m.toast.error.mockReset(); n++; Element.prototype.scrollIntoView = vi.fn(); });

describe("comentário", () => {
  const campo = () => screen.getByLabelText("Escreva um comentário");
  const abrir = () => { const c = card(`c${n}`); useContentStore.setState({ contentCards: [c] }); return render(<ComentariosDoCard card={c} />); };
  const escrever = () => {
    fireEvent.change(campo(), { target: { value: "trocar o preço" } });
    fireEvent.click(screen.getByRole("button", { name: "Zoé" }));
    fireEvent.click(screen.getByRole("button", { name: "Enviar comentário" }));
  };
  it("falhou: o texto e a marcação ficam, o motivo aparece e ninguém é notificado", async () => {
    m.chamar.mockResolvedValue(nao);
    abrir(); escrever();
    expect(await screen.findByRole("alert")).toHaveTextContent(/o banco não gravou\. O texto continua aqui/);
    expect(campo()).toHaveValue("trocar o preço");
    expect(screen.getByRole("button", { name: "Zoé" })).toHaveAttribute("aria-pressed", "true");
    expect(m.push).not.toHaveBeenCalled();
    expect(useContentStore.getState().contentCards[0].comments).toEqual([]);
  });
  it("gravou: só então limpa, mostra e avisa quem foi marcado; dois cliques = um comentário", async () => {
    let soltar!: (v: unknown) => void;
    m.chamar.mockImplementation(() => new Promise((f) => { soltar = f; }));
    abrir(); escrever();
    fireEvent.keyDown(campo(), { key: "Enter" });
    expect(campo()).toHaveValue("trocar o preço");
    await act(async () => { soltar(ok()); });
    await waitFor(() => expect(campo()).toHaveValue(""));
    expect(m.chamar).toHaveBeenCalledTimes(1);
    expect(m.push).toHaveBeenCalledWith("content", expect.stringContaining("Zoé"), expect.anything(), "k", `c${n}`);
    expect(screen.getByText("@Zoé")).toBeInTheDocument();
  });
  it("a resposta se perdeu e enviou de novo: a mesma chave vai junto; o próximo comentário tem outra", async () => {
    const chaves = () => m.chamar.mock.calls.map((x) => x[1].chave);
    m.chamar.mockResolvedValueOnce(nao).mockResolvedValue(ok());
    const { unmount } = abrir(); escrever();
    await screen.findByRole("alert");
    unmount(); // fechou o card e reabriu: ainda é o mesmo envio
    render(<ComentariosDoCard card={card(`c${n}`)} />);
    fireEvent.click(screen.getByRole("button", { name: "Enviar comentário" }));
    await waitFor(() => expect(campo()).toHaveValue(""));
    fireEvent.change(campo(), { target: { value: "trocar o preço" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar comentário" }));
    await waitFor(() => expect(chaves()).toHaveLength(3));
    expect(chaves()[0]).toBe(chaves()[1]);
    expect(chaves()[0]).toContain(`c${n}|`); // do card: o mesmo texto em outro card é outro comentário
    expect(chaves()[2]).not.toBe(chaves()[1]);
  });
  it("fechou o card sem enviar: ao reabrir, o texto está lá", () => {
    const { unmount } = abrir();
    fireEvent.change(campo(), { target: { value: "rascunho" } });
    unmount();
    render(<ComentariosDoCard card={card(`c${n}`)} />);
    expect(campo()).toHaveValue("rascunho");
  });
});

describe("legendas em lote", () => {
  const abrir = async (resposta: unknown, c = card("l1", { dueDate: todaySP(), caption: "Antiga", hashtags: "#velha" })) => {
    useContentStore.setState({ contentCards: [c] });
    m.chamar.mockImplementation(async (u: string) => (u === "/api/conteudo/legendas" ? resposta : ok()));
    render(<LegendasEmLote clientes={[{ id: "k", name: "Padaria" } as Client]} onClose={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "k" } });
    fireEvent.click(screen.getByRole("radio", { name: "Esta" }));
    fireEvent.click(screen.getByRole("button", { name: /Escrever legendas/ }));
    return screen.findByLabelText("Legenda de Post l1");
  };
  const salvar = () => fireEvent.click(screen.getByRole("button", { name: /Salvar 1 nos cards/ }));
  const enviado = () => m.chamar.mock.calls.filter((x) => x[0] === "/api/content-cards/update").at(-1)?.[1];
  it("IA falhou: dá para escrever à mão, marcar e salvar; apagar hashtags envia null", async () => {
    const campo = await abrir({ ok: false, status: 500, data: null, erro: "A IA não respondeu." });
    expect(campo).toHaveValue("Antiga");
    fireEvent.change(campo, { target: { value: "Escrita à mão" } });
    fireEvent.change(screen.getByLabelText("Hashtags de Post l1"), { target: { value: "" } });
    // Digitar numa linha que a IA não fez já a marca para salvar.
    salvar();
    await waitFor(() => expect(enviado()).toEqual({ id: "l1", caption: "Escrita à mão", hashtags: null, base: { caption: "Antiga", hashtags: "#velha" } }));
  });
  it("só as hashtags mudaram: salva sem a legenda virar vazio à força; apagar a legenda envia null", async () => {
    const r = { cardId: "l1", titulo: "Post l1", data: todaySP(), formato: "Post", legenda: "Antiga", hashtags: "#nova", legendaAtual: "Antiga", contatoAcrescentado: false };
    const campo = await abrir(ok({ contato: null, rascunhos: [r] }));
    const marca = () => screen.getByLabelText("Salvar a legenda de Post l1") as HTMLInputElement;
    if (!marca().checked) fireEvent.click(marca());
    salvar();
    await waitFor(() => expect(enviado()).toMatchObject({ caption: "Antiga", hashtags: "#nova" }));
    fireEvent.change(campo, { target: { value: "" } });
    if (!marca().checked) fireEvent.click(marca());
    const antes = m.chamar.mock.calls.length;
    const perguntar = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    salvar();
    expect(perguntar).toHaveBeenCalledTimes(1);
    expect(m.chamar.mock.calls).toHaveLength(antes);
    salvar();
    await waitFor(() => expect(enviado()).toMatchObject({ caption: null, hashtags: "#nova" }));
    perguntar.mockRestore();
  });
  it("outra pessoa mudou no meio: mostra o que está no card e a sua continua no campo", async () => {
    const rascunho = { cardId: "l1", titulo: "Post l1", data: todaySP(), formato: "Post", legenda: "Da IA", hashtags: "#nova", legendaAtual: "Antiga", contatoAcrescentado: false };
    const campo = await abrir(ok({ contato: null, rascunhos: [rascunho] }));
    fireEvent.click(screen.getByLabelText("Salvar a legenda de Post l1"));
    m.chamar.mockResolvedValue({ ok: false, status: 409, data: null, erro: "x", recusa: { conflitos: [{ campo: "caption", seu: "Da IA", atual: "De outra pessoa" }] } });
    salvar();
    expect(await screen.findByText(/Agora está: legenda "De outra pessoa"/)).toBeInTheDocument();
    expect(campo).toHaveValue("Da IA");
    m.chamar.mockResolvedValue(ok());
    salvar();
    await waitFor(() => expect(enviado().base).toEqual({ caption: "De outra pessoa", hashtags: "#velha" }));
  });
});
