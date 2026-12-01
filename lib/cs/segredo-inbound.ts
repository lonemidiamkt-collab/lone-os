// lib/cs/segredo-inbound.ts — o segredo do webhook da Evolution em /api/cs/inbound (auditoria 01/12/2026).
//
// O certo é o header `x-cs-secret`. A Evolution ainda está configurada com `?secret=` NA URL, e URL
// fica gravada no log de acesso do nginx (e de qualquer proxy no caminho) — o segredo vazava ali.
// Enquanto a troca na Evolution não é feita, a URL continua aceita, mas cada uso deixa um aviso no log
// (sem o segredo, claro) para dar para ver quando ela parou de chegar.
//
// TODO(seguranca): RETIRAR o fallback `?secret=` depois que o webhook da Evolution mandar o header
// x-cs-secret (passo a passo no relatório da auditoria de 01/12/2026). Basta apagar o bloco marcado
// "FALLBACK DA URL" abaixo e o teste correspondente em tests/cs-segredo-inbound.test.ts.

import { createHash, timingSafeEqual } from "crypto";

export type ViaDoSegredo = "header" | "url";
export type ConferenciaDoSegredo = { ok: true; via: ViaDoSegredo } | { ok: false; motivo: "sem_config" | "ausente" | "errado" };

export const HEADER_SEGREDO = "x-cs-secret";

/**
 * Compara em tempo constante, inclusive no tamanho: os dois lados viram SHA-256 antes do
 * timingSafeEqual (comparar Buffers de tamanhos diferentes direto revelaria o tamanho do segredo).
 */
export function segredoConfere(recebido: string, esperado: string): boolean {
  if (!esperado) return false;
  const a = createHash("sha256").update(recebido, "utf8").digest();
  const b = createHash("sha256").update(esperado, "utf8").digest();
  return timingSafeEqual(a, b);
}

/** Confere o segredo do pedido: header primeiro; a URL só como fallback temporário. */
export function conferirSegredoInbound(
  headers: Headers,
  query: URLSearchParams,
  esperado: string | undefined,
): ConferenciaDoSegredo {
  if (!esperado) return { ok: false, motivo: "sem_config" };
  const doHeader = headers.get(HEADER_SEGREDO);
  if (doHeader) return segredoConfere(doHeader, esperado) ? { ok: true, via: "header" } : { ok: false, motivo: "errado" };

  // ── FALLBACK DA URL (retirar — ver o topo do arquivo) ──
  const daUrl = query.get("secret");
  if (daUrl) return segredoConfere(daUrl, esperado) ? { ok: true, via: "url" } : { ok: false, motivo: "errado" };
  // ── fim do fallback ──

  return { ok: false, motivo: "ausente" };
}

// Um aviso por janela, não um por mensagem: o webhook recebe centenas por hora e o log viraria só isso.
const JANELA_AVISO_MS = 10 * 60_000;
let ultimoAviso = 0;

/** Registra (no máximo a cada 10 min) que o segredo chegou pela URL. Devolve se avisou agora. */
export function avisarSegredoNaUrl(agora: number = Date.now(), log: (m: string) => void = console.warn): boolean {
  if (agora - ultimoAviso < JANELA_AVISO_MS) return false;
  ultimoAviso = agora;
  log(`[CS/inbound] segredo chegou pela URL (?secret=) — fica no log do nginx. Troque o webhook da Evolution para o header ${HEADER_SEGREDO} e retire o fallback (lib/cs/segredo-inbound.ts).`);
  return true;
}

/** Só para teste: zera a janela do aviso. */
export function _zerarAvisoParaTeste(): void { ultimoAviso = 0; }
