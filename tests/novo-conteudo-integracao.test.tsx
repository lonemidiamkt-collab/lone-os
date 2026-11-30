// Integração de 30/11/2026: o "Novo conteúdo" saiu de app/social/page.tsx para components/social/NovoConteudoModal.tsx
// (Onda 2) e, no mesmo dia, a produção mudou o modal antigo: "Mandar para o designer agora" (lib/conteudo/novo-card.ts)
// e o aviso de dia do título diferente da data (lib/conteudo/data-do-titulo.ts). Este teste prova que as duas coisas
// chegaram ao modal novo sem desfazer as regras da Onda (dono do card = social do cliente).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Client } from "@/lib/types";
import { statusDaEtapa } from "@/lib/conteudo/etapas";

const m = vi.hoisted(() => ({
  add: vi.fn(), transicao: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/lib/obs/trilha", () => ({ trilha: () => {} }));
vi.mock("@/lib/api/chamar", () => ({ chamar: vi.fn(async () => ({ ok: true, data: {} })) }));
vi.mock("@/lib/utils", async (orig) => ({ ...(await orig<typeof import("@/lib/utils")>()), todaySP: () => "2026-11-30" }));
vi.mock("@/lib/context/RoleContext", () => ({ useRole: () => ({ role: "admin", currentUser: "Gestora", profiles: [] }) }));
vi.mock("@/components/clients/MateriaisResumo", () => ({ default: () => null }));
vi.mock("@/components/Markdown", () => ({ MarkdownEditor: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <textarea aria-label="briefing" value={value} onChange={(e) => onChange(e.target.value)} />, MarkdownView: () => null }));
const CLIENTES = [{ id: "k", name: "Padaria", assignedSocial: "Ana", assignedDesigner: "Lia", serviceType: "lone_growth" }] as unknown as Client[];
vi.mock("@/stores/useClientsStore", () => ({ useClientsStore: (s: (x: unknown) => unknown) => s({ clients: CLIENTES, loading: false, initialized: true }) }));
vi.mock("@/stores/useContentStore", () => ({
  useContentStore: (s: (x: unknown) => unknown) => s({ addContentCard: m.add, transicaoDesign: m.transicao, designRequests: [], updateContentCard: vi.fn() }),
}));
const { default: Novo } = await import("@/components/social/NovoConteudoModal");

const fechar = vi.fn();
beforeEach(() => {
  for (const f of [m.add, m.transicao, m.toast.info, m.toast.warning, m.toast.success, fechar]) f.mockReset();
  m.add.mockImplementation(async (c: Record<string, unknown>) => ({ ...c, id: "c1" }));
  m.transicao.mockResolvedValue({ pedidoCriado: true, designer: "Lia" });
});

const campoData = () => document.querySelector('input[type="date"]') as HTMLInputElement;
const campoHora = () => document.querySelector('input[type="time"]') as HTMLInputElement;

function abrirPreenchido(titulo = "Promoção da semana") {
  render(<Novo defaultDate="2026-12-01" onClose={fechar} />);
  fireEvent.change(screen.getByPlaceholderText(/Post de segunda/), { target: { value: titulo } });
  fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "k" } });
  fireEvent.change(campoHora(), { target: { value: "10:00" } });
}

describe("Novo conteúdo depois da integração", () => {
  it("mostra 'Mandar para o designer agora' marcado, com a fila do designer do cliente", () => {
    abrirPreenchido();
    const caixa = screen.getByRole("checkbox", { name: /Mandar para o designer agora/ });
    expect(caixa).toBeChecked();
    expect(screen.getByText("Vai para a fila de Lia.")).toBeInTheDocument();
  });

  it("marcado: cria na Pauta, com o social do cliente como dono, e abre o pedido de arte", async () => {
    abrirPreenchido();
    fireEvent.click(screen.getByRole("button", { name: "Criar Conteúdo" }));
    await waitFor(() => expect(fechar).toHaveBeenCalledTimes(1));
    expect(m.add).toHaveBeenCalledTimes(1);
    expect(m.add.mock.calls[0][0]).toMatchObject({ status: statusDaEtapa("pauta"), socialMedia: "Ana", clientId: "k" });
    expect(m.transicao).toHaveBeenCalledWith("c1", { tipo: "pedir_arte" }, undefined);
  });

  it("desmarcado: não pede arte e diz que o card ficou na Pauta", async () => {
    abrirPreenchido();
    fireEvent.click(screen.getByRole("checkbox", { name: /Mandar para o designer agora/ }));
    fireEvent.click(screen.getByRole("button", { name: "Criar Conteúdo" }));
    await waitFor(() => expect(fechar).toHaveBeenCalledTimes(1));
    expect(m.transicao).not.toHaveBeenCalled();
    expect(m.toast.info).toHaveBeenCalledWith(expect.stringMatching(/ficou na Pauta/), expect.anything());
  });

  it("pedido que falha: o card fica criado e a tela diz que ficou na Pauta", async () => {
    m.transicao.mockRejectedValue(new Error("Servidor fora"));
    abrirPreenchido();
    fireEvent.click(screen.getByRole("button", { name: "Criar Conteúdo" }));
    await waitFor(() => expect(fechar).toHaveBeenCalledTimes(1));
    expect(m.toast.warning).toHaveBeenCalledWith(expect.stringMatching(/foi criado, mas ficou na Pauta/), expect.anything());
  });

  it("título com outro dia: avisa no campo e o botão troca a data", () => {
    abrirPreenchido("SEX 04 - Promoção");
    expect(screen.getByText(/O título diz SEX 04, mas a data de postagem está em ter, 01\/12/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Usar sex, 04/12" }));
    expect(campoData().value).toBe("2026-12-04");
    expect(screen.queryByText(/O título diz SEX 04/)).not.toBeInTheDocument();
  });
});
