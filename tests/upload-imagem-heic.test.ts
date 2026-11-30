// HEIC/HEIF do iPhone na área de social e design (Onda 1.1).
// Reconhecimento por bytes (nunca por file.type) e preparo do lote antes de subir.
import { describe, it, expect, vi } from "vitest";
import { ACEITA_ARTE, comoJpeg, ehHeic, formatoPelosBytes, pareceHeic, urlEhHeic } from "@/lib/upload/imagem";
import { ErroDeConversao, MAX_BYTES_HEIC, prepararImagens, textoConvertendo } from "@/lib/upload/preparar-imagens";
import { MAX_BYTES_ARTE, separarArquivos } from "@/lib/upload/limites-arte";
import { imagensDoDrop, imagensDoPaste } from "@/lib/upload/imagens-coladas";

const ascii = (s: string) => Array.from(s).map((c) => c.charCodeAt(0));
/** Cabeçalho ftyp: tamanho da caixa, "ftyp", marca, versão, marcas compatíveis. */
const ftyp = (marca: string, ...compativeis: string[]) =>
  new Uint8Array([0, 0, 0, 16 + compativeis.length * 4, ...ascii("ftyp"), ...ascii(marca), 0, 0, 0, 0, ...compativeis.flatMap(ascii), 0, 0, 0, 8]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const HEIC = ftyp("heic", "mif1", "heic");
const arq = (bytes: Uint8Array, name: string, type = "") => new File([bytes as BlobPart], name, { type });

describe("formato pelos bytes", () => {
  it.each(["heic", "heix", "hevc", "hevx", "heim", "heis"])("marca %s é HEIC", (m) => {
    expect(formatoPelosBytes(ftyp(m))).toBe("image/heic");
  });
  it("HEIF genérico (mif1/msf1) é HEIC — mas mif1 com avif dentro é AVIF", () => {
    expect(formatoPelosBytes(ftyp("mif1", "heic"))).toBe("image/heic");
    expect(formatoPelosBytes(ftyp("msf1", "hevc"))).toBe("image/heic");
    expect(formatoPelosBytes(ftyp("mif1", "avif", "miaf"))).toBe("image/avif");
    expect(formatoPelosBytes(ftyp("avif"))).toBe("image/avif");
  });
  it("HEIC não é vídeo e vídeo não é HEIC", () => {
    expect(formatoPelosBytes(ftyp("isom", "mp42"))).toBe("video/mp4");
    expect(formatoPelosBytes(ftyp("mp42"))).toBe("video/mp4");
    expect(formatoPelosBytes(ftyp("qt  "))).toBe("video/quicktime");
  });
  it("imagens comuns, PDF e lixo", () => {
    expect(formatoPelosBytes(PNG)).toBe("image/png");
    expect(formatoPelosBytes(JPEG)).toBe("image/jpeg");
    expect(formatoPelosBytes(new Uint8Array([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP")]))).toBe("image/webp");
    expect(formatoPelosBytes(new Uint8Array([...ascii("GIF89a"), 0, 0, 0, 0, 0, 0]))).toBe("image/gif");
    expect(formatoPelosBytes(new Uint8Array([...ascii("%PDF-1.7"), 0, 0, 0, 0]))).toBe("application/pdf");
    expect(formatoPelosBytes(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(formatoPelosBytes(new Uint8Array(40))).toBeNull();
  });
});

describe("reconhecer HEIC sem confiar no tipo", () => {
  it("Windows manda tipo vazio: vale a extensão para deixar entrar e os bytes para decidir", async () => {
    expect(pareceHeic({ name: "IMG_0001.HEIC", type: "" })).toBe(true);
    expect(pareceHeic({ name: "foto.heif", type: "" })).toBe(true);
    expect(pareceHeic({ name: "foto", type: "image/heic" })).toBe(true);
    expect(pareceHeic({ name: "foto.png", type: "image/png" })).toBe(false);
    expect(await ehHeic(arq(HEIC, "IMG_0001.HEIC"))).toBe(true);
  });
  it("extensão trocada: JPEG chamado .heic é JPEG; HEIC chamado .jpg é HEIC", async () => {
    expect(await ehHeic(arq(JPEG, "foto.heic", "image/heic"))).toBe(false);
    expect(await ehHeic(arq(HEIC, "foto.jpg", "image/jpeg"))).toBe(true);
  });
  it("endereço guardado", () => {
    expect(urlEhHeic("https://x.co/a/doc.heic?token=1")).toBe(true);
    expect(urlEhHeic("https://x.co/a/doc.HEIF")).toBe(true);
    expect(urlEhHeic("https://x.co/a/doc.jpg")).toBe(false);
    expect(urlEhHeic(null)).toBe(false);
  });
  it("nome do convertido e campo de arquivo que deixa escolher HEIC", () => {
    expect(comoJpeg("IMG_0001.HEIC")).toBe("IMG_0001.jpg");
    expect(comoJpeg("sem-extensao")).toBe("sem-extensao.jpg");
    expect(comoJpeg("foto.v2.heif")).toBe("foto.v2.jpg");
    expect(comoJpeg("IMG_3.jpg")).toBe("IMG_3.jpg"); // HEIC com extensão trocada
    expect(ACEITA_ARTE).toMatch(/\.heic/);
  });
});

describe("preparar o lote", () => {
  const converter = vi.fn(async (f: File) => new File([JPEG as BlobPart], comoJpeg(f.name), { type: "image/jpeg" }));

  it("HEIC vira JPEG, o resto passa igual e a ordem é mantida", async () => {
    const progresso: string[] = [];
    const r = await prepararImagens([arq(PNG, "a.png", "image/png"), arq(HEIC, "b.heic"), arq(HEIC, "c.HEIC", "image/heic")], {
      converter, aoProgredir: (n, total) => progresso.push(textoConvertendo(n, total)),
    });
    expect(r.prontos.map((f) => [f.name, f.type])).toEqual([["a.png", "image/png"], ["b.jpg", "image/jpeg"], ["c.jpg", "image/jpeg"]]);
    expect(r.recusados).toEqual([]);
    expect(progresso).toEqual(["Convertendo 1 de 2…", "Convertendo 2 de 2…"]);
  });
  it("um por vez (a conversão usa centenas de MB)", async () => {
    let juntos = 0, pico = 0;
    const lento = async (f: File) => { juntos++; pico = Math.max(pico, juntos); await new Promise((ok) => setTimeout(ok, 5)); juntos--; return new File([JPEG as BlobPart], comoJpeg(f.name), { type: "image/jpeg" }); };
    await Promise.all([
      prepararImagens([arq(HEIC, "1.heic"), arq(HEIC, "2.heic")], { converter: lento }),
      prepararImagens([arq(HEIC, "3.heic")], { converter: lento }),
    ]);
    expect(pico).toBe(1);
  });
  it("uma foto ruim não derruba o lote: diz o nome e o que fazer", async () => {
    const meio = async (f: File) => { if (f.name === "ruim.heic") throw new Error("bad seek"); return converter(f); };
    const r = await prepararImagens([arq(HEIC, "ok.heic"), arq(HEIC, "ruim.heic"), arq(PNG, "p.png", "image/png")], { converter: meio });
    expect(r.prontos.map((f) => f.name)).toEqual(["ok.jpg", "p.png"]);
    expect(r.recusados).toHaveLength(1);
    expect(r.recusados[0].motivo).toMatch(/"ruim\.heic"/);
    expect(r.recusados[0].motivo).toMatch(/JPEG/);
    expect(r.recusados[0].motivo).not.toMatch(/bad seek/);
  });
  it("cadastro e portal: se não converter, o original segue (o cliente não fica travado)", async () => {
    const quebra = async () => { throw new ErroDeConversao("x"); };
    const r = await prepararImagens([arq(HEIC, "rg.heic")], { converter: quebra, manterOriginal: true });
    expect(r.prontos.map((f) => f.name)).toEqual(["rg.heic"]);
    expect(r.recusados).toEqual([]);
  });
  it("JPEG chamado .heic não é convertido: só ganha o nome e o tipo certos", async () => {
    converter.mockClear();
    const r = await prepararImagens([arq(JPEG, "foto.heic", "image/heic")], { converter });
    expect(converter).not.toHaveBeenCalled();
    expect([r.prontos[0].name, r.prontos[0].type]).toEqual(["foto.jpg", "image/jpeg"]);
  });
  it("tipo vazio com bytes de PNG ganha o tipo (antes: 'Tipo não suportado ()')", async () => {
    const r = await prepararImagens([arq(PNG, "a.png")], { converter });
    expect(r.prontos[0].type).toBe("image/png");
  });
  it("HEIC acima de 30 MB é recusado antes de converter", async () => {
    converter.mockClear();
    const grande = arq(HEIC, "g.heic");
    Object.defineProperty(grande, "size", { value: MAX_BYTES_HEIC + 1 });
    const r = await prepararImagens([grande], { converter });
    expect(converter).not.toHaveBeenCalled();
    expect(r.recusados[0].motivo).toMatch(/30 MB/);
  });
  it("o limite de 10 MB vale para o convertido: HEIC de 14 MB que vira JPEG pequeno entra", async () => {
    const f = arq(HEIC, "g.heic");
    Object.defineProperty(f, "size", { value: 14 * 1024 * 1024 });
    const r = await prepararImagens([f], { converter });
    expect(separarArquivos(r.prontos).aceitos.map((x) => x.name)).toEqual(["g.jpg"]);
    const gordo = async (x: File) => { const j = new File([JPEG as BlobPart], comoJpeg(x.name), { type: "image/jpeg" }); Object.defineProperty(j, "size", { value: MAX_BYTES_ARTE + 1 }); return j; };
    const r2 = await prepararImagens([arq(HEIC, "h.heic")], { converter: gordo });
    expect(separarArquivos(r2.prontos).recusados[0].motivo).toMatch(/limite é 10 MB/);
  });
  it("arquivo que não é imagem passa sem mexer — a regra de cada tela decide", async () => {
    const pdf = arq(new Uint8Array([...ascii("%PDF-1.7"), 0, 0, 0, 0]), "cartao.pdf", "application/pdf");
    const r = await prepararImagens([pdf], { converter });
    expect(r.prontos[0]).toBe(pdf);
  });
});

describe("colar e arrastar deixam HEIC passar", () => {
  const heicSemTipo = arq(HEIC, "IMG_1.HEIC");
  it("arrastar com tipo vazio (Windows)", () => {
    const e = { dataTransfer: { files: [heicSemTipo, arq(PNG, "a.txt", "text/plain")] } } as unknown as React.DragEvent;
    expect(imagensDoDrop(e).map((f) => f.name)).toEqual(["IMG_1.HEIC"]);
  });
  it("colar com tipo vazio, e colar texto continua sendo do campo", () => {
    const item = (f: File | null, kind: string, type: string) => ({ kind, type, getAsFile: () => f });
    const com = { clipboardData: { items: [item(heicSemTipo, "file", "")], files: [] } } as unknown as React.ClipboardEvent;
    expect(imagensDoPaste(com).map((f) => f.name)).toEqual(["IMG_1.HEIC"]);
    const texto = { clipboardData: { items: [item(null, "string", "text/plain")], files: [] } } as unknown as React.ClipboardEvent;
    expect(imagensDoPaste(texto)).toEqual([]);
  });
});
