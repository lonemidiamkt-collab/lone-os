// Tarefa atribuída a um PAPEL ("designer") aparece no Meu Trabalho de quem é cobrado por ela (01/12/2026, auditoria
// B15). Dados INVENTADOS.
//
// O QUE ACONTECIA: a cobrança das 9h resolve o papel pelo responsável da área no cliente (lib/cs/dono-tarefa.ts) e
// cobrava a designer pelo nome. O Meu Trabalho comparava `assignedTo` ("designer") com o nome dela e escondia a
// tarefa: a pessoa era cobrada no grupo por algo que não aparecia na tela dela. Agora as duas pontas usam a mesma
// regra (lib/tarefas/dono.ts).

import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const espias = vi.hoisted(() => ({
  chamar: vi.fn(),
  usuario: { role: "designer", currentUser: "Bruna Exemplo" },
}));
vi.mock("@/lib/api/chamar", () => ({ chamar: espias.chamar }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ supabase: {}, REALTIME_ENABLED: false }));
vi.mock("@/lib/supabase/authed-fetch", () => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/context/RoleContext", () => ({
  useRole: () => ({
    role: espias.usuario.role, currentUser: espias.usuario.currentUser,
    profiles: [{ name: "Ana Exemplo", role: "social" }, { name: "Bruna Exemplo", role: "designer" }],
  }),
}));
// O servidor (cobrança) lê os responsáveis do cliente no banco.
vi.mock("@/lib/supabase/server", () => ({
  supabaseAdmin: {
    from: () => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "in", "eq"]) q[m] = () => q;
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve({
        data: [{ id: "k1", assigned_social: "Ana Exemplo", assigned_designer: "Bruna Exemplo", assigned_traffic: "" }],
        error: null,
      }).then(ok);
      return q;
    },
  },
}));

const { useOperationalStore } = await import("@/stores/useOperationalStore");
const { useContentStore } = await import("@/stores/useContentStore");
const { useClientsStore } = await import("@/stores/useClientsStore");
const { default: Tarefas } = await import("@/app/tarefas/Tarefas");
const { default: Hoje } = await import("@/app/my-work/Hoje");
const { resolverDonos } = await import("@/lib/cs/dono-tarefa");

const tarefaNoPapel = {
  id: "t1", title: "Capa do destaque", clientId: "k1", clientName: "Cliente Exemplo", assignedTo: "designer",
  role: "designer", status: "pending", priority: "high", dueDate: "2026-11-20", createdBy: "Carla Exemplo",
} as never;
const cliente = {
  id: "k1", name: "Cliente Exemplo", assignedSocial: "Ana Exemplo", assignedDesigner: "Bruna Exemplo", assignedTraffic: "",
} as never;

beforeEach(() => {
  espias.chamar.mockReset();
  espias.chamar.mockResolvedValue({ ok: true, data: { reunioes: [], historico: [] }, erro: null, status: 200 });
  espias.usuario = { role: "designer", currentUser: "Bruna Exemplo" };
  useOperationalStore.setState({ tasks: [tarefaNoPapel], initialized: true, loadError: null, tarefasErro: null });
  useContentStore.setState({ contentCards: [], designRequests: [], initialized: true, loadError: false });
  useClientsStore.setState({ clients: [cliente], initialized: true, erro: null, loading: false });
});

describe("tarefa no papel: cobrança e Meu Trabalho com a mesma regra (B15)", () => {
  it("a cobrança atribui a tarefa à designer do cliente", async () => {
    const donos = await resolverDonos([{ id: "t1", assigned_to: "designer", client_id: "k1" }]);
    expect(donos.get("t1")).toBe("Bruna Exemplo");
  });

  it("o erro original: o Hoje dela escondia a tarefa. Agora aparece", async () => {
    render(<Hoje />);
    await waitFor(() => expect(espias.chamar).toHaveBeenCalled());
    expect(await screen.findByText("Capa do destaque")).toBeInTheDocument();
  });

  it("a lista de Tarefas dela mostra a tarefa e quem é o dono do papel", () => {
    render(<Tarefas />);
    expect(screen.getByText("Capa do destaque")).toBeInTheDocument();
    expect(screen.getByText(/designer → Bruna Exemplo/)).toBeInTheDocument();
  });

  it("quem não é o responsável da área no cliente continua sem ver", async () => {
    espias.usuario = { role: "social", currentUser: "Ana Exemplo" };
    render(<Hoje />);
    await waitFor(() => expect(espias.chamar).toHaveBeenCalled());
    expect(screen.queryByText("Capa do destaque")).not.toBeInTheDocument();
  });
});
