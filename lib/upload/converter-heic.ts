// lib/upload/converter-heic.ts — HEIC → JPEG no navegador. Só chega aqui por import dinâmico
// (preparar-imagens.ts): quem nunca manda HEIC não baixa a biblioteca (~3 MB).
//
// 1º o próprio navegador (Safari abre HEIC e é mais rápido); se não abrir, a biblioteca heic-to
// (libheif em Web Worker, LGPL-3.0). A versão "/csp" não usa eval. A rotação da foto é aplicada na
// decodificação; o lado maior sai com até 4096 px (cabe no canvas do iPhone e sobra para arte).

import { comoJpeg } from "./imagem";
import { MAX_BYTES_ARTE } from "./limites-arte";
import { ErroDeConversao } from "./preparar-imagens";

const LADO_MAXIMO = 4096;
const QUALIDADE = 0.9;
/** Foto muito detalhada pode passar do limite da arte a 0,9: aí vale a segunda tentativa. */
const QUALIDADE_MENOR = 0.78;
const ESPERA_MS = 90_000;

/** Cabe em LADO_MAXIMO mantendo a proporção. Não aumenta. */
export function tamanhoFinal(largura: number, altura: number, maximo = LADO_MAXIMO): { largura: number; altura: number } {
  const escala = Math.min(1, maximo / Math.max(largura, altura));
  return { largura: Math.max(1, Math.round(largura * escala)), altura: Math.max(1, Math.round(altura * escala)) };
}

async function pelaBiblioteca(f: File): Promise<ImageBitmap> {
  let heicTo: (typeof import("heic-to/csp"))["heicTo"];
  try {
    ({ heicTo } = await import("heic-to/csp"));
  } catch {
    throw new ErroDeConversao("o conversor não carregou — confira a internet e tente de novo");
  }
  return heicTo({ blob: f, type: "bitmap" });
}

async function abrir(f: File): Promise<ImageBitmap> {
  try {
    const b = await createImageBitmap(f);
    if (b.width) return b;
  } catch { /* o navegador não abre HEIC: vai pela biblioteca */ }
  return pelaBiblioteca(f);
}

/** Nenhum passo pode ficar sem resposta: a fila é uma só e uma foto presa travaria todas as telas. */
async function comEspera<T>(tarefa: Promise<T>): Promise<T> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<never>((_, recusar) => {
    relogio = setTimeout(() => recusar(new ErroDeConversao("demorou demais neste aparelho")), ESPERA_MS);
  });
  try {
    return await Promise.race([tarefa, limite]);
  } finally {
    clearTimeout(relogio);
  }
}

export async function heicParaJpeg(f: File): Promise<File> {
  const bitmap = await comEspera(abrir(f));

  const canvas = document.createElement("canvas");
  try {
    const t = tamanhoFinal(bitmap.width, bitmap.height);
    canvas.width = t.largura;
    canvas.height = t.altura;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new ErroDeConversao("faltou memória neste aparelho");
    // JPEG não tem transparência: sem o fundo, o transparente sairia preto.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, t.largura, t.altura);
    ctx.drawImage(bitmap, 0, 0, t.largura, t.altura);
    const gerar = (q: number) => comEspera(new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", q)));
    let jpeg = await gerar(QUALIDADE);
    if (jpeg && jpeg.size > MAX_BYTES_ARTE) jpeg = await gerar(QUALIDADE_MENOR);
    if (!jpeg || !jpeg.size) throw new ErroDeConversao("faltou memória neste aparelho");
    return new File([jpeg], comoJpeg(f.name || "foto"), { type: "image/jpeg", lastModified: f.lastModified });
  } finally {
    bitmap.close();
    canvas.width = 1; // devolve a memória na hora (Safari segura o canvas)
    canvas.height = 1;
  }
}
