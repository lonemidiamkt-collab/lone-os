// lib/upload/imagem.ts — que formato é este arquivo? Pelos BYTES, nunca por file.type.
// Regra pura, a mesma no navegador e no servidor (tests/upload-imagem-heic.test.ts).
//
// Por que existe (25/11/2026, Onda 1.1): foto de iPhone é HEIC. No Windows o navegador manda o HEIC
// com tipo vazio ("Tipo não suportado ()"), e o reconhecedor do /api/upload-art chamava qualquer
// arquivo com "ftyp" de MP4 — HEIC e vídeo começam igual; quem separa é a marca logo depois.

export type Formato =
  | "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/heic" | "image/avif"
  | "application/pdf" | "video/mp4" | "video/quicktime" | "video/webm";

/** Quantos bytes do começo bastam para decidir. */
export const BYTES_DO_CABECALHO = 64;

const MARCAS_HEIC = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis"]);
const MARCAS_HEIF_GENERICAS = new Set(["mif1", "msf1"]);
const MARCAS_AVIF = new Set(["avif", "avis"]);

const texto = (b: Uint8Array, de: number, ate: number) => String.fromCharCode(...Array.from(b.subarray(de, ate)));

/** Formato pelos primeiros bytes. null = não reconheci. */
export function formatoPelosBytes(b: Uint8Array): Formato | null {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && texto(b, 1, 4) === "PNG") return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (texto(b, 0, 4) === "RIFF" && texto(b, 8, 12) === "WEBP") return "image/webp";
  if (texto(b, 0, 4) === "GIF8") return "image/gif";
  if (texto(b, 0, 4) === "%PDF") return "application/pdf";
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "video/webm";
  if (texto(b, 4, 8) !== "ftyp") return null;

  const marca = texto(b, 8, 12);
  if (MARCAS_HEIC.has(marca)) return "image/heic";
  if (MARCAS_AVIF.has(marca)) return "image/avif";
  if (MARCAS_HEIF_GENERICAS.has(marca)) {
    // "mif1" é a caixa genérica: AVIF também usa. As marcas compatíveis (a partir do byte 16) dizem.
    const tamanho = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
    const fim = Math.min(b.length, tamanho || b.length);
    for (let i = 16; i + 4 <= fim; i += 4) if (MARCAS_AVIF.has(texto(b, i, i + 4))) return "image/avif";
    return "image/heic";
  }
  if (marca === "qt  ") return "video/quicktime";
  return "video/mp4";
}

const EXT_HEIC = /\.(heic|heif|hif)$/i;

/** Pela extensão ou pelo tipo declarado: serve para DEIXAR ENTRAR (accept, arrastar, colar). Quem decide são os bytes. */
export function pareceHeic(f: { name?: string | null; type?: string | null }): boolean {
  return EXT_HEIC.test(f.name ?? "") || /^image\/hei[cf]/i.test(f.type ?? "");
}

/** Formato do arquivo lendo só o começo dele. */
export async function formatoDoArquivo(f: Blob): Promise<Formato | null> {
  return formatoPelosBytes(new Uint8Array(await f.slice(0, BYTES_DO_CABECALHO).arrayBuffer()));
}

export async function ehHeic(f: Blob): Promise<boolean> {
  return (await formatoDoArquivo(f)) === "image/heic";
}

/** Endereço de um HEIC já guardado (antes da conversão existir): o Chrome e o Windows não mostram. */
export function urlEhHeic(url: string | null | undefined): boolean {
  return EXT_HEIC.test((url ?? "").split(/[?#]/)[0]);
}

/** "IMG_0001.HEIC" → "IMG_0001.jpg" (e "foto.png" que era HEIC → "foto.jpg"). */
export function comoJpeg(nome: string): string {
  return `${nome.replace(/\.(heic|heif|hif|jpe?g|png|webp|gif)$/i, "")}.jpg`;
}

/** Para somar a um `accept` que já existe. A extensão é o que faz o Windows mostrar o arquivo. */
export const ACEITA_HEIC = "image/heic,image/heif,.heic,.heif";
/** Campo de arte e referência. */
export const ACEITA_ARTE = `image/png,image/jpeg,image/webp,image/gif,${ACEITA_HEIC}`;
/** Campo de imagem qualquer. */
export const ACEITA_IMAGEM = `image/*,${ACEITA_HEIC}`;

/** A frase do servidor quando chega HEIC cru numa rota de arte (tela antiga aberta, chamada direta). */
export const ERRO_HEIC_CRU =
  "Esta foto está em HEIC (iPhone). A tela converte para JPEG antes de enviar — atualize a página (Ctrl+Shift+R) e mande de novo, ou exporte em JPEG.";
