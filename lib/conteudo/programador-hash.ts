// lib/conteudo/programador-hash.ts — impressão digital do post programado (22/12/2026). Só servidor (node:crypto).

import { createHash } from "node:crypto";
import type { Destino, FotoDoPost } from "./programador";

/**
 * Impressão digital do que vai ao ar. Muda quando muda a legenda, a versão da arte, as artes (e a ordem delas,
 * que é a ordem do carrossel) ou a conta de destino. A fila recalcula antes de publicar: diferente = reconfirmar.
 */
export function hashDaFoto(foto: Pick<FotoDoPost, "legenda" | "deliveryId" | "artes"> & Pick<Partial<FotoDoPost>, "video">, destino: Destino, contaId: string): string {
  const base = JSON.stringify({
    l: foto.legenda.trim(),
    d: foto.deliveryId ?? null,
    a: foto.artes.map((a) => a.anexoId),
    t: destino,
    c: contaId,
    // Vídeo só entra quando existe: a impressão dos posts de imagem já gravados não muda.
    ...(foto.video ? { v: foto.video.path } : {}),
  });
  return createHash("sha256").update(base).digest("hex");
}
