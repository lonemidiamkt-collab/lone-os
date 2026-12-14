// lib/cerebro/no-prompt.ts — põe a ficha do cliente (Cérebro) no prompt de um agente, quando o interruptor dele
// está ligado.
//
// POR QUE (13/12/2026). Teste com 31 pedidos reais de produção, cada um sem e com a ficha, comparados às cegas:
// briefing de arte melhor com a ficha em 11 de 22 (pior em 1, falso alarme), erros de 33 para 24 — o ganho
// principal é o contato certo. Legenda melhor em 2 de 9, pior em nenhum. Cada agente liga separado, por uma chave
// em agency_settings com valor "on", e desliga sem deploy (qualquer outro valor = desligado).
//
// Falha ao montar a ficha não derruba o agente: ele segue com o contexto de sempre e o erro vai para o log.

import { carregarFicha } from "@/lib/cerebro/carregar";
import { fichaParaPrompt, type PerfilFicha } from "@/lib/cerebro/ficha";

/** Agentes que já sabem ler a ficha → a chave do interruptor em agency_settings. */
export const INTERRUPTOR_CEREBRO = {
  "design:briefing-arte": "cerebro_briefing_arte",
  "social:legenda": "cerebro_legenda",
} as const;
export type AgenteComFicha = keyof typeof INTERRUPTOR_CEREBRO;

export const AVISO_FONTE_UNICA =
  "(A FICHA DO CLIENTE acima é a fonte única e atual: quando algo acima dela conflitar — contato, proibições, regras, contrato — vale a ficha.)";

const CACHE_MS = 60_000;
const cache = new Map<string, { ligado: boolean; ate: number }>();

async function ligado(origem: AgenteComFicha): Promise<boolean> {
  const chave = INTERRUPTOR_CEREBRO[origem];
  const c = cache.get(chave);
  if (c && c.ate > Date.now()) return c.ligado;
  const { supabaseAdmin } = await import("@/lib/supabase/server");
  const { data, error } = await supabaseAdmin.from("agency_settings").select("value").eq("key", chave).maybeSingle();
  if (error) { console.error(`[cerebro] não li ${chave}:`, error.message); return false; }
  const v = String(data?.value ?? "").trim().toLowerCase() === "on";
  cache.set(chave, { ligado: v, ate: Date.now() + CACHE_MS });
  return v;
}

/** O bloco da ficha para o fim do prompt, ou null (interruptor desligado, sem cliente ou falha). */
export async function fichaNoPrompt(origem: AgenteComFicha, clientId: string | null | undefined, perfil: PerfilFicha): Promise<string | null> {
  if (!clientId) return null;
  try {
    if (!(await ligado(origem))) return null;
    const ficha = await carregarFicha(clientId);
    return `${fichaParaPrompt(ficha, perfil)}\n\n${AVISO_FONTE_UNICA}`;
  } catch (e) {
    console.error(`[cerebro] ficha fora do prompt de ${origem} (cliente ${clientId}):`, e instanceof Error ? e.message : e);
    return null;
  }
}

/** Só para teste. */
export function limparCacheDoCerebro(): void { cache.clear(); }
