// lib/conteudo/comprimir-video.ts — vídeo grande demais é comprimido NO NAVEGADOR antes de subir (23/12/2026).
//
// O Instagram aceita Reels de até 300 MB pela API e o envio do painel passa pela Cloudflare (100 MB por pedido), então
// um vídeo de 600 MB (4K, ou exportado com qualidade alta demais) vira 1080p H.264 de até ~80 MB no computador do
// social, sem ocupar o servidor. A Meta recomprime tudo para 1080p de qualquer jeito: a qualidade no feed quase não muda.
//
// planoDaCompressao é pura (testada). comprimirVideo usa WebCodecs (mediabunny) e só roda no navegador.

import { LIMITE_VIDEO_MB } from "@/lib/conteudo/programador";

const MB = 1024 * 1024;
/** Tamanho final buscado: abaixo do limite com folga (o tamanho real varia com o conteúdo). */
export const ALVO_COMPRIMIDO_MB = 80;
const AUDIO_BPS = 128_000;
const VIDEO_MAX_BPS = 8_000_000; // o que a Meta recomenda para 1080p
const VIDEO_MIN_BPS = 1_000_000; // abaixo disso a imagem fica ruim: melhor pedir o vídeo cortado
const LADO_CURTO = 1080, LADO_LONGO = 1920;

export interface PlanoDaCompressao {
  largura: number; altura: number; fps: number | undefined; bitrateVideo: number; bitrateAudio: number;
  /** Tamanho estimado do resultado, em MB. */
  estimadoMb: number;
}

const par = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/**
 * Como comprimir: 1080p no máximo (lado curto 1080, lado longo 1920), 30 fps se vier acima disso, e o bitrate que
 * cabe em ALVO_COMPRIMIDO_MB. Vídeo longo demais para caber com qualidade aceitável volta com `erro`.
 */
export function planoDaCompressao(v: { duracaoSeg: number; largura: number; altura: number; fps?: number | null }): PlanoDaCompressao | { erro: string } {
  if (!(v.duracaoSeg > 0) || !(v.largura > 0) || !(v.altura > 0)) return { erro: "não consegui ler a duração ou o tamanho do vídeo." };
  const escala = Math.min(1, LADO_CURTO / Math.min(v.largura, v.altura), LADO_LONGO / Math.max(v.largura, v.altura));
  const largura = par(v.largura * escala), altura = par(v.altura * escala);
  const cabe = Math.floor((ALVO_COMPRIMIDO_MB * MB * 8) / v.duracaoSeg) - AUDIO_BPS;
  const bitrateVideo = Math.min(VIDEO_MAX_BPS, cabe);
  if (bitrateVideo < VIDEO_MIN_BPS) {
    const maxMin = Math.floor((ALVO_COMPRIMIDO_MB * MB * 8) / (VIDEO_MIN_BPS + AUDIO_BPS) / 60);
    return { erro: `é longo demais para caber em ${LIMITE_VIDEO_MB} MB com boa qualidade (até uns ${maxMin} min). Corte o vídeo ou exporte em 1080p e envie de novo.` };
  }
  const fps = v.fps && v.fps > 31 ? 30 : undefined;
  const estimadoMb = Math.round((((bitrateVideo + AUDIO_BPS) * v.duracaoSeg) / 8 / MB) * 10) / 10;
  return { largura, altura, fps, bitrateVideo, bitrateAudio: AUDIO_BPS, estimadoMb };
}

/** Precisa comprimir: vídeo acima do limite de envio. */
export const precisaComprimir = (bytes: number) => bytes > LIMITE_VIDEO_MB * MB;

export interface Compressao {
  /** Resolve com o arquivo comprimido, ou com o motivo de não ter dado. */
  pronto: Promise<{ arquivo: File; mb: number } | { erro: string; cancelado?: boolean }>;
  cancelar: () => void;
}

/** Comprime no navegador. `aoAndar` recebe de 0 a 1. Sem WebCodecs (navegador antigo), devolve erro explicando. */
export function comprimirVideo(arquivo: File, aoAndar: (fracao: number) => void): Compressao {
  let cancelar = () => {};
  let cancelado = false;
  const pronto = (async () => {
    if (typeof window === "undefined" || typeof (window as unknown as { VideoEncoder?: unknown }).VideoEncoder === "undefined") {
      return { erro: `tem ${(arquivo.size / MB).toFixed(0)} MB e este navegador não consegue comprimir vídeo. Abra no Chrome ou exporte em 1080p (até ${LIMITE_VIDEO_MB} MB) e envie de novo.` };
    }
    try {
      const mb = await import("mediabunny");
      const input = new mb.Input({ source: new mb.BlobSource(arquivo), formats: mb.ALL_FORMATS });
      const faixa = await input.getPrimaryVideoTrack();
      if (!faixa) return { erro: "não tem imagem de vídeo que eu consiga ler." };
      const duracaoSeg = await input.computeDuration();
      let fps: number | null = null;
      try { fps = (await faixa.computePacketStats(120)).averagePacketRate; } catch { /* sem estatística: mantém o fps */ }
      const plano = planoDaCompressao({ duracaoSeg, largura: faixa.displayWidth, altura: faixa.displayHeight, fps });
      if ("erro" in plano) return plano;
      const alvo = new mb.BufferTarget();
      const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }), target: alvo });
      const conversao = await mb.Conversion.init({
        input, output, tracks: "primary",
        video: { width: plano.largura, height: plano.altura, fit: "contain", codec: "avc", bitrate: plano.bitrateVideo, frameRate: plano.fps, forceTranscode: true },
        audio: { codec: "aac", bitrate: plano.bitrateAudio, numberOfChannels: 2, sampleRate: 48_000 },
      });
      if (!conversao.isValid) {
        const motivo = conversao.discardedTracks.map((d) => d.reason).join(", ");
        return { erro: `não consegui converter este vídeo neste navegador${motivo ? ` (${motivo})` : ""}. Exporte em 1080p (até ${LIMITE_VIDEO_MB} MB) e envie de novo.` };
      }
      cancelar = () => { void conversao.cancel(); };
      if (cancelado) { void conversao.cancel(); return { erro: "compressão cancelada.", cancelado: true }; }
      conversao.onProgress = (p) => aoAndar(Math.max(0, Math.min(1, p)));
      await conversao.execute();
      const buffer = alvo.buffer;
      if (!buffer) return { erro: "a compressão terminou sem gerar o arquivo. Tente de novo." };
      const nome = arquivo.name.replace(/\.[^.]+$/, "") + "-1080p.mp4";
      const final = new File([buffer], nome, { type: "video/mp4" });
      if (precisaComprimir(final.size)) {
        return { erro: `mesmo comprimido ficou com ${(final.size / MB).toFixed(0)} MB, acima de ${LIMITE_VIDEO_MB} MB. Corte o vídeo e envie de novo.` };
      }
      return { arquivo: final, mb: Math.round((final.size / MB) * 10) / 10 };
    } catch (e) {
      if (cancelado) return { erro: "compressão cancelada.", cancelado: true };
      return { erro: `não consegui comprimir (${e instanceof Error ? e.message : "erro desconhecido"}). Exporte em 1080p (até ${LIMITE_VIDEO_MB} MB) e envie de novo.` };
    }
  })();
  return { pronto, cancelar: () => { cancelado = true; cancelar(); } };
}
