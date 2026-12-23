// lib/meta/publicar-fb.ts — publicar na Página do Facebook do cliente (22/12/2026).
//
// Publica pela fila do Lone OS (não pelo agendamento nativo da Página): uma regra só para as duas redes, cancelar e
// trocar a hora até o último minuto, e a mesma conferência final. Em troca, o post não aparece no Planner do
// Business Suite antes da hora.
//
// Uma foto: POST /{page}/photos. Várias: cada foto sobe sem publicar e um POST /{page}/feed amarra todas.
// Publicar na Página usa o token DA PÁGINA, pedido na hora e guardado só em memória (nunca no banco).

import { chamar, type Buscar, type ErroMeta } from "./publicar-ig";

const CACHE_MS = 30 * 60_000;
const cache = new Map<string, { token: string; ate: number }>();

/** Só para os testes. */
export function limparCacheDePaginas() {
  cache.clear();
}

export type ResultadoToken = { ok: true; token: string } | { ok: false; erro: ErroMeta };

/** Token da Página: primeiro pelo próprio id; se o usuário não tiver acesso direto, nas Páginas que ele administra. */
export async function tokenDaPagina(pageId: string, tokenUsuario: string, buscar: Buscar = fetch, agora = Date.now()): Promise<ResultadoToken> {
  const c = cache.get(pageId);
  if (c && c.ate > agora) return { ok: true, token: c.token };

  const direto = await chamar("GET", pageId, { fields: "access_token" }, tokenUsuario, buscar);
  if (direto.ok && typeof direto.json.access_token === "string") {
    cache.set(pageId, { token: direto.json.access_token, ate: agora + CACHE_MS });
    return { ok: true, token: direto.json.access_token };
  }
  if (!direto.ok && (direto.erro.tipo === "token" || direto.erro.semResposta)) return direto;

  const contas = await chamar("GET", "me/accounts", { fields: "id,access_token", limit: "200" }, tokenUsuario, buscar);
  if (!contas.ok) return contas;
  const lista = Array.isArray(contas.json.data) ? (contas.json.data as { id?: string; access_token?: string }[]) : [];
  const achada = lista.find((p) => p.id === pageId && typeof p.access_token === "string");
  if (!achada?.access_token) {
    return {
      ok: false,
      erro: {
        mensagem: "a conta da Lone não tem acesso para publicar nesta Página. Peça ao cliente para dar acesso de parceiro à Lone no Business.",
        code: null, subcode: null, http: null, tipo: "permanente", semResposta: false,
      },
    };
  }
  cache.set(pageId, { token: achada.access_token, ate: agora + CACHE_MS });
  return { ok: true, token: achada.access_token };
}

export type ResultadoFb = { ok: true; postId: string } | { ok: false; erro: ErroMeta };

export async function publicarNaPagina(
  pageId: string,
  tokenPagina: string,
  artes: { url: string }[],
  legenda: string,
  buscar: Buscar = fetch,
): Promise<ResultadoFb> {
  if (!artes.length || artes.length > 10) {
    return { ok: false, erro: { mensagem: `o post precisa de 1 a 10 artes (vieram ${artes.length})`, code: null, subcode: null, http: null, tipo: "permanente", semResposta: false } };
  }

  if (artes.length === 1) {
    const r = await chamar("POST", `${pageId}/photos`, { url: artes[0].url, message: legenda, published: "true" }, tokenPagina, buscar);
    if (!r.ok) return r;
    const id = typeof r.json.post_id === "string" ? r.json.post_id : typeof r.json.id === "string" ? r.json.id : null;
    return id ? { ok: true, postId: id } : { ok: false, erro: semId() };
  }

  // Fotos sem publicar: não aparecem na Página até o post que as amarra. Repetir esta etapa não publica nada.
  const fotos: string[] = [];
  for (const a of artes) {
    const r = await chamar("POST", `${pageId}/photos`, { url: a.url, published: "false" }, tokenPagina, buscar);
    if (!r.ok) return { ok: false, erro: { ...r.erro, semResposta: false, mensagem: `foto ${fotos.length + 1}: ${r.erro.mensagem}` } };
    if (typeof r.json.id !== "string") return { ok: false, erro: { ...semId(), semResposta: false, mensagem: `a Meta não devolveu o id da foto ${fotos.length + 1}` } };
    fotos.push(r.json.id);
  }
  const corpo: Record<string, string> = { message: legenda };
  fotos.forEach((id, i) => { corpo[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id }); });
  const post = await chamar("POST", `${pageId}/feed`, corpo, tokenPagina, buscar);
  if (!post.ok) return post;
  return typeof post.json.id === "string" ? { ok: true, postId: post.json.id } : { ok: false, erro: semId() };
}

/**
 * Vídeo na Página (23/12/2026): POST /{page}/videos com file_url — a Meta baixa o arquivo e processa. A resposta
 * traz o id do vídeo, que também é o id do post. Sem resposta = dúvida, como na foto.
 */
export async function publicarVideoNaPagina(pageId: string, tokenPagina: string, videoUrl: string, legenda: string, buscar: Buscar = fetch): Promise<ResultadoFb> {
  if (!/^https:\/\//.test(videoUrl)) {
    return { ok: false, erro: { mensagem: "o endereço do vídeo precisa ser público (https)", code: null, subcode: null, http: null, tipo: "permanente", semResposta: false } };
  }
  const r = await chamar("POST", `${pageId}/videos`, { file_url: videoUrl, description: legenda, published: "true" }, tokenPagina, buscar);
  if (!r.ok) return r;
  return typeof r.json.id === "string" ? { ok: true, postId: r.json.id } : { ok: false, erro: semId() };
}

function semId(): ErroMeta {
  // 2xx sem id: não dá para afirmar que não saiu.
  return { mensagem: "a Meta respondeu sem o id do post", code: null, subcode: null, http: null, tipo: "temporario", semResposta: true };
}

export type ResultadoProcuraFb = { ok: true; achado: { postId: string; permalink: string | null } | null } | { ok: false; erro: ErroMeta };

const normalizar = (s: string) => s.replace(/\s+/g, " ").trim();

/** Tira a dúvida: o post com esta legenda já está na Página desde `desde`? */
export async function procurarNaPagina(pageId: string, tokenPagina: string, legenda: string, desde: string, buscar: Buscar = fetch): Promise<ResultadoProcuraFb> {
  const since = Math.floor((Date.parse(desde) - 5 * 60_000) / 1000);
  const r = await chamar("GET", `${pageId}/published_posts`, { fields: "id,message,created_time,permalink_url", since: String(since), limit: "25" }, tokenPagina, buscar);
  if (!r.ok) return r;
  const lista = Array.isArray(r.json.data) ? (r.json.data as { id?: string; message?: string; permalink_url?: string }[]) : [];
  const alvo = normalizar(legenda);
  const m = lista.find((x) => typeof x.id === "string" && normalizar(x.message ?? "") === alvo);
  return { ok: true, achado: m?.id ? { postId: m.id, permalink: m.permalink_url ?? null } : null };
}

export async function permalinkFb(postId: string, tokenPagina: string, buscar: Buscar = fetch): Promise<string | null> {
  const r = await chamar("GET", postId, { fields: "permalink_url" }, tokenPagina, buscar);
  if (!r.ok || typeof r.json.permalink_url !== "string") return null;
  // Vídeo devolve o caminho sem o domínio ("/pagina/videos/123/").
  return r.json.permalink_url.startsWith("/") ? `https://www.facebook.com${r.json.permalink_url}` : r.json.permalink_url;
}
