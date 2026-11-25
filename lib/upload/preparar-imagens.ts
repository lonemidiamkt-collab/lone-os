// lib/upload/preparar-imagens.ts — o ponto único por onde passa toda imagem antes de subir.
//
// HEIC do iPhone vira JPEG AQUI, no navegador, antes da regra de tamanho (25/11/2026, Onda 1.1). Não
// é no servidor porque decodificar uma foto de 12 MP leva ~5 s e ~650 MB, e a VPS tem 4 GB. Uma foto
// por vez, por esse mesmo motivo. Uma foto ruim não derruba o lote: volta com o nome e o que fazer.

import { comoJpeg, formatoDoArquivo, pareceHeic, type Formato } from "./imagem";

export const MAX_MB_HEIC = 30;
export const MAX_BYTES_HEIC = MAX_MB_HEIC * 1024 * 1024;

/** Erro com frase pronta para a tela. */
export class ErroDeConversao extends Error {}

export interface Preparo {
  prontos: File[];
  recusados: { arquivo: File; motivo: string }[];
}

export interface OpcoesDoPreparo {
  /** Se não converter, o arquivo original segue (cadastro e portal: o cliente não pode ficar travado). */
  manterOriginal?: boolean;
  aoProgredir?: (atual: number, total: number) => void;
  /** Trocado nos testes. */
  converter?: (f: File) => Promise<File>;
}

export function textoConvertendo(atual: number, total: number): string {
  return total <= 1 ? "Convertendo a foto do iPhone…" : `Convertendo ${atual} de ${total}…`;
}

const COMO_RESOLVER = "Abra a foto, exporte em JPEG e mande de novo (no iPhone: Ajustes › Câmera › Formatos › Mais compatível).";

async function converterPadrao(f: File): Promise<File> {
  const { heicParaJpeg } = await import("./converter-heic");
  return heicParaJpeg(f);
}

// Fila única da página: duas telas convertendo ao mesmo tempo dobrariam a memória.
let fila: Promise<unknown> = Promise.resolve();
function naFila<T>(tarefa: () => Promise<T>): Promise<T> {
  const r = fila.then(tarefa, tarefa);
  fila = r.catch(() => undefined);
  return r;
}

/** Tipo e nome certos para o que os bytes dizem — só quando o declarado está vazio ou diz HEIC à toa. */
function corrigirRotulo(f: File, formato: Formato | null): File {
  if (!formato || !formato.startsWith("image/")) return f;
  if (f.type && !pareceHeic(f)) return f;
  const extensoes: Partial<Record<Formato, string>> = { "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/jpeg": "jpg" };
  const ext = extensoes[formato];
  if (!ext) return f;
  const nome = pareceHeic({ name: f.name }) ? comoJpeg(f.name).replace(/jpg$/, ext) : f.name;
  return new File([f], nome, { type: formato, lastModified: f.lastModified });
}

/**
 * Um arquivo só, sem nunca travar quem envia: HEIC vira JPEG; se não converter, o original segue. Para
 * documento de cadastro e material do portal — o cliente não tem como exportar em outro formato.
 */
export async function prepararOuOriginal(f: File): Promise<File> {
  const { prontos } = await prepararImagens([f], { manterOriginal: true });
  return prontos[0] ?? f;
}

/** Converte o que é HEIC, acerta o rótulo do que veio sem tipo e devolve na ordem em que chegou. */
export async function prepararImagens(arquivos: readonly File[], op: OpcoesDoPreparo = {}): Promise<Preparo> {
  const converter = op.converter ?? converterPadrao;
  const formatos = await Promise.all(arquivos.map((f) => formatoDoArquivo(f).catch(() => null)));
  const total = formatos.filter((x) => x === "image/heic").length;
  const prontos: File[] = [];
  const recusados: Preparo["recusados"] = [];
  let atual = 0;

  for (let i = 0; i < arquivos.length; i++) {
    const f = arquivos[i];
    if (formatos[i] !== "image/heic") { prontos.push(corrigirRotulo(f, formatos[i])); continue; }
    atual++;
    const n = atual;
    if (f.size > MAX_BYTES_HEIC) {
      if (op.manterOriginal) prontos.push(f);
      else recusados.push({ arquivo: f, motivo: `"${f.name}" tem mais de ${MAX_MB_HEIC} MB em HEIC — não dá para converter aqui. ${COMO_RESOLVER}` });
      continue;
    }
    try {
      prontos.push(await naFila(() => { op.aoProgredir?.(n, total); return converter(f); }));
    } catch (e) {
      if (op.manterOriginal) { prontos.push(f); continue; }
      const motivo = e instanceof ErroDeConversao ? ` (${e.message})` : "";
      recusados.push({ arquivo: f, motivo: `"${f.name}" é uma foto HEIC e não consegui converter${motivo}. ${COMO_RESOLVER}` });
    }
  }
  return { prontos, recusados };
}
