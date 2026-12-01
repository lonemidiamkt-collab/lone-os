// lib/trafego/gasto-do-mes.ts — o gasto do mês (ad_accounts.current_month_spend) só vale no MÊS em que foi lido.
//
// POR QUE (01/12/2026, auditoria B10). `current_month_spend` não tinha marca de mês. O sync só grava o
// valor quando a leitura do mês na Meta dá certo; se ela falha (ou o sync não roda) na virada, o banco
// segue com o gasto do mês ANTERIOR. No dia 1º a tela comparava esse gasto velho com a verba do mês novo
// e mostrava "Verba estourada". Agora o sync grava junto `current_month_spend_mes` (o 1º dia do mês, em
// São Paulo, a que o valor se refere — migration 20261201120000) e toda leitura passa por aqui: valor de
// outro mês, ou sem marca, vira null = "sem leitura do mês" (a tela mostra "—"/"sync pendente"), nunca
// o número velho e nunca zero.
//
// Módulo PURO (sem Supabase), testado em tests/trafego-numeros-internos.test.ts.

/** Coluna com o mês do gasto (date, "AAAA-MM-01"). Quem lê `current_month_spend` precisa ler esta também. */
export const COLUNA_MES_DO_GASTO = "current_month_spend_mes";

/** "AAAA-MM-01" do mês corrente em São Paulo (o mesmo fuso em que o sync pede o gasto do mês à Meta). */
export function mesDoGasto(agora: Date = new Date()): string {
  const hoje = agora.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }); // "AAAA-MM-DD"
  return `${hoje.slice(0, 7)}-01`;
}

/** O gasto do mês, só se a marca for do mês corrente. Marca ausente/de outro mês → null (não sabemos). */
export function gastoDoMesValido(
  gasto: number | string | null | undefined,
  marca: string | null | undefined,
  agora: Date = new Date(),
): number | null {
  if (gasto == null) return null;
  if (!marca || String(marca).slice(0, 7) !== mesDoGasto(agora).slice(0, 7)) return null;
  const n = Number(gasto);
  return Number.isFinite(n) ? n : null;
}

/**
 * Devolve as linhas com `current_month_spend` já filtrado pelo mês (o tipo não muda, para os módulos
 * que recebem a linha seguirem iguais). Use logo depois de ler `ad_accounts`.
 */
export function comGastoDoMesValido<T extends { current_month_spend?: number | string | null; current_month_spend_mes?: string | null }>(
  linhas: readonly T[],
  agora: Date = new Date(),
): T[] {
  return linhas.map((l) => {
    const valido = gastoDoMesValido(l.current_month_spend, l.current_month_spend_mes, agora);
    return valido === l.current_month_spend ? l : { ...l, current_month_spend: valido };
  });
}
