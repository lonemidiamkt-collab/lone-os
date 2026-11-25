// Salvar o card não apaga o que outra pessoa escreveu (Onda 2, 2.1). Ponta a ponta: hook da tela → store → rota
// de verdade → banco em memória.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ContentCard } from "@/lib/types";

const b = vi.hoisted(() => ({
  linha: {} as Record<string, unknown>, relogio: 0, corpos: [] as Record<string, unknown>[],
  antesDeGravar: null as null | (() => void), erro: null as null | string, semLinha: false,
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: b.toast }));
vi.mock("@/lib/obs/trilha", () => ({ trilha: () => {} }));
vi.mock("@/lib/supabase/client", () => ({ supabase: {}, REALTIME_ENABLED: false }));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ id: "u", email: "s@x.co" }) }));
vi.mock("@/lib/api/require-role", () => ({ papelDoUsuario: async () => "social", GESTAO: ["admin", "manager"] }));
vi.mock("@/lib/conteudo/producao-server", () => ({ executarTransicao: vi.fn(), lerCardEPedido: vi.fn(async () => ({ card: null, pedido: null })), nomeDoMembro: async () => "Sol" }));
vi.mock("@/lib/conteudo/avaliacao-server", () => ({ registrarAvaliacao: async () => ({ ok: true }) }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseAdmin: { from: () => {
    let patch: Record<string, unknown> | null = null; let trava: unknown;
    const c: Record<string, unknown> = {
      update: (p: Record<string, unknown>) => { patch = p; return c; },
      eq: (col: string, v: unknown) => { if (col === "updated_at") trava = v; return c; },
      is: () => c,
      select: () => (patch ? (async () => {
        b.antesDeGravar?.(); b.antesDeGravar = null;
        if (b.erro) return { data: null, error: { message: b.erro } };
        if (b.semLinha || (trava !== undefined && trava !== b.linha.updated_at)) return { data: [], error: null };
        mudarNoBanco(patch!); return { data: [{ id: "c1" }], error: null };
      })() : c),
      maybeSingle: async () => ({ data: b.semLinha ? null : { ...b.linha }, error: null }),
    };
    return c;
  } },
}));
const mudarNoBanco = (p: Record<string, unknown>) => { b.linha = { ...b.linha, ...p, updated_at: `t${++b.relogio}` }; };

const { POST } = await import("@/app/api/content-cards/update/route");
vi.mock("@/lib/supabase/authed-fetch", () => ({
  authedFetch: async (_u: string, init: RequestInit) => {
    b.corpos.push(JSON.parse(init.body as string));
    return POST(new Request("http://x", { method: "POST", body: init.body as string }) as never);
  },
}));
const { useContentStore } = await import("@/stores/useContentStore");
const { useEdicaoDoCard } = await import("@/components/conteudo/useEdicaoDoCard");
const { default: ConflitoDoCardModal } = await import("@/components/conteudo/ConflitoDoCardModal");
const { acompanharServidor, conflitosDaEdicao, corpoDoSalvar, textoDaEscolha, valoresDoCard } = await import("@/lib/conteudo/edicao-card");

const card0 = { id: "c1", title: "Post", clientId: "k", clientName: "Padaria", status: "ideas", briefing: "B1", caption: "L1", hashtags: "", dueDate: "2026-12-01" } as unknown as ContentCard;
const abrir = () => renderHook(() => useEdicaoDoCard(useContentStore((s) => s.contentCards[0])));

beforeEach(() => {
  b.linha = { title: "Post", briefing: "B1", caption: "L1", hashtags: null, observations: null, due_date: "2026-12-01", updated_at: "t0" };
  b.relogio = 0; b.corpos = []; b.antesDeGravar = null; b.erro = null; b.semLinha = false; b.toast.error.mockReset();
  useContentStore.setState({ contentCards: [{ ...card0 }] });
});

describe("salvar manda só o que mudou", () => {
  it("o cliente escreve no briefing no meio e o social salva a legenda: o briefing do cliente fica", async () => {
    const { result } = abrir();
    mudarNoBanco({ briefing: "B1 + ajuste do cliente" });
    act(() => result.current.set("caption", "L2"));
    await act(async () => { expect(await result.current.salvar()).toBe("salvo"); });
    expect(b.corpos[0]).not.toHaveProperty("briefing");
    expect(b.linha).toMatchObject({ briefing: "B1 + ajuste do cliente", caption: "L2" });
    expect(result.current.mudados).toEqual([]);
  });

  it("campo apagado vai como null; nada mudado não chama o servidor", async () => {
    const { result } = abrir();
    await act(async () => { expect(await result.current.salvar()).toBe("nada"); });
    expect(b.corpos).toEqual([]);
    act(() => result.current.set("caption", "  "));
    await act(async () => { await result.current.salvar(); });
    expect(b.corpos[0]).toMatchObject({ caption: null, base: { caption: "L1" } });
    expect(b.linha.caption).toBeNull();
  });
});

describe("dois salvam o mesmo campo", () => {
  it("409 com as duas versões, nada gravado e o texto da pessoa continua na tela", async () => {
    const { result } = abrir();
    mudarNoBanco({ caption: "L da outra pessoa" });
    act(() => result.current.set("caption", "L minha"));
    await act(async () => { expect(await result.current.salvar()).toBe("conflito"); });
    expect(b.linha.caption).toBe("L da outra pessoa");
    expect(result.current.conflitos).toEqual([{ campo: "caption", seu: "L minha", atual: "L da outra pessoa" }]);
    expect(result.current.valores.caption).toBe("L minha");
    expect(result.current.mudouPorFora).toEqual(["caption"]);
  });

  it.each([["minha", "L minha"], ["atual", "L da outra pessoa"], ["juntar", "L da outra pessoa\n\nL minha"]] as const)("escolha %s", async (escolha, fica) => {
    const { result } = abrir();
    mudarNoBanco({ caption: "L da outra pessoa" });
    act(() => result.current.set("caption", "L minha"));
    await act(async () => { await result.current.salvar(); });
    await act(async () => { expect(await result.current.resolver({ caption: escolha })).toBe("salvo"); });
    expect(b.linha.caption).toBe(fica);
    expect(result.current.valores.caption).toBe(fica);
    expect(result.current.mudados).toEqual([]);
    expect(result.current.mudouPorFora).toEqual([]);
  });

  it("alguém grava entre a leitura e a gravação: lê de novo e acusa", async () => {
    const { result } = abrir();
    act(() => result.current.set("caption", "L minha"));
    b.antesDeGravar = () => mudarNoBanco({ caption: "no último segundo" });
    await act(async () => { expect(await result.current.salvar()).toBe("conflito"); });
    expect(b.linha.caption).toBe("no último segundo");
  });

  it("outro campo gravado no meio não é conflito: grava na segunda leitura", async () => {
    const { result } = abrir();
    act(() => result.current.set("caption", "L2"));
    b.antesDeGravar = () => mudarNoBanco({ briefing: "B2" });
    await act(async () => { expect(await result.current.salvar()).toBe("salvo"); });
    expect(b.linha).toMatchObject({ caption: "L2", briefing: "B2" });
  });

  it("os dois escreveram a mesma coisa: não é conflito", async () => {
    const { result } = abrir();
    mudarNoBanco({ caption: "Igual" });
    act(() => result.current.set("caption", "Igual"));
    await act(async () => { expect(await result.current.salvar()).toBe("salvo"); });
  });
});

describe("falha não perde texto", () => {
  it("banco com erro: 500, texto na tela, card do quadro intacto", async () => {
    const { result } = abrir();
    b.erro = "timeout";
    act(() => result.current.set("caption", "L minha"));
    await act(async () => { expect(await result.current.salvar()).toBe("erro"); });
    expect(result.current.valores.caption).toBe("L minha");
    expect(useContentStore.getState().contentCards[0].caption).toBe("L1");
    expect(b.toast.error.mock.calls[0][0]).toMatch(/continua na tela/);
  });

  it("0 linhas não é sucesso (card apagado), com e sem base", async () => {
    b.semLinha = true;
    const { result } = abrir();
    act(() => result.current.set("caption", "x"));
    await act(async () => { expect(await result.current.salvar()).toBe("erro"); });
    await expect(useContentStore.getState().updateContentCard("c1", { dueDate: "2026-12-05" })).rejects.toThrow(/não existe mais/);
    expect(useContentStore.getState().contentCards[0].dueDate).toBe("2026-12-01");
  });

  it("o quadro atualiza com o card aberto: campo intocado acompanha, o que está sendo escrito não", () => {
    const { result } = abrir();
    act(() => result.current.set("caption", "escrevendo"));
    act(() => useContentStore.setState({ contentCards: [{ ...card0, briefing: "B2", caption: "L9" }] }));
    expect(result.current.valores).toMatchObject({ briefing: "B2", caption: "escrevendo" });
    expect(result.current.mudados).toEqual(["caption"]);
    expect(result.current.mudouPorFora).toEqual(["caption"]);
  });

  it("briefing antigo em HTML: abrir e salvar a legenda não conta como mudança de briefing, e a base vai como está gravada", async () => {
    b.linha.briefing = "<b>Oi</b>";
    useContentStore.setState({ contentCards: [{ ...card0, briefing: "<b>Oi</b>" }] });
    const { result } = abrir();
    expect(result.current.mudados).toEqual([]);
    act(() => result.current.set("briefing", "**Oi** gente"));
    await act(async () => { expect(await result.current.salvar()).toBe("salvo"); });
    expect(b.corpos[0]).toMatchObject({ base: { briefing: "<b>Oi</b>" } });
  });

  it("título em branco não é enviado", () => {
    const base = valoresDoCard(card0);
    expect(corpoDoSalvar({ ...base, title: "  " }, base).updates).toEqual({});
  });
});

describe("regras puras", () => {
  it("só confere o campo que vai ser gravado; null = vazio; quebra de linha do Windows não conta", () => {
    expect(conflitosDaEdicao({ caption: "a", briefing: "x" }, { caption: "b" }, { caption: "a", briefing: "y" })).toEqual([]);
    expect(conflitosDaEdicao({ caption: null }, { caption: "b" }, { caption: "" })).toEqual([]);
    expect(conflitosDaEdicao({ caption: "a\nb" }, { caption: "c" }, { caption: "a\r\nb" })).toEqual([]);
    expect(conflitosDaEdicao(undefined, { caption: "b" }, { caption: "z" })).toEqual([]);
  });
  it("juntar hashtags fica numa linha", () => {
    expect(textoDaEscolha({ campo: "hashtags", atual: "#a", seu: "#b" }, "juntar")).toBe("#a #b");
  });
  it("servidor chegou no mesmo texto: base acompanha", () => {
    const base = valoresDoCard(card0); const novo = { ...base, caption: "N" };
    expect(acompanharServidor(novo, base, novo)).toEqual({ atual: novo, base: novo, mudouPorFora: [] });
  });
});

describe("a janela da escolha", () => {
  it("só salva depois de escolher em todos os campos", async () => {
    const resolver = vi.fn(async () => "salvo");
    render(<ConflitoDoCardModal conflitos={[{ campo: "caption", seu: "A", atual: "B" }, { campo: "dueDate", seu: "2026-12-01", atual: "2026-12-02" }]} onResolver={resolver} onVoltar={vi.fn()} />);
    const botao = () => screen.getByRole("button", { name: /Falta escolher|Salvar com/ });
    expect(botao()).toBeDisabled();
    fireEvent.click(screen.getAllByLabelText("Juntar os dois")[0]);
    expect(botao()).toHaveTextContent("Falta escolher 1");
    expect(screen.getByText("02/12/2026")).toBeInTheDocument();
    fireEvent.click(screen.getAllByLabelText("Usar o que escrevi")[1]);
    fireEvent.click(botao());
    await waitFor(() => expect(resolver).toHaveBeenCalledWith({ caption: "juntar", dueDate: "minha" }));
  });
});
