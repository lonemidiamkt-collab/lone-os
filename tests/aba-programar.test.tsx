// tests/aba-programar.test.tsx — 23/12/2026. A aba Programar na tela: a fila agrupada, o post avulso e o que
// acontece quando o perfil não programa ou a leitura falha.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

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

/** Escolhe o cliente no seletor com busca, digitando parte do nome. */
function escolherCliente(busca: string, nome: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name: /Escolher cliente|Cliente:/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Buscar cliente" }), { target: { value: busca } });
  fireEvent.click(screen.getByRole("button", { name: nome }));
}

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
    escolherCliente("exem", "Loja Exemplo");
    expect(screen.getByText(/Falta: Envie a mídia/)).toBeTruthy();
    expect(screen.getByText(/até 90 MB, de 3 s a 15 min/)).toBeTruthy();
    // Um botão só (a prévia já fica ao lado): parado enquanto falta algo.
    expect(screen.queryByRole("button", { name: /Ver prévia/ })).toBeNull();
    expect((screen.getByRole("button", { name: /Programar post/ }) as HTMLButtonElement).disabled).toBe(true);
    // Redes como botões com ícone, marcadas por padrão.
    expect(screen.getByRole("button", { name: /Instagram/, pressed: true })).toBeTruthy();
    // Rascunho salvo no aparelho.
    expect(JSON.parse(localStorage.getItem("programar-avulso:rascunho")!)).toMatchObject({ clientId: "c1" });
  });

  it("vindo do + do mapa da semana: abre o post solto com o cliente e o dia", async () => {
    m.fetch.mockResolvedValue(resposta(200, FILA));
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} abrirCom={{ clientId: "c1", data: "2026-12-30", chave: 1 }} />);
    expect(await screen.findByRole("button", { name: "Cliente: Loja Exemplo" })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("programar-avulso:rascunho")!)).toMatchObject({ clientId: "c1", data: "2026-12-30" });
  });

  it("vindo do mapa com um post já começado: mantém o começado e avisa", async () => {
    localStorage.setItem("programar-avulso:rascunho", JSON.stringify({ clientId: "c2", destinos: ["instagram"], legenda: "Texto começado", data: "", hora: "", cardId: "", midias: [] }));
    m.fetch.mockResolvedValue(resposta(200, FILA));
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} abrirCom={{ clientId: "c1", data: "2026-12-30", chave: 1 }} />);
    expect(await screen.findByText(/já tinha um post começado/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cliente: Loja Sem Rede" })).toBeTruthy();
  });

  it("busca de cliente ignora acento e maiúscula e diz quando não acha", async () => {
    m.fetch.mockResolvedValue(resposta(200, FILA));
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Novo post/ }));
    fireEvent.click(screen.getByRole("button", { name: "Escolher cliente" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Buscar cliente" }), { target: { value: "LÓJA EX" } });
    expect(screen.getByRole("button", { name: "Loja Exemplo" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Loja Sem Rede/ })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Buscar cliente" }), { target: { value: "zzz" } });
    expect(screen.getByText(/Nenhum cliente com/)).toBeTruthy();
  });

  it("Revisar com IA: mostra o que achou e troca a legenda só no clique, com Desfazer", async () => {
    m.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/revisar")) return resposta(200, { aprovado: false, resumo: "erro de digitação", problemas: [{ gravidade: "media", area: "legenda", detalhe: "\"promoçao\" sem til", sugestao: "promoção" }], legenda_corrigida: "Nova promoção!", nota: "Sem imagem (ou é vídeo): revisei só a legenda." });
      if (url.includes("conferir-legenda")) return resposta(200, { conferencia: { itens: [], nivel: "ok" } });
      return resposta(200, FILA);
    });
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Novo post/ }));
    escolherCliente("exem", "Loja Exemplo");
    const caixa = screen.getByRole("textbox", { name: /Legenda/ }) as HTMLTextAreaElement;
    fireEvent.change(caixa, { target: { value: "Nova promoçao!" } });
    fireEvent.click(screen.getByRole("button", { name: /Revisar com IA/ }));
    expect(await screen.findByText(/Vale ajustar: erro de digitação/)).toBeTruthy();
    const pedido = m.fetch.mock.calls.find((c) => String(c[0]).includes("/revisar"))!;
    expect(JSON.parse(String(pedido[1].body))).toMatchObject({ clientId: "c1", legenda: "Nova promoçao!" });
    expect(caixa.value).toBe("Nova promoçao!"); // nada muda sozinho
    fireEvent.click(screen.getByRole("button", { name: /Usar esta legenda/ }));
    expect(caixa.value).toBe("Nova promoção!");
    const [, opcoes] = m.toast.success.mock.calls.at(-1)!;
    act(() => opcoes.action.onClick());
    expect(caixa.value).toBe("Nova promoçao!");
  });

  it("Revisar com IA que falha aparece como falha", async () => {
    m.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/revisar")) return resposta(503, { error: "A IA não está configurada no servidor. Avise a gestão." });
      if (url.includes("conferir-legenda")) return resposta(200, { conferencia: { itens: [], nivel: "ok" } });
      return resposta(200, FILA);
    });
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Novo post/ }));
    escolherCliente("exem", "Loja Exemplo");
    fireEvent.change(screen.getByRole("textbox", { name: /Legenda/ }), { target: { value: "Oi" } });
    fireEvent.click(screen.getByRole("button", { name: /Revisar com IA/ }));
    expect(await screen.findByText(/Revisão com IA: A IA não está configurada/)).toBeTruthy();
  });

  it("Gerar legenda com IA pelo tema: preenche com as hashtags, mostra a nota e troca texto existente só com Desfazer", async () => {
    m.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/publicacoes/legenda")) return resposta(200, { legenda: "Chegou a coleção nova!", hashtags: "#moda #verao", nota: "Sem imagem (ou é vídeo): escrita pelo tema.", conferencia: { itens: [], nivel: "ok" } });
      return resposta(200, FILA);
    });
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Novo post/ }));
    escolherCliente("exem", "Loja Exemplo");
    const botao = screen.getByRole("button", { name: /Gerar legenda com IA/ }) as HTMLButtonElement;
    expect(botao.disabled).toBe(true); // sem imagem e sem tema não há do que falar
    fireEvent.change(screen.getByRole("textbox", { name: /Tema do post/ }), { target: { value: "coleção de verão" } });
    const caixa = screen.getByRole("textbox", { name: /Legenda/ }) as HTMLTextAreaElement;
    fireEvent.change(caixa, { target: { value: "Rascunho meu" } });
    fireEvent.click(botao);
    expect(await screen.findByText(/escrita pelo tema/)).toBeTruthy();
    expect(caixa.value).toBe("Chegou a coleção nova!\n\n#moda #verao");
    const pedido = m.fetch.mock.calls.find((c) => String(c[0]).includes("/publicacoes/legenda"))!;
    expect(JSON.parse(String(pedido[1].body))).toMatchObject({ clientId: "c1", tema: "coleção de verão", imagens: [] });
    const [, opcoes] = m.toast.success.mock.calls.at(-1)!;
    act(() => opcoes.action.onClick());
    expect(caixa.value).toBe("Rascunho meu");
    expect(screen.queryByText(/escrita pelo tema/)).toBeNull(); // a nota some quando o texto não é mais o gerado
  });

  it("Gerar legenda que falha aparece como falha e não mexe no texto", async () => {
    m.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/publicacoes/legenda")) return resposta(502, { error: "Não consegui ver a imagem agora. Tente de novo ou escreva o tema do post." });
      return resposta(200, FILA);
    });
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Novo post/ }));
    escolherCliente("exem", "Loja Exemplo");
    fireEvent.change(screen.getByRole("textbox", { name: /Tema do post/ }), { target: { value: "x" } });
    const caixa = screen.getByRole("textbox", { name: /Legenda/ }) as HTMLTextAreaElement;
    fireEvent.change(caixa, { target: { value: "Meu texto" } });
    fireEvent.click(screen.getByRole("button", { name: /Gerar legenda com IA/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Não consegui ver a imagem/);
    expect(caixa.value).toBe("Meu texto");
  });

  it("emoji entra no cursor; hashtag do cliente entra e sai com um clique; ficha sem emoji avisa", async () => {
    m.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/publicacoes/hashtags")) return resposta(200, { daFicha: ["#lojaexemplo"], usadas: ["#verao"], usaEmoji: false });
      return resposta(200, FILA);
    });
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Novo post/ }));
    escolherCliente("exem", "Loja Exemplo");
    const caixa = screen.getByRole("textbox", { name: /Legenda/ }) as HTMLTextAreaElement;
    fireEvent.change(caixa, { target: { value: "Oi gente" } });
    caixa.setSelectionRange(2, 2);
    fireEvent.click(screen.getByRole("button", { name: "Emoji" }));
    fireEvent.click(screen.getByRole("button", { name: "Inserir 🔥" }));
    expect(caixa.value).toBe("Oi🔥 gente");
    expect(await screen.findByText(/pede legenda sem emoji/)).toBeTruthy();
    const tag = await screen.findByRole("button", { name: "#lojaexemplo" });
    fireEvent.click(tag);
    expect(caixa.value).toBe("Oi🔥 gente\n\n#lojaexemplo");
    expect(tag.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "#verao" }));
    expect(caixa.value).toBe("Oi🔥 gente\n\n#lojaexemplo #verao");
    fireEvent.click(tag);
    expect(caixa.value).toBe("Oi🔥 gente\n\n#verao");
  });

  it("hashtags que não leram aparecem como falha, com Tentar de novo", async () => {
    m.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/publicacoes/hashtags")) return resposta(500, { error: "banco fora" });
      return resposta(200, FILA);
    });
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Novo post/ }));
    escolherCliente("exem", "Loja Exemplo");
    expect((await screen.findByText(/Não consegui ler as hashtags do cliente \(banco fora\)/))).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
  });

  it("cliente sem Instagram nem Página: avisa onde ligar", async () => {
    m.fetch.mockResolvedValue(resposta(200, FILA));
    render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Novo post/ }));
    escolherCliente("sem", /^Loja Sem Rede/);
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
