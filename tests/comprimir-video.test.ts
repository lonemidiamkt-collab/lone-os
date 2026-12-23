// tests/comprimir-video.test.ts — 23/12/2026. Como o navegador comprime o vídeo grande antes de subir.
import { describe, expect, it } from "vitest";
import { ALVO_COMPRIMIDO_MB, planoDaCompressao, precisaComprimir } from "@/lib/conteudo/comprimir-video";

const MB = 1024 * 1024;

describe("planoDaCompressao", () => {
  it("4K em pé de 60 s vira 1080×1920, 30 fps, até 8 Mbps e cabe no alvo", () => {
    const p = planoDaCompressao({ duracaoSeg: 60, largura: 2160, altura: 3840, fps: 60 });
    if ("erro" in p) throw new Error(p.erro);
    expect([p.largura, p.altura]).toEqual([1080, 1920]);
    expect(p.fps).toBe(30);
    expect(p.bitrateVideo).toBe(8_000_000);
    expect(p.estimadoMb).toBeLessThanOrEqual(ALVO_COMPRIMIDO_MB);
  });

  it("deitado 4K vira 1920×1080; 1080p não aumenta; fps até 30 fica como veio", () => {
    const deitado = planoDaCompressao({ duracaoSeg: 30, largura: 3840, altura: 2160, fps: 30 });
    if ("erro" in deitado) throw new Error(deitado.erro);
    expect([deitado.largura, deitado.altura, deitado.fps]).toEqual([1920, 1080, undefined]);
    const menor = planoDaCompressao({ duracaoSeg: 30, largura: 720, altura: 1280 });
    if ("erro" in menor) throw new Error(menor.erro);
    expect([menor.largura, menor.altura]).toEqual([720, 1280]);
  });

  it("vídeo longo baixa o bitrate para caber; longo demais pede para cortar", () => {
    const longo = planoDaCompressao({ duracaoSeg: 300, largura: 1080, altura: 1920 });
    if ("erro" in longo) throw new Error(longo.erro);
    expect(longo.bitrateVideo).toBeLessThan(8_000_000);
    expect(longo.estimadoMb).toBeLessThanOrEqual(ALVO_COMPRIMIDO_MB);
    const demais = planoDaCompressao({ duracaoSeg: 900, largura: 1080, altura: 1920 });
    expect("erro" in demais && demais.erro).toMatch(/longo demais.*Corte o vídeo/);
  });

  it("sem duração ou tamanho lidos: erro, nunca um plano inventado", () => {
    expect("erro" in planoDaCompressao({ duracaoSeg: 0, largura: 1080, altura: 1920 })).toBe(true);
    expect("erro" in planoDaCompressao({ duracaoSeg: 10, largura: 0, altura: 0 })).toBe(true);
  });

  it("só comprime acima do limite de envio", () => {
    expect(precisaComprimir(90 * MB)).toBe(false);
    expect(precisaComprimir(90 * MB + 1)).toBe(true);
  });
});
