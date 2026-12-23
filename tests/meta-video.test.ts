// @vitest-environment node
// tests/meta-video.test.ts — 23/12/2026. Formato, duração e tamanho da tela do vídeo lidos pelos bytes.

import { describe, expect, it } from "vitest";
import { formatoDoVideo, lerVideo } from "@/lib/meta/video";
import { mp4 } from "./apoio/mp4";

describe("lerVideo", () => {
  it("MP4 com moov no começo: duração e tela da faixa de vídeo (pula a de áudio)", () => {
    expect(lerVideo(mp4({ duracaoSeg: 15 }))).toEqual({ formato: "mp4", duracaoSeg: 15, largura: 1080, altura: 1920 });
  });

  it("vídeo de celular (moov no fim, depois do mdat)", () => {
    expect(lerVideo(mp4({ duracaoSeg: 42.5, moovNoFim: true, mdat: 5000 }))?.duracaoSeg).toBeCloseTo(42.5, 3);
  });

  it("MOV (marca qt) e caixas versão 1", () => {
    const v = lerVideo(mp4({ marca: "qt  ", versao: 1, duracaoSeg: 600, escala: 600, largura: 1920, altura: 1080 }));
    expect(v).toEqual({ formato: "mov", duracaoSeg: 600, largura: 1920, altura: 1080 });
  });

  it("sem moov: formato sabido, duração não", () => {
    expect(lerVideo(mp4({ semMoov: true }))).toEqual({ formato: "mp4", duracaoSeg: null, largura: null, altura: null });
  });

  it("imagem, PDF e lixo não são vídeo", () => {
    expect(formatoDoVideo(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]))).toBeNull();
    expect(formatoDoVideo(new TextEncoder().encode("%PDF-1.7 qualquer coisa"))).toBeNull();
    expect(lerVideo(new Uint8Array(4))).toBeNull();
  });

  it("caixa com tamanho corrompido não trava (para de ler)", () => {
    const b = mp4();
    b.set([0, 0, 0, 3], 32); // tamanho menor que o cabeçalho dentro do moov
    expect(() => lerVideo(b)).not.toThrow();
  });
});
