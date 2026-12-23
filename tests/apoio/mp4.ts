// tests/apoio/mp4.ts — monta um MP4/MOV mínimo (só as caixas que lib/meta/video.ts lê) para os testes.

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u64 = (n: number) => [...u32(Math.floor(n / 2 ** 32)), ...u32(n >>> 0)];
const txt = (s: string) => [...s].map((c) => c.charCodeAt(0));
const caixa = (tipo: string, corpo: number[]) => [...u32(8 + corpo.length), ...txt(tipo), ...corpo];

export interface OpcoesMp4 {
  marca?: string; // "isom" (MP4) ou "qt  " (MOV)
  duracaoSeg?: number;
  escala?: number;
  largura?: number;
  altura?: number;
  versao?: 0 | 1;
  /** moov depois do mdat (vídeo de celular). */
  moovNoFim?: boolean;
  /** Bytes de "vídeo" no mdat (para simular tamanho). */
  mdat?: number;
  semMoov?: boolean;
}

export function mp4(o: OpcoesMp4 = {}): Uint8Array {
  const escala = o.escala ?? 1000;
  const dur = Math.round((o.duracaoSeg ?? 15) * escala);
  const v = o.versao ?? 0;
  const mvhd = caixa("mvhd", v === 1
    ? [1, 0, 0, 0, ...u64(0), ...u64(0), ...u32(escala), ...u64(dur), ...new Array(80).fill(0)]
    : [0, 0, 0, 0, ...u32(0), ...u32(0), ...u32(escala), ...u32(dur), ...new Array(80).fill(0)]);
  const tkhd = (w: number, h: number) => caixa("tkhd", v === 1
    ? [1, 0, 0, 0, ...new Array(32).fill(0), ...new Array(52).fill(0), ...u32(w * 65536), ...u32(h * 65536)]
    : [0, 0, 0, 0, ...new Array(20).fill(0), ...new Array(52).fill(0), ...u32(w * 65536), ...u32(h * 65536)]);
  // Faixa de áudio primeiro (0×0), depois a de vídeo: o leitor tem de pular a de áudio.
  const moov = caixa("moov", [...mvhd, ...caixa("trak", tkhd(0, 0)), ...caixa("trak", tkhd(o.largura ?? 1080, o.altura ?? 1920))]);
  const ftyp = caixa("ftyp", [...txt(o.marca ?? "isom"), ...u32(512), ...txt("isomiso2")]);
  const mdat = caixa("mdat", new Array(o.mdat ?? 16).fill(7));
  const partes = o.semMoov ? [...ftyp, ...mdat] : o.moovNoFim ? [...ftyp, ...mdat, ...moov] : [...ftyp, ...moov, ...mdat];
  return Uint8Array.from(partes);
}
