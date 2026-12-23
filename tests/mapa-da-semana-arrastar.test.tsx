// tests/mapa-da-semana-arrastar.test.tsx — 23/12/2026. O mapa da semana como planner: arrastar o card ou o post
// programado pelo Lone OS para outro dia da mesma linha (com Desfazer) e o "+" do dia.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { statusDaEtapa } from "@/lib/conteudo/etapas";

const m = vi.hoisted(() => ({
  fetch: vi.fn(), update: vi.fn(), recarregar: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }),
  dados: null as unknown,
}));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/lib/supabase/client", () => ({ supabase: {}, REALTIME_ENABLED: false }));
vi.mock("@/lib/supabase/authed-fetch", () => ({ authedFetch: m.fetch }));
vi.mock("@/lib/context/RoleContext", () => ({ useRole: () => ({ role: "social", currentUser: "Social A" }) }));
vi.mock("@/stores/useContentStore", () => ({ useContentStore: (sel: (s: unknown) => unknown) => sel({ updateContentCard: m.update }) }));
vi.mock("@/components/social/useProgramacao", () => ({
  useProgramacao: () => ({ dados: m.dados, erro: false, recarregar: m.recarregar, salvar: vi.fn(), salvando: false }),
}));
vi.mock("@/components/social/useCriarLacuna", () => ({ useCriarLacuna: () => ({ criar: vi.fn(), criando: new Set() }) }));
vi.mock("@/components/conteudo/ArteDoCard", () => ({ default: () => <span /> }));
vi.mock("@/components/social/LeituraDaMeta", () => ({ default: () => null }));
vi.mock("@/components/social/InformarProgramacao", () => ({ default: () => null }));
vi.mock("@/components/conteudo/ProgramarPost", () => ({ default: ({ cardId }: { cardId: string }) => <p>Programar do card {cardId}</p> }));

const { default: MapaDaSemana, resumoParaProgramar } = await import("@/components/social/MapaDaSemana");

const HOJE = "2026-12-23"; // quarta
const clientes = [
  { id: "c1", name: "Loja Exemplo", postsGoal: 12, active: true, assignedSocial: "Social A" },
  { id: "c2", name: "Outra Loja", postsGoal: 12, active: true, assignedSocial: "Social A" },
] as never[];
const cards = [
  { id: "k1", title: "Post de terça", clientId: "c1", status: statusDaEtapa("com_designer"), dueDate: "2026-12-22" },
  { id: "k2", title: "Post programado", clientId: "c1", status: statusDaEtapa("com_designer"), dueDate: "2026-12-24" },
  { id: "k3", title: "Post aprovado", clientId: "c2", status: statusDaEtapa("com_cliente"), dueDate: "2026-12-24", clientApprovedAt: "2026-12-22T12:00:00Z" },
] as never[];
const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status });
const dt = () => ({ setData: vi.fn(), effectAllowed: "", dropEffect: "" });
const celula = (rotulo: RegExp) => screen.getByRole("button", { name: rotulo }).parentElement!;
const esperarArrasto = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

function montar(modo: "conferir" | "programar" = "programar") {
  render(<MapaDaSemana modo={modo} clientes={clientes} cards={cards} hoje={HOJE} podeCriar onAbrir={vi.fn()} onCliente={vi.fn()} onNovoCard={vi.fn()} onProgramarSolto={vi.fn()} />);
}

beforeEach(() => {
  m.fetch.mockReset(); m.update.mockReset().mockResolvedValue(undefined); m.recarregar.mockReset().mockResolvedValue(undefined);
  m.toast.success.mockReset(); m.toast.error.mockReset();
  m.dados = {
    ativa: true, porCliente: {}, posts: [], lidoAte: {}, meta: null,
    agendados: [{ id: "lone:k2", clientId: "c1", cardId: "k2", data: "2026-12-25", hora: "18:00", legenda: "Legenda", thumb: null, estado: "programado" }],
  };
});

describe("MapaDaSemana: arrastar", () => {
  it("card arrastado para outro dia muda a data do post e oferece Desfazer", async () => {
    montar();
    const sexta = celula(/Novo post de Loja Exemplo em Sex 25\/12/);
    fireEvent.dragStart(screen.getByTitle(/Post de terça/), { dataTransfer: dt() });
    await esperarArrasto();
    fireEvent.dragOver(sexta, { dataTransfer: dt() });
    fireEvent.drop(sexta, { dataTransfer: dt() });
    await waitFor(() => expect(m.update).toHaveBeenCalledWith("k1", { dueDate: "2026-12-25" }));
    await waitFor(() => expect(m.toast.success).toHaveBeenCalled());
    const [frase, opcoes] = m.toast.success.mock.calls[0];
    expect(frase).toBe('"Post de terça" passou para 25/12.');
    opcoes.action.onClick();
    await waitFor(() => expect(m.update).toHaveBeenLastCalledWith("k1", { dueDate: "2026-12-22" }));
  });

  it("não solta na linha de outro cliente nem em dia que já passou", async () => {
    montar();
    const outra = celula(/Novo post de Outra Loja em Sex 25\/12/);
    fireEvent.dragStart(screen.getByTitle(/Post de terça/), { dataTransfer: dt() });
    await esperarArrasto();
    fireEvent.drop(outra, { dataTransfer: dt() });
    expect(m.update).not.toHaveBeenCalled();
  });

  it("post programado pelo Lone OS: reprograma na mesma hora em outro dia", async () => {
    m.fetch.mockResolvedValue(resposta(200, { ok: true }));
    montar();
    const sabado = celula(/Novo post de Loja Exemplo em Sáb 26\/12/);
    fireEvent.dragStart(screen.getByTitle(/arraste para outro dia para reprogramar/), { dataTransfer: dt() });
    await esperarArrasto();
    fireEvent.drop(sabado, { dataTransfer: dt() });
    await waitFor(() => expect(m.fetch).toHaveBeenCalled());
    const corpo = JSON.parse(String(m.fetch.mock.calls[0][1].body));
    expect(corpo).toMatchObject({ acao: "reprogramar", cardId: "k2", publicarEm: "2026-12-26T21:00:00.000Z" });
    await waitFor(() => expect(m.toast.success.mock.calls[0][0]).toBe('"Post programado" reprogramado para 26/12 às 18:00.'));
    expect(m.recarregar).toHaveBeenCalled();
  });

  it("falha ao reprogramar aparece como falha e diz onde o post continua", async () => {
    m.fetch.mockResolvedValue(resposta(409, { error: "Já está publicando" }));
    montar();
    const sabado = celula(/Novo post de Loja Exemplo em Sáb 26\/12/);
    fireEvent.dragStart(screen.getByTitle(/arraste para outro dia para reprogramar/), { dataTransfer: dt() });
    await esperarArrasto();
    fireEvent.drop(sabado, { dataTransfer: dt() });
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith('Não reprogramei "Post programado": Já está publicando. Continua em 25/12 às 18:00.'));
    expect(m.toast.success).not.toHaveBeenCalled();
  });

  it("dia que já passou não tem o + do dia", () => {
    montar();
    expect(screen.queryByRole("button", { name: /Novo post de Loja Exemplo em Ter 22\/12/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Novo post de Loja Exemplo em Qua 23\/12/ })).toBeTruthy();
  });
});

describe("MapaDaSemana: conferir × programar", () => {
  it("no Início (conferir) só olha: sem + do dia, sem arrastar, sem Programar", () => {
    montar("conferir");
    expect(screen.queryByRole("button", { name: /Novo post de/ })).toBeNull();
    expect(screen.getByTitle(/Post de terça/).getAttribute("draggable")).not.toBe("true");
    expect(screen.queryByRole("button", { name: /^Programar / })).toBeNull();
  });

  it("na aba Programar, o card pronto tem Programar e abre o Programador do card", () => {
    montar("programar");
    fireEvent.click(screen.getByRole("button", { name: "Programar Post aprovado" }));
    expect(screen.getByText("Programar do card k3")).toBeTruthy();
    // Card ainda com o designer não tem o botão.
    expect(screen.queryByRole("button", { name: "Programar Post de terça" })).toBeNull();
  });

  it("título da programação conta o que está pronto e os dias vazios", () => {
    const d = (cards: unknown[], situacao: string | null) => ({ data: HOJE, posts: [], agendados: [], cards, situacao, lacuna: null }) as never;
    expect(resumoParaProgramar([d([{ status: statusDaEtapa("com_cliente") }], null), d([], "falta"), d([], "falta")], true)).toBe("1 post pronto para programar · 2 dias sem post");
    expect(resumoParaProgramar([d([], null)], true)).toBe("Semana programada");
  });
});
