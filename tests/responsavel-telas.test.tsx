// Responsável do cliente nas telas (Onda 1.2): designer em todo serviço, nome gravado que não some, equipe que
// não carregou ≠ "não há ninguém", aprovação que confere o que ficou.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Client } from "@/lib/types";

const m = vi.hoisted(() => ({
  chamar: vi.fn(), addClient: vi.fn(), toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }),
  equipe: { loading: false, erro: null as string | null, recarregar: vi.fn(), gente: [] as { id: string; name: string; role: string }[] },
  carteira: [] as Partial<Client>[], carteiraPronta: true,
}));
vi.mock("@/lib/api/chamar", () => ({ chamar: m.chamar }));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/stores/useClientsStore", () => ({ useClientsStore: (s: (x: unknown) => unknown) => s({ addClient: m.addClient, updateClient: vi.fn(), clients: m.carteira, initialized: m.carteiraPronta, erro: null }) }));
vi.mock("@/stores/useOperationalStore", () => ({ useOperationalStore: (s: (x: unknown) => unknown) => s({ addTask: vi.fn(async () => ({})) }) }));
vi.mock("@/stores/useNotificationsStore", () => ({ useNotificationsStore: (s: (x: unknown) => unknown) => s({ push: vi.fn() }) }));
vi.mock("@/lib/context/RoleContext", () => ({ useRole: () => ({ role: "admin", currentUser: "Gestora" }) }));
vi.mock("@/lib/supabase/authed-fetch", () => ({ authedFetch: vi.fn(async () => ({ ok: false, json: async () => ({}) })) }));
vi.mock("@/lib/supabase/client", () => ({ supabase: { from: () => ({ select: () => ({ in: () => ({ order: async () => ({ data: [], error: null }) }) }) }) } }));
vi.mock("@/components/Header", () => ({ default: () => null }));
vi.mock("@/lib/hooks/useTeamMembers", () => ({
  useTeamMembers: () => {
    const papel = { assignedTraffic: "traffic", assignedSocial: "social", assignedDesigner: "designer" } as Record<string, string>;
    return { ...m.equipe, members: m.equipe.gente, forField: (c: string) => m.equipe.gente.filter((g) => g.role === papel[c]) };
  },
}));
const { default: NewClientModal } = await import("@/components/NewClientModal");
const { default: EditClientModal } = await import("@/components/EditClientModal");
const { default: Pendentes } = await import("@/app/clients/pending/page");
const { default: CampoResponsavel } = await import("@/components/clients/CampoResponsavel");

const gente = [
  { id: "1", name: "Tina", role: "traffic" }, { id: "2", name: "Sol", role: "social" },
  { id: "3", name: "Abel", role: "designer" }, { id: "4", name: "Zoé", role: "designer" },
];
beforeEach(() => {
  m.chamar.mockReset(); m.addClient.mockReset(); m.toast.success.mockReset(); m.toast.warning.mockReset(); m.equipe.recarregar.mockReset();
  m.equipe.loading = false; m.equipe.erro = null; m.equipe.gente = gente;
  // "Abel" viria primeiro no alfabeto, mas já tem cliente: a sugestão é quem tem menos.
  m.carteiraPronta = true;
  m.carteira = [{ id: "x", assignedDesigner: "ABEL" }];
});

describe("Novo cliente", () => {
  const abrir = (servico: RegExp) => {
    render(<NewClientModal onClose={vi.fn()} onSuccess={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText("Ex: Contele Energia Solar"), { target: { value: "Padaria" } });
    fireEvent.click(screen.getByRole("button", { name: "Próximo" }));
    fireEvent.click(screen.getByRole("button", { name: "Próximo" }));
    fireEvent.click(screen.getByRole("button", { name: servico }));
  };
  it("Assessoria de Social mostra Designer e grava quem tem menos clientes (antes: campo escondido e vazio)", async () => {
    m.addClient.mockResolvedValue({ id: "novo" });
    abrir(/^Assessoria.*Social/i);
    expect(screen.getByRole("combobox", { name: "Designer" })).toHaveTextContent("Zoé");
    expect(screen.queryByRole("combobox", { name: "Gestor de Tráfego" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /cadastrar cliente/i }));
    await waitFor(() => expect(m.addClient).toHaveBeenCalled());
    expect(m.addClient.mock.calls[0][0]).toMatchObject({ assignedSocial: "Sol", assignedDesigner: "Zoé" });
  });
  it("carteira ainda não lida: não inventa sugestão (todo mundo teria 0) e não cadastra sem escolher", () => {
    m.carteiraPronta = false;
    abrir(/^Assessoria.*Social/i);
    expect(screen.getByRole("combobox", { name: "Designer" })).not.toHaveTextContent(/Abel|Zoé/);
    expect(screen.getAllByText(/sem sugestão, escolha a pessoa/).length).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: /cadastrar cliente/i }));
    expect(m.addClient).not.toHaveBeenCalled();
  });
  it("só tráfego: Designer aparece como opcional, sem sugerir ninguém", () => {
    abrir(/^Assessoria.*Tráfego/i);
    expect(screen.getByRole("combobox", { name: "Designer" })).toHaveTextContent("Nenhum");
  });
  it("equipe não carregou: não cadastra sem responsável e oferece tentar de novo", () => {
    m.equipe.gente = []; m.equipe.erro = "timeout";
    abrir(/^Assessoria.*Social/i);
    fireEvent.click(screen.getByRole("button", { name: /cadastrar cliente/i }));
    expect(m.addClient).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: "Tentar de novo" })[0]);
    expect(m.equipe.recarregar).toHaveBeenCalled();
  });
});

describe("Editar cliente", () => {
  const cliente = (p: Partial<Client>) => ({ id: "c1", name: "Padaria", nomeFantasia: "Padaria", phone: "21 9", serviceType: "assessoria_trafego", paymentMethod: "pix", industry: "Gastronomia", leadSource: "indicacao", postsGoal: 12, ...p }) as unknown as Client;
  const abrir = (p: Partial<Client>, salvar = vi.fn().mockResolvedValue(undefined)) => {
    render(<EditClientModal client={cliente(p)} salvar={salvar} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /serviço|equipe|operaç/i }));
    return salvar;
  };
  it("cliente só de tráfego, sem designer: o campo aparece", () => {
    abrir({ assignedTraffic: "Tina" });
    expect(screen.getByRole("combobox", { name: "Designer" })).toHaveTextContent("Nenhum");
  });
  it("designer que não está mais na equipe aparece com o nome, e salvar sem mexer não o apaga", async () => {
    const salvar = abrir({ assignedTraffic: "Tina", assignedDesigner: "Nilo" });
    expect(screen.getByRole("combobox", { name: "Designer" })).toHaveTextContent("Nilo (fora da equipe)");
    fireEvent.click(screen.getByRole("button", { name: /salvar alterações/i }));
    await new Promise((r) => setTimeout(r, 20));
    expect(salvar).not.toHaveBeenCalled();
  });
});

describe("campo", () => {
  it("equipe vazia com erro não diz 'ninguém com esta função'", () => {
    render(<CampoResponsavel rotulo="Designer" valor="" candidatos={[]} onChange={vi.fn()} permiteNenhum={false} equipe={{ erro: "x", recarregar: m.equipe.recarregar }} />);
    expect(screen.getByRole("combobox")).toHaveTextContent("Equipe não carregou");
    expect(screen.getByRole("alert")).toHaveTextContent(/Não consegui carregar a equipe/);
  });
});

describe("Pendentes", () => {
  const botoes = () => screen.getAllByRole("button", { name: /Confirmar e Ativar/ });
  const abrir = async (aprovacao: unknown) => {
    m.chamar.mockImplementation(async (rota: string) => {
      if (rota === "/api/clients/drafts") return { ok: true, data: { drafts: [{ id: "d1", name: "Padaria", nomeFantasia: "Padaria", serviceType: "lone_growth" }] } };
      if (rota === "/api/clients/update") return aprovacao;
      return { ok: true, data: { email: { enviado: true } } };
    });
    const { container } = render(<Pendentes />);
    fireEvent.click(await screen.findByRole("button", { name: /Padaria/ }));
    container.querySelectorAll<HTMLElement>("label .w-5.h-5").forEach((e) => fireEvent.click(e));
    return botoes()[1]; // o de baixo, que também exige o checklist
  };
  it("aprova pela rota, com os três responsáveis, e diz quem ficou", async () => {
    const b = await abrir({ ok: true, data: { client: { assigned_traffic: "Tina", assigned_social: "Sol", assigned_designer: "Zoé" } } });
    fireEvent.click(b);
    await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(expect.stringContaining("Designer: Zoé")));
    expect(m.chamar).toHaveBeenCalledWith("/api/clients/update", expect.objectContaining({ id: "d1", assignedTraffic: "Tina", assignedSocial: "Sol", assignedDesigner: "Zoé", draftStatus: null }));
  });
  it("a rota recusou: nada é aprovado, o cadastro continua na lista e o motivo fica na tela", async () => {
    const b = await abrir({ ok: false, erro: "cliente não encontrado" });
    fireEvent.click(b);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Nada foi aprovado/);
    expect(m.chamar).not.toHaveBeenCalledWith("/api/onboarding", expect.anything());
    botoes().forEach((x) => expect(x).toBeEnabled());
  });
  it("o banco guardou outra coisa: avisa qual campo", async () => {
    fireEvent.click(await abrir({ ok: true, data: { client: { assigned_traffic: "Tina", assigned_social: "Sol", assigned_designer: null } } }));
    await waitFor(() => expect(m.toast.warning).toHaveBeenCalledWith(expect.stringMatching(/Designer ficou "ninguém"/), expect.anything()));
  });
  it("equipe não carregou: os dois botões travam com o motivo", async () => {
    m.equipe.gente = []; m.equipe.erro = "timeout";
    await abrir({ ok: true, data: {} });
    botoes().forEach((x) => expect(x).toBeDisabled()); // os dois: o de cima passava
    expect(screen.getAllByRole("alert")[0]).toHaveTextContent(/Não consegui carregar a equipe/);
  });
});
