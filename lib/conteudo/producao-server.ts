// lib/conteudo/producao-server.ts — o ÚNICO lugar que grava a etapa de design de um card.
// Server-only. As regras moram em lib/conteudo/producao.ts (puras, testadas); aqui é ler, aplicar
// e registrar.
//
// Quem chama (Leva 5b — antes cada um sincronizava card e demanda do seu jeito):
//   · /api/conteudo/design ............. o quadro de produção (Social e Designer), o card
//   · /api/design-requests/create ...... "Pedir arte" (card, tráfego, ficha do cliente, tarefa do designer)
//   · /api/design-requests/update ...... mudança de status do pedido (iniciar, concluir)
//   · /api/ops/entregar-arte ........... depois da entrega atômica (entregar_arte), leva o card pra revisão
//   · lib/cs/card.ts (aplicarAjusteNoCard) ajuste pedido pelo cliente no WhatsApp e no portal
//   · /api/cs/inbound .................. "Lone, marca a arte como pronta" e a aprovação que prova a entrega
//   · lib/traffic/replicar-executar.ts . variação de criativo vencedor (pedido sem card → nasce o card)

import { mesmaPessoa } from "@/lib/equipe/pessoa";
import { mesmoTexto } from "@/lib/conteudo/edicao-card";
import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/server";
import { designerDaDemanda } from "@/lib/design/atribuir-server";
import { registrarAjuste } from "@/lib/conteudo/ajustes-server";
import { lerCategorias, lerCausa } from "@/lib/conteudo/ajustes";
import { registrarAvaliacao } from "@/lib/conteudo/avaliacao-server";
import { etapaDoStatus, infoEtapa, rotuloCompleto, statusDaEtapa, statusNaEtapa, type Etapa, type StatusDoCard } from "@/lib/conteudo/etapas";
import { ACAO_POST_RECUSADO, VERIFICADO_PELO_INSTAGRAM } from "@/lib/conteudo/no-ar";
import {
  colunasDaTroca, destinoDaAprovacao, estadoDoDesign, mesmaEntrega, papelPode, planejarMovimento, planejarTransicao, type AcaoDesign, type CardDesign, type PedidoDesign, type StatusDoPedido,
} from "@/lib/conteudo/producao";
import type { EscolhaDesigner } from "@/lib/design/atribuicao";

const COLS_CARD = "id, title, client_id, client_name, social_media, status, priority, format, briefing, observations, due_date, archived_at, design_request_id, designer_delivered_at, designer_delivered_by, alteracao_pendente_em, alteracao_motivo, column_entered_at, blocked_reason, blocked_by, blocked_at, status_changed_at, social_confirmed_at, social_confirmed_by, client_approved_at, scheduled_at, publish_verified_at, publish_verified_by";
const COLS_PEDIDO = "id, status, content_card_id, assigned_designer, client_id, title, deadline, created_at";

type Linha = Record<string, unknown>;

export type ResultadoTransicao =
  | { ok: true; card: Linha; pedido: Linha | null; semEfeito: boolean; designer?: EscolhaDesigner | null; pedidoRemovido?: string | null; pedidoCriado?: boolean; comecou?: boolean; assumiu?: boolean; antes?: Linha }
  | { ok: false; status: number; erro: string };

/** De onde veio o pedido de alteração — decide se vira avaliação do social. */
export type OrigemAlteracao = "social" | "cliente" | "cs";

export interface OpcoesTransicao {
  /** Nome de quem fez (vai para requested_by, designer_delivered_by, blocked_by, ops_log). */
  quem: string;
  /** Briefing do pedido quando ele nasce (ex.: o briefing da arte gerado pela IA e revisado). */
  briefing?: string | null;
  /** Só pedir_alteracao: "social" também grava a reprovação em content_approvals + retrabalho. */
  origem?: OrigemAlteracao;
  /** Pegar, por um designer: grava-o como responsável se ninguém estiver gravado (deveAssumir). */
  assumir?: boolean;
  /** Soltar: tira também o dono — o "pegar" que está sendo desfeito é que o gravou. */
  desassumir?: boolean;
  /** Id da operação (idempotência de quem chama e trilha no ops_log). */
  operationId?: string | null;
}

/** O card e o pedido ligado a ele (o do vínculo; senão o mais recente, aberto primeiro). */
export async function lerCardEPedido(cardId: string): Promise<{ card: Linha | null; pedido: Linha | null; erro?: string }> {
  const { data: card, error } = await supabaseAdmin.from("content_cards").select(COLS_CARD).eq("id", cardId).maybeSingle();
  if (error) return { card: null, pedido: null, erro: error.message };
  if (!card) return { card: null, pedido: null };
  let pedido: Linha | null = null;
  if (card.design_request_id) {
    const { data, error: e } = await supabaseAdmin.from("design_requests").select(COLS_PEDIDO).eq("id", card.design_request_id as string).maybeSingle();
    if (e) return { card: null, pedido: null, erro: e.message };
    pedido = data ?? null;
  }
  if (!pedido) {
    const { data, error: e } = await supabaseAdmin.from("design_requests").select(COLS_PEDIDO)
      .eq("content_card_id", cardId).order("created_at", { ascending: false }).limit(5);
    if (e) return { card: null, pedido: null, erro: e.message };
    const lista = data ?? [];
    pedido = lista.find((p) => p.status !== "done") ?? lista[0] ?? null;
  }
  return { card, pedido };
}

function paraCardDesign(c: Linha): CardDesign {
  return {
    id: c.id as string,
    status: c.status as CardDesign["status"],
    archivedAt: (c.archived_at as string) ?? null,
    dueDate: (c.due_date as string) ?? null,
    designRequestId: (c.design_request_id as string) ?? null,
    designerDeliveredAt: (c.designer_delivered_at as string) ?? null,
    alteracaoPendenteEm: (c.alteracao_pendente_em as string) ?? null,
    alteracaoMotivo: (c.alteracao_motivo as string) ?? null,
    columnEnteredAt: (c.column_entered_at as Record<string, string>) ?? null,
    statusChangedAt: (c.status_changed_at as string) ?? null,
    socialConfirmedAt: (c.social_confirmed_at as string) ?? null,
    clientApprovedAt: (c.client_approved_at as string) ?? null,
    scheduledAt: (c.scheduled_at as string) ?? null,
  };
}

function paraPedidoDesign(p: Linha | null): PedidoDesign | null {
  return p ? { id: p.id as string, status: p.status as StatusDoPedido } : null;
}

/**
 * Executa uma transição de design num card: lê, planeja (regra pura), grava pedido e card, registra.
 *
 * Concorrência: a troca de etapa só grava se o card ainda estiver no status que foi lido. Se alguém
 * mexeu no meio (outro social arrastou, o designer entregou), devolve 409 e nada muda — melhor que
 * sobrescrever a mudança do colega.
 */
export async function executarTransicao(cardId: string, pedida: AcaoDesign, op: OpcoesTransicao, tentativa = 1): Promise<ResultadoTransicao> {
  const acao: AcaoDesign = pedida.tipo === "pedir_alteracao" ? { ...pedida, quem: op.quem } : pedida;
  const lido = await lerCardEPedido(cardId);
  if (lido.erro) return { ok: false, status: 500, erro: lido.erro };
  if (!lido.card) return { ok: false, status: 404, erro: "Card não encontrado — ele pode ter sido apagado." };
  const card = lido.card;
  const pedido = lido.pedido;
  const agora = new Date().toISOString();

  const r = planejarTransicao(acao, paraCardDesign(card), paraPedidoDesign(pedido), agora);
  if (!r.ok) return { ok: false, status: r.status, erro: r.erro };
  const { plano } = r;
  const assumir = !!op.assumir && acao.tipo === "iniciar" && !!pedido && !String(pedido.assigned_designer ?? "").trim();
  // Desfazer o próprio "pegar": só tira o dono se ele ainda é quem está desfazendo.
  const desassumir = !!op.desassumir && acao.tipo === "soltar" && !!pedido && mesmaPessoa(pedido.assigned_designer as string, op.quem);
  if (plano.semEfeito && !assumir && !desassumir) return { ok: true, card, pedido, semEfeito: true };

  const patchCard: Linha = { ...plano.card };
  // Saiu de "No ar" (4.8): o robô não pode fechar de novo com o mesmo post.
  if ("status" in patchCard) {
    const recusado = await lembrarPostRecusado(card, patchCard.status as string, op.quem);
    if (recusado) return { ok: false, status: 500, erro: recusado };
  }
  let pedidoId = (pedido?.id as string) ?? null;
  let criado = false;
  let designer: EscolhaDesigner | null | undefined;

  // 1) Pedido novo primeiro: o card só muda de etapa com o pedido de pé.
  if (plano.pedido && "criar" in plano.pedido) {
    designer = await designerDaDemanda(card.client_id as string);
    const { data: novo, error } = await supabaseAdmin.from("design_requests").insert({
      title: `Arte: ${card.title as string}`,
      client_id: card.client_id,
      client_name: (card.client_name as string) ?? "",
      assigned_designer: designer?.designer ?? null,
      requested_by: op.quem,
      priority: (card.priority as string) ?? "medium",
      status: "queued",
      format: (card.format as string) || "Post",
      briefing: (op.briefing?.trim() || (card.briefing as string) || (card.observations as string) || `Criar arte para: ${card.title as string}`),
      attachments: [],
      content_card_id: cardId,
      // Prazo da arte = data de postagem. Card sem data (criativo de anúncio, tarefa do designer)
      // não tem prazo aqui — ele vem de quem pediu.
      deadline: (card.due_date as string) ?? null,
    }).select("id").single();
    if (error || !novo) return { ok: false, status: 500, erro: `Não consegui abrir o pedido de arte: ${error?.message ?? "sem id"}` };
    pedidoId = novo.id as string;
    criado = true;
    patchCard.design_request_id = pedidoId;
  } else if (pedidoId && !card.design_request_id && !(plano.pedido && "apagar" in plano.pedido)) {
    // Vínculo reverso faltando (legado): conserta de passagem.
    patchCard.design_request_id = pedidoId;
  }

  // 2) Card — com a trava de concorrência quando a etapa muda.
  let gravadoEm: string | null = null;
  if (Object.keys(patchCard).length > 0) {
    let q = supabaseAdmin.from("content_cards").update({ ...patchCard, updated_at: agora }).eq("id", cardId);
    if ("status" in patchCard) q = q.eq("status", card.status as string);
    // A arte nova derruba a conferência e a aprovação QUE FORAM LIDAS — não a que alguém fez no meio, vendo a nova.
    for (const c of ["social_confirmed_at", "client_approved_at"] as const) {
      if (acao.tipo === "entregue" && c in patchCard) q = q.eq(c, card[c] as string);
    }
    // O motivo é SOMADO ao que foi lido: só grava se ninguém pediu outra alteração no meio (2.10).
    const soma = acao.tipo === "pedir_alteracao";
    if (soma) q = card.alteracao_pendente_em ? q.eq("alteracao_pendente_em", card.alteracao_pendente_em as string) : q.is("alteracao_pendente_em", null);
    const { data: gravado, error } = await q.select("id, updated_at");
    gravadoEm = (gravado?.[0]?.updated_at as string) ?? null; // o do BANCO: o gatilho troca o updated_at que mandamos
    if (error || !gravado?.length) {
      if (criado && pedidoId) await supabaseAdmin.from("design_requests").delete().eq("id", pedidoId);
      // Dois pedidos de alteração ao mesmo tempo: relê e soma em cima do que entrou.
      if (!error && (soma || acao.tipo === "entregue") && tentativa < 3) return executarTransicao(cardId, pedida, op, tentativa + 1);
      return error
        ? { ok: false, status: 500, erro: error.message }
        : { ok: false, status: 409, erro: "Alguém mexeu neste card agora há pouco. Recarreguei — confira e tente de novo." };
    }
  }

  // 3) Pedido existente: muda o status (e o responsável) ou apaga — só se ainda está como foi lido. Antes o erro e o
  //    "0 linhas" iam para o log e a tela dizia "Você pegou" para os dois designers (25/11/2026, 3.4).
  const mudaPedido = plano.pedido && pedido && !("criar" in plano.pedido) ? plano.pedido : null;
  if (pedido && (mudaPedido || assumir || desassumir)) {
    const statusNovo = mudaPedido && "status" in mudaPedido ? mudaPedido.status : null;
    let q = mudaPedido && "apagar" in mudaPedido
      ? supabaseAdmin.from("design_requests").delete()
      : supabaseAdmin.from("design_requests").update({
        ...(statusNovo ? { status: statusNovo } : {}), ...(assumir ? { assigned_designer: op.quem } : {}), ...(desassumir ? { assigned_designer: null } : {}), updated_at: agora,
      });
    q = q.eq("id", pedido.id as string).eq("status", pedido.status as string);
    if (desassumir) q = q.eq("assigned_designer", pedido.assigned_designer as string);
    if (assumir) q = pedido.assigned_designer == null ? q.is("assigned_designer", null) : q.eq("assigned_designer", pedido.assigned_designer as string);
    const { data: gravado, error } = await q.select("id");
    if (error || !gravado?.length) {
      const voltou = await desfazerCard(cardId, card, patchCard, gravadoEm);
      if (error) return { ok: false, status: 500, erro: `Não consegui gravar o pedido de arte (${error.message}). ${voltou ? "Nada mudou." : O_CARD_NAO_VOLTOU}` };
      if (acao.tipo === "soltar") return { ok: false, status: 409, erro: "Alguém mexeu neste pedido agora há pouco. Recarreguei — confira." };
      if (acao.tipo === "iniciar" || acao.tipo === "cancelar_pedido") return await quemChegouAntes(cardId, acao.tipo, op.quem, voltou);
      // As outras ações valem em cima do que entrou no meio: relê e refaz.
      if (tentativa < 3) return executarTransicao(cardId, pedida, op, tentativa + 1);
      return { ok: false, status: 409, erro: "Alguém mexeu neste pedido agora há pouco. Recarreguei — confira e tente de novo." };
    }
  }

  // 4) Efeitos que não decidem nada (nunca derrubam a transição).
  if (criado && pedidoId) void gerarBriefingDaArte(cardId, pedidoId);
  if (acao.tipo === "pedir_alteracao" && op.origem === "social") {
    const av = await registrarAvaliacao(cardId, { status: "rejected", reviewedBy: op.quem, reviewedAt: agora, reason: acao.motivo.trim() });
    if (!av.ok) console.error("[producao] avaliação da alteração:", av.erro);
  }
  // O registro da entrega (23/12/2026): todo ajuste pedido — do social, do cliente ou do CS — com a categoria
  // que a pessoa marcou. Sem categoria, a rotina /api/system/ajustes classifica depois.
  if (acao.tipo === "pedir_alteracao") {
    const aj = await registrarAjuste({
      cardId, fonte: op.origem ?? "social", ref: `op:${op.operationId || randomUUID()}`, texto: acao.motivo, quem: op.quem,
      categorias: lerCategorias(acao.categorias), causa: lerCausa(acao.causa),
    }).catch((e: unknown) => ({ ok: false, erro: String(e) }));
    if (!aj.ok) console.error("[producao] registro do ajuste:", aj.erro);
  }

  // Já está gravado: releitura que falha não pode dizer que não abriu o pedido.
  const lidoDepois = await lerCardEPedido(cardId);
  const depois = lidoDepois.erro ? { card: { ...card, ...patchCard }, pedido: pedidoId ? { ...(pedido ?? { status: "queued" }), id: pedidoId } as Linha : null } : lidoDepois;
  void registrarOperacao(acao, op, cardId, pedidoId, { card: resumo(card), pedido: pedido ? { status: pedido.status } : null },
    { ...(acao.tipo === "pedir_alteracao" ? { motivo: acao.motivo.trim() } : {}), card: depois.card ? resumo(depois.card) : null, pedido: depois.pedido ? { status: depois.pedido.status } : null });
  const cancelou = !!plano.pedido && "apagar" in plano.pedido;
  return {
    ok: true, card: depois.card ?? card, pedido: cancelou ? null : depois.pedido, semEfeito: false, designer,
    pedidoRemovido: cancelou ? ((pedido?.id as string) ?? null) : null,
    // Só o pedido que nasceu NESTA transição pode ser desfeito pelo "Desfazer" (24/10/2026, 2.6).
    pedidoCriado: criado,
    // O que ESTE clique fez no "pegar" — é só isso que o "Desfazer" devolve (4.11).
    comecou: acao.tipo === "iniciar" && pedido?.status === "queued",
    assumiu: assumir,
    antes: card,
  };
}

const O_CARD_NAO_VOLTOU = "O card mudou de etapa sem o pedido — confira os dois.";

/** O pedido não gravou: o card volta ao que era (só se ninguém mexeu nele depois desta gravação). */
async function desfazerCard(cardId: string, antes: Linha, patch: Linha, gravadoEm: string | null): Promise<boolean> {
  if (!Object.keys(patch).length) return true;
  // Só devolve o que foi lido: campo fora de COLS_CARD viraria null — apagaria aprovação e agendamento dizendo "nada mudou".
  const naoLidos = Object.keys(patch).filter((k) => !(k in antes));
  if (naoLidos.length) { console.error("[producao] o card não voltou: campos não lidos", naoLidos, cardId); return false; }
  const voltar = Object.fromEntries(Object.keys(patch).map((k) => [k, antes[k] ?? null]));
  const { data, error } = await supabaseAdmin.from("content_cards").update({ ...voltar, updated_at: new Date().toISOString() })
    .eq("id", cardId).eq("updated_at", gravadoEm as string).select("id");
  if (!error && data?.length) return true;
  console.error("[producao] o pedido não gravou e o card não voltou:", error?.message ?? "outra pessoa mexeu", cardId);
  return false;
}

/** Perdeu a corrida: diz quem pegou. Se quem pegou foi a própria pessoa (clique duplo), está feito. */
async function quemChegouAntes(cardId: string, tipo: "iniciar" | "cancelar_pedido", eu: string, voltou: boolean): Promise<ResultadoTransicao> {
  const { card, pedido, erro: naoLi } = await lerCardEPedido(cardId);
  // Não li ≠ "foi cancelado".
  if (naoLi) return { ok: false, status: 409, erro: "Alguém mexeu neste pedido agora há pouco, e não consegui ver quem. Atualize e confira." };
  const dono = String(pedido?.assigned_designer ?? "").trim();
  if (tipo === "iniciar" && card && pedido && pedido.status === "in_progress" && mesmaPessoa(dono, eu)) return { ok: true, card, pedido, semEfeito: true };
  const erro = !pedido ? "Este pedido foi cancelado agora há pouco."
    : pedido.status === "done" ? "Esta arte foi entregue agora há pouco."
    : `${dono || "Outra pessoa"} pegou esta arte agora há pouco.`;
  return { ok: false, status: 409, erro: voltou ? erro : `${erro} ${O_CARD_NAO_VOLTOU}` };
}

function resumo(c: Linha) {
  return { status: c.status, designer_delivered_at: c.designer_delivered_at, alteracao_pendente_em: c.alteracao_pendente_em, alteracao_motivo: c.alteracao_motivo };
}

async function registrarOperacao(acao: AcaoDesign, op: OpcoesTransicao, cardId: string, pedidoId: string | null, antes: unknown, depois: unknown) {
  const { error } = await supabaseAdmin.from("ops_log").insert({
    operation_id: op.operationId || `design-${randomUUID()}`,
    action: `design:${acao.tipo}`,
    actor: op.quem,
    card_id: cardId,
    design_request_id: pedidoId,
    before: antes,
    after: depois,
  });
  if (error && !/duplicate key/i.test(error.message)) console.error("[producao] ops_log:", error.message);
}

// ─── Troca simples de etapa ──────────────────────────────────────────────────

/** Estas colunas quem carimba é o servidor, junto com a etapa: valor que a tela mandar nelas é ignorado na troca. */
export const COLUNAS_DA_TROCA = ["status", "status_changed_at", "column_entered_at", "social_confirmed_at", "social_confirmed_by", "client_approved_at",
  "scheduled_at", "publish_verified_at", "publish_verified_by", "blocked_reason", "blocked_by", "blocked_at"] as const;

export type ResultadoTroca = { ok: true; card: Linha; semEfeito: boolean } | { ok: false; status: number; erro: string };

/**
 * Leva o card a uma etapa sem mexer no pedido de arte. O ÚNICO lugar que grava essa troca (Onda 4, 4.4/4.6): quadro,
 * "Aprovar", envio ao cliente, WhatsApp e publicação usavam cada um o seu update, uns sem carimbo, todos sem trava.
 *
 * `visto` = o que a pessoa via: outro status ou outra entrega na hora de gravar é 409. `extras` = colunas a mais.
 */
export async function trocarEtapa(cardId: string, para: StatusDoCard, op: {
  quem: string; visto?: { status?: string | null; entrega?: string | null }; extras?: (card: Linha, agora: string) => Linha; soDe?: Etapa[];
}): Promise<ResultadoTroca> {
  const { data: card, error } = await supabaseAdmin.from("content_cards").select(COLS_CARD).eq("id", cardId).maybeSingle() as { data: Linha | null; error: { message: string } | null };
  if (error) return { ok: false, status: 500, erro: `Não consegui ler o card (${error.message}). Nada mudou.` };
  if (!card) return { ok: false, status: 404, erro: "Card não encontrado — ele pode ter sido apagado." };
  if (card.archived_at) return { ok: false, status: 409, erro: "Card arquivado — desarquive antes de mover." };
  if (card.status === para) return { ok: true, card, semEfeito: true };
  if (op.soDe && !statusNaEtapa(card.status as string, ...op.soDe)) return { ok: true, card, semEfeito: true };
  if (op.visto?.status != null && op.visto.status !== card.status) return { ok: false, status: 409, erro: jaMoveram(card.status as string) };
  if (op.visto?.entrega !== undefined && !mesmaEntrega(op.visto.entrega, card.designer_delivered_at as string | null)) return { ok: false, status: 409, erro: ARTE_MUDOU };
  const agora = new Date().toISOString();
  const recusado = await lembrarPostRecusado(card, para, op.quem);
  if (recusado) return { ok: false, status: 500, erro: recusado };
  const patch = { ...colunasDaTroca(card, para, op.quem, agora), ...(op.extras?.(card, agora) ?? {}) };
  let q = supabaseAdmin.from("content_cards").update({ ...patch, updated_at: agora }).eq("id", cardId).eq("status", card.status as string).is("archived_at", null);
  // Andar para a frente é dizer "esta arte serve": se entrou outra no meio, não vale.
  q = card.designer_delivered_at ? q.eq("designer_delivered_at", card.designer_delivered_at as string) : q.is("designer_delivered_at", null);
  const { data: gravado, error: eGravar } = await q.select("*");
  if (eGravar) return { ok: false, status: 500, erro: `Não consegui mover o card (${eGravar.message}). Nada mudou.` };
  if (!gravado?.length) return { ok: false, status: 409, erro: "Alguém mexeu neste card agora há pouco. Recarreguei — confira e tente de novo." };
  return { ok: true, card: gravado[0] as Linha, semEfeito: false };
}

export type ResultadoMover =
  | { ok: true; card: Linha; pedido: Linha | null; pedidoRemovido: string | null; semEfeito: boolean }
  | { ok: false; status: number; erro: string; precisa?: "sem_arte" };

/** Post sem arte é legítimo (texto, repost), mas alguém diz por quê — fica no card (4.7). */
export const MOTIVO_SEM_ARTE_MIN = 3;

/**
 * Alguém quer levar o card para `para`: aplica a regra do quadro (planejarMovimento) e grava. Um caminho para a rota do
 * card e para o "Lone, agenda o card X" do WhatsApp, que pulava a regra.
 */
export async function moverCard(cardId: string, para: StatusDoCard, op: {
  quem: string; papel: string | null; visto?: { status?: string | null; entrega?: string | null };
  /** Data que está sendo salva junto (pedir arte exige data). */
  dueDate?: string | null;
  semArteMotivo?: string | null; motivoBloqueio?: string | null;
}): Promise<ResultadoMover> {
  const { card, pedido, erro } = await lerCardEPedido(cardId);
  // Sem ler, a etapa seria gravada crua: sem pedido para o designer e sem a regra por papel.
  if (erro) return { ok: false, status: 500, erro: `Não consegui ler o card e o pedido de arte (${erro}). Nada mudou.` };
  if (!card) return { ok: false, status: 404, erro: "Card não encontrado — ele pode ter sido apagado." };
  if (card.status === para) return { ok: true, card, pedido, pedidoRemovido: null, semEfeito: true };

  const doCard = { ...paraCardDesign(card), dueDate: op.dueDate || ((card.due_date as string) ?? null) };
  let acao: AcaoDesign | null = null;
  let semArte: string | null = null;
  if (para === "blocked") {
    if (!papelPode(op.papel, "bloquear")) return { ok: false, status: 403, erro: "Quem devolve o card é o designer." };
    acao = { tipo: "bloquear", motivo: op.motivoBloqueio || "Devolvido pelo designer", quem: op.quem };
  } else {
    const mov = planejarMovimento(doCard, paraPedidoDesign(pedido), etapaDoStatus(para), op.papel);
    if (mov.tipo === "recusar") return { ok: false, status: 409, erro: mov.motivo };
    if (mov.tipo === "entregar") return { ok: false, status: 409, erro: "A arte ainda não foi entregue — a entrega vai pelo \"Entregar arte\"." };
    if (mov.tipo === "design") acao = mov.acao;
    if (mov.tipo === "alteracao") return { ok: false, status: 409, erro: "Para mandar de volta ao designer, use \"Pedir alteração\" e diga o que mudar." };
    if (mov.tipo === "confirmar_sem_arte") {
      semArte = (op.semArteMotivo ?? "").trim();
      if (semArte.length < MOTIVO_SEM_ARTE_MIN) return faltaMotivo(para);
    }
  }
  if (acao) {
    if (op.visto?.status != null && op.visto.status !== card.status) return { ok: false, status: 409, erro: jaMoveram(card.status as string) };
    const r = await executarTransicao(cardId, acao, { quem: op.quem });
    return r.ok ? { ok: true, card: r.card, pedido: r.pedido, pedidoRemovido: r.pedidoRemovido ?? null, semEfeito: r.semEfeito } : r;
  }
  const r = await trocarEtapa(cardId, para, { quem: op.quem, visto: { ...op.visto, status: op.visto?.status ?? (card.status as string) } });
  if (!r.ok) return r;
  if (semArte && !r.semEfeito) await guardarSemArte(cardId, card.status as string, para, semArte, op.quem);
  return { ok: true, card: r.card, pedido, pedidoRemovido: null, semEfeito: r.semEfeito };
}

function faltaMotivo(para: StatusDoCard) {
  return { ok: false as const, status: 409, precisa: "sem_arte" as const, erro: `Este card não tem arte entregue. Para ir a ${infoEtapa(etapaDoStatus(para)).rotulo} assim, diga por quê.` };
}

async function guardarSemArte(cardId: string, de: string, para: StatusDoCard, motivo: string, quem: string) {
  const { error } = await supabaseAdmin.from("card_comments").insert({ card_id: cardId, author: quem, role: "system", text: `📄 Foi para *${infoEtapa(etapaDoStatus(para)).rotulo}* sem arte: ${motivo.slice(0, 300)}` });
  if (error) console.error("[producao] motivo sem arte (comentário):", error.message);
  const { error: eLog } = await supabaseAdmin.from("ops_log").insert({ operation_id: `sem-arte-${randomUUID()}`, action: "etapa:sem_arte", actor: quem, card_id: cardId, before: { status: de }, after: { status: para, motivo } });
  if (eLog) console.error("[producao] motivo sem arte (ops_log):", eLog.message);
}

/**
 * "Aprovar" (4.4): da Revisão interna vai para o cliente; com o cliente, é o aceite dele e vai para Agendado. Antes a
 * tela mandava "Agendado" nos dois casos, e a arte ia ao ar sem o cliente ver.
 */
export async function aprovarArte(cardId: string, op: {
  quem: string; visto?: { status?: string | null; entrega?: string | null }; semArteMotivo?: string | null;
}): Promise<ResultadoMover> {
  const { card, pedido, erro } = await lerCardEPedido(cardId);
  if (erro) return { ok: false, status: 500, erro: `Não consegui ler o card (${erro}). Nada mudou.` };
  if (!card) return { ok: false, status: 404, erro: "Card não encontrado — ele pode ter sido apagado." };
  const destino = destinoDaAprovacao(op.visto?.status ?? (card.status as string));
  if (!destino) return { ok: false, status: 409, erro: `Este card está em ${rotuloCompleto(card.status as string)} — não há arte para aprovar aqui.` };
  const para = statusDaEtapa(destino);
  // Clique repetido: já está onde a aprovação leva.
  if (card.status === para) return { ok: true, card, pedido, pedidoRemovido: null, semEfeito: true };
  const estado = estadoDoDesign(paraCardDesign(card), paraPedidoDesign(pedido));
  if (estado === "alteracao") return { ok: false, status: 409, erro: "Há alteração pedida nesta arte — espere a nova entrega para aprovar." };
  const semArte = estado !== "entregue" ? (op.semArteMotivo ?? "").trim() : null;
  if (destino === "agendado" && semArte !== null && semArte.length < MOTIVO_SEM_ARTE_MIN) return faltaMotivo(para);
  let em = "";
  const r = await trocarEtapa(cardId, para, {
    quem: op.quem, visto: { ...op.visto, status: op.visto?.status ?? (card.status as string) },
    extras: (c, agora) => { em = agora; return destino === "agendado" && !c.client_approved_at ? { client_approved_at: agora } : {}; },
  });
  if (!r.ok) return r;
  if (!r.semEfeito) {
    // O card já andou: o registro que falha não desfaz a aprovação (o carimbo com nome e hora está no card).
    const av = await registrarAvaliacao(cardId, { status: "approved", reviewedBy: op.quem, reviewedAt: em });
    if (!av.ok) console.error("[producao] aprovação sem registro:", av.erro);
    if (destino === "agendado" && semArte) await guardarSemArte(cardId, card.status as string, para, semArte, op.quem);
  }
  return { ok: true, card: r.card, pedido, pedidoRemovido: null, semEfeito: r.semEfeito };
}

/**
 * "Confirmar arte": o social conferiu ESTA entrega. Hora e nome são do servidor; arte trocada depois que a pessoa abriu
 * o card é 409 — antes o carimbo valia para uma arte que ninguém viu.
 */
export async function conferirArte(cardId: string, quem: string, entregaVista?: string | null): Promise<ResultadoTroca> {
  const { card, pedido, erro } = await lerCardEPedido(cardId);
  if (erro) return { ok: false, status: 500, erro: `Não consegui ler o card (${erro}). Nada mudou.` };
  if (!card) return { ok: false, status: 404, erro: "Card não encontrado — ele pode ter sido apagado." };
  if (!card.designer_delivered_at || estadoDoDesign(paraCardDesign(card), paraPedidoDesign(pedido)) === "alteracao") {
    return { ok: false, status: 409, erro: "Este card não tem arte entregue para conferir agora. Recarreguei — veja como ficou." };
  }
  if (entregaVista !== undefined && !mesmaEntrega(entregaVista, card.designer_delivered_at as string)) return { ok: false, status: 409, erro: ARTE_MUDOU };
  if (card.social_confirmed_at) return { ok: true, card, semEfeito: true };
  const agora = new Date().toISOString();
  const { data, error } = await supabaseAdmin.from("content_cards").update({ social_confirmed_at: agora, social_confirmed_by: quem, updated_at: agora })
    .eq("id", cardId).eq("designer_delivered_at", card.designer_delivered_at as string).is("social_confirmed_at", null).is("archived_at", null).select("*");
  if (error) return { ok: false, status: 500, erro: `Não consegui gravar a conferência (${error.message}). Nada mudou.` };
  if (!data?.length) return { ok: false, status: 409, erro: "Alguém mexeu neste card agora há pouco. Recarreguei — confira e tente de novo." };
  return { ok: true, card: data[0] as Linha, semEfeito: false };
}

const jaMoveram = (status: string) => `Este card já está em ${rotuloCompleto(status)} — alguém moveu agora há pouco. Recarreguei: confira e tente de novo.`;

export const ARTE_MUDOU = "Chegou uma arte nova neste card depois que você abriu. Confira a arte e tente de novo.";

/**
 * O card está saindo de "No ar" por decisão de alguém: guarda o par card × post que o robô tinha casado, para ele não
 * fechar de novo na madrugada (4.8). Antes de mover: se não deu para guardar, o card não sai. Devolve o erro (null = ok).
 */
async function lembrarPostRecusado(card: Linha, para: string, quem: string): Promise<string | null> {
  if (!statusNaEtapa(card.status as string, "no_ar") || statusNaEtapa(para, "no_ar")) return null;
  if (card.publish_verified_by !== VERIFICADO_PELO_INSTAGRAM || !card.publish_verified_at) return null;
  const { error } = await supabaseAdmin.from("ops_log").insert({
    operation_id: `${card.id as string}:${card.publish_verified_at as string}`, action: ACAO_POST_RECUSADO, actor: quem, card_id: card.id,
    before: { posted_at: card.publish_verified_at }, after: { status: para },
  });
  return error && !/duplicate key/i.test(error.message) ? `Não consegui registrar que este post não é deste card (${error.message}). Nada mudou.` : null;
}

/**
 * O briefing enriquecido (regras visuais do cliente + motivos das reprovações anteriores) entra
 * segundos depois de o pedido nascer. Não bloqueia e não sobrescreve: campo próprio (briefing_ia).
 */
async function gerarBriefingDaArte(cardId: string, pedidoId: string) {
  try {
    const { briefingDesignDoCard } = await import("@/lib/cs/briefing-design-card");
    const texto = await briefingDesignDoCard(cardId);
    if (!texto) return;
    const { error } = await supabaseAdmin.from("design_requests").update({ briefing_ia: texto }).eq("id", pedidoId);
    if (error) console.error("[producao] briefing IA não salvou:", error.message);
  } catch (e) {
    console.error("[producao] briefing IA falhou (ignorado):", e);
  }
}

// ─── Pedido de arte que chega SEM card ───────────────────────────────────────

export interface PedidoSemCard {
  clientId: string;
  clientName?: string | null;
  titulo: string;
  briefing?: string | null;
  formato?: string | null;
  prioridade?: string | null;
  /** Prazo da ARTE (não é data de postagem). */
  prazo?: string | null;
  quem: string;
  /** Quem pediu é do tráfego (criativo de anúncio): o card mostra "Solicitação Tráfego". */
  doTrafego?: boolean;
  attachments?: string[];
  origem?: string | null;
  parentAdId?: string | null;
  variavel?: string | null;
}

export type ResultadoPedidoSemCard =
  | { ok: true; pedidoId: string; cardId: string; card: Linha | null; designer: EscolhaDesigner | null; dedupe?: boolean }
  | { ok: false; status: number; erro: string };

/**
 * Criativo de anúncio, tarefa própria do designer, pedido pela ficha do cliente: pedidos que antes
 * nasciam soltos (61 em produção). Agora nasce o card junto — o pedido é uma etapa do card.
 *
 * O card nasce em "Com o designer" e SEM data de postagem: não é post planejado, então não entra no
 * calendário, no "No ar" pelo Instagram nem na conta de pauta. O prazo da arte fica no pedido.
 * A mesma regra (em SQL) converteu os pedidos soltos antigos — ver a função criar_card_do_pedido
 * na migration 20260924200000_producao_unica.sql, que também é a rede de segurança do banco.
 */
export async function pedirArteSemCard(p: PedidoSemCard): Promise<ResultadoPedidoSemCard> {
  const titulo = p.titulo.trim();
  if (!titulo || !p.clientId) return { ok: false, status: 400, erro: "Cliente e título são obrigatórios." };

  // Duplo clique: o MESMO pedido (cliente, título, pessoa, formato, prazo e briefing) nos últimos 2 min devolve o
  // que já nasceu. Só o título engolia o segundo pedido de verdade (Onda 2, 2.3).
  const desde = new Date(Date.now() - 2 * 60_000).toISOString();
  const { data: recentes, error: erroRecentes } = await supabaseAdmin.from("design_requests").select("id, content_card_id, format, briefing, deadline")
    .eq("client_id", p.clientId).eq("title", titulo).eq("requested_by", p.quem).gte("created_at", desde)
    .order("created_at", { ascending: false }).limit(20);
  if (erroRecentes) return { ok: false, status: 500, erro: `Não consegui conferir se o pedido já existia: ${erroRecentes.message}` };
  const repetido = (recentes ?? []).find((r) => mesmoTexto(r.format, p.formato) && mesmoTexto(r.briefing, p.briefing)
    && mesmoTexto(String(r.deadline ?? "").slice(0, 10), (p.prazo ?? "").slice(0, 10)));
  if (repetido?.id && repetido.content_card_id) {
    return { ok: true, pedidoId: repetido.id as string, cardId: repetido.content_card_id as string, card: null, designer: null, dedupe: true };
  }

  const [{ data: cli }, designer] = await Promise.all([
    supabaseAdmin.from("clients").select("name, nome_fantasia, assigned_social").eq("id", p.clientId).maybeSingle(),
    designerDaDemanda(p.clientId),
  ]);
  const clienteNome = p.clientName || (cli?.nome_fantasia as string) || (cli?.name as string) || "";
  const agora = new Date().toISOString();
  const status = statusDaEtapa("com_designer");

  const { data: card, error: erroCard } = await supabaseAdmin.from("content_cards").insert({
    title: titulo.replace(/^arte:\s*/i, "").slice(0, 200) || titulo,
    client_id: p.clientId,
    client_name: clienteNome,
    social_media: (cli?.assigned_social as string) || null,
    status,
    priority: p.prioridade || "medium",
    format: p.formato || "",
    briefing: p.briefing ?? null,
    requested_by_traffic: p.doTrafego ? p.quem : null,
    status_changed_at: agora,
    column_entered_at: { [status]: agora },
  }).select("id").single();
  if (erroCard || !card) return { ok: false, status: 500, erro: `Não consegui criar o card do pedido: ${erroCard?.message ?? "sem id"}` };
  const cardId = card.id as string;

  const { data: pedido, error } = await supabaseAdmin.from("design_requests").insert({
    title: titulo,
    client_id: p.clientId,
    client_name: clienteNome,
    assigned_designer: designer?.designer ?? null,
    requested_by: p.quem,
    priority: p.prioridade || "medium",
    status: "queued",
    format: p.formato || null,
    briefing: p.briefing ?? null,
    attachments: p.attachments ?? [],
    content_card_id: cardId,
    deadline: p.prazo || null,
    ...(p.origem ? { origem: p.origem } : {}),
    ...(p.parentAdId ? { parent_ad_id: p.parentAdId } : {}),
    ...(p.variavel ? { variavel: p.variavel } : {}),
  }).select("id").single();
  if (error || !pedido) {
    // Sem pedido o card não tem razão de existir: arquiva (não apaga — o histórico fica).
    await supabaseAdmin.from("content_cards").update({ archived_at: agora }).eq("id", cardId);
    return { ok: false, status: 500, erro: `Não consegui abrir o pedido de arte: ${error?.message ?? "sem id"}` };
  }
  await supabaseAdmin.from("content_cards").update({ design_request_id: pedido.id }).eq("id", cardId);
  void gerarBriefingDaArte(cardId, pedido.id as string);

  const { data: linha } = await supabaseAdmin.from("content_cards").select("*").eq("id", cardId).maybeSingle();
  return { ok: true, pedidoId: pedido.id as string, cardId, card: linha ?? null, designer };
}

// ─── Dono do pedido (para a regra de permissão do designer) ──────────────────

export async function contextoDoPedido(pedidoId: string): Promise<{ clientId: string; assignedDesigner: string | null; clienteDesigner: string | null; anexosAtuais: string[] } | null> {
  // Leitura que falha LANÇA: devolver null pulava a conferência de permissão.
  const { data: dr, error } = await supabaseAdmin.from("design_requests").select("client_id, assigned_designer, attachments").eq("id", pedidoId).maybeSingle();
  if (error) throw new Error(`Não consegui ler o pedido de arte (${error.message}).`);
  if (!dr) return null;
  const { data: cli, error: erroCli } = await supabaseAdmin.from("clients").select("assigned_designer").eq("id", dr.client_id as string).maybeSingle();
  if (erroCli) throw new Error(`Não consegui ler o designer do cliente (${erroCli.message}).`);
  return {
    clientId: dr.client_id as string,
    assignedDesigner: (dr.assigned_designer as string) ?? null,
    clienteDesigner: (cli?.assigned_designer as string) ?? null,
    anexosAtuais: (dr.attachments as string[]) ?? [],
  };
}

/** Nome do membro do time pelo e-mail (quem assina a transição). */
export async function nomeDoMembro(email: string | null | undefined): Promise<string | null> {
  const e = (email ?? "").toLowerCase();
  if (!e) return null;
  // Falha LANÇA: sem nome, o e-mail virava o responsável da arte (25/11/2026, Onda 3).
  const { data, error } = await supabaseAdmin.from("team_members").select("name").eq("email", e).maybeSingle();
  if (error) throw new Error(`Não consegui conferir quem é você na equipe (${error.message}).`);
  return (data?.name as string) ?? null;
}
