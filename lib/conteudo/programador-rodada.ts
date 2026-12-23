// lib/conteudo/programador-rodada.ts — a rodada da fila do Programador (22/12/2026). Roda a cada minuto.
//
// Regras que não se dobram:
//   1. Cada linha é reservada no banco (programador_reservar, SKIP LOCKED + reserva de 3 min): duas rodadas nunca
//      pegam a mesma publicação.
//   2. Antes de pedir para publicar, a linha vira "publicando" no banco. Se a resposta da Meta não vier (ou o app
//      cair no meio), a linha fica em "publicando"/"dúvida" e a próxima rodada CONFERE NA CONTA antes de tentar de
//      novo. Nunca publica às cegas.
//   3. Pausa (geral ou do cliente), card mudado (hash diferente), card já No ar e atraso grande seguram o post
//      antes de qualquer chamada à Meta.
//   4. Erro temporário tenta de novo em 2, 5 e 15 min; erro definitivo falha na hora; token caído pausa tudo.
//   5. Uma falha numa publicação não derruba as outras da rodada.

import { supabaseAdmin } from "@/lib/supabase/server";
import { getMetaToken } from "@/lib/traffic/sync-core";
import { etapaDoStatus, statusDaEtapa } from "./etapas";
import { legendaCompleta } from "./previa";
import { trocarEtapa } from "./producao-server";
import { decidirAtraso, LIMITE_POR_RODADA, PREPARO_VIDEO_MAX_MIN, podeTransitar, proximaTentativa, type EstadoPublicacao } from "./programador";
import { hashDaFoto } from "./programador-hash";
import { avisar } from "./programador-avisos";
import type { Publicacao } from "./programador-server";
import {
  cotaIg,
  criarContainer,
  criarContainerVideo,
  lerPermalink,
  procurarPostRecente,
  publicarContainer,
  statusContainer,
  type Buscar,
  type ErroMeta,
} from "@/lib/meta/publicar-ig";
import { permalinkFb, procurarNaPagina, publicarNaPagina, publicarVideoNaPagina, tokenDaPagina } from "@/lib/meta/publicar-fb";

export const QUEM_PUBLICA = "Programador (Lone OS)";
/** Preparo do Instagram que não termina em 20 min não vai terminar. Vídeo processa mais devagar: 90 min. */
const PREPARO_MAX_MS = 20 * 60_000;
const PREPARO_VIDEO_MAX_MS = PREPARO_VIDEO_MAX_MIN * 60_000;
const ehVideo = (p: Publicacao) => !!p.foto?.video;
/** Conferências de dúvida antes de pedir uma pessoa. */
const CONFERENCIAS_MAX = 5;

export interface ResultadoRodada {
  ok: boolean;
  reservadas: number;
  publicadas: number;
  falhas: number;
  seguradas: number;
  erro?: string;
}

interface Contexto {
  agora: number;
  buscar: Buscar;
  token: string | null;
  pausaGeral: { motivo: string } | null;
  pausados: Map<string, string>;
  resultado: ResultadoRodada;
}

// ─── Gravação com guarda de estado ─────────────────────────────────────────

class EstadoMudou extends Error {}

async function gravar(p: Publicacao, para: EstadoPublicacao | null, patch: Record<string, unknown>, manterReserva = false) {
  if (para && para !== p.estado && !podeTransitar(p.estado, para)) {
    throw new Error(`transição proibida ${p.estado} → ${para}`);
  }
  const { data, error } = await supabaseAdmin
    .from("publicacoes")
    .update({
      ...patch,
      ...(para ? { estado: para } : {}),
      ...(manterReserva ? {} : { reservado_ate: null }),
      atualizado_em: new Date().toISOString(),
    })
    .eq("id", p.id)
    .eq("estado", p.estado)
    .select("id");
  if (error) throw new Error(`não consegui gravar a publicação (${error.message})`);
  // Alguém (a tela, o gatilho do card) mudou a linha no meio: a rodada para aqui e não chama a Meta.
  if (!data?.length) throw new EstadoMudou();
  if (para) p.estado = para;
  Object.assign(p, patch);
}

const soltar = (p: Publicacao) => gravar(p, null, {});

async function registrar(acao: string, p: Publicacao, depois: unknown) {
  const { error } = await supabaseAdmin.from("ops_log").insert({
    operation_id: `${acao}:${p.id}:${p.tentativas}:${p.estado}`,
    action: `publicacao:${acao}`,
    actor: QUEM_PUBLICA,
    card_id: p.card_id,
    before: { destino: p.destino, estado: p.estado },
    after: depois ?? null,
  });
  if (error && error.code !== "23505") console.error(`[programador] ops_log ${acao}:`, error.message);
}

// ─── Desfechos ─────────────────────────────────────────────────────────────

async function segurar(p: Publicacao, motivo: string, ctx: Contexto) {
  // "Publicando" pode já ter saído: nunca volta para a fila sem passar pela dúvida.
  if (p.estado === "publicando") await gravar(p, "duvida", {}, true);
  await gravar(p, "segurado", { motivo_segurado: motivo });
  await registrar("segurar", p, { motivo });
  ctx.resultado.seguradas++;
  await avisar("segurado", `${p.id}:segurado:${p.publicar_em}:${motivo.slice(0, 40)}`, { clientId: p.client_id, cardId: p.card_id, destino: p.destino, publicarEm: p.publicar_em, detalhe: motivo });
}

async function falhar(p: Publicacao, erro: ErroMeta | string, ctx: Contexto) {
  const msg = typeof erro === "string" ? erro : erro.mensagem;
  const codigo = typeof erro === "string" ? null : erro.code;
  await gravar(p, "falhou", { erro: msg, erro_codigo: codigo, proxima_tentativa_em: null });
  await registrar("falhar", p, { erro: msg, codigo });
  ctx.resultado.falhas++;
  await avisar("falhou", `${p.id}:falhou:${p.publicar_em}`, { clientId: p.client_id, cardId: p.card_id, destino: p.destino, publicarEm: p.publicar_em, detalhe: msg });
  await pausarClienteSeFalhouTresVezes(p, ctx);
}

/** Três falhas seguidas do mesmo cliente: algo está errado com a conta dele. Pausa o cliente até alguém olhar. */
async function pausarClienteSeFalhouTresVezes(p: Publicacao, ctx: Contexto) {
  const { data, error } = await supabaseAdmin
    .from("publicacoes")
    .select("estado, atualizado_em")
    .eq("client_id", p.client_id)
    .in("estado", ["falhou", "no_ar"])
    .order("atualizado_em", { ascending: false })
    .limit(3);
  if (error || !data || data.length < 3 || data.some((x) => x.estado !== "falhou")) return;
  const { error: ePausa } = await supabaseAdmin.from("programador_pausas").insert({
    client_id: p.client_id,
    motivo: "Três falhas seguidas nos posts deste cliente.",
    automatica: true,
    causa: "falhas",
    pausado_por: QUEM_PUBLICA,
  });
  if (ePausa) { if (ePausa.code !== "23505") console.error("[programador] pausa do cliente:", ePausa.message); return; }
  ctx.pausados.set(p.client_id, "três falhas seguidas");
  await avisar("pausa_cliente", `pausa_cliente:${p.client_id}:${p.id}`, { clientId: p.client_id, cardId: p.card_id });
}

async function pausarTudoPorToken(motivo: string) {
  const { error } = await supabaseAdmin.from("programador_pausas").insert({
    client_id: null,
    motivo,
    automatica: true,
    causa: "token",
    pausado_por: QUEM_PUBLICA,
  });
  // 23505 = já existe pausa geral aberta.
  if (error) { if (error.code !== "23505") console.error("[programador] pausa por token:", error.message); return; }
  await avisar("pausa_token", `pausa_token:${new Date().toISOString().slice(0, 13)}`, { detalhe: motivo });
}

/** Erro numa etapa em que a Meta NÃO publicou (respondeu com erro). */
async function tratarErro(p: Publicacao, erro: ErroMeta, ctx: Contexto) {
  if (erro.tipo === "token") {
    await pausarTudoPorToken(`A Meta recusou o acesso da Lone: ${erro.mensagem}. Reconecte em Conexão Meta e retome.`);
    ctx.pausaGeral = { motivo: "token" };
    await gravar(p, "programado", { erro: erro.mensagem, erro_codigo: erro.code, container_id: null, container_em: null });
    return;
  }
  if (erro.tipo === "cota") {
    await segurar(p, "A conta atingiu o limite de posts do Instagram nas últimas 24 horas. Escolha outro horário.", ctx);
    return;
  }
  if (erro.tipo === "temporario") {
    const tentativas = p.tentativas + 1;
    const proxima = proximaTentativa(tentativas, ctx.agora);
    if (!proxima) {
      p.tentativas = tentativas;
      await falhar(p, `${erro.mensagem} (depois de ${tentativas} tentativas)`, ctx);
      return;
    }
    const para: EstadoPublicacao = p.estado === "publicando" ? "duvida" : p.estado;
    await gravar(p, para, { tentativas, proxima_tentativa_em: proxima, erro: erro.mensagem, erro_codigo: erro.code });
    return;
  }
  await falhar(p, erro, ctx);
}

async function noAr(p: Publicacao, postId: string | null, permalink: string | null, ctx: Contexto, nota?: string) {
  const quando = new Date(ctx.agora).toISOString();
  await gravar(p, "no_ar", { post_id: postId, permalink, publicado_em: quando, erro: nota ?? null, proxima_tentativa_em: null });
  ctx.resultado.publicadas++;
  const atrasoMin = Math.round((ctx.agora - Date.parse(p.publicar_em)) / 60_000);
  await registrar("publicar", p, { post_id: postId, permalink, atraso_min: atrasoMin });
  if (atrasoMin > 2) {
    await avisar("atrasado", `${p.id}:atrasado`, { clientId: p.client_id, cardId: p.card_id, destino: p.destino, publicarEm: p.publicar_em, detalhe: `Atraso de ${atrasoMin} minutos.` });
  }

  // Aparece no Mapa de postagem na hora, sem esperar a leitura das 3h e das 12h.
  if (p.destino === "instagram" && postId) {
    const { error } = await supabaseAdmin.from("client_ig_posts").upsert(
      {
        media_id: postId,
        client_id: p.client_id,
        posted_at: quando,
        tipo: ehVideo(p) ? "VIDEO" : p.foto.artes.length > 1 ? "CAROUSEL_ALBUM" : "IMAGE",
        permalink,
        // Vídeo não tem miniatura nossa: a leitura do Instagram das 3h e das 12h traz a capa.
        thumb: ehVideo(p) ? null : p.foto.artes[0]?.url ?? null,
        curtidas: 0,
        comentarios: 0,
        atualizado_em: quando,
      },
      { onConflict: "media_id", ignoreDuplicates: true },
    );
    if (error) console.error("[programador] client_ig_posts:", error.message);
  }
  await fecharCard(p);
}

/** Card vai para No ar quando todas as publicações vivas dele saíram. Post avulso sem card: nada a fechar. */
async function fecharCard(p: Publicacao) {
  if (!p.card_id) return;
  const { data, error } = await supabaseAdmin.from("publicacoes").select("destino, estado, post_id, permalink").eq("card_id", p.card_id);
  if (error) { console.error("[programador] ler publicações do card:", error.message); return; }
  const vivas = (data ?? []).filter((x) => x.estado !== "cancelado");
  if (!vivas.length || vivas.some((x) => x.estado !== "no_ar")) return;
  const ig = vivas.find((x) => x.destino === "instagram");
  const t = await trocarEtapa(p.card_id, statusDaEtapa("no_ar"), {
    quem: QUEM_PUBLICA,
    extras: (_card, agora) => ({
      publish_verified_at: agora,
      publish_verified_by: QUEM_PUBLICA,
      ...(ig?.post_id ? { ig_media_id: ig.post_id, ig_permalink: ig.permalink ?? null } : {}),
    }),
  }).catch((e) => ({ ok: false as const, erro: e instanceof Error ? e.message : String(e) }));
  if (!t.ok) console.error(`[programador] post no ar, mas o card ${p.card_id} não foi para No ar: ${"erro" in t ? t.erro : ""}`);
}

// ─── Conferências antes de falar com a Meta ────────────────────────────────

/** Devolve o motivo para não seguir, ou null. Também cuida de levar para "precisa reconfirmar". */
async function conferirCard(p: Publicacao, ctx: Contexto): Promise<string | null> {
  if (p.origem === "avulso" || !p.card_id) return conferirAvulso(p);
  const { data: card, error } = await supabaseAdmin
    .from("content_cards")
    .select("id, status, caption, hashtags, designer_delivered_at, archived_at, alteracao_pendente_em")
    .eq("id", p.card_id)
    .maybeSingle();
  if (error) throw new Error(`não consegui ler o card (${error.message})`);
  const { data: cli, error: eCli } = await supabaseAdmin
    .from("clients")
    .select("ig_business_account_id, fb_page_id, active")
    .eq("id", p.client_id)
    .maybeSingle();
  if (eCli) throw new Error(`não consegui ler o cliente (${eCli.message})`);

  if (!card || card.archived_at || card.alteracao_pendente_em || etapaDoStatus(card.status as string) !== "agendado" && etapaDoStatus(card.status as string) !== "com_cliente") {
    if (card && etapaDoStatus(card.status as string) === "no_ar") return "O card já está em No ar (publicado à mão?). Confira o perfil e cancele esta publicação se ela sobrar.";
    if (podeTransitar(p.estado, "precisa_reconfirmar")) {
      await gravar(p, "precisa_reconfirmar", { container_id: null, container_em: null });
      return "";
    }
    return "O card saiu de Agendado. Confira antes de publicar.";
  }
  if (!cli || cli.active === false) return "O cliente está inativo. Nada é publicado para cliente inativo.";

  const conta = (p.destino === "instagram" ? cli.ig_business_account_id : cli.fb_page_id) as string | null;
  const agora = hashDaFoto(
    { legenda: legendaCompleta(card.caption as string | null, card.hashtags as string | null), deliveryId: (card.designer_delivered_at as string | null) ?? null, artes: p.foto.artes },
    p.destino,
    conta ?? "",
  );
  if (agora !== p.foto_hash) {
    if (podeTransitar(p.estado, "precisa_reconfirmar")) {
      await gravar(p, "precisa_reconfirmar", { container_id: null, container_em: null });
      await registrar("reconfirmar_pedido", p, { motivo: "o card mudou depois de programar" });
      await avisar("reconfirmar", `${p.id}:reconfirmar:${p.foto_hash}`, { clientId: p.client_id, cardId: p.card_id, publicarEm: p.publicar_em });
      return "";
    }
    return "O card mudou depois de programar. Confira e confirme de novo.";
  }
  void ctx;
  return null;
}

/**
 * Post avulso: não há card para comparar (a mídia foi enviada na aba Programar e está congelada). Confere só o
 * cliente — ativo e com a mesma conta ligada. Conta trocada no cadastro segura: pode ser outra loja.
 */
async function conferirAvulso(p: Publicacao): Promise<string | null> {
  const { data: cli, error } = await supabaseAdmin.from("clients").select("ig_business_account_id, fb_page_id, active").eq("id", p.client_id).maybeSingle();
  if (error) throw new Error(`não consegui ler o cliente (${error.message})`);
  if (!cli || cli.active === false) return "O cliente está inativo. Nada é publicado para cliente inativo.";
  const conta = (p.destino === "instagram" ? cli.ig_business_account_id : cli.fb_page_id) as string | null;
  if (conta !== p.conta_id) {
    return p.destino === "instagram"
      ? "O Instagram ligado no cadastro do cliente mudou depois de programar. Confira e programe de novo."
      : "A Página do Facebook ligada no cadastro do cliente mudou depois de programar. Confira e programe de novo.";
  }
  return null;
}

function pausadoPor(p: Publicacao, ctx: Contexto): string | null {
  if (ctx.pausaGeral) return "O Programador está pausado (pausa geral). O post espera alguém retomar.";
  const c = ctx.pausados.get(p.client_id);
  return c ? `Este cliente está pausado no Programador (${c}). O post espera alguém retomar.` : null;
}

// ─── Instagram ─────────────────────────────────────────────────────────────

async function processarIg(p: Publicacao, ctx: Contexto) {
  const token = ctx.token as string;
  const vencido = Date.parse(p.publicar_em) <= ctx.agora + 60_000;

  if (p.estado === "programado") {
    const cota = await cotaIg(p.conta_id, token, ctx.buscar);
    if (cota.ok && cota.usado >= cota.total) {
      await segurar(p, `A conta já publicou ${cota.usado} de ${cota.total} posts permitidos pela Meta nas últimas 24 horas. Escolha outro horário.`, ctx);
      return;
    }
    const c = p.foto.video
      ? await criarContainerVideo(p.conta_id, p.foto.video.url, p.foto.legenda, token, ctx.buscar)
      : await criarContainer(p.conta_id, p.foto.artes.map((a) => ({ url: a.url, altText: p.foto.altText ?? null })), p.foto.legenda, token, ctx.buscar);
    if (!c.ok) { await tratarErro(p, c.erro, ctx); return; }
    await gravar(p, "preparando", { container_id: c.containerId, container_em: new Date(ctx.agora).toISOString(), erro: null }, true);
    if (!vencido) { await soltar(p); return; }
  }

  if (p.estado === "preparando") {
    if (!vencido) { await soltar(p); return; }
    const s = await statusContainer(p.container_id as string, token, ctx.buscar);
    if (!s.ok) { await tratarErro(p, s.erro, ctx); return; }
    if (s.status === "IN_PROGRESS") {
      const teto = ehVideo(p) ? PREPARO_VIDEO_MAX_MS : PREPARO_MAX_MS;
      if (p.container_em && ctx.agora - Date.parse(p.container_em) > teto) {
        await falhar(p, `A Meta não terminou de preparar ${ehVideo(p) ? "o vídeo" : "a mídia"} em ${Math.round(teto / 60_000)} minutos. Reprograme para tentar de novo.`, ctx);
      } else {
        await soltar(p);
      }
      return;
    }
    if (s.status === "ERROR") { await falhar(p, `A Meta recusou a mídia ao preparar${s.detalhe ? `: ${s.detalhe}` : ""}.`, ctx); return; }
    if (s.status === "EXPIRED") { await gravar(p, "programado", { container_id: null, container_em: null }); return; }
    if (s.status === "PUBLISHED") { await gravar(p, "duvida", {}, true); await resolverDuvidaIg(p, ctx); return; }

    // FINISHED: grava "publicando" ANTES de pedir. Daqui em diante, sem resposta = dúvida.
    await gravar(p, "publicando", { tentativas: p.tentativas }, true);
    const r = await publicarContainer(p.conta_id, p.container_id as string, token, ctx.buscar);
    if (r.ok) {
      await noAr(p, r.postId, await lerPermalink(r.postId, token, ctx.buscar), ctx);
      return;
    }
    if (!r.erro.semResposta && r.erro.tipo !== "temporario") { await tratarErro(p, r.erro, ctx); return; }
    await gravar(p, "duvida", { erro: r.erro.mensagem, proxima_tentativa_em: new Date(ctx.agora + 60_000).toISOString() });
    return;
  }

  await resolverDuvidaIg(p, ctx);
}

async function resolverDuvidaIg(p: Publicacao, ctx: Contexto) {
  const token = ctx.token as string;
  if (p.estado === "publicando") await gravar(p, "duvida", {}, true);
  const conferencias = p.tentativas + 1;
  const status = p.container_id ? await statusContainer(p.container_id, token, ctx.buscar) : null;
  const achado = await procurarPostRecente(p.conta_id, p.foto.legenda, p.publicar_em, token, ctx.buscar);

  if (achado.ok && achado.achado) {
    await noAr(p, achado.achado.postId, achado.achado.permalink, ctx);
    return;
  }
  const publicado = status?.ok && status.status === "PUBLISHED";
  const leituraFalhou = !achado.ok || (status !== null && !status.ok);

  if (!publicado && !leituraFalhou && status?.ok && status.status === "FINISHED") {
    // A mídia está pronta e não saiu: volta para "preparando" e a mesma rodada seguinte publica.
    if (pausadoPor(p, ctx)) { await segurar(p, pausadoPor(p, ctx) as string, ctx); return; }
    await gravar(p, "preparando", { erro: null, proxima_tentativa_em: null });
    return;
  }
  if (!publicado && !leituraFalhou && status?.ok && (status.status === "ERROR" || status.status === "EXPIRED")) {
    await falhar(p, "A Meta não publicou (a mídia venceu ou deu erro). Reprograme para tentar de novo.", ctx);
    return;
  }
  if (conferencias >= CONFERENCIAS_MAX) {
    if (publicado) {
      // A Meta diz que publicou, mas o post não apareceu na lista: no ar, sem o link.
      await noAr(p, null, null, ctx, "A Meta confirmou a publicação, mas não achei o link do post.");
      return;
    }
    await segurar(p, "Não consegui confirmar se o post saiu. Confira o perfil: se não saiu, reprograme; se saiu, cancele esta publicação.", ctx);
    return;
  }
  await gravar(p, "duvida", { tentativas: conferencias, proxima_tentativa_em: new Date(ctx.agora + 2 * 60_000).toISOString() });
}

// ─── Facebook ──────────────────────────────────────────────────────────────

async function processarFb(p: Publicacao, ctx: Contexto) {
  const pg = await tokenDaPagina(p.conta_id, ctx.token as string, ctx.buscar, ctx.agora);
  if (!pg.ok) { await tratarErro(p, pg.erro, ctx); return; }

  if (p.estado === "publicando" || p.estado === "duvida") {
    if (p.estado === "publicando") await gravar(p, "duvida", {}, true);
    const achado = await procurarNaPagina(p.conta_id, pg.token, p.foto.legenda, p.publicar_em, ctx.buscar);
    if (achado.ok && achado.achado) { await noAr(p, achado.achado.postId, achado.achado.permalink, ctx); return; }
    const conferencias = p.tentativas + 1;
    if (!achado.ok || conferencias >= CONFERENCIAS_MAX) {
      if (conferencias >= CONFERENCIAS_MAX) {
        await segurar(p, "Não consegui confirmar se o post saiu na Página. Confira a Página: se não saiu, reprograme; se saiu, cancele esta publicação.", ctx);
        return;
      }
      await gravar(p, "duvida", { tentativas: conferencias, proxima_tentativa_em: new Date(ctx.agora + 2 * 60_000).toISOString() });
      return;
    }
    // Conferido: não saiu. Pode publicar de novo — mas só depois de uma segunda conferência, porque a Página
    // demora a listar post novo.
    if (conferencias < 2) {
      await gravar(p, "duvida", { tentativas: conferencias, proxima_tentativa_em: new Date(ctx.agora + 2 * 60_000).toISOString() });
      return;
    }
    if (pausadoPor(p, ctx)) { await segurar(p, pausadoPor(p, ctx) as string, ctx); return; }
    await gravar(p, "programado", { proxima_tentativa_em: null }, true);
  }

  await gravar(p, "publicando", {}, true);
  const r = p.foto.video
    ? await publicarVideoNaPagina(p.conta_id, pg.token, p.foto.video.url, p.foto.legenda, ctx.buscar)
    : await publicarNaPagina(p.conta_id, pg.token, p.foto.artes, p.foto.legenda, ctx.buscar);
  if (r.ok) { await noAr(p, r.postId, await permalinkFb(r.postId, pg.token, ctx.buscar), ctx); return; }
  if (!r.erro.semResposta && r.erro.tipo !== "temporario") { await tratarErro(p, r.erro, ctx); return; }
  await gravar(p, "duvida", { tentativas: 0, erro: r.erro.mensagem, proxima_tentativa_em: new Date(ctx.agora + 60_000).toISOString() });
}

// ─── Uma publicação ────────────────────────────────────────────────────────

async function processar(p: Publicacao, ctx: Contexto) {
  const emDuvida = p.estado === "publicando" || p.estado === "duvida";

  if (!emDuvida) {
    const pausa = pausadoPor(p, ctx);
    if (pausa) {
      // Ainda não venceu: espera. Venceu durante a pausa: fica segurado até alguém decidir.
      if (Date.parse(p.publicar_em) <= ctx.agora) await segurar(p, pausa, ctx);
      else await soltar(p);
      return;
    }
    const motivo = await conferirCard(p, ctx);
    if (motivo === "") return; // foi para "precisa reconfirmar"
    if (motivo) { await segurar(p, motivo, ctx); return; }
    if (Date.parse(p.publicar_em) <= ctx.agora && decidirAtraso(p.publicar_em, ctx.agora) === "segurar") {
      await segurar(p, "Passou mais de 30 minutos da hora marcada e o post não saiu. Escolha: publicar agora (reprogramar para daqui a pouco) ou cancelar.", ctx);
      return;
    }
  }
  if (!ctx.token) {
    if (!emDuvida) await soltar(p);
    return;
  }

  if (p.destino === "instagram") await processarIg(p, ctx);
  else await processarFb(p, ctx);
}

// ─── A rodada ──────────────────────────────────────────────────────────────

export async function rodada(op: { agora?: number; buscar?: Buscar; token?: string | null } = {}): Promise<ResultadoRodada> {
  const agora = op.agora ?? Date.now();
  const resultado: ResultadoRodada = { ok: true, reservadas: 0, publicadas: 0, falhas: 0, seguradas: 0 };
  const batida = async (ok: boolean, detalhe: string) => {
    const { error } = await supabaseAdmin
      .from("programador_estado")
      .update({ ultima_rodada: new Date(agora).toISOString(), ultimo_ok: ok, detalhe: detalhe.slice(0, 500) })
      .eq("id", 1);
    if (error) console.error("[programador] batida:", error.message);
  };

  const { data: pausas, error: ePausas } = await supabaseAdmin.from("programador_pausas").select("client_id, motivo").is("retomado_em", null);
  if (ePausas) {
    if (ePausas.code === "42P01" || ePausas.code === "PGRST205") return { ...resultado, ok: true, erro: "sem tabelas" };
    await batida(false, `pausas: ${ePausas.message}`);
    return { ...resultado, ok: false, erro: ePausas.message };
  }
  const geral = (pausas ?? []).find((x) => !x.client_id);

  const { data: reservadas, error } = await supabaseAdmin.rpc("programador_reservar", { p_limite: LIMITE_POR_RODADA });
  if (error) {
    await batida(false, `reserva: ${error.message}`);
    return { ...resultado, ok: false, erro: error.message };
  }
  const lista = (reservadas ?? []) as Publicacao[];
  resultado.reservadas = lista.length;

  const token = op.token !== undefined ? op.token : lista.length ? await getMetaToken() : null;
  if (lista.length && !token && !geral) {
    await pausarTudoPorToken("O token da Meta está ausente ou vencido. Reconecte em Conexão Meta e retome.");
  }
  const ctx: Contexto = {
    agora,
    buscar: op.buscar ?? fetch,
    token,
    pausaGeral: geral ? { motivo: geral.motivo as string } : !token && lista.length ? { motivo: "token" } : null,
    pausados: new Map((pausas ?? []).filter((x) => x.client_id).map((x) => [x.client_id as string, x.motivo as string])),
    resultado,
  };

  for (const p of lista) {
    try {
      await processar(p, ctx);
    } catch (e) {
      if (e instanceof EstadoMudou) continue;
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[programador] publicação ${p.id}:`, msg);
      // Linha em "publicando" fica como está: a reserva vence e a próxima rodada confere na conta.
      if (p.estado !== "publicando") {
        await supabaseAdmin.from("publicacoes").update({ reservado_ate: null, erro: msg.slice(0, 300) }).eq("id", p.id).eq("estado", p.estado);
      }
      resultado.ok = false;
    }
  }

  await batida(resultado.ok, `reservadas=${resultado.reservadas} publicadas=${resultado.publicadas} falhas=${resultado.falhas} seguradas=${resultado.seguradas}`);
  return resultado;
}
