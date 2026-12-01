// lib/meta/account-balance.ts — server-side only
// Funções puras de cálculo de saldo + fetch batch da Meta API

import { META_CONFIG } from "./config";
import { toBRTDateStr, getDateRangeBRT } from "./timezone";
import {
  evaluateAccount,
  DEFAULT_ALERT_CONFIG,
  type AlertConfig,
} from "@/lib/budgets/alert-engine";
import { metaAccountStatus } from "@/lib/budgets/account-status";

// ── Tipos ────────────────────────────────────────────────────

export interface MetaAccountFields {
  id: string;
  balance: string;          // saldo pré-pago em centavos (string)
  amount_spent: string;     // já gasto no ciclo, em centavos
  spend_cap: string | null; // teto pós-pago em centavos (null ou "0" = sem cap real)
  currency: string;
  account_status: number;   // ver lib/budgets/account-status.ts
  min_daily_budget?: string;
  funding_source_details?: {
    id?: string;
    type: number; // 1=cartão/crédito (pós-pago) 2=boleto/Pix (pré-pago)
    display_string?: string;
  } | null;
}

export interface NormalizedBalance {
  metaAccountId: string;    // "act_XXXX"
  currency: string;
  accountStatus: number;
  availableBalance: number | null; // null = não calculável (pós-pago sem cap)
  amountSpent: number;
  spendCap: number | null;
  isPrepaid: boolean;
  rawBalance: number;       // balance bruto (pré-pago) em R$
  error?: string;
}

export interface AdAccountRow {
  id: string;
  meta_account_id: string;
  is_prepaid: boolean;
  spend_cap: number | null;
}

// ── Helpers ───────────────────────────────────────────────────

function centsToReais(centavos: string | null | undefined): number {
  if (!centavos) return 0;
  const n = parseFloat(centavos);
  return Number.isFinite(n) ? n / 100 : 0;
}

/** Centavos → reais; vazio ou ilegível = null (não 0: "não veio" não é "zerado"). */
function centsToReaisOuNull(centavos: string | null | undefined): number | null {
  if (centavos == null || String(centavos).trim() === "") return null;
  const n = parseFloat(centavos);
  return Number.isFinite(n) ? n / 100 : null;
}

// Spend caps acima deste valor (em centavos) são o "ilimitado" da Meta (ex: 922337203685477)
const SPEND_CAP_INFINITY_CENTS = 10_000_000_000; // R$ 100M

// Extrai o valor numérico de funding_source_details.display_string.
// Ex: "Saldo disponível (R$2.880,80 BRL)" → 2880.80
// Essa string é exatamente o que o Gerenciador de Anúncios exibe como saldo disponível.
function parseDisplayStringBalance(displayString: string | undefined): number | null {
  if (!displayString) return null;
  const match = displayString.match(/R\$\s*([\d.,]+)/);
  if (!match) return null;
  const raw = match[1];
  // Formato pt-BR: "2.880,80" — ponto = milhar, vírgula = decimal
  if (raw.includes(",")) {
    return parseFloat(raw.replace(/\./g, "").replace(",", "."));
  }
  return parseFloat(raw.replace(/,/g, ""));
}

// ── Auto-detecção de tipo de conta ───────────────────────────

export function detectAccountType(meta: MetaAccountFields): "prepaid" | "postpaid" | "unknown" {
  const fs = meta.funding_source_details;
  if (!fs) return "unknown";
  if (fs.type === 1) return "postpaid"; // cartão de crédito
  if (fs.type === 2) return "prepaid";  // boleto / Pix / pré-pago
  // type=20: conta com saldo pré-pago creditado (Brasil) — display_string mostra o valor real
  if (fs.type === 20) return "prepaid";
  return "unknown";
}

// ── Cálculo de saldo disponível ──────────────────────────────
// Retorna null quando não é possível calcular (pós-pago sem cap definido).
// A conversão centavos→reais ocorre UMA ÚNICA VEZ aqui — tudo abaixo é em reais.

export function calculateAvailableBalance(
  isPrepaid: boolean,
  spendCap: number | null,   // já em reais (vem do DB)
  meta: MetaAccountFields,   // valores em centavos (vem da Meta API)
): number | null {
  // funding_source_details.display_string é a fonte mais precisa quando disponível —
  // é exatamente o valor que o Gerenciador de Anúncios exibe como "Saldo disponível".
  // O campo `balance` da API NÃO é o saldo da campanha para contas type=20.
  const displayBalance = parseDisplayStringBalance(meta.funding_source_details?.display_string);
  if (displayBalance !== null) return displayBalance;

  if (isPrepaid) {
    // Pré-pago sem display_string (25/10/2026, auditoria 9.9). Antes caía sempre em `balance` — que o
    // comentário acima diz NÃO ser o saldo nas contas type=20 — e `balance` vazio virava 0: saía "Saldo
    // zerado" crítico no grupo e o aviso falado, com a conta cheia. Agora só confia em `balance` na conta
    // pré-paga antiga (type=2) e quando ele veio de verdade; sem leitura confiável o saldo é null
    // ("não consegui ler o saldo"), nunca 0.
    if (meta.funding_source_details?.type !== 2) return null;
    return centsToReaisOuNull(meta.balance);
  }

  // Pós-pago: cap - gasto. Precisamos de um cap real.
  const rawCapCents = parseFloat(meta.spend_cap ?? "0");
  const hasRealCap = (spendCap !== null && spendCap > 0) ||
    (rawCapCents > 0 && rawCapCents < SPEND_CAP_INFINITY_CENTS);

  if (!hasRealCap) return null; // sem cap definido, não dá pra calcular

  const cap = spendCap ?? centsToReais(meta.spend_cap ?? null);
  const spent = centsToReais(meta.amount_spent);
  return Math.max(0, cap - spent);
}

// ── Estimativa de dias restantes ─────────────────────────────

export function estimateDaysRemaining(
  availableBalance: number | null,
  avgDailySpend: number | null,
): number | null {
  if (availableBalance === null || availableBalance <= 0) return null;
  if (!avgDailySpend || avgDailySpend <= 0) return null;
  return availableBalance / avgDailySpend;
}

export function formatDaysRemaining(days: number | null): string {
  if (days === null) return "—";
  if (days < 0) return "Negativo";
  if (days > 365) return "> 1 ano";
  if (days < 1) {
    const hours = Math.round(days * 24);
    return `~${hours}h`;
  }
  return `~${days.toFixed(1)}d`;
}

// ── Severidade ────────────────────────────────────────────────

export type BalanceSeverity = "critical" | "warning" | "ok" | "disabled" | "error";

// Delega ao motor único de alerta (lib/budgets/alert-engine). Mantém a
// assinatura legada e adiciona `monthlyBudget` (base do % de verba) e `config`.
// monthlyBudget é opcional para não quebrar chamadas antigas; quando ausente,
// vale só o paraquedas universal (saldo <= 0, dias <= 1/3) + thresholds manuais.
export function getBalanceSeverity(
  available: number | null,
  daysRemaining: number | null,
  accountStatus: number,
  warningThreshold: number | null,
  criticalThreshold: number | null,
  monthlyBudget: number | null = null,
  config: AlertConfig = DEFAULT_ALERT_CONFIG,
): BalanceSeverity {
  return evaluateAccount(
    { available, monthlyBudget, daysRemaining, accountStatus, warningThreshold, criticalThreshold },
    config,
  ).severity;
}

// ── Fetch batch da Meta API — saldos ─────────────────────────

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchWithRetry(url: string, maxRetries = 3): Promise<Response> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    if (attempt > 0) await sleep(Math.pow(2, attempt) * 1000);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);
      if (res.status === 429) {
        lastError = new Error(`Rate limit (429)`);
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(timeoutId);
      lastError = err instanceof Error ? err : new Error(String(err));
      if (lastError.name === "AbortError") lastError = new Error("Timeout Meta API (10s)");
    }
  }
  throw lastError ?? new Error("fetchWithRetry: todas tentativas falharam");
}

type BalanceEntry = MetaAccountFields | { error: string; errorJson?: string };

// Busca UMA conta isolada (forma GET simples). Usado no fallback quando o multiget
// em lote falha — o `?ids=` da Meta é tudo-ou-nada, então UMA conta sem acesso
// derruba todas. Indo conta-a-conta, só a(s) realmente sem acesso ficam com erro.
async function fetchOneBalance(token: string, id: string, fields: string): Promise<BalanceEntry> {
  const url = `${META_CONFIG.graphApiBase}/${META_CONFIG.graphApiVersion}/${id}?fields=${fields}&access_token=${token}`;
  try {
    const res = await fetchWithRetry(url);
    const json = await res.json();
    if (!res.ok) {
      const err = json?.error;
      const msg = err
        ? `${err.message} (code ${err.code}${err.error_subcode ? `, subcode ${err.error_subcode}` : ""})`
        : `HTTP ${res.status}`;
      return { error: msg, errorJson: JSON.stringify(json) };
    }
    return json as MetaAccountFields;
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export async function fetchAccountBalances(
  token: string,
  accountIds: string[],
): Promise<Map<string, BalanceEntry>> {
  const result = new Map<string, BalanceEntry>();
  if (accountIds.length === 0) return result;

  const fields = "balance,amount_spent,spend_cap,currency,account_status,min_daily_budget,funding_source_details";

  // Fallback conta-a-conta (em chunks pequenos p/ não estourar concorrência no Node).
  const fillIndividually = async (ids: string[]) => {
    const CHUNK = 5;
    for (let j = 0; j < ids.length; j += CHUNK) {
      const slice = ids.slice(j, j + CHUNK);
      const settledChunk = await Promise.all(slice.map((id) => fetchOneBalance(token, id, fields)));
      slice.forEach((id, k) => result.set(id, settledChunk[k]));
    }
  };

  const BATCH_SIZE = 50;
  // Erros transitórios da Meta: a API às vezes devolve OAuthException #200/#1/#2 etc.
  // por instabilidade momentânea (não é falta de permissão de verdade). Como as contas
  // vão num único request, sem retry um único soluço marca TODAS como "erro no Meta" e
  // dispara alarme falso no grupo. Retentamos o batch inteiro nesses casos.
  // (fetchWithRetry já cobre rede/timeout/429; aqui tratamos o erro vindo no corpo.)
  const TRANSIENT_META_CODES = new Set([1, 2, 4, 17, 32, 200, 341, 368, 613]);
  const MAX_BATCH_ATTEMPTS = 3;

  for (let i = 0; i < accountIds.length; i += BATCH_SIZE) {
    const batch = accountIds.slice(i, i + BATCH_SIZE);
    const ids = batch.join(",");
    const url = `${META_CONFIG.graphApiBase}/${META_CONFIG.graphApiVersion}/?ids=${encodeURIComponent(ids)}&fields=${fields}&access_token=${token}`;

    let settled = false;
    for (let attempt = 0; attempt < MAX_BATCH_ATTEMPTS && !settled; attempt++) {
      if (attempt > 0) await sleep(Math.pow(2, attempt) * 1500); // 3s, 6s
      try {
        const res = await fetchWithRetry(url);
        const json = await res.json();

        if (!res.ok) {
          const err = json?.error;
          const code = typeof err?.code === "number" ? err.code : null;
          const msg = err
            ? `${err.message} (code ${err.code}${err.error_subcode ? `, subcode ${err.error_subcode}` : ""})`
            : `HTTP ${res.status}`;
          if (code !== null && TRANSIENT_META_CODES.has(code) && attempt < MAX_BATCH_ATTEMPTS - 1) {
            console.warn(`[Meta API] erro transitório (code ${code}) no batch — retry ${attempt + 1}/${MAX_BATCH_ATTEMPTS - 1}`);
            continue; // tenta o batch de novo
          }
          // Lote falhou (ex.: #200 de UMA conta sem acesso envenena o multiget tudo-ou-nada).
          // Refaz conta-a-conta pra isolar a(s) culpada(s) e preservar as contas boas.
          console.warn(`[Meta API] batch falhou (${msg}) — refazendo ${batch.length} conta(s) individualmente`);
          await fillIndividually(batch);
          settled = true;
          break;
        }

        for (const id of batch) {
          result.set(id, json[id] ? (json[id] as MetaAccountFields) : { error: "Conta não encontrada na resposta" });
        }
        settled = true;
      } catch (err) {
        // Rede/timeout: fetchWithRetry já tentou 3x. Tenta conta-a-conta antes de desistir.
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[Meta API] erro de rede no batch (${msg}) — refazendo conta-a-conta`);
        await fillIndividually(batch);
        settled = true;
      }
    }
  }

  return result;
}

// ── Fetch batch de gasto do mês atual via Insights ───────────
// Retorna mapa de act_id → total gasto no mês corrente em reais
// Usa time_range explícito (1º do mês → hoje) para capturar gasto parcial de hoje.
// date_preset=this_month cobre apenas até ontem — usamos range explícito para incluir hoje.
// Campo "spend" do Insights já vem na moeda da conta (NÃO centavos).

export async function fetchBatchMonthlySpend(
  token: string,
  accountIds: string[],
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (accountIds.length === 0) return result;

  const today = toBRTDateStr(new Date()); // "YYYY-MM-DD" em BRT (não UTC — evita virar o mês às 21h)
  const firstDay = today.slice(0, 8) + "01"; // "YYYY-MM-01"
  const timeRange = encodeURIComponent(JSON.stringify({ since: firstDay, until: today }));

  const BATCH_SIZE = 50;

  for (let i = 0; i < accountIds.length; i += BATCH_SIZE) {
    const batch = accountIds.slice(i, i + BATCH_SIZE);
    const requests = batch.map((id) => ({
      method: "GET",
      relative_url: `${id}/insights?fields=spend&time_range=${timeRange}`,
    }));

    const body = new URLSearchParams();
    body.set("access_token", token);
    body.set("batch", JSON.stringify(requests));

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30_000);
      const res = await fetch(
        `${META_CONFIG.graphApiBase}/${META_CONFIG.graphApiVersion}/`,
        {
          method: "POST",
          body: body.toString(),
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          signal: controller.signal,
        },
      );
      clearTimeout(timeoutId);

      if (!res.ok) {
        console.error("[Meta] Monthly spend HTTP error:", res.status);
        continue;
      }

      const responses: Array<{ code: number; body: string } | null> = await res.json();

      for (let j = 0; j < batch.length; j++) {
        const id = batch[j];
        const item = responses[j];
        if (!item || item.code !== 200) continue;
        try {
          const data: { data?: Array<{ spend?: string }> } = JSON.parse(item.body);
          const spend = parseFloat(data.data?.[0]?.spend ?? "0");
          if (Number.isFinite(spend) && spend >= 0) result.set(id, spend);
        } catch {
          // ignora erros por conta
        }
      }
    } catch (err) {
      console.error("[Meta] Monthly spend error:", err instanceof Error ? err.message : err);
    }
  }

  return result;
}

// ── Fetch batch de gasto diário via Insights (últimos 7 dias) ─
// Retorna mapa de act_id → gastos diários em reais (mais recente por último), com ZERO nos dias
// sem linha. Conta AUSENTE do mapa = a leitura falhou; array presente = a Meta respondeu.

/** Série diária de `since` a `until` (inclusive) preenchendo com 0 os dias que a Meta não devolveu. */
export function dailySeriesFromRows(
  rows: Array<{ date_start?: string; spend?: string }>,
  since: string,
  until: string,
): number[] {
  const porDia = new Map<string, number>();
  for (const r of rows) {
    if (!r.date_start) continue;
    const v = parseFloat(r.spend ?? "0");
    porDia.set(r.date_start, Number.isFinite(v) && v > 0 ? v : 0);
  }
  const out: number[] = [];
  // Meio-dia UTC: somar dias nunca atravessa a data por causa de fuso.
  const d = new Date(`${since}T12:00:00Z`);
  const fim = new Date(`${until}T12:00:00Z`);
  while (d.getTime() <= fim.getTime() && out.length < 62) {
    out.push(porDia.get(d.toISOString().slice(0, 10)) ?? 0);
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/**
 * Resume a série diária da Meta. `undefined` (leitura falhou) → null, para quem chama manter o
 * último valor bom. Série sem gasto → média 0 (≠ "sem dado").
 *
 * A média é dos 3 ÚLTIMOS DIAS DO CALENDÁRIO, com os dias zerados contando como 0 (01/12/2026,
 * auditoria B3). Antes ela pulava os dias sem gasto e pegava os 3 últimos dias QUE GASTARAM dentro
 * da janela de 7: a conta que parou seguia com média > 0 e o aviso "sem gasto" / "conta parada" só
 * aparecia depois de 7 dias zerados.
 */
export function gastoDiario(serie: number[] | undefined): { last3: number[]; avg: number } | null {
  if (!serie) return null;
  const last3 = serie.slice(-3).map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const avg = last3.length > 0 ? last3.reduce((a, b) => a + b, 0) / last3.length : 0;
  return { last3, avg };
}

export async function fetchBatchDailySpend(
  token: string,
  accountIds: string[],
): Promise<Map<string, number[]>> {
  const result = new Map<string, number[]>();
  if (accountIds.length === 0) return result;

  const { since, until } = getDateRangeBRT(7); // 7 dias fechados, até ontem (BRT)
  const timeRange = encodeURIComponent(JSON.stringify({ since, until }));
  const BATCH_SIZE = 50;

  for (let i = 0; i < accountIds.length; i += BATCH_SIZE) {
    const batch = accountIds.slice(i, i + BATCH_SIZE);
    const requests = batch.map((id) => ({
      method: "GET",
      relative_url: `${id}/insights?fields=spend&time_range=${timeRange}&time_increment=1&limit=31`,
    }));

    const body = new URLSearchParams();
    body.set("access_token", token);
    body.set("batch", JSON.stringify(requests));

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30_000);
      const res = await fetch(
        `${META_CONFIG.graphApiBase}/${META_CONFIG.graphApiVersion}/`,
        {
          method: "POST",
          body: body.toString(),
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          signal: controller.signal,
        },
      );
      clearTimeout(timeoutId);

      if (!res.ok) {
        console.error("[Meta] Batch insights HTTP error:", res.status);
        continue;
      }

      const responses: Array<{ code: number; body: string } | null> = await res.json();

      for (let j = 0; j < batch.length; j++) {
        const id = batch[j];
        const item = responses[j];
        if (!item || item.code !== 200) continue;
        try {
          const data: { data?: Array<{ date_start?: string; spend?: string }> } = JSON.parse(item.body);
          result.set(id, dailySeriesFromRows(data.data ?? [], since, until));
        } catch {
          // corpo ilegível = leitura falhou; conta fica fora do mapa
        }
      }
    } catch (err) {
      console.error("[Meta] Batch insights error:", err instanceof Error ? err.message : err);
    }
  }

  return result;
}

// ── Status da conta Meta → label/cor ─────────────────────────

export function getAccountStatusLabel(status: number | null | undefined): string {
  return metaAccountStatus(status).label;
}
