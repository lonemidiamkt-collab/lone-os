// Fechar uma janela de criação com algo digitado pergunta; a janela só fecha depois do sim do servidor (Onda 2, 2.8).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Client } from "@/lib/types";

const m = vi.hoisted(() => ({ add: vi.fn(), pedir: vi.fn(), chamar: vi.fn(), toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/lib/obs/trilha", () => ({ trilha: () => {} }));
vi.mock("@/lib/api/chamar", () => ({ chamar: m.chamar }));
vi.mock("@/lib/context/RoleContext", () => ({ useRole: () => ({ role: "admin", currentUser: "Gestora", profiles: [{ id: "1", name: "Ana", role: "social" }, { id: "2", name: "Bia", role: "social" }] }) }));
vi.mock("@/components/clients/MateriaisResumo", () => ({ default: () => null }));
vi.mock("@/components/Markdown", () => ({ MarkdownEditor: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <textarea aria-label="briefing" value={value} onChange={(e) => onChange(e.target.value)} />, MarkdownView: () => null }));
const CLIENTES = [{ id: "k", name: "Padaria", assignedSocial: "Ana", serviceType: "lone_growth" }] as unknown as Client[];
vi.mock("@/stores/useClientsStore", () => ({ useClientsStore: (s: (x: unknown) => unknown) => s({ clients: CLIENTES, loading: false, initialized: true }) }));
vi.mock("@/stores/useContentStore", () => ({ useContentStore: (s: (x: unknown) => unknown) => s({ addContentCard: m.add, addDesignRequest: m.pedir }) }));
const { default: Novo } = await import("@/components/social/NovoConteudoModal");
const { default: Lote } = await import("@/components/social/LoteDeCardsModal");
const { default: Agenda } = await import("@/components/calendar/CriacaoRapidaModal");
const { default: Tarefa } = await import("@/components/design/NovaTarefaModal");
const { default: PedirArte } = await import("@/components/client/ficha/PedirArteModal");
const { default: Motivo } = await import("@/components/conteudo/MotivoModal");

const fechar = vi.fn();
let perguntar: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  for (const f of [m.add, m.pedir, m.chamar, m.toast.error, fechar]) f.mockReset();
  perguntar = vi.spyOn(window, "confirm").mockReset().mockReturnValue(false);
});
const esc = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
const escrever = (el: HTMLElement, v: string) => fireEvent.change(el, { target: { value: v } });

const agenda = (o: Partial<Parameters<typeof Agenda>[0]> = {}) => render(<Agenda date="2026-12-01" clients={CLIENTES} currentUser="Gestora" role="admin" onClose={fechar}
  onCreateTask={vi.fn(async () => {})} onCreateContent={vi.fn(async () => true)} onCreateReminder={vi.fn()} onSaveAndOpen={vi.fn(async () => {})} {...o} />);

describe.each([
  ["Novo conteúdo", () => { render(<Novo onClose={fechar} />); return screen.getByPlaceholderText(/Post de segunda/); }],
  ["Lote", () => { render(<Lote clients={CLIENTES} onClose={fechar} />); return screen.getByPlaceholderText("Card 1..."); }],
  ["Agenda", () => { agenda(); return screen.getByPlaceholderText(/Revisar campanhas/); }],
  ["Nova tarefa", () => { render(<Tarefa clients={CLIENTES} preselectedClient={null} requestedBy="Zoé" addDesignRequest={m.pedir} pushNotification={vi.fn()} onClose={fechar} />); return screen.getByLabelText("briefing"); }],
  ["Pedir arte", () => { render(<PedirArte client={CLIENTES[0]} currentUser="Ana" aoFechar={fechar} />); return screen.getByLabelText("Título"); }],
  ["Motivo", () => { render(<Motivo tipo="alteracao" tituloCard="x" onConfirmar={vi.fn()} onClose={fechar} />); return screen.getByLabelText("Motivo"); }],
])("%s", (_nome, abrir) => {
  it("vazio: Esc fecha sem perguntar", () => {
    abrir(); esc();
    expect(perguntar).not.toHaveBeenCalled();
    expect(fechar).toHaveBeenCalledTimes(1);
  });
  it("com algo digitado: Esc e Cancelar perguntam; 'não' mantém o texto", () => {
    const campo = abrir();
    escrever(campo, "texto que deu trabalho");
    esc();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(perguntar).toHaveBeenCalledTimes(2);
    expect(fechar).not.toHaveBeenCalled();
    expect(campo).toHaveValue("texto que deu trabalho");
    perguntar.mockReturnValue(true);
    esc();
    expect(fechar).toHaveBeenCalledTimes(1);
  });
});

it("lote com 12 linhas e clique fora: pergunta", () => {
  const { container } = render(<Lote clients={CLIENTES} onClose={fechar} />);
  for (let i = 0; i < 9; i++) fireEvent.click(screen.getByRole("button", { name: /Adicionar linha/ }));
  screen.getAllByPlaceholderText(/Card \d+\.\.\./).forEach((el, i) => escrever(el, `Post ${i}`));
  fireEvent.click(container.querySelector(".bg-overlay")!);
  expect(perguntar.mock.calls[0][0]).toMatch(/12 cards/);
  expect(fechar).not.toHaveBeenCalled();
});

it("lote: linha que 'já existia' não conta como criada, fica no modal e diz por quê", async () => {
  m.add.mockImplementation(async (c: { title: string }) => ({ id: c.title, ...(c.title === "B" ? { jaExistia: true } : {}) }));
  render(<Lote clients={CLIENTES} onClose={fechar} />);
  fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "k" } });
  screen.getAllByPlaceholderText(/Card \d+\.\.\./).slice(0, 2).forEach((el, i) => escrever(el, "AB"[i]));
  fireEvent.click(screen.getByRole("button", { name: /Criar 2/ }));
  await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(expect.stringMatching(/1 de 2.*"B" \(já existe um igual\)/), expect.anything()));
  expect(fechar).not.toHaveBeenCalled();
  expect(screen.getAllByPlaceholderText(/Card \d+\.\.\./).map((e) => (e as HTMLInputElement).value)).toContain("B");
});

describe("Agenda espera o servidor", () => {
  const social = () => { fireEvent.click(screen.getByRole("button", { name: /Card de conteúdo/ })); escrever(screen.getByPlaceholderText(/Reel: 5 dicas/), "Post"); escrever(screen.getByLabelText("briefing"), "briefing longo"); };
  it("card que falha: janela aberta com o briefing; deu certo: fecha; a chave é a mesma na nova tentativa", async () => {
    const criar = vi.fn().mockRejectedValueOnce(new Error("caiu")).mockResolvedValue(true);
    agenda({ onCreateContent: criar });
    social();
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(m.toast.error.mock.calls[0]?.[0]).toMatch(/caiu.*continua aqui/));
    expect(fechar).not.toHaveBeenCalled();
    expect(screen.getByLabelText("briefing")).toHaveValue("briefing longo");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(fechar).toHaveBeenCalled());
    expect(criar.mock.calls[0][1]).toBe(criar.mock.calls[1][1]);
  });
  it("card igual já existia: janela fica para ajustar", async () => {
    agenda({ onCreateContent: vi.fn(async () => false) });
    social();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Salvar" })); });
    expect(fechar).not.toHaveBeenCalled();
  });
  it("duplo clique = uma criação; durante o envio não fecha", async () => {
    let soltar: (v: boolean) => void = () => {};
    const criar = vi.fn(() => new Promise<boolean>((ok) => { soltar = ok; }));
    agenda({ onCreateContent: criar });
    social();
    const salvar = screen.getByRole("button", { name: "Salvar" });
    fireEvent.click(salvar); fireEvent.click(salvar);
    esc();
    expect(criar).toHaveBeenCalledTimes(1);
    expect(perguntar).not.toHaveBeenCalled();
    expect(fechar).not.toHaveBeenCalled();
    await act(async () => soltar(true));
    expect(fechar).toHaveBeenCalledTimes(1);
  });
  it("tarefa para duas pessoas e uma falha: só ela fica marcada, salvar de novo não repete a outra", async () => {
    const criar = vi.fn(async (t: { assignedTo: string }): Promise<void> => { if (t.assignedTo === "Bia") throw new Error("caiu"); });
    agenda({ onCreateTask: criar as never });
    escrever(screen.getByPlaceholderText(/Revisar campanhas/), "Tarefa");
    fireEvent.click(screen.getByRole("button", { name: "Ana" })); fireEvent.click(screen.getByRole("button", { name: "Bia" }));
    // "Gestora" já vinha marcada (quem criou) e não está na lista de perfis do teste.
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(m.toast.error).toHaveBeenCalled());
    const antes = criar.mock.calls.length;
    criar.mockImplementation(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(fechar).toHaveBeenCalled());
    expect(criar.mock.calls.slice(antes).map((c) => c[0].assignedTo)).toEqual(["Bia"]);
  });
});
