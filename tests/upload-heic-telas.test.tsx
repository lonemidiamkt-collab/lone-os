// HEIC nas telas (Onda 1.1): a arte do card sobe em JPEG, a foto ruim não derruba as outras, e o HEIC já
// guardado vira um cartão em vez de imagem quebrada.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({ chamar: vi.fn(), converter: vi.fn() }));
vi.mock("@/lib/api/chamar", () => ({ chamar: m.chamar }));
vi.mock("@/lib/upload/converter-heic", () => ({ heicParaJpeg: m.converter }));
const { default: CardArtAttachments } = await import("@/components/kanban/CardArtAttachments");
const { default: CampoReferencias } = await import("@/components/social/CampoReferencias");
const { default: ImagemGuardada } = await import("@/components/shared/ImagemGuardada");

const HEIC = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0, 0x6d, 0x69, 0x66, 0x31, 0x68, 0x65, 0x69, 0x63]);
const heic = (n: string) => new File([HEIC as BlobPart], n, { type: "" }); // como o Windows manda

beforeEach(() => {
  m.chamar.mockReset(); m.converter.mockReset();
  m.converter.mockImplementation(async (f: File) => {
    if (f.name.startsWith("ruim")) throw new Error("bad seek");
    return new File(["jpg"], f.name.replace(/heic$/i, "jpg"), { type: "image/jpeg" });
  });
  m.chamar.mockResolvedValue({ ok: true, status: 200, erro: null, data: { attachments: [] } });
  URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn();
});

describe("arte do card", () => {
  it("escolher 2 HEIC, 1 ruim: sobe o bom em JPEG e diz qual não deu", async () => {
    const { container } = render(<CardArtAttachments cardId="c1" existingAttachments={[]} onAttachmentsChange={() => {}} tipo="entrega" />);
    const campo = container.querySelector<HTMLInputElement>("input[type=file]")!;
    expect(campo.accept).toMatch(/\.heic/);
    fireEvent.change(campo, { target: { files: [heic("IMG_1.HEIC"), heic("ruim.heic")] } });
    await waitFor(() => expect(m.chamar).toHaveBeenCalledWith("/api/upload-art", expect.anything()));
    const fd = m.chamar.mock.calls.find((c) => c[0] === "/api/upload-art")![1] as FormData;
    expect((fd.getAll("file") as File[]).map((f) => f.name)).toEqual(["IMG_1.jpg"]);
    expect(fd.get("tipo")).toBe("entrega");
    expect(await screen.findByRole("alert")).toHaveTextContent(/"ruim\.heic" é uma foto HEIC/);
  });
  it("só HEIC ruim: nada sobe e o motivo fica na tela", async () => {
    const { container } = render(<CardArtAttachments cardId="c1" existingAttachments={[]} onAttachmentsChange={() => {}} />);
    fireEvent.change(container.querySelector("input[type=file]")!, { target: { files: [heic("ruim.heic")] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/ruim\.heic/);
    expect(m.chamar).not.toHaveBeenCalledWith("/api/upload-art", expect.anything());
  });
});

describe("campo de referências", () => {
  it("aceita HEIC, diz o limite e mostra a conversão", () => {
    const aoAdicionar = vi.fn();
    const { container } = render(<CampoReferencias arquivos={[]} onChange={() => {}} onAdicionar={aoAdicionar} convertendo="Convertendo 2 de 5…" />);
    expect(screen.getByRole("status")).toHaveTextContent("Convertendo 2 de 5…");
    expect(screen.getByText(/ou HEIC \(convertemos para JPEG\)/)).toBeInTheDocument();
    fireEvent.change(container.querySelector("input[type=file]")!, { target: { files: [heic("a.heic")] } });
    expect(aoAdicionar).toHaveBeenCalledTimes(1);
  });
});

describe("HEIC já guardado", () => {
  it("imagem comum é <img>; HEIC vira cartão que converte e mostra", async () => {
    const { rerender } = render(<ImagemGuardada src="https://x/doc.jpg" alt="doc" />);
    expect(screen.getByAltText("doc")).toBeInTheDocument();
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, blob: async () => new Blob([HEIC as BlobPart]) })));
    rerender(<ImagemGuardada src="https://x/doc.heic?token=1" alt="doc" />);
    expect(screen.queryByAltText("doc")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Converter e ver/ }));
    await waitFor(() => expect(screen.getByAltText("doc")).toHaveAttribute("src", "blob:x"));
    vi.unstubAllGlobals();
  });
  it("não converteu: diz e deixa baixar e tentar de novo", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 403 })));
    render(<ImagemGuardada src="https://x/doc.heic" alt="doc" abrirSozinha />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Baixe para ver/);
    expect(screen.getByRole("button", { name: /Tentar de novo/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Baixar/ })).toBeEnabled();
    vi.unstubAllGlobals();
  });
});
