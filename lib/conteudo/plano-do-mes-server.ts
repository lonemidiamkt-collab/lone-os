// lib/conteudo/plano-do-mes-server.ts — lê o planejamento do mês (content_period_plans, periodo 'AAAA-MM').
// Server-only. Falha de leitura (inclusive a migration ainda não aplicada) devolve null: quem chama
// segue sem o plano, como antes — o plano é contexto, nunca trava a legenda nem o Loninho.

import { supabaseAdmin } from "@/lib/supabase/server";
import { lerLinhaDoPlano, mesValido, type PlanoDoMes } from "@/lib/conteudo/plano-do-mes";

export const COLUNAS_PLANO = "foco, objetivo_principal, dias, observacoes, atualizado_por, updated_at";

/** O plano do mês ou null (sem plano, mês inválido ou falha de leitura). */
export async function lerPlanoDoMes(clientId: string, mes: string): Promise<PlanoDoMes | null> {
  if (!mesValido(mes)) return null;
  try {
    const { data, error } = await supabaseAdmin.from("content_period_plans").select(COLUNAS_PLANO)
      .eq("client_id", clientId).eq("periodo", mes).maybeSingle();
    if (error || !data) return null;
    return lerLinhaDoPlano(data as Record<string, unknown>, mes);
  } catch {
    return null;
  }
}

/** Lê cada mês uma vez por chamada (o lote de legendas cobre uma semana que pode virar o mês). */
export function leitorDePlanos(clientId: string) {
  const cache = new Map<string, Promise<PlanoDoMes | null>>();
  return (mes: string) => {
    if (!cache.has(mes)) cache.set(mes, lerPlanoDoMes(clientId, mes));
    return cache.get(mes)!;
  };
}
