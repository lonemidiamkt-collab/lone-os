// lib/portal/link-cortado-servidor.ts — o lado do servidor de "link cortado abre" (11/12/2026).
// A regra pura (casar o pedaço, a lista do cookie, o limite) está em lib/portal/link-cortado.ts.
//
// Quem chama é a página do portal (app/portal/[token]/page.tsx) quando chega um pedaço de link (pareceLinkCortado):
// devolve o link inteiro para onde redirecionar (307) ou null (fica a tela de link incompleto).

import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { COLUNAS_ACESSO, lerLinkDoPortal, linkLiberado, type LinhaDeAcesso } from "@/lib/portal/token";
import {
  abrirPorPedacoLigado,
  candidatosDoAparelho,
  criarLimiteDoPedaco,
  normalizarPedaco,
  unicoCandidato,
  MINIMO_DO_PEDACO,
} from "@/lib/portal/link-cortado";

/**
 * Força bruta na camada B: 10 tentativas por hora por IP e 60 por hora no total (todos os IPs somados). Na vida
 * real chegam poucos links cortados por dia; acima disso é varredura, e o pedaço cai na tela de incompleto —
 * a camada A (memória do aparelho) continua valendo, porque ela não adivinha nada.
 */
export const TENTATIVAS_POR_IP_HORA = 10;
export const TETO_GERAL_HORA = 60;
const LIMITE = criarLimiteDoPedaco(TENTATIVAS_POR_IP_HORA, TETO_GERAL_HORA, 60 * 60_000);

/** Cookie forjado com 30 códigos que casam com o mesmo pedaço não vira 30 leituras do banco por toque. */
const MAX_CONFERIDOS_DO_APARELHO = 3;

/**
 * Os links ATIVOS (mesma regra de lerLinkDoPortal: não revogado, portal ligado, cliente ativo e não pausado), com
 * cache de 60 s em memória. São poucas centenas; a coluna é uuid e o supabase-js não faz "começa com" nela sem
 * cast, então o filtro do pedaço é feito aqui. Falha do banco = null e não entra no cache.
 */
const CACHE_MS = 60_000;
let cache: { ate: number; tokens: string[] } | null = null;

async function linksAtivos(agora = Date.now()): Promise<string[] | null> {
  if (cache && cache.ate > agora) return cache.tokens;
  try {
    const { data, error } = await supabaseAdmin
      .from("clients")
      .select(`public_report_token, ${COLUNAS_ACESSO}`)
      .not("public_report_token", "is", null)
      .eq("public_report_enabled", true)
      .is("public_report_token_revoked_at", null)
      .limit(5000);
    if (error) { console.error("[portal] leitura dos links ativos falhou:", error.message); return null; }
    const linhas = (data ?? []) as unknown as Array<LinhaDeAcesso & { public_report_token: string | null }>;
    const tokens = linhas.filter((l) => l.public_report_token && linkLiberado(l)).map((l) => String(l.public_report_token));
    cache = { ate: agora + CACHE_MS, tokens };
    return tokens;
  } catch (e) {
    console.error("[portal] leitura dos links ativos falhou:", e instanceof Error ? e.message : String(e));
    return null;
  }
}

export interface PedidoDoLinkCortado {
  pedaco: string;
  /** Valor do cookie da memória do aparelho (COOKIE_APARELHO), se veio. */
  cookie: string | undefined;
  ip: string;
  aparelho: string;
}

/** O link inteiro (UUID com hífens) para onde mandar o pedaço, ou null. Nunca lança. */
export async function resolverLinkCortado(p: PedidoDoLinkCortado): Promise<string | null> {
  const normal = normalizarPedaco(p.pedaco);
  if (!normal) return null;

  // A) O aparelho já abriu um link que começa assim: confere no banco (o cookie vem do aparelho) e abre o primeiro
  // que ainda vale. Sem limite de tentativas: só abre código que o próprio aparelho já tinha inteiro.
  for (const token of candidatosDoAparelho(normal, p.cookie).slice(0, MAX_CONFERIDOS_DO_APARELHO)) {
    const lido = await lerLinkDoPortal(token);
    if (lido.estado === "ok") {
      console.warn(`[portal] link cortado resolvido: camada=cookie tamanho=${normal.length} aparelho=${p.aparelho}`);
      return token;
    }
  }

  // B) Pedaço que só um link ativo tem. Abaixo de 8 hexadecimais nem conta tentativa (nunca abriria).
  if (!abrirPorPedacoLigado() || normal.length < MINIMO_DO_PEDACO) return null;
  if (!LIMITE.pode(p.ip)) {
    console.warn(`[portal] link cortado: limite de tentativas por pedaço atingido tamanho=${normal.length} aparelho=${p.aparelho}`);
    return null;
  }
  const ativos = await linksAtivos();
  if (!ativos) return null;
  const unico = unicoCandidato(normal, ativos);
  if (unico) console.warn(`[portal] link cortado resolvido: camada=pedaco tamanho=${normal.length} aparelho=${p.aparelho}`);
  return unico;
}
