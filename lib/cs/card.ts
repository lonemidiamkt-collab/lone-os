// lib/cs/card.ts — criação de ContentCard a partir de uma demanda confirmada do Agente CS.
// Compartilhado entre o webhook inbound (confirmação "ok" no WhatsApp) e o painel Agente Lone
// (botão "Criar card"). A regra do dono (social_media) espelha a lógica original do inbound:
// o card é CONTEÚDO do cliente → dono = assigned_social (aparece no board do social da carteira);
// o "responsável" da demanda (designer p/ arte) serve só pro @ na sugestão — o designer enxerga
// o card pelo board dele (filtra por assigned_designer), independente do social_media.

import { MAX_MOTIVO } from "@/lib/conteudo/motivo-alteracao";
import { supabaseAdmin } from "@/lib/supabase/server";
import { executarTransicao } from "@/lib/conteudo/producao-server";
import { statusDaEtapa } from "@/lib/conteudo/etapas";

const PRIO: Record<string, string> = { alta: "high", media: "medium", baixa: "low" };

/** Modo piloto: há allowlist de grupos (CS_PILOT_GROUP_JIDS) → cards saem marcados [TESTE]. */
export function csIsPilot(): boolean {
  return (process.env.CS_PILOT_GROUP_JIDS ?? "").split(",").map((s) => s.trim()).filter(Boolean).length > 0;
}

/** YYYY-MM-DD (fuso SP) de +N dias úteis a partir de hoje (sem feriados — heurística barata). */
function emDiasUteis(n: number): string {
  const d = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
  let uteis = 0;
  while (uteis < n) {
    d.setDate(d.getDate() + 1);
    const wd = d.getDay();
    if (wd >= 1 && wd <= 5) uteis++;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Card SEM due_date é invisível pra vigilância de fluxo (a query filtra due_date não-nulo) — a
// demanda confirmada apodreceria sem cobrança. Prazo pela urgência, alinhado ao SLA da taxonomy.
// SÓ para tipos de produção (arte/ajuste): due_date em card de dúvida/reclamação geraria cobrança
// falsa de "faltou marcar A fazer" e sujaria o relatório de pauta.
const TIPOS_COM_PRAZO = new Set(["arte_nova", "ajuste_arte"]);
function dueDatePorUrgencia(tipo: string | undefined, urgencia: string): string | null {
  if (!tipo || !TIPOS_COM_PRAZO.has(tipo)) return null;
  if (urgencia === "alta") return emDiasUteis(1);
  if (urgencia === "media") return emDiasUteis(2);
  return emDiasUteis(3);
}

export interface OpcoesCardDemanda {
  clientId: string; clienteNome: string; responsavel?: string | null;
  titulo: string; urgencia: string; briefing: string; tipo?: string;
  /** Data de postagem explícita (YYYY-MM-DD) — ex.: item de pauta. Sobrepõe a heurística. */
  dueDate?: string | null;
  /** Se é ajuste_arte de uma arte JÁ existente: roteia a correção pro card em vez de criar novo. */
  ajusteCardId?: string | null;
  /** Decisão estratégica (Fase 3): grava pilar/objetivo/ângulo/por que agora no card (loop de aprendizado). */
  decisao?: { pilar?: string; objetivo?: string; posicao_funil?: string; angulo?: string; dor_alvo?: string; por_que_agora?: string } | null;
}

/**
 * Cria o card e diz POR QUE não criou. 21/10/2026 (auditoria 5.9): o null sem
 * motivo fazia a demanda virar "confirmada" sem card, e ninguém sabia o que tinha dado errado.
 */
export async function criarCardDemandaDetalhado(opts: OpcoesCardDemanda): Promise<{ id: string | null; erro: string | null }> {
  // Edição de arte existente: não abre card novo — aplica o ajuste no card que o cliente está corrigindo.
  if (opts.tipo === "ajuste_arte" && opts.ajusteCardId) {
    const ok = await aplicarAjusteNoCard({ cardId: opts.ajusteCardId, correcao: opts.briefing, clientId: opts.clientId, clienteNome: opts.clienteNome });
    return ok
      ? { id: opts.ajusteCardId, erro: null }
      : { id: null, erro: "não consegui aplicar o ajuste no card da arte (ele pode ter sido arquivado)" };
  }
  const pilot = csIsPilot();
  const { data: cli } = await supabaseAdmin.from("clients").select("assigned_social").eq("id", opts.clientId).maybeSingle();
  const dono = ((cli?.assigned_social as string) || opts.responsavel || "").trim() || null;
  const { data: card, error } = await supabaseAdmin
    .from("content_cards")
    .insert({
      title: (pilot ? "[TESTE] " : "") + opts.titulo.slice(0, 80),
      client_id: opts.clientId,
      client_name: opts.clienteNome,
      social_media: dono,
      status: statusDaEtapa("pauta"),
      priority: PRIO[opts.urgencia] ?? "medium",
      due_date: opts.dueDate !== undefined ? opts.dueDate : dueDatePorUrgencia(opts.tipo, opts.urgencia),
      briefing: opts.briefing,
      requested_by_traffic: pilot ? "🤖 Agente CS (teste)" : "🤖 Agente CS",
      status_changed_at: new Date().toISOString(),
      column_entered_at: { [statusDaEtapa("pauta")]: new Date().toISOString() },
      ...(opts.decisao ? {
        pilar: opts.decisao.pilar ?? null, objetivo: opts.decisao.objetivo ?? null,
        posicao_funil: opts.decisao.posicao_funil ?? null, angulo: opts.decisao.angulo ?? null,
        dor_alvo: opts.decisao.dor_alvo ?? null, por_que_agora: opts.decisao.por_que_agora ?? null,
      } : {}),
    })
    .select("id")
    .maybeSingle();
  if (error) { console.error("[CS] criar card:", error.message); return { id: null, erro: error.message }; }
  if (!card?.id) return { id: null, erro: "o banco não devolveu o card criado" };
  // Deixa o RESPONSÁVEL do cliente ciente: notificação por client_id (quem atende o cliente vê no
  // painel/sino). Ex.: card da WT → Carlos; card da Farmácia → Pedro. Falha aqui não quebra o card.
  await supabaseAdmin.from("notifications").insert({
    type: "content",
    title: "🤖 Nova demanda do Agente CS",
    body: `"${opts.titulo.slice(0, 60)}" (${opts.clienteNome}) já está no seu board.`,
    client_id: opts.clientId,
    card_id: card.id,
  });
  return { id: card.id as string, erro: null };
}

/** Roteia um AJUSTE pra uma arte JÁ EXISTENTE (em vez de criar card novo): anexa a correção ao
 *  briefing, comenta no card, volta pro designer e notifica. Retorna false se o card sumiu.
 *
 *  A volta pro designer é a transição "pedir_alteracao" (lib/conteudo/producao-server.ts) — a mesma
 *  da reprovação pelo social: card em "Com o designer", entrega anterior deixa de valer (a vigilância
 *  volta a cobrar o designer), motivo gravado e o pedido de arte reaberto. Antes este caminho fazia
 *  tudo isso à mão, e o do portal e o da reprovação faziam cada um o seu. */
export async function aplicarAjusteNoCard(opts: {
  cardId: string; correcao: string; clientId: string; clienteNome: string;
  /** Por onde o pedido chegou. "portal" = botão "Pedir alteração" do portal do cliente (Leva 7D). */
  canal?: "whatsapp" | "portal";
}): Promise<boolean> {
  const viaPortal = opts.canal === "portal";
  const via = viaPortal ? "pelo portal do cliente" : "via Agente CS";
  // Soma no fim do briefing sem apagar o que o social gravou no meio (trava no updated_at) e sem cortar: o limite de
  // 6000 tirava justamente o ajuste do fim (25/11/2026, revisão da Onda 2).
  let card: { title: unknown } | null = null;
  for (let tentativa = 0; !card && tentativa < 4; tentativa++) {
    const { data: lido, error: erroLer } = await supabaseAdmin
      .from("content_cards").select("briefing, title, updated_at").eq("id", opts.cardId).is("archived_at", null).maybeSingle();
    if (erroLer) { console.error("[CS] aplicar ajuste no card (leitura):", erroLer.message); return false; }
    if (!lido) return false;
    const gravar = supabaseAdmin.from("content_cards").update({
      briefing: `${(lido.briefing as string) || ""}\n\n---\n✏️ AJUSTE DO CLIENTE (${via}): ${opts.correcao.slice(0, MAX_MOTIVO)}`,
      updated_at: new Date().toISOString(),
    }).eq("id", opts.cardId);
    const { data: gravado, error } = await (lido.updated_at ? gravar.eq("updated_at", lido.updated_at as string) : gravar.is("updated_at", null)).select("id");
    if (error) { console.error("[CS] aplicar ajuste no card (briefing):", error.message); return false; }
    if (gravado?.length) card = lido;
  }
  if (!card) { console.error("[CS] aplicar ajuste no card: o card está sendo mexido por outras pessoas"); return false; }
  const r = await executarTransicao(opts.cardId, { tipo: "pedir_alteracao", motivo: opts.correcao }, {
    quem: opts.clienteNome ? `${opts.clienteNome} (cliente)` : "Cliente", origem: "cliente",
  });
  if (!r.ok) { console.error("[CS] aplicar ajuste no card:", r.erro); return false; }
  await supabaseAdmin.from("card_comments").insert({
    card_id: opts.cardId, author: viaPortal ? "Portal do cliente" : "🤖 Agente CS", role: "system", text: `✏️ Ajuste do cliente: ${opts.correcao.slice(0, 400)}`,
  }).then(() => {}, () => {});
  await supabaseAdmin.from("notifications").insert({
    type: "content", title: viaPortal ? "✏️ Ajuste pedido pelo portal" : "✏️ Ajuste na arte (Agente CS)",
    body: `"${(card.title as string) || "arte"}" (${opts.clienteNome}) — o cliente pediu ajuste. Voltou pro designer.`,
    client_id: opts.clientId, card_id: opts.cardId,
  }).then(() => {}, () => {});
  return true;
}

interface OpcoesPauta {
  clientId: string; clienteNome: string; responsavel?: string | null;
  itens: Array<{ dia: string; titulo: string; descricao: string; formato: string }>;
  /** Nota humana (ex.: ajuste da equipe) anexada ao briefing de cada card. */
  notaExtra?: string | null;
}

/** Cria os cards de uma PAUTA confirmada (1 por item, com a data do item). Retorna os ids criados. */
export async function criarCardsPauta(opts: OpcoesPauta): Promise<string[]> {
  return (await criarCardsPautaDetalhado(opts)).ids;
}

/** Igual a `criarCardsPauta`, com os itens que NÃO viraram card e o motivo de cada um. */
export async function criarCardsPautaDetalhado(opts: OpcoesPauta): Promise<{ ids: string[]; erros: string[] }> {
  const ids: string[] = [];
  const erros: string[] = [];
  for (const item of opts.itens) {
    const briefing = `${item.descricao}\n\n_Formato: ${item.formato}_${opts.notaExtra ? `\n\n---\n✏️ ${opts.notaExtra}` : ""}`;
    const r = await criarCardDemandaDetalhado({
      clientId: opts.clientId, clienteNome: opts.clienteNome, responsavel: opts.responsavel,
      titulo: item.titulo, urgencia: "media", briefing, tipo: "arte_nova", dueDate: item.dia,
    });
    if (r.id) ids.push(r.id);
    else erros.push(`${item.titulo}: ${r.erro ?? "não criado"}`);
  }
  return { ids, erros };
}
