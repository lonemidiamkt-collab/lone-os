// lib/meta/publicar-ig.ts — publicar no Instagram em etapas que a fila consegue retomar (22/12/2026).
//
// A Meta publica em dois tempos: prepara a mídia (container) e depois publica. O Programador faz cada tempo numa
// rodada da fila e grava o resultado antes de seguir, para que um app que reinicia no meio nunca publique às cegas:
//   1. criarContainer  — 10 min antes da hora (o container vence em 24 h)
//   2. statusContainer — FINISHED publica; ERROR/EXPIRED falha; IN_PROGRESS espera a próxima rodada
//   3. publicarContainer — se a resposta não vier, é DÚVIDA, não erro
//   4. procurarPostRecente — tira a dúvida lendo as últimas mídias da conta antes de qualquer nova tentativa
//
// Nada aqui lê banco nem decide: quem decide é a rodada da fila (lib/conteudo/programador-rodada.ts).

import { GRAPH_URL } from "./config";
import { classificarErroMeta, type TipoDeErro } from "@/lib/conteudo/programador";

export type Buscar = typeof fetch;

export interface ErroMeta {
  mensagem: string;
  code: number | null;
  subcode: number | null;
  http: number | null;
  tipo: TipoDeErro;
  /** A resposta não chegou (rede, tempo esgotado): o pedido pode ou não ter sido feito. */
  semResposta: boolean;
}

export type Resposta = { ok: true; json: Record<string, unknown> } | { ok: false; erro: ErroMeta };

const TEMPO_MS = 30_000;

/** Chamada à Graph API com o erro já lido e classificado. O token nunca entra na mensagem. */
export async function chamar(
  metodo: "GET" | "POST",
  caminho: string,
  params: Record<string, string>,
  token: string,
  buscar: Buscar,
): Promise<Resposta> {
  const corpo = new URLSearchParams({ ...params, access_token: token });
  const url = metodo === "GET" ? `${GRAPH_URL}/${caminho}?${corpo}` : `${GRAPH_URL}/${caminho}`;
  let resp: Response;
  try {
    resp = await buscar(url, {
      method: metodo,
      ...(metodo === "POST"
        ? { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: corpo }
        : {}),
      signal: AbortSignal.timeout(TEMPO_MS),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      erro: { mensagem: `sem resposta da Meta (${msg})`, code: null, subcode: null, http: null, tipo: "temporario", semResposta: true },
    };
  }
  const json = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
  const err = (json?.error ?? null) as { message?: string; code?: number; error_subcode?: number; error_user_msg?: string } | null;
  if (!resp.ok || err || !json) {
    const code = typeof err?.code === "number" ? err.code : null;
    const subcode = typeof err?.error_subcode === "number" ? err.error_subcode : null;
    // Corpo ilegível com 2xx também é "sem resposta": não dá para saber o que a Meta fez.
    const semResposta = !json && resp.ok;
    return {
      ok: false,
      erro: {
        mensagem: err?.error_user_msg || err?.message || `HTTP ${resp.status}`,
        code,
        subcode,
        http: resp.status,
        tipo: semResposta ? "temporario" : classificarErroMeta(code, subcode, resp.status),
        semResposta,
      },
    };
  }
  return { ok: true, json };
}

export interface ArteParaPublicar {
  url: string;
  altText?: string | null;
}

export type ResultadoContainer = { ok: true; containerId: string } | { ok: false; erro: ErroMeta };

/**
 * Prepara a mídia. Uma arte = foto; duas a dez = carrossel (um container por imagem e um que amarra todos).
 * Repetir esta etapa depois de uma falha não publica nada: container sem publicar vence sozinho em 24 h.
 */
export async function criarContainer(
  igUserId: string,
  artes: ArteParaPublicar[],
  legenda: string,
  token: string,
  buscar: Buscar = fetch,
): Promise<ResultadoContainer> {
  if (!artes.length || artes.length > 10) {
    return {
      ok: false,
      erro: { mensagem: `o post precisa de 1 a 10 artes (vieram ${artes.length})`, code: null, subcode: null, http: null, tipo: "permanente", semResposta: false },
    };
  }
  // alt_text: aceito pela Meta só em imagem (até 1.000 caracteres). Só vai quando existe.
  const comAlt = (a: ArteParaPublicar): Record<string, string> => {
    const alt = a.altText?.trim();
    return alt ? { alt_text: alt.slice(0, 1000) } : {};
  };

  if (artes.length === 1) {
    const r = await chamar("POST", `${igUserId}/media`, { image_url: artes[0].url, caption: legenda, ...comAlt(artes[0]) }, token, buscar);
    if (!r.ok) return r;
    const id = r.json.id;
    return typeof id === "string" ? { ok: true, containerId: id } : semId("container");
  }

  const filhos: string[] = [];
  for (const a of artes) {
    const r = await chamar("POST", `${igUserId}/media`, { image_url: a.url, is_carousel_item: "true", ...comAlt(a) }, token, buscar);
    if (!r.ok) return { ok: false, erro: { ...r.erro, mensagem: `imagem ${filhos.length + 1} do carrossel: ${r.erro.mensagem}` } };
    if (typeof r.json.id !== "string") return semId(`imagem ${filhos.length + 1} do carrossel`);
    filhos.push(r.json.id);
  }
  const pai = await chamar("POST", `${igUserId}/media`, { media_type: "CAROUSEL", children: filhos.join(","), caption: legenda }, token, buscar);
  if (!pai.ok) return pai;
  return typeof pai.json.id === "string" ? { ok: true, containerId: pai.json.id } : semId("carrossel");
}

/**
 * Prepara um Reels (23/12/2026). A Meta baixa o vídeo pela URL e processa: o status fica IN_PROGRESS por alguns
 * minutos até FINISHED — por isso a fila cria este container 30 min antes da hora. share_to_feed: aparece também na
 * grade do perfil, como o social faz no aplicativo.
 */
export async function criarContainerVideo(
  igUserId: string,
  videoUrl: string,
  legenda: string,
  token: string,
  buscar: Buscar = fetch,
): Promise<ResultadoContainer> {
  if (!/^https:\/\//.test(videoUrl)) {
    return { ok: false, erro: { mensagem: "o endereço do vídeo precisa ser público (https)", code: null, subcode: null, http: null, tipo: "permanente", semResposta: false } };
  }
  const r = await chamar("POST", `${igUserId}/media`, { media_type: "REELS", video_url: videoUrl, caption: legenda, share_to_feed: "true" }, token, buscar);
  if (!r.ok) return r;
  return typeof r.json.id === "string" ? { ok: true, containerId: r.json.id } : semId("vídeo");
}

function semId(o: string): { ok: false; erro: ErroMeta } {
  return { ok: false, erro: { mensagem: `a Meta não devolveu o id do ${o}`, code: null, subcode: null, http: null, tipo: "temporario", semResposta: false } };
}

export type StatusDoContainer = "FINISHED" | "IN_PROGRESS" | "ERROR" | "EXPIRED" | "PUBLISHED";

export type ResultadoStatus = { ok: true; status: StatusDoContainer; detalhe: string | null } | { ok: false; erro: ErroMeta };

export async function statusContainer(containerId: string, token: string, buscar: Buscar = fetch): Promise<ResultadoStatus> {
  const r = await chamar("GET", containerId, { fields: "status_code,status" }, token, buscar);
  if (!r.ok) return r;
  const s = r.json.status_code;
  const conhecidos: StatusDoContainer[] = ["FINISHED", "IN_PROGRESS", "ERROR", "EXPIRED", "PUBLISHED"];
  if (typeof s !== "string" || !conhecidos.includes(s as StatusDoContainer)) {
    return { ok: false, erro: { mensagem: `estado desconhecido do preparo: ${String(s)}`, code: null, subcode: null, http: null, tipo: "temporario", semResposta: false } };
  }
  return { ok: true, status: s as StatusDoContainer, detalhe: typeof r.json.status === "string" ? r.json.status : null };
}

export type ResultadoPublicar = { ok: true; postId: string } | { ok: false; erro: ErroMeta };

/** Publica o container. Sem resposta = dúvida: quem chama confere na conta antes de tentar de novo. */
export async function publicarContainer(igUserId: string, containerId: string, token: string, buscar: Buscar = fetch): Promise<ResultadoPublicar> {
  const r = await chamar("POST", `${igUserId}/media_publish`, { creation_id: containerId }, token, buscar);
  if (!r.ok) return r;
  if (typeof r.json.id !== "string") {
    // 2xx sem id: não dá para afirmar que não saiu.
    return { ok: false, erro: { mensagem: "a Meta respondeu sem o id do post", code: null, subcode: null, http: null, tipo: "temporario", semResposta: true } };
  }
  return { ok: true, postId: r.json.id };
}

export async function lerPermalink(postId: string, token: string, buscar: Buscar = fetch): Promise<string | null> {
  const r = await chamar("GET", postId, { fields: "permalink" }, token, buscar);
  return r.ok && typeof r.json.permalink === "string" ? r.json.permalink : null;
}

export type ResultadoProcura = { ok: true; achado: { postId: string; permalink: string | null } | null } | { ok: false; erro: ErroMeta };

const normalizar = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Procura, nas últimas mídias da conta, um post com a mesma legenda publicado a partir de `desde`.
 * É o que tira a dúvida depois de um "sem resposta": achou = já saiu, não publica de novo.
 */
export async function procurarPostRecente(
  igUserId: string,
  legenda: string,
  desde: string,
  token: string,
  buscar: Buscar = fetch,
): Promise<ResultadoProcura> {
  const r = await chamar("GET", `${igUserId}/media`, { fields: "id,caption,timestamp,permalink", limit: "15" }, token, buscar);
  if (!r.ok) return r;
  const lista = Array.isArray(r.json.data) ? (r.json.data as { id?: string; caption?: string; timestamp?: string; permalink?: string }[]) : [];
  const alvo = normalizar(legenda);
  const limite = Date.parse(desde) - 5 * 60_000;
  const m = lista.find((x) => {
    const quando = x.timestamp ? Date.parse(x.timestamp) : NaN;
    return typeof x.id === "string" && quando >= limite && normalizar(x.caption ?? "") === alvo;
  });
  return { ok: true, achado: m?.id ? { postId: m.id, permalink: m.permalink ?? null } : null };
}

export type ResultadoCota = { ok: true; usado: number; total: number } | { ok: false; erro: ErroMeta };

/** Quantos posts a conta ainda pode publicar nas últimas 24 h (a documentação da Meta cita 100 e 50: vale o que ela responde). */
export async function cotaIg(igUserId: string, token: string, buscar: Buscar = fetch): Promise<ResultadoCota> {
  const r = await chamar("GET", `${igUserId}/content_publishing_limit`, { fields: "quota_usage,config" }, token, buscar);
  if (!r.ok) return r;
  const item = (Array.isArray(r.json.data) ? r.json.data[0] : null) as { quota_usage?: number; config?: { quota_total?: number } } | null;
  const usado = Number(item?.quota_usage);
  const total = Number(item?.config?.quota_total);
  if (!Number.isFinite(usado) || !Number.isFinite(total)) {
    return { ok: false, erro: { mensagem: "a Meta não informou a cota de posts", code: null, subcode: null, http: null, tipo: "temporario", semResposta: false } };
  }
  return { ok: true, usado, total };
}
