// lib/meta/igPublicar.ts — publicar uma arte no Instagram do cliente.
//
// PUBLICAR NÃO TEM DESFAZER. Sai no perfil do cliente, com a marca dele, e apagar depois já foi
// visto por quem viu. Por isso aqui: nada roda sozinho, o disparo vem sempre de um pedido humano,
// e qualquer dúvida (proporção estranha, legenda vazia, conta errada) vira recusa em vez de post.
//
// A API da Meta publica em dois tempos:
//   1. cria um "container" apontando pra URL da imagem;
//   2. publica o container.
// Carrossel tem um passo a mais: cada imagem vira um container filho, e um container pai amarra
// todos. O limite de 10 é da Meta.

import { supabaseAdmin } from "@/lib/supabase/server";
import {
  criarContainer,
  lerPermalink,
  procurarPostRecente,
  publicarContainer,
  statusContainer,
  type StatusDoContainer,
} from "./publicar-ig";

const MAX_CARROSSEL = 10;
/** Limites de proporção do feed do Instagram: retrato 4:5 até paisagem 1.91:1. */
const RAZAO_MIN = 0.8;
const RAZAO_MAX = 1.91;

export interface ResultadoPost {
  ok: boolean;
  postId?: string;
  permalink?: string;
  erro?: string;
}

async function token(): Promise<string | null> {
  const { data } = await supabaseAdmin.from("agency_settings").select("key, value")
    .in("key", ["meta_token", "meta_token_expires_at"]);
  const map = new Map((data ?? []).map((r) => [r.key as string, r.value as string]));
  const t = map.get("meta_token");
  const exp = map.get("meta_token_expires_at") ? parseInt(map.get("meta_token_expires_at")!, 10) : null;
  if (!t || (exp && exp < Date.now())) return null;
  return t;
}

/** URL da nossa arte já convertida em JPEG — é o que a Meta consegue baixar. */
export function urlJpeg(base: string, urlDaArte: string): string {
  return `${base.replace(/\/+$/, "")}/api/meta/instagram/jpeg?src=${encodeURIComponent(urlDaArte)}`;
}

/** Confere proporção antes de mandar. Recorte silencioso na arte do cliente não é opção. */
export async function conferirProporcao(jpegUrl: string): Promise<{ ok: boolean; razao?: number; erro?: string }> {
  const r = await fetch(jpegUrl, { signal: AbortSignal.timeout(45_000) }).catch(() => null);
  if (!r?.ok) return { ok: false, erro: `não consegui baixar a arte convertida (${r?.status ?? "sem resposta"})` };
  const buf = Buffer.from(await r.arrayBuffer());
  const sharp = (await import("sharp")).default;
  const { width, height } = await sharp(buf).metadata();
  if (!width || !height) return { ok: false, erro: "não li as dimensões da arte" };
  const razao = width / height;
  if (razao < RAZAO_MIN || razao > RAZAO_MAX) {
    return { ok: false, razao, erro: `proporção ${width}x${height} (${razao.toFixed(2)}) fora do que o feed aceita (0.80 a 1.91)` };
  }
  return { ok: true, razao };
}

/**
 * Publica no Instagram do cliente, na hora (rota manual da gestão). A fila do Programador usa as mesmas etapas
 * de lib/meta/publicar-ig.ts, uma por rodada.
 *
 * 22/12/2026: antes, um preparo com ERROR na Meta seguia para publicar mesmo assim, e uma resposta que não
 * chegava virava "erro" — quem tentasse de novo podia publicar em dobro. Agora ERROR/EXPIRED é falha dita, e
 * resposta que não chega é conferida na conta antes de afirmar qualquer coisa.
 *
 * @param igUserId  ig_business_account_id do cliente
 * @param jpegUrls  URLs JPEG públicas, na ordem. Uma = post simples; duas ou mais = carrossel.
 * @param legenda   texto do post
 */
export async function publicarNoInstagram(
  igUserId: string,
  jpegUrls: string[],
  legenda: string,
): Promise<ResultadoPost> {
  const t = await token();
  if (!t) return { ok: false, erro: "token da Meta ausente ou vencido" };
  if (!jpegUrls.length) return { ok: false, erro: "nenhuma arte" };
  if (jpegUrls.length > MAX_CARROSSEL) {
    return { ok: false, erro: `carrossel aceita no máximo ${MAX_CARROSSEL} imagens (vieram ${jpegUrls.length})` };
  }

  const c = await criarContainer(igUserId, jpegUrls.map((url) => ({ url })), legenda, t);
  if (!c.ok) return { ok: false, erro: `preparo: ${c.erro.mensagem}` };

  // A Meta processa o container em segundo plano: até ~40 s.
  const pronto = await esperarPronto(c.containerId, t);
  if (pronto !== "FINISHED") {
    return { ok: false, erro: pronto === "IN_PROGRESS" ? "a Meta ainda está preparando a mídia; tente de novo em alguns minutos" : `a Meta recusou a mídia (${pronto})` };
  }

  const desde = new Date().toISOString();
  const pub = await publicarContainer(igUserId, c.containerId, t);
  if (!pub.ok) {
    if (pub.erro.tipo === "permanente" || pub.erro.tipo === "token" || pub.erro.tipo === "cota") {
      return { ok: false, erro: `publicação: ${pub.erro.mensagem}` };
    }
    // Sem resposta clara: confere na conta antes de dizer que falhou.
    const p = await procurarPostRecente(igUserId, legenda, desde, t);
    if (p.ok && p.achado) return { ok: true, postId: p.achado.postId, permalink: p.achado.permalink ?? undefined };
    return { ok: false, erro: `não deu para confirmar se o post saiu (${pub.erro.mensagem}). Confira o perfil antes de tentar de novo.` };
  }

  const permalink = (await lerPermalink(pub.postId, t)) ?? undefined;
  return { ok: true, postId: pub.postId, permalink };
}

/** Espera o container sair de IN_PROGRESS. Até ~40 s. */
async function esperarPronto(containerId: string, t: string): Promise<StatusDoContainer | "IN_PROGRESS"> {
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const s = await statusContainer(containerId, t);
    if (s.ok && s.status !== "IN_PROGRESS") return s.status;
  }
  return "IN_PROGRESS";
}
