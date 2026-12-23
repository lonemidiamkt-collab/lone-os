// tests/aba-programar.test.tsx — 23/12/2026. A aba Programar na tela: a fila agrupada, o post avulso e o que
// acontece quando o perfil não programa ou a leitura falha.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({ fetch: vi.fn(), toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/lib/supabase/client", () => ({ supabase: {}, REALTIME_ENABLED: false }));
vi.mock("@/lib/supabase/authed-fetch", () => ({ authedFetch: m.fetch }));

const { default: AbaProgramar } = await import("@/components/conteudo/AbaProgramar");

const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status });
const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const FILA = {
  ligado: true, semTabela: false,
  clientes: [{ id: "c1", nome: "Loja Exemplo", instagram: true, facebook: true }, { id: "c2", nome: "Loja Sem Rede", instagram: false, facebook: false }],
  itens: [{
    grupo: "g1", ids: ["p1", "p2"], clientId: "c1", cliente: "Loja Exemplo", cardId: null, titulo: null, origem: "avulso", midia: "video",
    publicarEm: `${hoje}T23:00:00.000Z`, quando: { data: hoje, hora: "20:00" }, legenda: "Reels da semana", thumb: null, video: "https://x/v.mp4",
    programadoPor: "Social A",
    destinos: [
      { id: "p1", destino: "instagram", estado: "programado", erro: null, motivo: null, permalink: null },
      { id: "p2", destino: "facebook", estado: "falhou", erro: "A Meta recusou o vídeo.", motivo: null, permalink: null },
    ],
  }],
};

beforeEach(() => {
  m.fetch.mockReset();
  m.toast.success.mockReset();
  localStorage.clear();
});

describe("AbaProgramar", () => {
  it("mostra o post avulso de vídeo com os dois destinos e o erro do que falhou", async () => {
    m.fetch.mockResolvedValue(resposta(200, FILA));
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
    expect(await screen.findByText("Reels da semana")).toBeTruthy();
    expect(screen.getByText("Post avulso")).toBeTruthy();
    expect(screen.getByText("Vídeo")).toBeTruthy();
    expect(screen.getByText(/A Meta recusou o vídeo/)).toBeTruthy();
    // Um destino programado e outro que falhou: sem "Publicar agora" (só vale quando todos seguraram/falharam).
    expect(screen.queryByRole("button", { name: /Publicar agora/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Reprogramar/ })).toBeTruthy();
  });

  it("cancelar pede confirmação e manda os ids do grupo", async () => {
    m.fetch.mockResolvedValueOnce(resposta(200, FILA)).mockResolvedValueOnce(resposta(200, { ok: true, cancelados: 2 })).mockResolvedValue(resposta(200, FILA));
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Cancelar/ }));
    fireEvent.click(screen.getByRole("button", { name: /Sim, cancelar/ }));
    await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith("Cancelado. Nada vai sair."));
    const corpo = JSON.parse(String(m.fetch.mock.calls[1][1].body));
    expect(corpo).toMatchObject({ acao: "cancelar", ids: ["p1", "p2"] });
  });

  it("novo post: escolhe o cliente, diz o que falta e o limite antes de enviar", async () => {
    m.fetch.mockResolvedValue(resposta(200, FILA));
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Novo post/ }));
    fireEvent.change(screen.getByRole("combobox", { name: /Cliente/ }), { target: { value: "c1" } });
    expect(screen.getByText(/Falta: Envie a mídia/)).toBeTruthy();
    expect(screen.getByText(/até 25 MB, de 3 s a 15 min/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /Ver prévia/ }) as HTMLButtonElement).disabled).toBe(true);
    // Rascunho salvo no aparelho.
    expect(JSON.parse(localStorage.getItem("programar-avulso:rascunho")!)).toMatchObject({ clientId: "c1" });
  });

  it("vindo do + do mapa da semana: abre o post solto com o cliente e o dia", async () => {
    m.fetch.mockResolvedValue(resposta(200, FILA));
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} abrirCom={{ clientId: "c1", data: "2026-12-30", chave: 1 }} />);
    const cliente = (await screen.findByRole("combobox", { name: /Cliente/ })) as HTMLSelectElement;
    expect(cliente.value).toBe("c1");
    expect(JSON.parse(localStorage.getItem("programar-avulso:rascunho")!)).toMatchObject({ clientId: "c1", data: "2026-12-30" });
  });

  it("vindo do mapa com um post já começado: mantém o começado e avisa", async () => {
    localStorage.setItem("programar-avulso:rascunho", JSON.stringify({ clientId: "c2", destinos: ["instagram"], legenda: "Texto começado", data: "", hora: "", cardId: "", midias: [] }));
    m.fetch.mockResolvedValue(resposta(200, FILA));
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} abrirCom={{ clientId: "c1", data: "2026-12-30", chave: 1 }} />);
    expect(await screen.findByText(/já tinha um post começado/)).toBeTruthy();
    expect((screen.getByRole("combobox", { name: /Cliente/ }) as HTMLSelectElement).value).toBe("c2");
  });

  it("cliente sem Instagram nem Página: avisa onde ligar", async () => {
    m.fetch.mockResolvedValue(resposta(200, FILA));
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Novo post/ }));
    fireEvent.change(screen.getByRole("combobox", { name: /Cliente/ }), { target: { value: "c2" } });
    expect(screen.getByText(/Ligue em Integrações do cliente/)).toBeTruthy();
  });

  it("perfil sem permissão vê a frase do servidor; falha de leitura aparece como falha", async () => {
    m.fetch.mockResolvedValueOnce(resposta(403, { error: "Seu perfil não programa posts." }));
    const { unmount } = render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
    expect(await screen.findByText("Seu perfil não programa posts.")).toBeTruthy();
    unmount();
    m.fetch.mockResolvedValue(resposta(500, { error: "banco fora do ar" }));
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
    expect(await screen.findByText(/banco fora do ar/)).toBeTruthy();
    expect(screen.queryByText(/Nada programado/)).toBeNull();
  });
});
