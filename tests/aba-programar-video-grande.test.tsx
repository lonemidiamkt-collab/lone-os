// tests/aba-programar-video-grande.test.tsx — 23/12/2026. Vídeo acima do limite: comprime no navegador com barra de
// andamento, sobe o arquivo comprimido; falha aparece no lugar do arquivo; Cancelar tira o arquivo.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({
  fetch: vi.fn(), cancelar: vi.fn(), resolver: null as null | ((v: unknown) => void), andar: null as null | ((f: number) => void),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/lib/supabase/client", () => ({ supabase: {}, REALTIME_ENABLED: false }));
vi.mock("@/lib/supabase/authed-fetch", () => ({ authedFetch: m.fetch }));
vi.mock("@/lib/conteudo/comprimir-video", () => ({
  precisaComprimir: (b: number) => b > 1000,
  comprimirVideo: (_f: File, aoAndar: (f: number) => void) => {
    m.andar = aoAndar;
    return { pronto: new Promise((r) => { m.resolver = r; }), cancelar: m.cancelar };
  },
}));

const { default: AbaProgramar } = await import("@/components/conteudo/AbaProgramar");

const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status });
const FILA = { ligado: true, semTabela: false, clientes: [{ id: "c1", nome: "Loja Exemplo", instagram: true, facebook: true }], itens: [] };
const grande = () => new File([new Uint8Array(2000)], "reels-4k.mp4", { type: "video/mp4" });

async function abrirComCliente() {
  render(<AbaProgramar cards={[]} onAbrirCard={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /Novo post/ }));
  fireEvent.click(screen.getByRole("button", { name: "Escolher cliente" }));
  fireEvent.click(screen.getByRole("button", { name: "Loja Exemplo" }));
}
const enviar = (f: File) => fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [f] } });

// No jsdom o <video> não lê metadados: simula a leitura (40 s) para a conferência de duração seguir.
URL.createObjectURL = vi.fn(() => "blob:video");
URL.revokeObjectURL = vi.fn();
Object.defineProperty(HTMLMediaElement.prototype, "src", {
  configurable: true,
  set(this: HTMLVideoElement) {
    Object.defineProperty(this, "duration", { configurable: true, value: 40 });
    setTimeout(() => this.onloadedmetadata?.(new Event("loadedmetadata")), 0);
  },
});

beforeEach(() => {
  m.resolver = null; m.andar = null;
  m.fetch.mockReset(); m.cancelar.mockReset(); m.toast.success.mockReset();
  localStorage.clear();
  m.fetch.mockImplementation(async (url: string) => url.includes("/midia")
    ? resposta(200, { midia: { tipo: "video", path: "publicacoes/avulso/c1/v.mp4", url: "https://x/v.mp4", nome: "reels-4k-1080p.mp4", duracaoSeg: 40, largura: 1080, altura: 1920 } })
    : resposta(200, FILA));
});

describe("vídeo grande no post solto", () => {
  it("comprime com andamento e sobe o arquivo comprimido", async () => {
    await abrirComCliente();
    enviar(grande());
    await waitFor(() => expect(m.andar).toBeTruthy());
    act(() => m.andar!(0.42));
    expect(await screen.findByText("42%")).toBeTruthy();
    expect(screen.getByText(/Não feche esta aba/)).toBeTruthy();
    const comprimido = new File([new Uint8Array(10)], "reels-4k-1080p.mp4", { type: "video/mp4" });
    await act(async () => m.resolver!({ arquivo: comprimido, mb: 62.5 }));
    await waitFor(() => expect(m.fetch.mock.calls.some((c) => String(c[0]).includes("/midia"))).toBe(true));
    const envio = m.fetch.mock.calls.find((c) => String(c[0]).includes("/midia"))!;
    expect((envio[1].body as FormData).get("file")).toBe(comprimido);
    expect(m.toast.success).toHaveBeenCalledWith(expect.stringMatching(/para 62\.5 MB/));
  });

  it("falha da compressão aparece no lugar do arquivo e nada sobe", async () => {
    await abrirComCliente();
    enviar(grande());
    await waitFor(() => expect(m.resolver).toBeTruthy());
    await act(async () => m.resolver!({ erro: "este navegador não consegue comprimir vídeo. Abra no Chrome." }));
    expect(await screen.findByText(/não consegue comprimir vídeo/)).toBeTruthy();
    expect(m.fetch.mock.calls.some((c) => String(c[0]).includes("/midia"))).toBe(false);
  });

  it("Cancelar para a compressão e tira o arquivo", async () => {
    await abrirComCliente();
    enviar(grande());
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancelar" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(m.cancelar).toHaveBeenCalled();
    expect(screen.queryByText("reels-4k.mp4")).toBeNull();
  });
});
