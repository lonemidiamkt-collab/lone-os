// Onda 2 (2.4): a tela do calendário — travado depois de criar, nomeia o que faltou, retoma, não perde o plano.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

const m = vi.hoisted(() => ({ chamar: vi.fn() }));
vi.mock("@/lib/api/chamar", () => ({ chamar: m.chamar }));
vi.mock("@/lib/supabase/authed-fetch", () => ({ authedFetch: vi.fn() }));
const { default: Calendario } = await import("@/components/client-tabs/CalendarioEstrategico");

const dec = (data: string) => ({ data, formato: "post", pilar: "autoridade", objetivo: "x", posicaoFunil: "topo", tema: `Tema ${data}`, angulo: "", dorAlvo: "", porQueAgora: "" });
const peca = (data: string) => ({ data, formato: "post", titulo: `Peça ${data}`, objetivo_peca: "", narrativa: "", conceito_visual: "", duracao: "", blocos: [], cta: "", legenda: "" });
const D = ["2026-12-07", "2026-12-11"];
const result = (extra = {}) => ({ cliente: "Padaria", periodo: "dez", modo: "semana", plano: { diagnostico: {}, objetivo: { objetivoPrincipal: "o", narrativa: "n", mixPilares: { autoridade: 1, aproximacao: 1, comercial: 1 } }, decisoes: D.map(dec) }, pecas: D.map(peca), ...extra });
const ok = (data: unknown) => ({ ok: true, status: 200, erro: null, data });
const fora = { ok: false, status: 0, data: null, erro: "Sem conexão com o servidor." };
let job: () => unknown; let criar: (c: { decisoes: { data: string }[] }) => unknown;
const criacoes = () => m.chamar.mock.calls.filter((c) => c[1]?.criar).map((c) => c[1]);
beforeEach(() => {
  sessionStorage.clear(); vi.useFakeTimers();
  job = () => ok({ status: "done", clientId: "k", result: result() });
  criar = (c) => ok({ criados: c.decisoes.map((d) => ({ data: d.data, titulo: "t", cardId: d.data })), jaExistiam: [], falharam: [], ocupadas: [], aviso: null });
  m.chamar.mockReset();
  m.chamar.mockImplementation(async (u: string, c?: { criar?: boolean; decisoes: { data: string }[] }) => (u.includes("jobId=") ? job() : c?.criar ? criar(c) : ok({ jobId: "j1" })));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const passar = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const clicar = async (nome: string | RegExp) => { fireEvent.click(screen.getByRole("button", { name: nome })); await passar(); };
const abrir = async () => { const r = render(<Calendario clientId="k" />); await clicar("Gerar calendário"); return r; };

describe("criar no board", () => {
  it("tudo criado: trava o botão", async () => {
    await abrir();
    await clicar("Criar no board");
    expect(screen.getByRole("button", { name: "No board ✓" })).toBeDisabled();
    expect(criacoes()[0]).toMatchObject({ jobId: "j1", clientId: "k" });
  });
  it("um faltou: nomeia, e a nova tentativa manda só ele", async () => {
    criar = () => ok({ criados: [{ data: D[0], titulo: "a", cardId: "1" }], jaExistiam: [], falharam: [{ data: D[1], titulo: "Peça B", motivo: "valor inválido" }], ocupadas: [], aviso: null });
    await abrir();
    await clicar("Criar no board");
    expect(screen.getByText(/11\/12 · Peça B: valor inválido/)).toBeInTheDocument();
    criar = (c) => ok({ criados: c.decisoes.map((d) => ({ data: d.data, titulo: "t", cardId: "2" })), jaExistiam: [], falharam: [], ocupadas: [], aviso: null });
    await clicar("Tentar o que faltou");
    expect(criacoes()[1].decisoes.map((d: { data: string }) => d.data)).toEqual([D[1]]);
    expect(screen.getByRole("button", { name: "No board ✓" })).toBeDisabled();
    expect(screen.getAllByText(/2 cards criados no board/).length).toBeGreaterThan(0);
  });
  it("dia que já tem outro card do plano: mostra, não diz que criou, e só cria se a pessoa pedir", async () => {
    criar = () => ok({ criados: [{ data: D[0], titulo: "a", cardId: "1" }], jaExistiam: [], falharam: [], ocupadas: [{ data: D[1], titulo: "Peça B", cardId: "velho", tituloAtual: "Antiga" }], aviso: null });
    await abrir();
    await clicar("Criar no board");
    expect(screen.queryByRole("button", { name: "No board ✓" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Antiga/ })).toHaveAttribute("href", "/social?card=velho");
    criar = (c) => ok({ criados: c.decisoes.map((d) => ({ data: d.data, titulo: "t", cardId: "2" })), jaExistiam: [], falharam: [], ocupadas: [], aviso: null });
    await clicar("Criar esta peça mesmo assim");
    expect(criacoes()[0].mesmoOcupado).toBe(false);
    expect(criacoes()[1]).toMatchObject({ mesmoOcupado: true, decisoes: [{ data: D[1] }] });
    expect(screen.getByRole("button", { name: "No board ✓" })).toBeDisabled();
  });
  it("resposta perdida: o plano fica e dá para tentar", async () => {
    criar = () => fora;
    await abrir();
    await clicar("Criar no board");
    expect(screen.getByRole("alert")).toHaveTextContent(/sem duplicar/);
    expect(screen.getByRole("button", { name: "Criar no board" })).toBeEnabled();
  });
  it("gerar de novo com plano fora do board pergunta", async () => {
    const perguntar = vi.spyOn(window, "confirm").mockReturnValue(false);
    await abrir();
    await clicar("Gerar de novo");
    expect(perguntar).toHaveBeenCalled();
    expect(screen.getByText(`Peça ${D[0]}`)).toBeInTheDocument();
  });
});

describe("esperar a geração", () => {
  it("uma queda de rede no meio não desiste", async () => {
    let n = 0;
    job = () => (++n === 1 ? fora : ok({ status: "done", clientId: "k", result: result() }));
    await abrir();
    await passar(3000);
    expect(screen.getByText(`Peça ${D[0]}`)).toBeInTheDocument();
  });
  it("tempo esgotado: diz e oferece continuar", async () => {
    job = () => ok({ status: "running", clientId: "k" });
    await abrir();
    await passar(60 * 3000);
    expect(screen.getByRole("alert")).toHaveTextContent(/Passou de 3 minutos/);
    job = () => ok({ status: "done", clientId: "k", result: result() });
    await clicar("Continuar esperando");
    expect(screen.getByText(`Peça ${D[0]}`)).toBeInTheDocument();
  });
  it("saiu e voltou: retoma o plano e o contexto digitado; já criado não oferece de novo", async () => {
    const { unmount } = await abrir();
    fireEvent.change(screen.getByPlaceholderText(/Em agosto a loja/), { target: { value: "promoção" } });
    unmount();
    job = () => ok({ status: "done", clientId: "k", result: result({ cardsPorData: { [D[0]]: "1", [D[1]]: "2" } }) });
    render(<Calendario clientId="k" />);
    await passar();
    expect(screen.getByRole("button", { name: "No board ✓" })).toBeDisabled();
    expect(screen.getByPlaceholderText(/Em agosto a loja/)).toHaveValue("promoção");
  });
  it("trocar de cliente não leva o plano junto", async () => {
    const { rerender } = await abrir();
    rerender(<Calendario clientId="outro" />);
    await passar();
    expect(screen.queryByText(`Peça ${D[0]}`)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gerar calendário" })).toBeInTheDocument();
  });
});
