// Enquanto a foto do iPhone converte, "Entregar" espera: o clique reentregava a versão anterior (revisão da Onda 1).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ContentCard } from "@/lib/types";

const m = vi.hoisted(() => ({ chamar: vi.fn(), converter: vi.fn(), entregar: vi.fn(), toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));
vi.mock("@/lib/api/chamar", () => ({ chamar: m.chamar }));
vi.mock("@/lib/upload/converter-heic", () => ({ heicParaJpeg: m.converter }));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/lib/obs/trilha", () => ({ trilha: () => {} }));
vi.mock("@/lib/ops/entregar-arte", () => ({ entregarArte: m.entregar, novoOperationId: () => "op-123456" }));
vi.mock("@/components/shared/SignedImage", () => ({ default: () => null }));
vi.mock("@/stores/useClientsStore", () => ({ useClientsStore: (s: (x: unknown) => unknown) => s({ clients: [] }) }));
vi.mock("@/stores/useNotificationsStore", () => ({ useNotificationsStore: (s: (x: unknown) => unknown) => s({ push: vi.fn() }) }));
vi.mock("@/stores/useContentStore", () => ({
  marcarMutacao: () => {},
  useContentStore: Object.assign((s: (x: unknown) => unknown) => s({ updateContentCard: vi.fn(async () => {}) }), { setState: vi.fn() }),
}));
const { default: EntregarArteModal } = await import("@/components/conteudo/EntregarArteModal");
const { default: CardArtAttachments } = await import("@/components/kanban/CardArtAttachments");

const HEIC = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0, 0x6d, 0x69, 0x66, 0x31, 0x68, 0x65, 0x69, 0x63]);
const heic = (n: string) => new File([HEIC as BlobPart], n, { type: "" });
const png = (n: string) => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0, 0])], n, { type: "image/png" });
const v1 = { id: "v1", card_id: "c1", url: "https://x/v1.png", path: "p", position: 0, created_at: "2026-11-01", tipo: "entrega", delivered_at: "2026-11-01" };
const card = { id: "c1", title: "Post", clientName: "Padaria", clientId: "k", status: "in_production" } as unknown as ContentCard;
let soltar: (f: File) => void;
beforeEach(() => {
  for (const f of [m.chamar, m.converter, m.entregar, m.toast.error]) f.mockReset();
  URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn();
  m.converter.mockImplementation(() => new Promise<File>((ok) => { soltar = ok; }));
  m.chamar.mockImplementation(async () => ({ ok: true, status: 200, erro: null, data: { attachments: [v1] } }));
});

describe("entregar com foto convertendo", () => {
  it("trava, diz por quê, pergunta ao fechar — e libera quando termina", async () => {
    const fechar = vi.fn();
    render(<EntregarArteModal card={card} onClose={fechar} />);
    await waitFor(() => expect(document.querySelector("input[type=file]")).toBeTruthy());
    const entregar = () => screen.getByRole("button", { name: /Entregar arte/ });
    await waitFor(() => expect(entregar()).toBeEnabled()); // a V1 já está no card: dava para reentregar
    fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [heic("v2.heic")] } });
    await waitFor(() => expect(entregar()).toBeDisabled());
    expect(await screen.findByText(/Convertendo a foto do iPhone.*O botão libera quando terminar/)).toBeInTheDocument();
    fireEvent.click(entregar());
    expect(m.entregar).not.toHaveBeenCalled();
    const perguntar = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(perguntar).toHaveBeenCalled();
    expect(fechar).not.toHaveBeenCalled();
    await act(async () => { soltar(new File(["j"], "v2.jpg", { type: "image/jpeg" })); });
    await waitFor(() => expect(entregar()).toBeEnabled());
  });

  it("fechou no meio e a conversão falhou: o motivo aparece como aviso", async () => {
    m.converter.mockImplementation(() => new Promise<File>((_, nao) => { soltar = () => nao(new Error("ruim")); }));
    const { container, unmount } = render(<CardArtAttachments cardId="c1" existingAttachments={[]} onAttachmentsChange={() => {}} />);
    fireEvent.change(container.querySelector("input[type=file]")!, { target: { files: [heic("foto.heic")] } });
    await waitFor(() => expect(m.converter).toHaveBeenCalled());
    unmount();
    await act(async () => { soltar(heic("x")); });
    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(expect.stringMatching(/"foto\.heic"/), expect.anything()));
  });

  it("carrossel: o PNG colado depois não passa na frente do HEIC que ainda converte", async () => {
    const { container } = render(<CardArtAttachments cardId="c1" existingAttachments={[]} onAttachmentsChange={() => {}} />);
    const campo = container.querySelector("input[type=file]")!;
    fireEvent.change(campo, { target: { files: [heic("capa.heic")] } });
    await waitFor(() => expect(m.converter).toHaveBeenCalled());
    fireEvent.change(campo, { target: { files: [png("pagina2.png")] } });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    const enviados = () => m.chamar.mock.calls.filter((c) => c[0] === "/api/upload-art").flatMap((c) => ((c[1] as FormData).getAll("file") as File[]).map((f) => f.name));
    expect(enviados()).toEqual([]);
    await act(async () => { soltar(new File(["j"], "capa.jpg", { type: "image/jpeg" })); });
    await waitFor(() => expect(enviados()).toEqual(["capa.jpg", "pagina2.png"]));
  });
});
