// lib/meta/igSnapshot.ts — server-only. Monta o "relatório" de Instagram orgânico de um cliente:
// seguidores + seguidores GANHOS no período + alcance + visualizações + curtidas/comentários +
// engajamento, e os posts do período ORDENADOS por engajamento (curtidas+comentários). Cacheado em
// client_ig_snapshots pra NÃO bater na Meta a cada visita do portal (o que causava rate limit).

import { after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { GRAPH_URL } from "./config";

const GRAPH = GRAPH_URL;
// Conta da agência (@lonemidia) que faz o business_discovery de perfis públicos que NÃO estão no
// nosso Business Manager (ex.: cliente com IG comercial mas Página fora do BM da agência).
const AGENCY_IG_ID = process.env.META_AGENCY_IG_ID || "17841413649646681";
export type IgPeriod = "7d" | "14d" | "30d";
export const IG_PERIODS: IgPeriod[] = ["7d", "14d", "30d"];
const DAYS: Record<IgPeriod, number> = { "7d": 7, "14d": 14, "30d": 30 };
export const IG_PERIOD_LABEL: Record<IgPeriod, string> = { "7d": "7 dias", "14d": "14 dias", "30d": "30 dias" };
export function normalizeIgPeriod(v?: string | null): IgPeriod {
  return v === "7d" || v === "14d" || v === "30d" ? v : "7d";
}

async function getMetaToken(): Promise<string | null> {
  const { data } = await supabaseAdmin.from("agency_settings").select("key, value").in("key", ["meta_token", "meta_token_expires_at"]);
  const map = new Map((data ?? []).map((r) => [r.key as string, r.value as string]));
  const token = map.get("meta_token");
  const exp = map.get("meta_token_expires_at") ? parseInt(map.get("meta_token_expires_at")!, 10) : null;
  if (!token || (exp && exp < Date.now())) return null;
  return token;
}

export interface IgPost {
  id: string; tipo: string; thumb: string | null; permalink: string | null;
  curtidas: number | null; comentarios: number | null; views: number | null;
  alcance: number | null; engajamento: number; data: string | null;
  /** Salvamentos e compartilhamentos (null = a Meta não entregou para este post). */
  salvos?: number | null; compartilhamentos?: number | null;
}
export interface IgAudiencia {
  generoMascPct: number | null;
  generoFemPct: number | null;
  idades: { faixa: string; pct: number }[]; // ordenado desc
  cidades: { nome: string; pct: number }[]; // top 3
}
export interface IgSnapshot {
  mapped: boolean;
  error?: string;
  needsReconnect?: boolean;
  periodo: IgPeriod;
  periodoLabel?: string;
  // owned = conta no nosso BM (métricas completas); publico = business_discovery (só seguidores + posts);
  // parcial = conta ligada, mas a Meta recusou parte do que pedimos (insights e/ou posts) — ver `avisos`.
  fonte?: "owned" | "publico" | "parcial";
  /** O que a Meta recusou nesta leitura, em frase pronta para o time (nunca vai para o cliente cru). */
  avisos?: string[];
  /** Quando estes números foram buscados na Meta (ISO). Vem do cache; o portal mostra "Atualizado em". */
  geradoEm?: string;
  conta?: { username: string; seguidores: number | null; posts: number | null };
  resumo?: {
    alcance: number | null;
    /** Janela REAL do alcance em dias (a Meta só entrega dedup em 7 ou 28 — ver reachDedup).
     *  O relatório rotula com ESTE número, não com o período pedido: pedir 14d e receber 28d
     *  e escrever "últimos 14 dias" dobrava o alcance aos olhos do cliente. */
    alcanceJanelaDias: number | null;
    seguidoresGanhos: number | null;
    curtidas: number;
    comentarios: number;
    engajamento: number;
    /** null = não deu para ler os posts (a Meta recusou) — NUNCA é "não postou". */
    postsNoPeriodo: number | null;
  };
  audiencia?: IgAudiencia;
  /** Números da CONTA no período e no anterior (05/11/2026, doc atual da Meta). Ausente = snapshot antigo. */
  metricas?: IgMetricasConta;
  posts?: IgPost[];
}

export interface IgNumerosPeriodo {
  /** Visualizações de tudo (posts, Reels, Stories). */
  views: number | null;
  alcance: number | null;
  /** Curtidas + comentários + salvamentos + compartilhamentos + respostas. */
  interacoes: number | null;
  /** Toques nos botões do perfil (ligar, WhatsApp, rota, e-mail…). */
  toques: number | null;
  /** Começaram a seguir / deixaram de seguir no período. */
  entraram: number | null;
  sairam: number | null;
  posts: number | null;
}

export interface IgMetricasConta {
  atual: IgNumerosPeriodo;
  /** Mesma duração, logo antes. null = a Meta não entregou. */
  anterior: IgNumerosPeriodo | null;
  /** Toques por botão do perfil, do maior para o menor (tipo = CALL, TEXT, DIRECTION, EMAIL, BOOK_NOW…). */
  toquesPorBotao: { tipo: string; valor: number }[];
  /** Alcance por formato (REELS, FEED, STORY, AD…), do maior para o menor. */
  alcancePorFormato: { formato: string; valor: number }[];
  /** Parte do alcance que ainda NÃO segue o perfil (0–100). null = a Meta não entregou. */
  pctNaoSeguidores: number | null;
}

// Demografia dos seguidores por breakdown (city | age | gender). follower_demographics é lifetime,
// metric_type=total_value. Best-effort → null se a conta não libera (ex.: <100 seguidores) ou erro.
async function fetchFollowerBreakdown(igId: string, breakdown: string, token: string): Promise<{ key: string; value: number }[] | null> {
  try {
    const r = await fetch(`${GRAPH}/${igId}/insights?metric=follower_demographics&period=lifetime&metric_type=total_value&breakdown=${breakdown}&access_token=${token}`);
    const j = await r.json().catch(() => ({}));
    if (j?.error) return null;
    const results = j.data?.[0]?.total_value?.breakdowns?.[0]?.results;
    if (!Array.isArray(results)) return null;
    return results.map((x: { dimension_values?: string[]; value?: number }) => ({ key: (x.dimension_values || [])[0] || "?", value: x.value || 0 }));
  } catch { return null; }
}

async function buildAudiencia(igId: string, token: string): Promise<IgAudiencia | undefined> {
  const [cityBd, ageBd, genderBd] = await Promise.all([
    fetchFollowerBreakdown(igId, "city", token),
    fetchFollowerBreakdown(igId, "age", token),
    fetchFollowerBreakdown(igId, "gender", token),
  ]);
  if (!cityBd && !ageBd && !genderBd) return undefined;

  let generoMascPct: number | null = null, generoFemPct: number | null = null;
  if (genderBd) {
    const m = genderBd.find((x) => x.key === "M")?.value || 0;
    const f = genderBd.find((x) => x.key === "F")?.value || 0;
    const tot = m + f;
    if (tot > 0) { generoMascPct = Math.round((m / tot) * 1000) / 10; generoFemPct = Math.round((f / tot) * 1000) / 10; }
  }

  let idades: { faixa: string; pct: number }[] = [];
  if (ageBd) {
    const tot = ageBd.reduce((s, x) => s + x.value, 0);
    if (tot > 0) idades = ageBd.slice().sort((a, b) => b.value - a.value).map((x) => ({ faixa: x.key, pct: Math.round((x.value / tot) * 1000) / 10 }));
  }

  let cidades: { nome: string; pct: number }[] = [];
  if (cityBd) {
    const tot = cityBd.reduce((s, x) => s + x.value, 0);
    if (tot > 0) cidades = cityBd.slice().sort((a, b) => b.value - a.value).slice(0, 3).map((x) => ({ nome: x.key.replace(/\s*\(state\)/gi, "").trim(), pct: Math.round((x.value / tot) * 1000) / 10 }));
  }

  return { generoMascPct, generoFemPct, idades, cidades };
}

// Soma uma série diária de insight (follower_count…) num intervalo. Best-effort → null se falhar.
async function somaInsightDiario(igId: string, metric: string, since: string, until: string, token: string): Promise<number | null> {
  try {
    const r = await fetch(`${GRAPH}/${igId}/insights?metric=${metric}&period=day&since=${since}&until=${until}&access_token=${token}`);
    const j = await r.json().catch(() => ({}));
    if (j?.error) return null;
    const vals = (j.data?.[0]?.values ?? []) as { value: number }[];
    if (!vals.length) return null;
    return vals.reduce((s, v) => s + (v.value || 0), 0);
  } catch { return null; }
}

// Alcance DEDUPLICADO (pessoas únicas). Somar o reach diário conta a mesma pessoa em vários dias e
// infla (dava 108k p/ conta de 2,5k seguidores). A Meta só entrega reach dedup em janela ROLANTE de
// 7d (period=week) ou 28d (period=days_28) — pego o ÚLTIMO valor da série (janela terminando hoje).
// Não tem janela de 14d nativa → uso a de 28d como aproximação. Sem fallback pra soma (que mentia).
// Devolve o valor JUNTO com a janela que ele realmente representa (7 ou 28 dias). Quem exibe é
// obrigado a usar essa janela no rótulo — era daí que saía o "alcance dos últimos 14 dias" que na
// verdade eram 28.
async function reachDedup(igId: string, dias: number, token: string): Promise<{ valor: number | null; janelaDias: number | null }> {
  // 1) Caminho documentado hoje (pesquisa de 04/11/2026 na doc da Meta): `period=day` +
  //    `metric_type=total_value` + since/until devolve pessoas ÚNICAS da janela EXATA — inclusive 14
  //    dias, que antes não existia. `week`/`days_28` sumiram da documentação e podem parar a qualquer hora.
  try {
    const ate = Math.floor(Date.now() / 1000);
    const desde = ate - dias * 86400;
    const r = await fetch(`${GRAPH}/${igId}/insights?metric=reach&period=day&metric_type=total_value&since=${desde}&until=${ate}&access_token=${token}`, { signal: AbortSignal.timeout(15_000) });
    const j = await r.json().catch(() => ({}));
    const v = j?.data?.[0]?.total_value?.value;
    if (!j?.error && typeof v === "number") return { valor: v, janelaDias: dias };
  } catch { /* cai no caminho antigo */ }

  // 2) Caminho antigo (janela rolante de 7 ou 28 dias) enquanto ainda responder.
  const janelaDias = dias <= 7 ? 7 : 28;
  const period = dias <= 7 ? "week" : "days_28";
  try {
    const r = await fetch(`${GRAPH}/${igId}/insights?metric=reach&period=${period}&access_token=${token}`, { signal: AbortSignal.timeout(15_000) });
    const j = await r.json().catch(() => ({}));
    if (!j?.error) {
      const vals = (j.data?.[0]?.values ?? []) as { value: number }[];
      const last = vals.length ? vals[vals.length - 1]?.value : undefined;
      if (typeof last === "number") return { valor: last, janelaDias };
    }
  } catch { /* indisponível → null */ }
  return { valor: null, janelaDias: null };
}

// Busca os posts do período PAGINANDO. Antes era um `limit=50` único filtrado no cliente: quem posta
// muito (ou pede 30 dias) perdia post silenciosamente, e a contagem saía menor que a real.
async function fetchMediaDoPeriodo(igId: string, desdeIso: string, token: string): Promise<{ media: Array<Record<string, unknown>>; erro: string | null }> {
  const campos = "id,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp,like_count,comments_count";
  let url: string | null = `${GRAPH}/${igId}/media?fields=${campos}&limit=50&access_token=${token}`;
  const out: Array<Record<string, unknown>> = [];
  for (let pagina = 0; pagina < 6 && url; pagina++) { // teto de 300 posts — trava de segurança
    let j: { data?: unknown[]; paging?: { next?: string }; error?: { message?: string } };
    try {
      const r: Response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      j = await r.json().catch(() => ({}));
    } catch (e) {
      return { media: out, erro: `posts: a Meta não respondeu (${e instanceof Error ? e.message : String(e)})` };
    }
    // Recusa da Meta NÃO é "não postou": devolve o erro para quem chamou decidir (04/11/2026).
    if (j?.error) return { media: out, erro: `posts: ${j.error.message ?? "recusado pela Meta"}` };
    const lote = (j.data ?? []) as Array<Record<string, unknown>>;
    if (!lote.length) break;
    let passouDoPeriodo = false;
    for (const m of lote) {
      const ts = (m.timestamp as string) || "";
      if (ts >= desdeIso) out.push(m);
      else passouDoPeriodo = true; // a Meta devolve do mais novo pro mais velho
    }
    if (passouDoPeriodo) break;
    url = (j.paging?.next as string) || null;
  }
  return { media: out, erro: null };
}

// Métricas de cada post (04/11/2026). Pedíamos `reach,video_views` para vídeo: a Meta desligou
// `video_views` (trocou por `views`) e a chamada INTEIRA passou a falhar — todo Reels aparecia sem
// visualização e sem alcance. Agora: `views` em todo tipo, mais salvos e compartilhamentos, e se a
// Meta recusar uma métrica a busca refaz com menos, para nunca perder o alcance por causa de um extra.
export const METRICAS_POST_TENTATIVAS: readonly string[][] = [
  ["reach", "views", "saved", "shares", "total_interactions"],
  ["reach", "views"],
  ["reach"],
];

export interface InsightsDoPost { alcance: number | null; views: number | null; salvos: number | null; compartilhamentos: number | null }

/** Lê `data` do /insights de um post. Pura (testada). */
export function lerInsightsDoPost(data: unknown): InsightsDoPost {
  const out: InsightsDoPost = { alcance: null, views: null, salvos: null, compartilhamentos: null };
  for (const row of (Array.isArray(data) ? data : []) as Array<{ name?: string; values?: { value?: number }[]; total_value?: { value?: number } }>) {
    const v = row.values?.[0]?.value ?? row.total_value?.value ?? null;
    const n = typeof v === "number" ? v : null;
    if (row.name === "reach") out.alcance = n;
    else if (row.name === "views") out.views = n;
    else if (row.name === "saved") out.salvos = n;
    else if (row.name === "shares") out.compartilhamentos = n;
  }
  return out;
}

async function insightsDoPost(mediaId: string, token: string): Promise<InsightsDoPost> {
  for (const metricas of METRICAS_POST_TENTATIVAS) {
    try {
      const r = await fetch(`${GRAPH}/${mediaId}/insights?metric=${metricas.join(",")}&access_token=${token}`, { signal: AbortSignal.timeout(15_000) });
      const j = await r.json().catch(() => ({}));
      if (j?.error) continue; // métrica recusada para este tipo de post: tenta com menos
      return lerInsightsDoPost(j.data);
    } catch { /* rede: tenta a próxima (mais leve) */ }
  }
  return { alcance: null, views: null, salvos: null, compartilhamentos: null };
}

// business_discovery: dados PÚBLICOS de um perfil comercial pelo @, via a conta @lonemidia — pra
// clientes cujo IG NÃO está no BM da agência. Dá seguidores + posts (curtidas/comentários), mas NÃO
// alcance/seguidores-ganhos/público (esses exigem acesso dono da conta). Marca fonte:"publico".
async function buildIgSnapshotPublico(handle: string, periodo: IgPeriod): Promise<IgSnapshot> {
  const token = await getMetaToken();
  if (!token) return { mapped: true, periodo, error: "Token Meta não configurado ou expirado" };
  const dias = DAYS[periodo];
  const desde = new Date(Date.now() - dias * 86400000);
  const F = `business_discovery.username(${encodeURIComponent(handle)})%7Busername%2Cfollowers_count%2Cmedia_count%2Cmedia.limit(50)%7Bid%2Clike_count%2Ccomments_count%2Cmedia_type%2Ctimestamp%2Cpermalink%2Cthumbnail_url%2Cmedia_url%7D%7D`;
  const r = await fetch(`${GRAPH}/${AGENCY_IG_ID}?fields=${F}&access_token=${token}`);
  const j = await r.json().catch(() => ({}));
  const bd = j?.business_discovery;
  if (j?.error || !bd) {
    const err = j?.error;
    return { mapped: true, periodo, fonte: "publico", error: err?.message || "perfil não encontrado (precisa ser conta Comercial/Criador pública)", needsReconnect: err?.code === 190 };
  }
  const mediaAll = (bd.media?.data ?? []) as Array<Record<string, unknown>>;
  const posts: IgPost[] = mediaAll
    .filter((m) => ((m.timestamp as string) || "") >= desde.toISOString())
    .map((m) => {
      const curtidas = (m.like_count as number) ?? null;
      const comentarios = (m.comments_count as number) ?? null;
      return {
        id: m.id as string, tipo: (m.media_type as string) || "",
        thumb: (m.thumbnail_url as string) || (m.media_url as string) || null,
        permalink: (m.permalink as string) || null,
        curtidas, comentarios, views: null, alcance: null,
        engajamento: (curtidas || 0) + (comentarios || 0),
        data: (m.timestamp as string) || null,
      };
    });
  posts.sort((a, b) => b.engajamento - a.engajamento);
  const resumo = {
    alcance: null, alcanceJanelaDias: null, seguidoresGanhos: null,
    curtidas: posts.reduce((s, p) => s + (p.curtidas || 0), 0),
    comentarios: posts.reduce((s, p) => s + (p.comentarios || 0), 0),
    engajamento: posts.reduce((s, p) => s + p.engajamento, 0),
    postsNoPeriodo: posts.length,
  };
  return {
    mapped: true, periodo, periodoLabel: IG_PERIOD_LABEL[periodo], fonte: "publico",
    conta: { username: (bd.username as string) || handle, seguidores: (bd.followers_count as number) ?? null, posts: (bd.media_count as number) ?? null },
    resumo, posts,
  };
}

// Auto-vincula o Instagram pela CONTA DE ANÚNCIO: /act_<id>/instagram_accounts devolve o IG ligado
// ao ad account, e como a agência gerencia esse anúncio, o token tem acesso de DONO ao IG (métricas
// completas). Roda no cron: todo cliente novo com anúncio (e sem IG) vincula sozinho. Retorna os
// mapeados. Best-effort — falha de uma conta não derruba as outras.
/**
 * Acha o Instagram do cliente a partir da conta de anúncio.
 *
 * O jeito antigo perguntava só `/act_X/instagram_accounts` e desistia quando vinha vazio. Só que
 * o Instagram normalmente NÃO fica pendurado na conta de anúncio — ele fica na PÁGINA. Foi assim
 * que o Portuga ficou sem "Crescimento nas redes" no portal mesmo com a Meta conectada: o perfil
 * (@portugaspneus, 1.846 seguidores) estava lá o tempo todo, ligado à Página, e ninguém olhava lá.
 *
 * Agora tenta na ordem: conta de anúncio → páginas promovidas por ela → Instagram da página.
 */
async function descobrirIg(actSemPrefixo: string, token: string): Promise<{ id: string; username?: string } | null> {
  // 1. Direto na conta de anúncio (funciona em parte das contas).
  try {
    const r = await fetch(`${GRAPH}/act_${actSemPrefixo}/instagram_accounts?fields=id,username&access_token=${token}`);
    const j = await r.json().catch(() => ({}));
    const ig = j?.data?.[0] as { id?: string; username?: string } | undefined;
    if (ig?.id) return { id: ig.id, username: ig.username };
  } catch { /* segue pro próximo caminho */ }

  // 2. Pela PÁGINA que a conta anuncia — o caminho que resolve a maioria.
  try {
    const rp = await fetch(`${GRAPH}/act_${actSemPrefixo}/promote_pages?fields=id,name&access_token=${token}`);
    const jp = await rp.json().catch(() => ({}));
    const paginas = (jp?.data ?? []) as Array<{ id?: string }>;
    for (const p of paginas.slice(0, 3)) {
      if (!p.id) continue;
      const ri = await fetch(`${GRAPH}/${p.id}?fields=instagram_business_account,connected_instagram_account&access_token=${token}`);
      const ji = await ri.json().catch(() => ({}));
      const conta = (ji?.instagram_business_account ?? ji?.connected_instagram_account) as { id?: string } | undefined;
      if (!conta?.id) continue;
      // Busca o @ pra ficar legível na ficha (o id sozinho não diz nada a ninguém).
      let username: string | undefined;
      try {
        const ru = await fetch(`${GRAPH}/${conta.id}?fields=username&access_token=${token}`);
        username = (await ru.json().catch(() => ({})))?.username;
      } catch { /* o @ é enfeite; o id é o que importa */ }
      return { id: conta.id, username };
    }
  } catch { /* sem página acessível */ }

  return null;
}

/**
 * INSTAGRAM DE OUTRO CLIENTE NÃO SE VINCULA SOZINHO (01/12/2026). A conta de anúncio de um cliente
 * mostrava na Meta o Instagram de outro cliente do mesmo dono — negócios diferentes — e a busca automática
 * gravou esse perfil. O relatório de novembro saiu com os posts do outro negócio.
 * Perfil que já é de outro cliente ativo fica de fora: o time vincula o certo na ficha.
 * Devolve o nome do outro cliente, ou null se o perfil está livre (ou se a leitura falhou — aí não vincula).
 */
export async function igDeOutroCliente(igId: string, clientId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.from("clients")
    .select("id, name, nome_fantasia").eq("ig_business_account_id", igId).neq("id", clientId)
    .or("active.is.null,active.eq.true").limit(1);
  if (error) return "(não consegui conferir se o perfil é de outro cliente)";
  const outro = (data ?? [])[0];
  return outro ? ((outro.nome_fantasia as string) || (outro.name as string) || "outro cliente") : null;
}

export async function reconcileIgFromAdAccounts(): Promise<string[]> {
  const token = await getMetaToken();
  if (!token) return [];
  const { data: clients } = await supabaseAdmin
    .from("clients").select("id, name, nome_fantasia, meta_ad_account_id")
    .not("meta_ad_account_id", "is", null)
    .is("ig_business_account_id", null).is("ig_public_username", null)
    // at_risk também: cliente em risco é o que MAIS precisa do painel completo (Casa das Telhas, 04/11/2026).
    .in("status", ["good", "average", "onboarding", "at_risk"]).is("draft_status", null)
    .or("active.is.null,active.eq.true");
  const mapeados: string[] = [];
  for (const c of clients ?? []) {
    const act = ((c.meta_ad_account_id as string) || "").replace(/^act_/, "");
    if (!act) continue;
    try {
      const ig = await descobrirIg(act, token);
      if (ig?.id && (await igDeOutroCliente(ig.id, c.id as string))) {
        console.warn(`[igSnapshot] ${(c.nome_fantasia as string) || (c.name as string)}: @${ig.username || ig.id} já é de outro cliente, não vinculei`);
      } else if (ig?.id) {
        await supabaseAdmin.from("clients").update({ ig_business_account_id: ig.id, ig_username_cache: ig.username ?? null }).eq("id", c.id as string);
        mapeados.push(`${(c.nome_fantasia as string) || (c.name as string)} → @${ig.username || ig.id}`);
      }
    } catch { /* segue */ }
    await new Promise((res) => setTimeout(res, 300)); // respiro pra não estourar a cota
  }
  return mapeados;
}

// ── Métricas da conta pelo caminho documentado hoje (05/11/2026) ─────────────────────────────────
// `period=day&metric_type=total_value&since&until` devolve o TOTAL da janela (pessoas únicas no alcance).
// Cada busca é best-effort: a Meta exige 100 seguidores para algumas e recusa outras em conta nova — o que
// faltar vira null (a tela esconde), nunca zero.

type TotalValue = { total: number | null; por: Record<string, number> };

/** Lê a resposta de /insights com total_value (com ou sem breakdown). Pura (testada). */
export function lerTotalValue(data: unknown): Record<string, TotalValue> {
  const out: Record<string, TotalValue> = {};
  for (const row of (Array.isArray(data) ? data : []) as Array<{ name?: string; total_value?: { value?: number; breakdowns?: { results?: { dimension_values?: string[]; value?: number }[] }[] } }>) {
    if (!row?.name) continue;
    const por: Record<string, number> = {};
    for (const r of row.total_value?.breakdowns?.[0]?.results ?? []) {
      const k = r.dimension_values?.[0];
      if (k && typeof r.value === "number") por[k] = (por[k] ?? 0) + r.value;
    }
    const v = row.total_value?.value;
    out[row.name] = { total: typeof v === "number" ? v : (Object.keys(por).length ? Object.values(por).reduce((a, b) => a + b, 0) : null), por };
  }
  return out;
}

async function totalValue(igId: string, metricas: string[], desde: number, ate: number, token: string, breakdown?: string): Promise<Record<string, TotalValue>> {
  const pedir = async (m: string[]) => {
    try {
      const url = `${GRAPH}/${igId}/insights?metric=${m.join(",")}&period=day&metric_type=total_value&since=${desde}&until=${ate}${breakdown ? `&breakdown=${breakdown}` : ""}&access_token=${token}`;
      const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      const j = await r.json().catch(() => ({}));
      return j?.error ? null : lerTotalValue(j?.data);
    } catch { return null; }
  };
  const junto = await pedir(metricas);
  if (junto || metricas.length === 1) return junto ?? {};
  // Uma métrica recusada derruba a chamada inteira: pede uma a uma para não perder as outras.
  const separadas = await Promise.all(metricas.map((m) => pedir([m])));
  return Object.assign({}, ...separadas.filter(Boolean));
}

const ORDEM_DESC = <T extends { valor: number }>(a: T, b: T) => b.valor - a.valor;

/** Junta as buscas da conta num objeto só. Pura (testada). */
export function montarMetricas(x: {
  atual: Record<string, TotalValue>; anterior: Record<string, TotalValue>;
  segAtual: Record<string, TotalValue>; segAnterior: Record<string, TotalValue>;
  botoes: Record<string, TotalValue>; formatos: Record<string, TotalValue>; seguidorOuNao: Record<string, TotalValue>;
  postsAtual: number | null; postsAnterior: number | null;
}): IgMetricasConta {
  const num = (r: Record<string, TotalValue>, m: string) => r[m]?.total ?? null;
  // follows_and_unfollows por follow_type: FOLLOWER = começou a seguir, NON_FOLLOWER = deixou de seguir.
  const seg = (r: Record<string, TotalValue>) => {
    const p = r.follows_and_unfollows?.por;
    return p && Object.keys(p).length ? { entraram: p.FOLLOWER ?? 0, sairam: p.NON_FOLLOWER ?? 0 } : { entraram: null, sairam: null };
  };
  const periodo = (r: Record<string, TotalValue>, sg: Record<string, TotalValue>, posts: number | null): IgNumerosPeriodo => ({
    views: num(r, "views"), alcance: num(r, "reach"), interacoes: num(r, "total_interactions"), toques: num(r, "profile_links_taps"),
    ...seg(sg), posts,
  });
  const temAnterior = Object.keys(x.anterior).length > 0 || Object.keys(x.segAnterior).length > 0;
  const fs = x.seguidorOuNao.reach?.por ?? {};
  const totalFs = (fs.FOLLOWER ?? 0) + (fs.NON_FOLLOWER ?? 0);
  return {
    atual: periodo(x.atual, x.segAtual, x.postsAtual),
    anterior: temAnterior ? periodo(x.anterior, x.segAnterior, x.postsAnterior) : null,
    toquesPorBotao: Object.entries(x.botoes.profile_links_taps?.por ?? {}).map(([tipo, valor]) => ({ tipo, valor })).filter((b) => b.valor > 0).sort(ORDEM_DESC),
    alcancePorFormato: Object.entries(x.formatos.reach?.por ?? {}).map(([formato, valor]) => ({ formato, valor })).filter((f) => f.valor > 0).sort(ORDEM_DESC),
    pctNaoSeguidores: totalFs > 0 ? Math.round(((fs.NON_FOLLOWER ?? 0) / totalFs) * 100) : null,
  };
}

async function buscarMetricasConta(igId: string, dias: number, token: string, postsAtual: number | null, postsAnterior: number | null): Promise<IgMetricasConta> {
  const ate = Math.floor(Date.now() / 1000);
  const meio = ate - dias * 86400;
  const inicio = meio - dias * 86400;
  const TOTAIS = ["views", "reach", "total_interactions", "profile_links_taps"];
  const [atual, anterior, segAtual, segAnterior, botoes, formatos, seguidorOuNao] = await Promise.all([
    totalValue(igId, TOTAIS, meio, ate, token),
    totalValue(igId, TOTAIS, inicio, meio, token),
    totalValue(igId, ["follows_and_unfollows"], meio, ate, token, "follow_type"),
    totalValue(igId, ["follows_and_unfollows"], inicio, meio, token, "follow_type"),
    totalValue(igId, ["profile_links_taps"], meio, ate, token, "contact_button_type"),
    totalValue(igId, ["reach"], meio, ate, token, "media_product_type"),
    totalValue(igId, ["reach"], meio, ate, token, "follow_type"),
  ]);
  return montarMetricas({ atual, anterior, segAtual, segAnterior, botoes, formatos, seguidorOuNao, postsAtual, postsAnterior });
}

/** Interações de um post (o que pesa para o ranking "melhores posts"). Pura. */
export const interacoesDoPost = (p: Pick<IgPost, "curtidas" | "comentarios" | "salvos" | "compartilhamentos">) =>
  (p.curtidas || 0) + (p.comentarios || 0) + (p.salvos || 0) + (p.compartilhamentos || 0);

/**
 * Conta ligada, mas a Meta recusou parte da leitura? Pura (testada). Alcance, seguidores novos e público
 * TODOS vazios juntos é a assinatura de permissão pela metade (nunca acontece com acesso de dono e
 * perfil ativo). Erro ao ler os posts também entra. Cada aviso é uma frase para o time resolver.
 */
export function avisosDeAcesso(x: { alcance: number | null; seguidoresGanhos: number | null; audiencia: boolean; erroPosts: string | null }): string[] {
  const avisos: string[] = [];
  if (x.alcance == null && x.seguidoresGanhos == null && !x.audiencia) {
    avisos.push("a Meta recusou os números da conta (alcance, seguidores novos e público): falta permissão de insights no Business Manager");
  }
  if (x.erroPosts) avisos.push(`não deu para ler os posts — ${x.erroPosts}`);
  return avisos;
}

export async function buildIgSnapshot(clientId: string, periodo: IgPeriod): Promise<IgSnapshot> {
  const { data: cli } = await supabaseAdmin.from("clients").select("ig_business_account_id, ig_public_username").eq("id", clientId).maybeSingle();
  const igId = cli?.ig_business_account_id as string | null;
  if (!igId) {
    // Sem conta no BM: se tiver @ público cadastrado, usa business_discovery (métricas parciais).
    const handle = ((cli?.ig_public_username as string) || "").trim().replace(/^@/, "");
    if (handle) return buildIgSnapshotPublico(handle, periodo);
    return { mapped: false, periodo };
  }

  const token = await getMetaToken();
  if (!token) return { mapped: true, periodo, error: "Token Meta não configurado ou expirado" };

  const acctRes = await fetch(`${GRAPH}/${igId}?fields=username,followers_count,media_count&access_token=${token}`);
  const acct = await acctRes.json().catch(() => ({}));
  if (!acctRes.ok || acct.error) {
    const err = acct?.error;
    return { mapped: true, periodo, error: err?.message || `HTTP ${acctRes.status}`, needsReconnect: err?.code === 190 || err?.code === 200 || err?.code === 10 };
  }

  const dias = DAYS[periodo];
  const desde = new Date(Date.now() - dias * 86400000);
  const sinceStr = desde.toISOString().slice(0, 10);
  const untilStr = new Date().toISOString().slice(0, 10);

  // Insights de conta no período (best-effort): alcance (reach) e seguidores ganhos (follower_count).
  // + demografia do público (gênero/idade/cidades) — lifetime, não depende do período.
  const [alcance, seguidoresGanhos, audiencia] = await Promise.all([
    reachDedup(igId, dias, token),
    somaInsightDiario(igId, "follower_count", sinceStr, untilStr, token),
    buildAudiencia(igId, token),
  ]);

  // Posts do período E do anterior (paginado — ver fetchMediaDoPeriodo): o anterior só conta, para a
  // comparação "posts no período" (sem buscar métricas de post antigo).
  const desdeAnterior = new Date(Date.now() - 2 * dias * 86400000);
  const lidos = await fetchMediaDoPeriodo(igId, desdeAnterior.toISOString(), token);
  const media = lidos.media.filter((m) => ((m.timestamp as string) || "") >= desde.toISOString());
  const postsAnteriores = lidos.erro ? null : lidos.media.length - media.length;

  // ── FALLBACK PÚBLICO QUANDO A META RECUSA A LISTAGEM ────────────────────
  //
  // Medido em 02/09 (o Roberto: "verifica certo porque varejao e unafer foi feito post sim!"):
  // três contas respondem `media_count` normalmente — 138, 124 e 530 posts — mas `/media` devolve
  // `(#10) Application does not have permission for this action`, porque a Página delas não está
  // ligada ao nosso Business. O `fetchMediaDoPeriodo` engole o erro e devolve lista vazia, e o
  // sistema inteiro passou a tratar isso como "o cliente não postou".
  //
  // A saída não exigia acesso nenhum: `business_discovery` pela conta @lonemidia lê qualquer
  // perfil comercial público — e o `username` necessário já veio da chamada de conta que
  // FUNCIONA, logo acima. Antes, o fallback existia mas só era alcançado por quem NÃO tinha
  // `ig_business_account_id`; quem tinha o ID caía no caminho quebrado e ficava sem saída.
  const contaTemPosts = Number(acct?.media_count ?? 0) > 0;
  if ((lidos.erro || !media.length) && contaTemPosts && acct?.username) {
    const publico = await buildIgSnapshotPublico(String(acct.username), periodo);
    // Leitura pública que FUNCIONOU vale também com zero posts: aí "não postou" é verdade, lida por
    // outro caminho (antes só se aproveitava quando vinha post, e a recusa virava zero calado).
    if (!publico.error && (publico.posts?.length || lidos.erro)) {
      console.log(`[igSnapshot] ${acct.username}: /media ${lidos.erro ? "recusado" : "vazio"}, usei business_discovery (${publico.posts?.length ?? 0} posts)`);
      // A conta é nossa no cadastro, mas os posts vieram pelo caminho público. Os números da conta
      // (alcance, seguidores novos, público), quando a Meta entregou, continuam valendo.
      const contaRecusada = alcance.valor == null && seguidoresGanhos == null && !audiencia;
      if (contaRecusada) return { ...publico, mapped: true, fonte: "publico" };
      return {
        ...publico, mapped: true, fonte: "owned", audiencia,
        resumo: { ...publico.resumo!, alcance: alcance.valor, alcanceJanelaDias: alcance.janelaDias, seguidoresGanhos },
      };
    }
  }

  const posts: IgPost[] = await Promise.all(media.map(async (m) => {
    const tipo = (m.media_product_type as string) === "REELS" ? "REELS" : (m.media_type as string) || "";
    const ins = await insightsDoPost(m.id as string, token);
    const curtidas = (m.like_count as number) ?? null;
    const comentarios = (m.comments_count as number) ?? null;
    return {
      id: m.id as string, tipo,
      thumb: (m.thumbnail_url as string) || (m.media_url as string) || null,
      permalink: (m.permalink as string) || null,
      curtidas, comentarios, views: ins.views, alcance: ins.alcance,
      salvos: ins.salvos, compartilhamentos: ins.compartilhamentos,
      // Ranking pelo que mais pesa hoje no Instagram: salvar e compartilhar contam junto com curtir e comentar.
      engajamento: interacoesDoPost({ curtidas, comentarios, salvos: ins.salvos, compartilhamentos: ins.compartilhamentos }),
      data: (m.timestamp as string) || null,
    };
  }));

  // Ordena por interações (com visualizações desempatando, que é o que diferencia Reels).
  posts.sort((a, b) => b.engajamento - a.engajamento || (b.views ?? 0) - (a.views ?? 0));

  const metricas = await buscarMetricasConta(igId, dias, token, lidos.erro ? null : posts.length, postsAnteriores);

  const resumo = {
    alcance: alcance.valor,
    alcanceJanelaDias: alcance.janelaDias,
    seguidoresGanhos,
    curtidas: posts.reduce((s, p) => s + (p.curtidas || 0), 0),
    comentarios: posts.reduce((s, p) => s + (p.comentarios || 0), 0),
    engajamento: posts.reduce((s, p) => s + p.engajamento, 0),
    // Posts que a Meta não deixou ler ≠ zero posts (Celmapel, Armazém dos Fios, Bazar Ribeiro e Varejão
    // apareciam como "0 posts em 30 dias" com o perfil ativo — 04/11/2026).
    postsNoPeriodo: lidos.erro ? null : posts.length,
  };
  const avisos = avisosDeAcesso({ alcance: alcance.valor, seguidoresGanhos, audiencia: !!audiencia, erroPosts: lidos.erro });

  return {
    mapped: true, periodo, periodoLabel: IG_PERIOD_LABEL[periodo], fonte: avisos.length ? "parcial" : "owned",
    ...(avisos.length ? { avisos } : {}),
    conta: { username: acct.username as string, seguidores: (acct.followers_count as number) ?? null, posts: (acct.media_count as number) ?? null },
    resumo, audiencia, metricas, posts,
  };
}

const TTL_MS = 6 * 60 * 60 * 1000; // 6h
/** Até quando um relatório guardado ainda é entregue na hora (atualizando por trás). */
export const IG_STALE_MAX_MS = 48 * 60 * 60 * 1000;

export type DecisaoCacheIg = "fresco" | "do-dia" | "buscar";

/**
 * O que fazer com o relatório guardado. Pura (testada). Mesmo desenho do snapshot de anúncios
 * (lib/portal/snapshotCache.ts → decidirCache), com janela de 48h: o Instagram muda devagar.
 *
 * POR QUE (04/11/2026). O cron gera às 3h e o cache valia 6h: das 9h em diante toda primeira abertura
 * da aba "Crescimento nas redes" esperava a Meta ao vivo — 36 de 51 leituras medidas levaram de 3,5 a
 * 7,5 s. O cliente via caixinhas cinza, recarregava, e "aí funcionava" (a primeira busca já tinha gravado).
 */
export function decidirCacheIg(geradoEm: string | null | undefined, agora: number): DecisaoCacheIg {
  if (!geradoEm) return "buscar";
  const t = Date.parse(geradoEm);
  if (!Number.isFinite(t)) return "buscar";
  const idade = agora - t;
  if (idade < 0) return "buscar";
  if (idade < TTL_MS) return "fresco";
  if (idade < IG_STALE_MAX_MS) return "do-dia";
  return "buscar";
}

// Uma atualização por trás por cliente+período de cada vez — dez abas abertas não viram dez buscas.
const EM_ATUALIZACAO = new Set<string>();

function depoisDaResposta(tarefa: () => Promise<unknown>) {
  try { after(tarefa); } catch { void tarefa(); }
}

async function gerarEGravar(clientId: string, periodo: IgPeriod): Promise<IgSnapshot> {
  const snap = await buildIgSnapshot(clientId, periodo);
  const geradoEm = new Date().toISOString();
  // Só cacheia resultado útil (mapeado, sem erro) pra não gravar erro transitório (ex: rate limit).
  if (snap.mapped && !snap.error) {
    await supabaseAdmin.from("client_ig_snapshots").upsert(
      { client_id: clientId, period_kind: periodo, data: snap as unknown as Record<string, unknown>, generated_at: geradoEm },
      { onConflict: "client_id,period_kind" },
    );
  } else if (!snap.mapped) {
    // Instagram desligado do cliente: o relatório velho não pode continuar aparecendo.
    await esquecerIgSnapshots(clientId);
  }
  return { ...snap, geradoEm };
}

export interface OpcoesIgCache {
  /** Portal: relatório de 6h–48h é entregue na hora e atualiza por trás. Padrão: busca ao vivo depois de 6h. */
  servirVelho?: boolean;
}

// Lê do cache (client_ig_snapshots); se velho/ausente, monta fresco e grava. force=true ignora o cache.
export async function getIgSnapshotCached(clientId: string, periodo: IgPeriod, force = false, opcoes: OpcoesIgCache = {}): Promise<IgSnapshot> {
  if (!force) {
    const { data: cached } = await supabaseAdmin
      .from("client_ig_snapshots").select("data, generated_at")
      .eq("client_id", clientId).eq("period_kind", periodo).maybeSingle();
    const geradoEm = (cached?.generated_at as string | undefined) ?? null;
    const decisao = cached ? decidirCacheIg(geradoEm, Date.now()) : "buscar";
    if (cached && decisao === "fresco") return { ...(cached.data as unknown as IgSnapshot), geradoEm: geradoEm ?? undefined };
    if (cached && decisao === "do-dia" && opcoes.servirVelho) {
      const chave = `${clientId}:${periodo}`;
      if (!EM_ATUALIZACAO.has(chave)) {
        EM_ATUALIZACAO.add(chave);
        depoisDaResposta(() => gerarEGravar(clientId, periodo)
          .catch((e) => console.error(`[igSnapshot] atualização por trás falhou ${chave}:`, e))
          .finally(() => EM_ATUALIZACAO.delete(chave)));
      }
      return { ...(cached.data as unknown as IgSnapshot), geradoEm: geradoEm ?? undefined };
    }
  }
  return gerarEGravar(clientId, periodo);
}

/**
 * Só o que está guardado, sem esperar a Meta (página do portal: o HTML não pode ficar 7 s parado).
 * Sem cache, ou com cache velho, pede a geração por trás — a aba já abre pronta na visita seguinte,
 * e o navegador que pedir em seguida encontra o relatório.
 */
export async function lerIgDoCache(clientId: string, periodo: IgPeriod): Promise<IgSnapshot | null> {
  const { data: cached } = await supabaseAdmin
    .from("client_ig_snapshots").select("data, generated_at")
    .eq("client_id", clientId).eq("period_kind", periodo).maybeSingle();
  const geradoEm = (cached?.generated_at as string | undefined) ?? null;
  const decisao = cached ? decidirCacheIg(geradoEm, Date.now()) : "buscar";
  if (decisao !== "fresco") {
    const chave = `${clientId}:${periodo}`;
    if (!EM_ATUALIZACAO.has(chave)) {
      EM_ATUALIZACAO.add(chave);
      depoisDaResposta(() => gerarEGravar(clientId, periodo)
        .catch((e) => console.error(`[igSnapshot] geração por trás falhou ${chave}:`, e))
        .finally(() => EM_ATUALIZACAO.delete(chave)));
    }
  }
  if (!cached || decisao === "buscar") return null;
  return { ...(cached.data as unknown as IgSnapshot), geradoEm: geradoEm ?? undefined };
}

/** Versão que vai para o navegador do cliente: sem os avisos internos (são frases para o time). Pura. */
export function paraOPortal<T extends IgSnapshot>(snap: T): Omit<T, "avisos"> & { parcial?: boolean } {
  const { avisos, ...resto } = snap;
  return { ...resto, ...(avisos?.length ? { parcial: true } : {}) };
}

/** Apaga o relatório guardado do cliente (Instagram ligado, trocado ou desligado). Devolve o erro, se houver. */
export async function esquecerIgSnapshots(clientId: string): Promise<string | null> {
  const { error } = await supabaseAdmin.from("client_ig_snapshots").delete().eq("client_id", clientId);
  return error ? error.message : null;
}

/**
 * Conta de anúncio ligada na ficha → procura o Instagram do cliente NA HORA (04/11/2026, Casa das Telhas:
 * conta ligada e "Instagram ainda não conectado", porque a busca só rodava no cron da madrugada).
 * Não mexe em cliente que já tem Instagram (ou @ público) cadastrado. Nunca lança.
 */
export async function vincularIgPelaConta(clientId: string): Promise<{ vinculado: string | null; motivo?: string }> {
  try {
    const { data: c, error } = await supabaseAdmin.from("clients")
      .select("meta_ad_account_id, ig_business_account_id, ig_public_username").eq("id", clientId).maybeSingle();
    if (error || !c) return { vinculado: null, motivo: error?.message ?? "cliente não encontrado" };
    if (c.ig_business_account_id || c.ig_public_username) return { vinculado: null, motivo: "já tem Instagram cadastrado" };
    const act = ((c.meta_ad_account_id as string) || "").replace(/^act_/, "");
    if (!act) return { vinculado: null, motivo: "sem conta de anúncio" };
    const token = await getMetaToken();
    if (!token) return { vinculado: null, motivo: "token da Meta ausente ou vencido" };
    const ig = await descobrirIg(act, token);
    if (!ig?.id) return { vinculado: null, motivo: "a conta de anúncio não mostra Instagram (nem pela Página)" };
    const dono = await igDeOutroCliente(ig.id, clientId);
    if (dono) return { vinculado: null, motivo: `a conta de anúncio mostra @${ig.username || ig.id}, que já é de ${dono} — vincule o Instagram certo na ficha` };
    const { error: e2 } = await supabaseAdmin.from("clients")
      .update({ ig_business_account_id: ig.id, ig_username_cache: ig.username ?? null }).eq("id", clientId);
    if (e2) return { vinculado: null, motivo: e2.message };
    await esquecerIgSnapshots(clientId);
    return { vinculado: ig.username ? `@${ig.username}` : ig.id };
  } catch (e) {
    return { vinculado: null, motivo: e instanceof Error ? e.message : String(e) };
  }
}
