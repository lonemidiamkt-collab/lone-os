// lib/meta/jpeg.ts — arte do card → JPEG que a Meta aceita (22/12/2026).
//
// O Instagram só aceita JPEG de até 8 MB, entre 4:5 e 1,91:1, e baixa a imagem de um endereço público. O time
// entrega PNG (às vezes transparente), WebP e GIF. A conversão roda na hora de PROGRAMAR, não na hora de publicar:
// erro de formato aparece para quem está programando, e a VPS de 1 núcleo não converte arte de madrugada.

export const RAZAO_MIN = 0.8; // 4:5
export const RAZAO_MAX = 1.91; // 1,91:1
export const LARGURA_MIN = 320;
export const MAX_BYTES = 8 * 1024 * 1024;

export type ResultadoJpeg =
  | { ok: true; jpeg: Buffer; largura: number; altura: number }
  | { ok: false; erro: string };

/** Converte e confere. Transparência vira branco (PNG transparente viraria fundo preto no JPEG). */
export async function paraJpegDoFeed(entrada: Buffer): Promise<ResultadoJpeg> {
  const sharp = (await import("sharp")).default;
  let meta: { width?: number; height?: number };
  try {
    meta = await sharp(entrada, { animated: false }).metadata();
  } catch {
    return { ok: false, erro: "o arquivo não é uma imagem que eu consiga ler" };
  }
  const { width, height } = meta;
  if (!width || !height) return { ok: false, erro: "não consegui ler as dimensões da arte" };
  const razao = width / height;
  if (razao < RAZAO_MIN - 0.005 || razao > RAZAO_MAX + 0.005) {
    return {
      ok: false,
      erro: `a arte tem ${width}x${height} (proporção ${razao.toFixed(2)}); o feed aceita de 4:5 (0,80) a 1,91:1. Peça ao designer a versão 4:5 ou 1:1.`,
    };
  }
  if (width < LARGURA_MIN) return { ok: false, erro: `a arte tem ${width}px de largura; o Instagram pede pelo menos ${LARGURA_MIN}px.` };

  // Arte maior que 1440px de largura é reduzida pelo próprio Instagram: reduzir aqui deixa o arquivo leve.
  let pipeline = sharp(entrada, { animated: false }).rotate();
  if (width > 1440) pipeline = pipeline.resize({ width: 1440 });
  for (const qualidade of [90, 80, 70]) {
    const jpeg = await pipeline.clone().flatten({ background: "#ffffff" }).jpeg({ quality: qualidade, mozjpeg: true }).toBuffer();
    if (jpeg.length <= MAX_BYTES) {
      const fim = await sharp(jpeg).metadata();
      return { ok: true, jpeg, largura: fim.width ?? width, altura: fim.height ?? height };
    }
  }
  return { ok: false, erro: "a arte passa de 8 MB mesmo comprimida. Peça ao designer uma versão mais leve." };
}

/** Carrossel: a Meta corta todas as imagens na proporção da primeira. Misturar tamanhos estraga o post. */
export function conferirCarrossel(dimensoes: { largura: number; altura: number }[]): string | null {
  if (dimensoes.length < 2) return null;
  const base = dimensoes[0].largura / dimensoes[0].altura;
  const diferente = dimensoes.findIndex((d) => Math.abs(d.largura / d.altura - base) > 0.01);
  return diferente === -1
    ? null
    : `a arte ${diferente + 1} do carrossel tem outra proporção que a primeira; a Meta cortaria todas pela primeira. Use o mesmo tamanho em todas.`;
}
