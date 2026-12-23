// lib/meta/video.ts — lê formato, duração e tamanho da tela de um vídeo MP4/MOV pelos bytes (23/12/2026).
//
// Sem ffprobe no servidor: MP4 e MOV são a mesma família (caixas "atom" com tamanho + tipo). A duração está na
// caixa mvhd (dentro de moov) e o tamanho da tela na tkhd da faixa de vídeo. Quem manda são os bytes, não o nome
// do arquivo nem o tipo que o navegador declarou (o mesmo princípio de lib/upload/imagem.ts).
//
// Puro: nada de rede nem banco.

export type FormatoVideo = "mp4" | "mov";

/** "ftyp" na posição 4. Marca "qt  " = QuickTime (MOV); o resto da família (isom, mp42, avc1, M4V…) = MP4. */
export function formatoDoVideo(buf: Uint8Array): FormatoVideo | null {
  if (buf.length < 12) return null;
  if (texto(buf, 4, 4) !== "ftyp") {
    // MOV antigo pode começar direto por moov/mdat/wide/free.
    const t = texto(buf, 4, 4);
    return ["moov", "mdat", "wide", "free", "skip"].includes(t) ? "mov" : null;
  }
  return texto(buf, 8, 4) === "qt  " ? "mov" : "mp4";
}

export const MIME_DO_FORMATO: Record<FormatoVideo, string> = { mp4: "video/mp4", mov: "video/quicktime" };

export interface InfoVideo {
  formato: FormatoVideo;
  /** Segundos (com fração); null se a caixa mvhd não foi achada (arquivo cortado ou moov no fim além do lido). */
  duracaoSeg: number | null;
  largura: number | null;
  altura: number | null;
}

export function lerVideo(buf: Uint8Array): InfoVideo | null {
  const formato = formatoDoVideo(buf);
  if (!formato) return null;
  const moov = acharCaixa(buf, 0, buf.length, "moov");
  if (!moov) return { formato, duracaoSeg: null, largura: null, altura: null };
  return { formato, duracaoSeg: duracao(buf, moov), ...tela(buf, moov) };
}

// ─── Caixas ────────────────────────────────────────────────────────────────

interface Caixa { inicio: number; dados: number; fim: number }

function texto(buf: Uint8Array, at: number, n: number): string {
  let s = "";
  for (let i = 0; i < n && at + i < buf.length; i++) s += String.fromCharCode(buf[at + i]);
  return s;
}

function u32(buf: Uint8Array, at: number): number {
  return ((buf[at] << 24) >>> 0) + (buf[at + 1] << 16) + (buf[at + 2] << 8) + buf[at + 3];
}

function u64(buf: Uint8Array, at: number): number {
  return u32(buf, at) * 2 ** 32 + u32(buf, at + 4);
}

/** Procura a primeira caixa `tipo` entre [de, ate), só no nível de cima desse trecho. */
function acharCaixa(buf: Uint8Array, de: number, ate: number, tipo: string): Caixa | null {
  for (const c of caixas(buf, de, ate)) if (texto(buf, c.inicio + 4, 4) === tipo) return c;
  return null;
}

function* caixas(buf: Uint8Array, de: number, ate: number): Generator<Caixa> {
  let at = de;
  while (at + 8 <= ate) {
    let tamanho = u32(buf, at);
    let cabeca = 8;
    if (tamanho === 1) {
      if (at + 16 > ate) return;
      tamanho = u64(buf, at + 8);
      cabeca = 16;
    } else if (tamanho === 0) {
      tamanho = ate - at; // vai até o fim
    }
    if (tamanho < cabeca) return; // arquivo corrompido: para de ler em vez de andar em círculo
    const fim = Math.min(at + tamanho, ate);
    yield { inicio: at, dados: at + cabeca, fim };
    at += tamanho;
  }
}

function duracao(buf: Uint8Array, moov: Caixa): number | null {
  const mvhd = acharCaixa(buf, moov.dados, moov.fim, "mvhd");
  if (!mvhd) return null;
  const v = buf[mvhd.dados];
  // versão 0: criação(4) modificação(4) escala(4) duração(4); versão 1: 8, 8, 4, 8.
  const escala = v === 1 ? u32(buf, mvhd.dados + 4 + 16) : u32(buf, mvhd.dados + 4 + 8);
  const dur = v === 1 ? u64(buf, mvhd.dados + 4 + 20) : u32(buf, mvhd.dados + 4 + 12);
  if (!escala || mvhd.dados + 32 > mvhd.fim) return null;
  return dur / escala;
}

/** Tamanho da tela: tkhd da primeira faixa com largura e altura (a de áudio tem 0×0). Ponto fixo 16.16. */
function tela(buf: Uint8Array, moov: Caixa): { largura: number | null; altura: number | null } {
  for (const trak of caixas(buf, moov.dados, moov.fim)) {
    if (texto(buf, trak.inicio + 4, 4) !== "trak") continue;
    const tkhd = acharCaixa(buf, trak.dados, trak.fim, "tkhd");
    if (!tkhd) continue;
    const v = buf[tkhd.dados];
    const base = tkhd.dados + (v === 1 ? 4 + 32 + 52 : 4 + 20 + 52);
    if (base + 8 > tkhd.fim) continue;
    const largura = Math.round(u32(buf, base) / 65536);
    const altura = Math.round(u32(buf, base + 4) / 65536);
    if (largura > 0 && altura > 0) return { largura, altura };
  }
  return { largura: null, altura: null };
}
