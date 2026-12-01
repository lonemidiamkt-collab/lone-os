/* eslint-disable @typescript-eslint/no-explicit-any */
// lib/meta/insights-server.ts — a busca de insights de campanha da Meta (server-side).
// Usada pelo PDF semanal de tráfego (lib/traffic/weekly-report.ts) e pela aba Anúncios Meta
// (lib/trafego/anuncios-server.ts). Desde a Leva 4 é a ÚNICA cópia: a do navegador (useMetaAds.ts)
// saiu junto com as chamadas à Meta pelo browser.

import { countMessagesFromActions } from "@/lib/meta/messages";
import { metaJson } from "@/lib/meta/fetch";
import { lerPublico, type LinhaDemografia } from "@/lib/meta/publico";
import { GRAPH_URL } from "./config";

export class TokenExpiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TokenExpiredError";
  }
}

function isMetaAuthError(status: number, body: { error?: { code?: number } }): boolean {
  return status === 401 || status === 400 && body?.error?.code === 190;
}

const LEAD_ACTION_TYPES = [
  "lead",
  "onsite_conversion.lead_grouped",
  "offsite_conversion.fb_pixel_lead",
  "offsite_conversion.fb_pixel_complete_registration",
  "onsite_conversion.lead",
] as const;

const PURCHASE_ACTION_TYPES = [
  "offsite_conversion.fb_pixel_purchase",
  "onsite_conversion.purchase",
  "omni_purchase",
] as const;

const TRAFFIC_ACTION_TYPES = [
  "link_click",
  "inline_link_click",
  "landing_page_view",
] as const;

function safeFloat(val: string | number | undefined | null): number {
  if (val === undefined || val === null || val === "") return 0;
  const n = typeof val === "number" ? val : parseFloat(val);
  return isFinite(n) ? n : 0;
}

function safeInt(val: string | number | undefined | null): number {
  if (val === undefined || val === null || val === "") return 0;
  const n = typeof val === "number" ? val : parseInt(val as string, 10);
  return isFinite(n) ? n : 0;
}

function countActions(
  actions: { action_type: string; value: string }[] | undefined,
  types: readonly string[],
): number {
  if (!actions) return 0;
  let total = 0;
  for (const action of actions) {
    if (types.includes(action.action_type)) {
      total += safeInt(action.value);
    }
  }
  return total;
}

function countMessages(actions: { action_type: string; value: string }[] | undefined): number {
  return countMessagesFromActions(actions);
}

/** Conta campanhas ativas x total de uma conta (p/ alerta "campanha parada"). */
export async function fetchActiveCampaignCount(
  token: string,
  accountId: string,
): Promise<{ active: number; total: number } | null> {
  try {
    const params = new URLSearchParams({ access_token: token, fields: "effective_status", limit: "200" });
    const res = await fetch(`${GRAPH_URL}/${accountId}/campaigns?${params}`);
    if (!res.ok) return null;
    const data = await res.json();
    const camps = (data.data ?? []) as Array<{ effective_status?: string }>;
    return { total: camps.length, active: camps.filter((c) => c.effective_status === "ACTIVE").length };
  } catch {
    return null;
  }
}

/**
 * Alcance (reach) DEDUPLICADO no nível da CONTA, numa única chamada. Somar o reach
 * de cada campanha super-conta (a mesma pessoa atingida por 2 campanhas é contada
 * 2x). Aqui pegamos o reach real da conta no período. Retorna null se indisponível
 * (caller cai no fallback de somar).
 */
export async function fetchAccountReach(
  token: string,
  accountId: string,
  days: number = 7,
  dateFrom?: string,
  dateTo?: string,
): Promise<number | null> {
  try {
    const PRESET_MAP: Record<number, string> = { 7: "last_7d", 14: "last_14d", 30: "last_30d", 90: "last_90d" };
    const usePreset = !dateFrom && !dateTo && days in PRESET_MAP;
    const params = new URLSearchParams({
      access_token: token,
      fields: "reach",
      ...(usePreset
        ? { date_preset: PRESET_MAP[days] }
        : { time_range: JSON.stringify({ since: dateFrom ?? "", until: dateTo ?? "" }) }),
      limit: "1",
    });
    // Segue devolvendo null em falha (o chamador tem fallback), mas agora com timeout e retry:
    // sem timeout, uma engasgada da Meta segurava a página do cliente até o socket morrer.
    const data = await metaJson<any>(`${GRAPH_URL}/${accountId}/insights?${params}`, {
      label: `alcance ${accountId}`,
    });
    const reach = safeInt(data.data?.[0]?.reach);
    return reach > 0 ? reach : null;
  } catch {
    return null;
  }
}

/**
 * Totais da CONTA no período, numa chamada só (01/12/2026, auditoria B5/B6 da aba Anúncios Meta).
 *  - reach: o alcance DEDUPLICADO da conta (somar o de cada campanha conta a mesma pessoa várias vezes);
 *  - spend/impressions/clicks: TUDO o que a conta gastou no período, inclusive campanha arquivada ou
 *    apagada — a lista de campanhas só traz ACTIVE/PAUSED e o gasto das outras sumia do total.
 * `null` = a leitura falhou (a tela mostra "indisponível", nunca soma nem zero). Conta sem entrega no
 * período = a Meta devolve `data: []` → zeros de verdade.
 */
export async function fetchAccountTotals(
  token: string,
  accountId: string,
  days: number = 7,
  dateFrom?: string,
  dateTo?: string,
): Promise<{ spend: number; impressions: number; reach: number; clicks: number } | null> {
  try {
    // Mesmo período das campanhas (fetchCampaignInsights): preset da Meta no fuso da conta, ou intervalo.
    const PRESET_MAP: Record<number, string> = { 7: "last_7d", 14: "last_14d", 30: "last_30d", 90: "last_90d" };
    const usePreset = !dateFrom && !dateTo && days in PRESET_MAP;
    if (!usePreset && (!dateFrom || !dateTo)) return null;
    const params = new URLSearchParams({
      access_token: token,
      fields: "spend,impressions,reach,clicks",
      level: "account",
      ...(usePreset
        ? { date_preset: PRESET_MAP[days] }
        : { time_range: JSON.stringify({ since: dateFrom, until: dateTo }) }),
      limit: "1",
    });
    const data = await metaJson<any>(`${GRAPH_URL}/${accountId}/insights?${params}`, {
      label: `totais da conta ${accountId}`,
    });
    if (!data || !Array.isArray(data.data)) return null;
    const linha = data.data[0];
    if (!linha) return { spend: 0, impressions: 0, reach: 0, clicks: 0 };
    return {
      spend: safeFloat(linha.spend),
      impressions: safeInt(linha.impressions),
      reach: safeInt(linha.reach),
      clicks: safeInt(linha.clicks),
    };
  } catch {
    return null;
  }
}

// ── Campanhas e demografia ──────────────────────────────────────────────────

export async function fetchCampaignInsights(
  token: string,
  accountId: string,
  days: number = 7,
  dateFrom?: string,
  dateTo?: string,
) {
  const syncTimestamp = new Date().toISOString();

  // PAGINA todas as campanhas ACTIVE/PAUSED. Antes parava em limit=100 sem seguir
  // paging.next → contas com >100 campanhas (ex.: Imperio, 165) perdiam METADE dos
  // dados (gasto/impressões/cliques/mensagens). Agora busca todas as páginas.
  const campaigns: any[] = [];
  let campUrl: string | null =
    `${GRAPH_URL}/${accountId}/campaigns?` +
    new URLSearchParams({
      access_token: token,
      fields: "id,name,objective,status,daily_budget,lifetime_budget,start_time,stop_time",
      effective_status: '["ACTIVE","PAUSED"]',
      limit: "100",
    }).toString();
  let campPages = 0;
  while (campUrl && campPages < 30) {
    const campRes: Response = await fetch(campUrl);
    if (!campRes.ok) {
      const err = await campRes.json().catch(() => ({}));
      if (isMetaAuthError(campRes.status, err)) {
        throw new TokenExpiredError(`Token inválido ou expirado (code ${err?.error?.code ?? campRes.status})`);
      }
      throw new Error(`Failed to fetch campaigns: ${err?.error?.message ?? campRes.status}`);
    }
    const campData = await campRes.json();
    campaigns.push(...(campData.data ?? []));
    campUrl = campData.paging?.next ?? null;
    campPages++;
  }

  // For preset periods (no custom date range), use Meta's native date_preset so the API
  // respects the account's timezone rather than UTC midnight boundaries.
  const PRESET_MAP: Record<number, string> = { 7: "last_7d", 14: "last_14d", 30: "last_30d", 90: "last_90d" };
  const usePreset = !dateFrom && !dateTo && days in PRESET_MAP;
  const datePreset = usePreset ? PRESET_MAP[days] : null;

  // For custom date ranges, compute explicit since/until strings in local time.
  const sinceStr = dateFrom ?? "";
  const untilStr = dateTo ?? "";

  console.log(`[Meta API] fetchCampaignInsights: ${usePreset ? `date_preset=${datePreset}` : `${sinceStr} → ${untilStr}`}`);

  const processCampaign = async (campaign: any) => {
      try {
        const timeRangeParam = !usePreset ? JSON.stringify({ since: sinceStr, until: untilStr }) : null;

        // Janela de atribuição fixa em 7d_click — espelha a coluna "Resultados" do
        // Gerenciador. Sem isso, a Meta usava o default (podia incluir 1d_view) e os
        // leads/conversões divergiam do painel. (Mensagens já vêm fixas pelo action_type _7d.)
        const dailyParams = new URLSearchParams({
          access_token: token,
          fields: "date_start,date_stop,spend,impressions,reach,clicks,inline_link_clicks,actions",
          action_attribution_windows: '["7d_click"]',
          ...(datePreset ? { date_preset: datePreset } : { time_range: timeRangeParam! }),
          time_increment: "1",
          limit: "100",
        });

        const totalParams = new URLSearchParams({
          access_token: token,
          fields: "spend,impressions,reach,clicks,inline_link_clicks,ctr,cpc,cpm,frequency,actions",
          action_attribution_windows: '["7d_click"]',
          ...(datePreset ? { date_preset: datePreset } : { time_range: timeRangeParam! }),
          limit: "1",
        });

        // Insights por conjunto de anúncios — usado para encontrar o conjunto mais barato de mensagens.
        // SEM `effective_status`: não é campo do /insights. Com ele a Meta recusava a chamada INTEIRA
        // (#100), o `adsetRes.ok` dava false e o "conjunto campeão" caía sempre no custo médio da
        // campanha com nome vazio — o card "Conjunto com melhor resultado" do PDF do cliente saía só
        // com "R$ 4,65 por conversa" (Horto Naenc, 14–20/09).
        const adsetParams = new URLSearchParams({
          access_token: token,
          fields: "adset_id,adset_name,spend,actions",
          action_attribution_windows: '["7d_click"]',
          ...(datePreset ? { date_preset: datePreset } : { time_range: timeRangeParam! }),
          level: "adset",
          limit: "50",
        });

        const [dailyRes, totalRes, adsetRes] = await Promise.all([
          fetch(`${GRAPH_URL}/${campaign.id}/insights?${dailyParams}`),
          fetch(`${GRAPH_URL}/${campaign.id}/insights?${totalParams}`),
          fetch(`${GRAPH_URL}/${campaign.id}/insights?${adsetParams}`),
        ]);

        // Falha no insight NÃO é "gastou zero": marca pra quem mostra dizer "sem dados", nunca R$0.
        const insightsFailed = !dailyRes.ok || !totalRes.ok;
        const dailyData = dailyRes.ok ? await dailyRes.json() : { data: [] };
        const totalData = totalRes.ok ? await totalRes.json() : { data: [] };
        const adsetData = adsetRes.ok ? await adsetRes.json() : { data: [] };

        const dailyInsights = dailyData.data ?? [];
        const total = totalData.data?.[0];

        const hasData = !!total && !insightsFailed;

        const totalSpend = safeFloat(total?.spend);
        const totalImpressions = safeInt(total?.impressions);
        const totalReach = safeInt(total?.reach);
        const totalClicks = safeInt(total?.clicks);
        // inline_link_clicks = somente cliques em links (exclui reações, comentários, etc.)
        // Usado para CTR e CPC mais precisos.
        const inlineLinkClicks = safeInt(total?.inline_link_clicks);
        const frequency = safeFloat(total?.frequency);

        // Preferimos ctr/cpc da Meta quando disponíveis (calculados sobre inline_link_clicks).
        // Se a Meta não retornar, calculamos manualmente com inline_link_clicks.
        const linkClicks = inlineLinkClicks > 0 ? inlineLinkClicks : totalClicks;
        const ctr = safeFloat(total?.ctr) || (totalImpressions > 0 ? (linkClicks / totalImpressions) * 100 : 0);
        const cpc = safeFloat(total?.cpc) || (linkClicks > 0 ? totalSpend / linkClicks : 0);
        const cpm = safeFloat(total?.cpm) || (totalImpressions > 0 ? (totalSpend / totalImpressions) * 1000 : 0);

        const totalActions = total?.actions as { action_type: string; value: string }[] | undefined;
        const totalMessages = countMessages(totalActions);
        const totalLeads = countActions(totalActions, LEAD_ACTION_TYPES);
        const totalPurchases = countActions(totalActions, PURCHASE_ACTION_TYPES);
        const totalConversions = totalLeads + totalPurchases;
        const totalLinkClicks = countActions(totalActions, TRAFFIC_ACTION_TYPES) || linkClicks;

        const objective = (campaign.objective ?? "").toUpperCase();
        let results = 0;
        let costPerResult = 0;
        if (objective.includes("MESSAGE") || objective.includes("OUTCOME_ENGAGEMENT")) {
          results = totalMessages > 0 ? totalMessages : totalLinkClicks;
        } else if (objective.includes("LEAD") || objective.includes("OUTCOME_LEADS")) {
          results = totalLeads > 0 ? totalLeads : totalMessages;
        } else if (objective.includes("CONVERSION") || objective.includes("SALES") || objective.includes("OUTCOME_SALES")) {
          results = totalPurchases > 0 ? totalPurchases : totalConversions;
        } else if (objective.includes("TRAFFIC") || objective.includes("OUTCOME_TRAFFIC") || objective.includes("LINK_CLICKS")) {
          results = totalLinkClicks;
        } else if (objective.includes("AWARENESS") || objective.includes("OUTCOME_AWARENESS") || objective.includes("REACH")) {
          results = totalReach;
        } else {
          // Fallback: usa o resultado mais relevante disponível
          results = totalMessages > 0 ? totalMessages
            : totalLeads > 0 ? totalLeads
            : totalConversions > 0 ? totalConversions
            : totalLinkClicks;
        }
        costPerResult = results > 0 ? totalSpend / results : 0;

        // Conjunto Campeão: menor CPA de mensagens entre os conjuntos com volume real NO PERÍODO.
        // 1. Mapeamos todos os adsets com spend e mensagens > 0
        // 2. Aplicamos filtro mínimo de volume para excluir outliers (ex: R$1 + 1 msg)
        // (A preferência por conjunto ATIVO dependia do effective_status, que o /insights não tem —
        // nunca funcionou. O campeão é o do período, esteja ele no ar hoje ou não.)
        type AdsetRow = { name: string; spend: number; messages: number };
        const candidateAdsets: AdsetRow[] = (adsetData.data ?? [])
          .map((a: any) => ({
            name: (a.adset_name as string) ?? "",
            spend: safeFloat(a.spend),
            messages: countMessages(a.actions as { action_type: string; value: string }[] | undefined),
          }))
          // Volume mínimo: ao menos 2 mensagens OU R$10 gastos — filtra conjuntos com amostragem irrelevante
          .filter((a: AdsetRow) => a.messages > 0 && a.spend > 0 && (a.messages >= 2 || a.spend > 10));

        let cheapestAdSetCostPerMessage = totalMessages > 0 ? totalSpend / totalMessages : 0;
        let cheapestAdSetName = "";
        if (candidateAdsets.length > 0) {
          const best = candidateAdsets.reduce((min, a) =>
            a.spend / a.messages < min.spend / min.messages ? a : min
          );
          cheapestAdSetCostPerMessage = best.spend / best.messages;
          cheapestAdSetName = best.name;
        }

        const dailyMetrics = dailyInsights.map((i: any) => {
          const dayActions = i.actions as { action_type: string; value: string }[] | undefined;
          const dayInlineLinkClicks = safeInt(i.inline_link_clicks);
          return {
            date: i.date_start,
            spend: safeFloat(i.spend),
            impressions: safeInt(i.impressions),
            clicks: safeInt(i.clicks),
            linkClicks: dayInlineLinkClicks,
            conversions: countActions(dayActions, [...LEAD_ACTION_TYPES, ...PURCHASE_ACTION_TYPES]),
            messages: countMessages(dayActions),
            leads: countActions(dayActions, LEAD_ACTION_TYPES),
          };
        });

        return {
          id: campaign.id,
          name: campaign.name,
          objective: campaign.objective,
          status: campaign.status?.toLowerCase() ?? "unknown",
          dailyBudget: campaign.daily_budget ? safeFloat(campaign.daily_budget) / 100 : 0,
          totalBudget: campaign.lifetime_budget ? safeFloat(campaign.lifetime_budget) / 100 : 0,
          startDate: campaign.start_time?.slice(0, 10) ?? "",
          endDate: campaign.stop_time?.slice(0, 10) ?? undefined,
          spend: totalSpend,
          impressions: totalImpressions,
          reach: totalReach,
          clicks: totalClicks,
          ctr,
          cpc,
          cpm,
          frequency,
          conversions: totalConversions,
          costPerConversion: totalConversions > 0 ? totalSpend / totalConversions : 0,
          messages: totalMessages,
          // Always recompute from raw spend/messages of this same request — never use
          // pre-rounded API values or adset-level figures that drift from the Meta dashboard.
          costPerMessage: totalMessages > 0 ? totalSpend / totalMessages : 0,
          cheapestAdSetCostPerMessage,
          cheapestAdSetName,
          leads: totalLeads,
          costPerLead: totalLeads > 0 ? totalSpend / totalLeads : 0,
          results,
          costPerResult,
          dailyMetrics,
          hasData,
          insightsFailed,
          lastSyncAt: syncTimestamp,
        };
      } catch {
        // `error: true` continua (o relatório semanal descarta por ele); o resto deixa a aba Anúncios
        // listar a campanha como "sem dados — falha na Meta" em vez de sumir com ela.
        return {
          id: campaign.id, name: campaign.name, objective: campaign.objective,
          status: campaign.status?.toLowerCase() ?? "unknown",
          error: true, insightsFailed: true, hasData: false, dailyMetrics: [],
        };
      }
  };
  // Processa em LOTES pequenos p/ não estourar a concorrência de fetch no Node. Antes,
  // ~500 chamadas simultâneas (N campanhas × 3) faziam a MAIORIA falhar (error:true) e
  // serem descartadas (ex.: Imperio 165 camp → só 13 sobreviviam → 62 msgs vs 179 reais).
  const out: any[] = [];
  for (let i = 0; i < campaigns.length; i += 6) {
    out.push(...(await Promise.all(campaigns.slice(i, i + 6).map(processCampaign))));
  }
  return out;
}

/**
 * Gênero e faixa etária das pessoas alcançadas na conta (Anúncios Meta e o PDF interno). A leitura
 * das linhas é a MESMA do relatório do cliente (lerPublico, lib/meta/publico.ts):
 * sem 50/50 inventado quando a Meta não sabe o gênero (genderSplit null), sem a faixa "Unknown"
 * virando barra, faixas adultas sempre presentes (0% quando ninguém daquela idade viu) e base em
 * pessoas alcançadas. Segue a paginação (paging.next) em vez de confiar que tudo cabe numa página.
 */
export async function fetchAccountDemographics(
  token: string,
  accountId: string,
  days: number = 30,
  dateFrom?: string,
  dateTo?: string,
): Promise<{ ageRanges: { range: string; percentage: number }[]; genderSplit: { women: number; men: number } | null } | null> {
  try {
    const PRESET_MAP: Record<number, string> = { 7: "last_7d", 14: "last_14d", 30: "last_30d", 90: "last_90d" };
    const usePreset = !dateFrom && !dateTo && days in PRESET_MAP;
    const timeRange = !usePreset && dateFrom && dateTo
      ? JSON.stringify({ since: dateFrom, until: dateTo })
      : null;
    const params = new URLSearchParams({
      access_token: token,
      fields: "impressions,reach",
      breakdowns: "age,gender",
      ...(usePreset
        ? { date_preset: PRESET_MAP[days] }
        : { time_range: timeRange! }),
      limit: "200",
    });
    const rows: LinhaDemografia[] = [];
    let url: string | null = `${GRAPH_URL}/${accountId}/insights?${params}`;
    for (let pagina = 0; url && pagina < 3; pagina++) {
      const res: Response = await fetch(url);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        console.warn("[Demographics] API error:", res.status, err?.error?.message ?? "");
        return null;
      }
      const json: { data?: LinhaDemografia[]; paging?: { next?: string } } = await res.json();
      rows.push(...(json.data ?? []));
      url = json.paging?.next ?? null;
    }

    const publico = lerPublico(rows);
    if (!publico) return null;
    return {
      ageRanges: publico.idades.map((i) => ({ range: i.faixa, percentage: i.pct })),
      genderSplit: publico.genero ? { women: publico.genero.mulheres, men: publico.genero.homens } : null,
    };
  } catch {
    return null;
  }
}
