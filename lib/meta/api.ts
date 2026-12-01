// Meta Marketing API client — server-side only

import { META_CONFIG, getGraphUrl } from "./config";
import { getDateRangeBRT } from "./timezone";
import { metaJson } from "./fetch";

interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in?: number;
}

interface MetaAdAccount {
  id: string;         // "act_123456789"
  name: string;
  account_id: string;
  currency: string;
  account_status: number;
}

interface MetaCampaign {
  id: string;
  name: string;
  objective: string;
  status: string;
  daily_budget?: string;
  lifetime_budget?: string;
  start_time?: string;
  stop_time?: string;
}

interface MetaInsight {
  date_start: string;
  date_stop: string;
  spend: string;
  impressions: string;
  reach: string;
  clicks: string;
  ctr: string;
  cpc: string;
  cpm: string;
  actions?: { action_type: string; value: string }[];
}

// Exchange auth code for access token
export async function exchangeCodeForToken(code: string): Promise<TokenResponse> {
  const url = getGraphUrl("/oauth/access_token");
  const params = new URLSearchParams({
    client_id: META_CONFIG.appId,
    client_secret: META_CONFIG.appSecret,
    redirect_uri: META_CONFIG.redirectUri,
    code,
  });

  const res = await fetch(`${url}?${params}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`Meta token exchange failed: ${JSON.stringify(err)}`);
  }
  return res.json();
}

// Exchange short-lived token for long-lived token (60 days)
export async function getLongLivedToken(shortToken: string): Promise<TokenResponse> {
  const url = getGraphUrl("/oauth/access_token");
  const params = new URLSearchParams({
    grant_type: "fb_exchange_token",
    client_id: META_CONFIG.appId,
    client_secret: META_CONFIG.appSecret,
    fb_exchange_token: shortToken,
  });

  const res = await fetch(`${url}?${params}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`Meta long-lived token failed: ${JSON.stringify(err)}`);
  }
  return res.json();
}

// Fetch all ad accounts the user has access to
export async function getAdAccounts(accessToken: string): Promise<MetaAdAccount[]> {
  const url = getGraphUrl("/me/adaccounts");
  const params = new URLSearchParams({
    access_token: accessToken,
    fields: "id,name,account_id,currency,account_status",
    limit: "100",
  });

  const res = await fetch(`${url}?${params}`);
  if (!res.ok) throw new Error("Failed to fetch ad accounts");
  const data = await res.json();
  return data.data ?? [];
}

// Fetch campaigns for an ad account
export async function getCampaigns(accountId: string, accessToken: string): Promise<MetaCampaign[]> {
  const url = getGraphUrl(`/${accountId}/campaigns`);
  const params = new URLSearchParams({
    access_token: accessToken,
    fields: "id,name,objective,status,daily_budget,lifetime_budget,start_time,stop_time",
    limit: "100",
  });

  const res = await fetch(`${url}?${params}`);
  if (!res.ok) throw new Error(`Failed to fetch campaigns for ${accountId}`);
  const data = await res.json();
  return data.data ?? [];
}

// Fetch insights for a campaign (last N days)
export async function getCampaignInsights(
  campaignId: string,
  accessToken: string,
  days: number = 7,
): Promise<MetaInsight[]> {
  const url = getGraphUrl(`/${campaignId}/insights`);
  const { since: sinceStr, until: untilStr } = getDateRangeBRT(days);
  console.log(`[Meta API] getCampaignInsights ${campaignId}: ${sinceStr} → ${untilStr} (BRT)`);

  const params = new URLSearchParams({
    access_token: accessToken,
    fields: "date_start,date_stop,spend,impressions,reach,clicks,ctr,cpc,cpm,actions",
    time_range: JSON.stringify({ since: sinceStr, until: untilStr }),
    action_attribution_windows: '["7d_click"]',
    time_increment: "1",
    limit: "100",
  });

  const res = await fetch(`${url}?${params}`);
  if (!res.ok) throw new Error(`Failed to fetch insights for ${campaignId}`);
  const data = await res.json();
  return data.data ?? [];
}

// Fetch account-level insights (aggregated)
export async function getAccountInsights(
  accountId: string,
  accessToken: string,
  days: number = 30,
): Promise<MetaInsight[]> {
  const url = getGraphUrl(`/${accountId}/insights`);
  const { since: sinceStr, until: untilStr } = getDateRangeBRT(days);
  console.log(`[Meta API] getAccountInsights ${accountId}: ${sinceStr} → ${untilStr} (BRT)`);

  const params = new URLSearchParams({
    access_token: accessToken,
    fields: "date_start,date_stop,spend,impressions,reach,clicks,ctr,cpc,cpm,actions",
    time_range: JSON.stringify({ since: sinceStr, until: untilStr }),
    action_attribution_windows: '["7d_click"]',
    time_increment: "1",
    limit: "100",
  });

  // metaJson (timeout, nova tentativa no erro temporário) em vez de fetch cru: a vigilância de 15 em
  // 15 min (defense-scan) perdia contas inteiras por um soluço de rede ou um 503 da Meta (29/10/2026).
  const data = await metaJson<{ data?: MetaInsight[] }>(`${url}?${params}`, {
    label: `insights da conta ${accountId} ${sinceStr}→${untilStr}`,
  });
  return data.data ?? [];
}

// ── Portal: date-range insights ──────────────────────────────────────────────

export interface MetaAdInsight {
  ad_id: string;
  ad_name: string;
  spend: string;
  impressions: string;
  reach: string;
  clicks: string;
  ctr: string;
  frequency?: string;
  actions?: { action_type: string; value: string }[];
}

export interface MetaDemographicRow {
  age: string;
  gender: string;
  reach: string;
  impressions: string;
}

export async function getInsightsByDateRange(
  accountId: string,
  accessToken: string,
  since: string,
  until: string,
): Promise<MetaInsight[]> {
  const url = getGraphUrl(`/${accountId}/insights`);
  const params = new URLSearchParams({
    access_token: accessToken,
    fields: "date_start,date_stop,spend,impressions,reach,clicks,ctr,cpc,cpm,actions",
    time_range: JSON.stringify({ since, until }),
    action_attribution_windows: '["7d_click"]',
    time_increment: "1",
    limit: "100",
  });
  const data = await metaJson<{ data?: MetaInsight[] }>(`${url}?${params}`, {
    label: `insights ${accountId} ${since}→${until}`,
  });
  return data.data ?? [];
}

export interface MetaHourlyInsight {
  date_start: string;
  hourly_stats_aggregated_by_advertiser_time_zone: string;
  spend: string;
  clicks: string;
  actions?: { action_type: string; value: string }[];
}

/**
 * Insights da conta HORA a HORA de um dia (para o "Hoje" do portal, 05/11/2026). A doc da Meta avisa:
 * neste breakdown alcance e frequência vêm ZERADOS e unique_* não existe — por isso só investimento,
 * cliques e ações. O alcance de hoje sai de uma chamada separada, sem breakdown.
 */
export async function getHourlyInsights(accountId: string, accessToken: string, day: string): Promise<MetaHourlyInsight[]> {
  const url = getGraphUrl(`/${accountId}/insights`);
  const params = new URLSearchParams({
    access_token: accessToken,
    fields: "spend,clicks,actions",
    time_range: JSON.stringify({ since: day, until: day }),
    breakdowns: "hourly_stats_aggregated_by_advertiser_time_zone",
    action_attribution_windows: '["7d_click"]',
    limit: "100",
  });
  const data = await metaJson<{ data?: MetaHourlyInsight[] }>(`${url}?${params}`, { label: `insights por hora ${accountId} ${day}` });
  return data.data ?? [];
}

/**
 * Segue `paging.next` da Meta até `maxPaginas` páginas. Lança se alguma página falhar (quem chama decide).
 * Se ainda sobrar página no teto, avisa no log: a lista saiu cortada, não completa.
 */
async function paginarMeta<T>(primeira: string, label: string, maxPaginas: number): Promise<T[]> {
  const out: T[] = [];
  let url: string | null = primeira;
  for (let i = 0; url && i < maxPaginas; i++) {
    const pagina: { data?: T[]; paging?: { next?: string } } = await metaJson(url, { label: `${label} p${i + 1}` });
    out.push(...(pagina.data ?? []));
    url = pagina.paging?.next ?? null;
  }
  if (url) console.warn(`[meta] ${label}: parou no teto de ${maxPaginas} páginas (${out.length} linhas)`);
  return out;
}

/** Teto de páginas dos anúncios do período: 3 × 500 = 1.500 anúncios com veiculação, e no máximo 3 chamadas. */
export const PAGINAS_ANUNCIOS_DO_PERIODO = 3;

/**
 * Todos os anúncios com veiculação no período, com os números de cada um. É daqui que sai o ranking
 * "os anúncios que mais trouxeram resultado" do portal.
 *
 * POR QUE (B7, auditoria de 01/12/2026). Antes vinha uma página só, com os 10 anúncios de MAIOR GASTO, e
 * o ranking por resultado era feito só entre eles: um anúncio barato que trouxe muitas conversas ficava
 * de fora. A Meta não ordena por um tipo de ação específico, então a leitura traz todos (500 por página,
 * até PAGINAS_ANUNCIOS_DO_PERIODO páginas) e quem chama escolhe pelo resultado e corta no que exibe. Segue
 * ordenada por verba: se o teto for atingido, o que fica de fora é a cauda de menor gasto.
 */
export async function getTopAdInsights(
  accountId: string,
  accessToken: string,
  since: string,
  until: string,
): Promise<MetaAdInsight[]> {
  const url = getGraphUrl(`/${accountId}/insights`);
  const params = new URLSearchParams({
    access_token: accessToken,
    fields: "ad_id,ad_name,spend,impressions,reach,clicks,ctr,frequency,actions",
    time_range: JSON.stringify({ since, until }),
    action_attribution_windows: '["7d_click"]',
    level: "ad",
    sort: "spend_descending",
    limit: "500",
  });
  // LANÇA em vez de devolver []. Antes, uma recusa da Meta virava "este cliente não teve criativo
  // nenhum" e o portal mostrava os números certos com a seção de criativos vazia — sem ninguém
  // saber que tinha falhado. Quem chama decide o que fazer com o erro.
  return paginarMeta<MetaAdInsight>(`${url}?${params}`, `anúncios do período ${accountId} ${since}→${until}`, PAGINAS_ANUNCIOS_DO_PERIODO);
}

export async function getAdThumbnail(
  adId: string,
  accessToken: string,
): Promise<string | null> {
  const url = getGraphUrl(`/${adId}`);
  const params = new URLSearchParams({
    access_token: accessToken,
    fields: "creative{thumbnail_url}",
  });
  // Thumbnail é acessório: sem ela o card do criativo ainda mostra nome, verba e resultado. Segue
  // tolerante (null), só ganhou timeout pra não segurar a página do cliente.
  try {
    const data = await metaJson<{ creative?: { thumbnail_url?: string } }>(`${url}?${params}`, {
      label: `thumbnail ${adId}`,
      timeoutMs: 6_000,
      tentativas: 2,
    });
    return data?.creative?.thumbnail_url ?? null;
  } catch {
    return null;
  }
}

export async function getDemographicBreakdown(
  accountId: string,
  accessToken: string,
  since: string,
  until: string,
): Promise<MetaDemographicRow[]> {
  const url = getGraphUrl(`/${accountId}/insights`);
  const params = new URLSearchParams({
    access_token: accessToken,
    fields: "reach,impressions",
    breakdowns: "gender,age",
    time_range: JSON.stringify({ since, until }),
    limit: "100",
  });
  // Também LANÇA: perfil de público vazio e perfil que não deu pra buscar são coisas diferentes.
  const data = await metaJson<{ data?: MetaDemographicRow[] }>(`${url}?${params}`, {
    label: `demografia ${accountId} ${since}→${until}`,
  });
  return data.data ?? [];
}

// ── Portal: anúncios ativos ──────────────────────────────────────────────────

/** Anúncio no ar (effective_status ACTIVE) — só o que o portal do cliente precisa. */
export interface MetaActiveAd {
  id: string;
  name?: string;
  effective_status?: string;
  creative?: { thumbnail_url?: string };
}

const PAGINAS_ANUNCIOS_ATIVOS = 3;

/**
 * Todos os anúncios ATIVOS da conta + os números deles no período (atribuição 7d clique, igual aos
 * criativos do topo). Duas chamadas em paralelo, juntadas por ad_id em lib/portal/anunciosAtivos.ts:
 * anúncio ativo sem linha de insight = não veiculou no período (aparece, marcado, nunca some).
 * LANÇA se a Meta recusar — quem chama decide (o portal mostra a lista como indisponível).
 */
export async function getActiveAdsWithInsights(
  accountId: string,
  accessToken: string,
  since: string,
  until: string,
): Promise<{ ads: MetaActiveAd[]; insights: MetaAdInsight[] }> {
  const paginar = <T,>(primeira: string, label: string) => paginarMeta<T>(primeira, label, PAGINAS_ANUNCIOS_ATIVOS);

  const adsParams = new URLSearchParams({
    access_token: accessToken,
    // 256px: a miniatura padrão da Meta é 64×64 e fica borrada no celular (tela 2x/3x).
    fields: "id,name,effective_status,creative.thumbnail_width(256).thumbnail_height(256){thumbnail_url}",
    effective_status: '["ACTIVE"]',
    limit: "200",
  });
  const insightsParams = new URLSearchParams({
    access_token: accessToken,
    fields: "ad_id,ad_name,spend,impressions,reach,clicks,ctr,actions",
    time_range: JSON.stringify({ since, until }),
    action_attribution_windows: '["7d_click"]',
    level: "ad",
    filtering: JSON.stringify([{ field: "ad.effective_status", operator: "IN", value: ["ACTIVE"] }]),
    limit: "500",
  });

  const [ads, insights] = await Promise.all([
    paginar<MetaActiveAd>(`${getGraphUrl(`/${accountId}/ads`)}?${adsParams}`, `anúncios ativos ${accountId}`),
    paginar<MetaAdInsight>(`${getGraphUrl(`/${accountId}/insights`)}?${insightsParams}`, `insights anúncios ativos ${accountId} ${since}→${until}`),
  ]);
  return { ads, insights };
}
