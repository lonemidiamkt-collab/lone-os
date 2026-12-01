// Excluir tarefa com "Desfazer" (01/12/2026, auditoria B17). Dados INVENTADOS.
//
// O QUE ACONTECIA: a lista pedia "tem certeza?" e chamava o servidor na hora, que apagava de vez — sem volta. Agora a
// tarefa some da tela, o aviso "Tarefa excluída · Desfazer" fica na tela por alguns segundos e só depois disso o
// servidor é chamado (e manda para a lixeira).

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

const espias = vi.hoisted(() => ({ chamar: vi.fn(), toastOk: vi.fn(), toastErro: vi.fn(), confirmar: vi.fn() }));
vi.mock("@/lib/api/chamar", () => ({ chamar: espias.chamar }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: espias.toastOk, error: espias.toastErro }) }));
vi.mock("@/lib/supabase/client", () => ({ supabase: {}, REALTIME_ENABLED: false }));
vi.mock("@/lib/supabase/authed-fetch", () => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/context/RoleContext", () => ({
  useRole: () => ({ role: "social", currentUser: "Ana Exemplo", profiles: [{ name: "Ana Exemplo", role: "social" }] }),
}));

const { useOperationalStore } = await import("@/stores/useOperationalStore");
const { useContentStore } = await import("@/stores/useContentStore");
const { useClientsStore } = await import("@/stores/useClientsStore");
const { default: Tarefas } = await import("@/app/tarefas/Tarefas");
const { PRAZO_DESFAZER_EXCLUSAO_MS, podeExcluirTarefa } = await import("@/lib/tarefas/lixeira");

const tarefa = {
  id: "t1", title: "Arte do feed", clientId: "", clientName: "", assignedTo: "Ana Exemplo",
  role: "social", status: "pending", priority: "medium", dueDate: "2099-01-10", createdBy: "Ana Exemplo",
} as never;
const PAYLOAD = {
  timeline: {}, onboardingItems: {}, notices: [], creativeAssets: {}, socialProofs: {}, quinzReports: [], moodEntries: {}, clientAccess: {},
};
const chamadasDeExclusao = () => espias.chamar.mock.calls.filter(([url]) => url === "/api/tasks/delete");
const naLista = () => useOperationalStore.getState().tasks.map((t) => t.id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  espias.chamar.mockReset(); espias.toastOk.mockReset(); espias.toastErro.mockReset(); espias.confirmar.mockReset();
  vi.spyOn(window, "confirm").mockImplementation(() => { espias.confirmar(); return true; });
  useOperationalStore.setState({ tasks: [tarefa], initialized: true, loadError: null, tarefasErro: null });
  useContentStore.setState({ contentCards: [], designRequests: [], initialized: true, loadError: false });
  useClientsStore.setState({ clients: [], initialized: true, erro: null, loading: false });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function excluirPelaTela() {
  render(<Tarefas />);
  fireEvent.click(screen.getByRole("button", { name: "Excluir a tarefa Arte do feed" }));
}

describe("excluir tarefa com Desfazer (B17)", () => {
  it("o erro original: chamava o servidor na hora, sem volta. Agora some da tela e o aviso traz 'Desfazer'", () => {
    excluirPelaTela();
    expect(naLista()).toEqual([]);
    expect(chamadasDeExclusao()).toHaveLength(0);
    const [msg, opcoes] = espias.toastOk.mock.calls[0];
    expect(msg).toBe("Tarefa excluída");
    expect(opcoes.action.label).toBe("Desfazer");
    expect(opcoes.duration).toBe(PRAZO_DESFAZER_EXCLUSAO_MS);
    expect(espias.confirmar).not.toHaveBeenCalled();
  });

  it("Desfazer no prazo: a tarefa volta e o servidor nunca é chamado", async () => {
    excluirPelaTela();
    act(() => { espias.toastOk.mock.calls[0][1].action.onClick(); });
    expect(naLista()).toEqual(["t1"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(PRAZO_DESFAZER_EXCLUSAO_MS + 100); });
    expect(chamadasDeExclusao()).toHaveLength(0);
  });

  it("sem Desfazer: quando o aviso some, o servidor é chamado", async () => {
    espias.chamar.mockResolvedValue({ ok: true, data: { success: true, lixeira: true }, erro: null, status: 200 });
    excluirPelaTela();
    await act(async () => { await vi.advanceTimersByTimeAsync(PRAZO_DESFAZER_EXCLUSAO_MS); });
    expect(chamadasDeExclusao()).toEqual([["/api/tasks/delete", { id: "t1" }]]);
    expect(naLista()).toEqual([]);
  });

  it("o servidor recusa (sem permissão): a tarefa volta e o motivo aparece", async () => {
    espias.chamar.mockResolvedValue({ ok: false, data: null, erro: "Só quem criou a tarefa, quem é responsável por ela ou a gestão pode excluir.", status: 403 });
    excluirPelaTela();
    await act(async () => { await vi.advanceTimersByTimeAsync(PRAZO_DESFAZER_EXCLUSAO_MS); });
    expect(naLista()).toEqual(["t1"]);
    expect(espias.toastErro.mock.calls[0][0]).toMatch(/Só quem criou a tarefa/);
  });

  it("uma recarga no prazo do Desfazer não faz a tarefa reaparecer", async () => {
    excluirPelaTela();
    espias.chamar.mockResolvedValueOnce({ ok: true, data: { ...PAYLOAD, tasks: [tarefa], tarefasErro: null }, erro: null, status: 200 });
    await act(async () => { await useOperationalStore.getState().recarregar(); });
    expect(naLista()).toEqual([]);
    // Limpa a exclusão pendente (o estado do prazo é do módulo do store).
    act(() => { useOperationalStore.getState().desfazerExclusao("t1"); });
  });
});

describe("quem pode excluir (B17)", () => {
  it("criou, é responsável (também no papel) ou é gestão", () => {
    const t = { criadaPor: "Carla Exemplo", atribuidaA: "designer", dono: "Bruna Exemplo" };
    expect(podeExcluirTarefa({ gestao: false, nome: "Carla Exemplo" }, t)).toBe(true);
    expect(podeExcluirTarefa({ gestao: false, nome: "bruna exemplo" }, t)).toBe(true);
    expect(podeExcluirTarefa({ gestao: true, nome: null }, t)).toBe(true);
    expect(podeExcluirTarefa({ gestao: false, nome: "Ana Exemplo" }, t)).toBe(false);
    expect(podeExcluirTarefa({ gestao: false, nome: null }, t)).toBe(false);
  });
});
