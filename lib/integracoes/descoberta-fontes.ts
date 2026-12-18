// lib/integracoes/descoberta-fontes.ts — O QUE A LONE JÁ ACESSA, tipo por tipo (18/12/2026). Só servidor, só leitura.
//
//   Meta      → as contas de anúncio do perfil conectado e as de cada Business (owned + client), como o sync faz;
//   Instagram → as páginas do perfil e dos Business (owned_pages + client_pages) que têm conta profissional;
//   Google    → contas sob a MCC, perfis da empresa e propriedades do Analytics (as mesmas listas da ficha);
//   WhatsApp  → os grupos da instância da Evolution.
//
// Cada fonte devolve { ok:false, erro } quando não leu — nunca lista vazia no lugar de falha: "não consegui ler" não
// pode virar "a Lone não tem acesso a nada" (e a descoberta não apaga as sugestões de ontem por causa disso).

import "server-only";
import { GRAPH_URL } from "@/lib/meta/config";
import { metaJson } from "@/lib/meta/fetch";
import { getMetaToken } from "@/lib/traffic/sync-core";
import { listGroups } from "@/lib/whatsapp/evolution";
import type { Recurso, TipoDescobrivel } from "./casamento";

/** `pendencia`: falta algo que só a Lone configura (conexão, permissão) — aparece, mas não pinta a rotina de vermelho todo dia. */
export type Fonte = { ok: true; recursos: Recurso[] } | { ok: false; erro: string; pendencia?: boolean };

type Pagina<T> = { data?: T[]; paging?: { next?: string } };

/** Lê até `max` páginas. Falha na primeira = erro (lança); depois, devolve o que leu. */
async function paginar<T>(url: string, label: string, max = 5): Promise<T[]> {
  const out: T[] = [];
  let prox: string | null = url;
  for (let i = 0; prox && i < max; i++) {
    let j: Pagina<T>;
    try { j = await metaJson<Pagina<T>>(prox, { label, timeoutMs: 20_000 }); }
    catch (e) { if (i === 0) throw e; break; }
    out.push(...(j.data ?? []));
    prox = j.paging?.next ?? null;
  }
  return out;
}

async function emLotes<T, R>(itens: readonly T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < itens.length; i += n) out.push(...(await Promise.all(itens.slice(i, i + n).map(fn))));
  return out;
}

/** Fecha a frase do erro sem nunca carregar o token (a URL da Graph leva o access_token). */
const semToken = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/access_token=[^&\s]+/g, "access_token=***");

interface ContaMeta { id?: string; name?: string; account_status?: number }
interface PaginaMeta { id?: string; name?: string; instagram_business_account?: { id?: string; username?: string } }

/** Conta encerrada (101) ou encerrando (100) não é oferecida. */
const CONTA_FECHADA = new Set([100, 101]);

export async function lerMeta(): Promise<{ meta: Fonte; instagram: Fonte }> {
  const token = await getMetaToken();
  if (!token) {
    const erro = "a conexão com a Meta não está feita ou venceu (Sistema › Conexão Meta)";
    return { meta: { ok: false, erro }, instagram: { ok: false, erro } };
  }
  const t = encodeURIComponent(token);
  let bms: { id?: string }[] = [];
  let erroBms: string | null = null;
  try { bms = await paginar<{ id?: string }>(`${GRAPH_URL}/me/businesses?fields=id&limit=100&access_token=${t}`, "descoberta:businesses", 3); }
  catch (e) { erroBms = semToken(e); }

  // Contas de anúncio
  let meta: Fonte;
  try {
    const campos = "fields=id,name,account_status&limit=200";
    const contas = new Map<string, ContaMeta>();
    for (const c of await paginar<ContaMeta>(`${GRAPH_URL}/me/adaccounts?${campos}&access_token=${t}`, "descoberta:adaccounts")) if (c.id) contas.set(c.id, c);
    await emLotes(bms.filter((b) => b.id), 4, async (b) => {
      for (const borda of ["owned_ad_accounts", "client_ad_accounts"]) {
        try {
          for (const c of await paginar<ContaMeta>(`${GRAPH_URL}/${b.id}/${borda}?${campos}&access_token=${t}`, `descoberta:${borda}`, 3)) {
            if (c.id && !contas.has(c.id)) contas.set(c.id, c);
          }
        } catch { /* um Business sem permissão não derruba os outros */ }
      }
    });
    meta = {
      ok: true,
      recursos: [...contas.values()]
        .filter((c) => c.id && !CONTA_FECHADA.has(c.account_status ?? 1))
        .map((c) => ({ tipo: "meta" as const, chave: c.id!.startsWith("act_") ? c.id! : `act_${c.id}`, nome: c.name || c.id! })),
    };
  } catch (e) {
    meta = { ok: false, erro: `contas de anúncio: ${semToken(e)}` };
  }

  // Páginas com Instagram profissional
  let instagram: Fonte;
  try {
    const campos = "fields=id,name,instagram_business_account%7Bid,username%7D&limit=100";
    const igs = new Map<string, Recurso>();
    const juntar = (p: PaginaMeta) => {
      const ig = p.instagram_business_account;
      if (!ig?.id || igs.has(ig.id)) return;
      igs.set(ig.id, {
        tipo: "instagram", chave: ig.id, nome: p.name || ig.username || ig.id,
        arroba: ig.username ?? null, outrosNomes: ig.username ? [ig.username] : [],
        extra: { pageId: p.id ?? null, username: ig.username ?? null },
      });
    };
    (await paginar<PaginaMeta>(`${GRAPH_URL}/me/accounts?${campos}&access_token=${t}`, "descoberta:pages")).forEach(juntar);
    await emLotes(bms.filter((b) => b.id), 4, async (b) => {
      for (const borda of ["owned_pages", "client_pages"]) {
        try { (await paginar<PaginaMeta>(`${GRAPH_URL}/${b.id}/${borda}?${campos}&access_token=${t}`, `descoberta:${borda}`, 3)).forEach(juntar); }
        catch { /* idem */ }
      }
    });
    instagram = { ok: true, recursos: [...igs.values()] };
  } catch (e) {
    instagram = { ok: false, erro: `páginas e Instagram: ${semToken(e)}` };
  }
  if (erroBms && meta.ok) console.warn("[descoberta] Business Managers não lidos (só as contas do perfil):", erroBms);
  return { meta, instagram };
}

export async function lerGoogle(tipos: ReadonlySet<TipoDescobrivel>): Promise<Partial<Record<"google_ads" | "perfil" | "analytics", Fonte>>> {
  const { estadoMarketing } = await import("@/lib/google/marketing-auth");
  const conexao = await estadoMarketing();
  const out: Partial<Record<"google_ads" | "perfil" | "analytics", Fonte>> = {};
  const semConexao = (o: string): Fonte => ({ ok: false, pendencia: true, erro: conexao.conectado ? `a conexão do Google não tem a permissão de ${o} (reconecte em Sistema › Integrações)` : "a conexão do Google Ads e Perfil não está feita (Sistema › Integrações)" });

  if (tipos.has("google_ads")) {
    if (!conexao.ads) out.google_ads = semConexao("Google Ads");
    else {
      const { listarContasAds } = await import("@/lib/google/ads-api");
      const r = await listarContasAds();
      out.google_ads = r.ok
        ? { ok: true, recursos: r.dados.map((x) => ({ tipo: "google_ads" as const, chave: x.id, nome: x.nome, extra: { loginId: x.loginId } })) }
        : { ok: false, erro: r.erro };
    }
  }
  if (tipos.has("perfil")) {
    if (!conexao.perfil) out.perfil = semConexao("Perfil da Empresa");
    else {
      const { listarPerfis } = await import("@/lib/google/perfil-api");
      const r = await listarPerfis();
      out.perfil = r.ok
        ? { ok: true, recursos: r.dados.map((x) => ({ tipo: "perfil" as const, chave: x.local, nome: x.nome, telefone: x.telefone })) }
        : { ok: false, erro: r.erro };
    }
  }
  if (tipos.has("analytics")) {
    const { temColunasAnalytics } = await import("@/lib/google/colunas");
    if (!conexao.analytics) out.analytics = semConexao("Google Analytics");
    else if (!(await temColunasAnalytics())) out.analytics = { ok: false, pendencia: true, erro: "falta a migração 20261119100000_google_analytics.sql" };
    else {
      const { listarPropriedades } = await import("@/lib/google/analytics-api");
      const r = await listarPropriedades();
      out.analytics = r.ok
        ? { ok: true, recursos: r.dados.map((x) => ({ tipo: "analytics" as const, chave: x.propriedade, nome: x.nome, outrosNomes: x.contaNome ? [x.contaNome] : [] })) }
        : { ok: false, erro: r.erro };
    }
  }
  return out;
}

export async function lerWhatsapp(): Promise<Fonte> {
  // force: a descoberta quer a lista de agora (grupo novo criado hoje). Se a Evolution falhar, listGroups devolve o
  // cache antigo quando há — melhor que nada, e não liga nada a grupo que não existia.
  const r = await listGroups(true);
  if (!r.ok) return { ok: false, erro: `grupos do WhatsApp: ${r.error ?? "Evolution não respondeu"}` };
  return { ok: true, recursos: (r.data ?? []).filter((g) => g.id && g.subject).map((g) => ({ tipo: "whatsapp" as const, chave: g.id, nome: g.subject })) };
}
