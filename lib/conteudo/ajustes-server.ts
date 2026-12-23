// lib/conteudo/ajustes-server.ts — grava, importa, classifica e resume os ajustes de arte. Server-only.
// Puro: lib/conteudo/ajustes.ts. Tabela: entrega_ajustes (migration 20261223000000_registro_entrega.sql).
//
// Nada aqui derruba a transição do card: gravar o ajuste é um efeito, e a falha vai para o log.

import { supabaseAdmin } from "@/lib/supabase/server";
import { chatJson } from "@/lib/ai/openai";
import { MODELO_RAPIDO } from "@/lib/ai/modelos";
import {
  fonteDoAutor, lerCategorias, lerCausa, lerClassificacao, mensagemClassificar, resumirAprendizado,
  LOTE_CLASSIFICAR, SCHEMA_CLASSIFICAR, SYSTEM_CLASSIFICAR,
  type AjusteLido, type AjusteParaClassificar, type Aprendizado, type CategoriaAjuste, type CausaAjuste, type FonteAjuste,
} from "@/lib/conteudo/ajustes";

const semTabela = (code?: string) => code === "42P01" || code === "PGRST205";

export interface NovoAjuste {
  cardId: string;
  fonte: FonteAjuste;
  /** Id da operação (ao vivo). Repetir o mesmo id não duplica. */
  ref: string;
  texto: string;
  quem: string | null;
  categorias?: CategoriaAjuste[];
  causa?: CausaAjuste | null;
}

/** O ajuste que acabou de ser pedido. A categoria de quem pediu vale como "pessoa"; sem ela, a IA classifica depois. */
export async function registrarAjuste(a: NovoAjuste): Promise<{ ok: boolean; erro?: string }> {
  const texto = a.texto.trim().slice(0, 4000);
  if (!texto) return { ok: true };
  const [{ data: card }, { data: ultima }] = await Promise.all([
    supabaseAdmin.from("content_cards").select("client_id").eq("id", a.cardId).maybeSingle(),
    supabaseAdmin.from("creative_deliveries").select("version").eq("card_id", a.cardId).order("version", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const categorias = lerCategorias(a.categorias ?? []);
  const agora = new Date().toISOString();
  const { error } = await supabaseAdmin.from("entrega_ajustes").upsert({
    card_id: a.cardId,
    client_id: (card?.client_id as string) ?? null,
    fonte: a.fonte,
    fonte_ref: a.ref,
    versao: (ultima?.version as number) ?? null,
    texto,
    quem: a.quem,
    em: agora,
    ...(categorias.length
      ? { categorias, causa: lerCausa(a.causa) ?? "indefinida", classificado_por: "pessoa", classificado_em: agora, confianca: 1 }
      : {}),
  }, { onConflict: "fonte,fonte_ref", ignoreDuplicates: true });
  if (error && !semTabela(error.code)) return { ok: false, erro: error.message };
  return { ok: true };
}

// ─── Histórico ────────────────────────────────────────────────────────────────

export interface ResultadoImportacao { ok: boolean; erro?: string; lidos: number; novos: number; ensaio: boolean }

/**
 * Traz para entrega_ajustes o que já existia: a recusa do social (cs_rework_events) e todo "pedir alteração"
 * do ops_log que não tem par na recusa (mesmo card, mesmo minuto) — o ajuste do cliente e do CS. Mesma regra
 * de pareamento de /api/cards/[id]/historico-arte. Pode rodar quantas vezes quiser: (fonte, fonte_ref) é único.
 */
export async function importarHistorico(op: { desde: string; ensaio?: boolean }): Promise<ResultadoImportacao> {
  const ensaio = !!op.ensaio;
  const [rw, ops, time] = await Promise.all([
    supabaseAdmin.from("cs_rework_events").select("id, card_id, client_id, reviewed_by, reason, created_at").gte("created_at", op.desde).limit(5000),
    supabaseAdmin.from("ops_log").select("id, card_id, actor, after, created_at").eq("action", "design:pedir_alteracao").gte("created_at", op.desde).limit(5000),
    supabaseAdmin.from("team_members").select("name, role"),
  ]);
  const falha = rw.error ?? ops.error ?? time.error;
  if (falha) return { ok: false, erro: falha.message, lidos: 0, novos: 0, ensaio };

  const papel = new Map((time.data ?? []).map((t) => [String(t.name ?? "").trim().toLowerCase(), String(t.role ?? "")]));
  // Minuto em UTC, sempre pelo Date: o PostgREST devolve "+00:00" e o JS "Z" — fatiar o texto cru não casaria.
  const minuto = (s: string) => new Date(s).toISOString().slice(0, 16);
  const linhas: Array<Record<string, unknown>> = [];
  const pares = new Set<string>();
  for (const r of rw.data ?? []) {
    if (!r.card_id || !String(r.reason ?? "").trim()) continue;
    pares.add(`${r.card_id}|${minuto(r.created_at as string)}`);
    linhas.push({ card_id: r.card_id, client_id: r.client_id ?? null, fonte: "social", fonte_ref: `rework:${r.id}`, texto: String(r.reason).trim().slice(0, 4000), quem: r.reviewed_by ?? null, em: r.created_at });
  }
  for (const o of ops.data ?? []) {
    if (!o.card_id || pares.has(`${o.card_id}|${minuto(o.created_at as string)}`)) continue;
    const depois = o.after as { motivo?: string | null; card?: { alteracao_motivo?: string | null } } | null;
    const texto = String(depois?.motivo ?? depois?.card?.alteracao_motivo ?? "").trim();
    if (!texto) continue;
    const autor = String(o.actor ?? "");
    linhas.push({ card_id: o.card_id, fonte: fonteDoAutor(autor, papel.get(autor.trim().toLowerCase()) ?? null), fonte_ref: `ops:${o.id}`, texto: texto.slice(0, 4000), quem: autor || null, em: o.created_at });
  }

  // client_id do ops_log vem do card; card apagado fica de fora (a FK recusaria).
  const semCliente = [...new Set(linhas.filter((l) => !l.client_id).map((l) => l.card_id as string))];
  const clienteDoCard = new Map<string, string | null>();
  for (let i = 0; i < semCliente.length; i += 200) {
    const { data, error } = await supabaseAdmin.from("content_cards").select("id, client_id").in("id", semCliente.slice(i, i + 200));
    if (error) return { ok: false, erro: error.message, lidos: linhas.length, novos: 0, ensaio };
    for (const c of data ?? []) clienteDoCard.set(c.id as string, (c.client_id as string) ?? null);
  }
  // O que a transição já gravou ao vivo (fonte_ref "op:…") não entra de novo pelo histórico: mesmo card, mesmo minuto.
  const jaGravados = new Set<string>();
  const cardsDoLote = [...new Set(linhas.map((l) => l.card_id as string))];
  for (let i = 0; i < cardsDoLote.length; i += 200) {
    const { data, error } = await supabaseAdmin.from("entrega_ajustes").select("card_id, em, fonte_ref").in("card_id", cardsDoLote.slice(i, i + 200));
    if (error) return { ok: false, erro: semTabela(error.code) ? "A tabela entrega_ajustes ainda não existe (falta a migration)." : error.message, lidos: linhas.length, novos: 0, ensaio };
    for (const e of data ?? []) if (String(e.fonte_ref).startsWith("op:")) jaGravados.add(`${e.card_id}|${minuto(e.em as string)}`);
  }
  const validas = linhas
    .filter((l) => l.client_id || clienteDoCard.has(l.card_id as string))
    .filter((l) => !jaGravados.has(`${l.card_id}|${minuto(l.em as string)}`))
    .map((l) => ({ ...l, client_id: l.client_id ?? clienteDoCard.get(l.card_id as string) ?? null }));

  if (ensaio) return { ok: true, lidos: validas.length, novos: 0, ensaio };
  let novos = 0;
  for (let i = 0; i < validas.length; i += 200) {
    const { data, error } = await supabaseAdmin.from("entrega_ajustes")
      .upsert(validas.slice(i, i + 200), { onConflict: "fonte,fonte_ref", ignoreDuplicates: true }).select("id");
    if (error) return { ok: false, erro: semTabela(error.code) ? "A tabela entrega_ajustes ainda não existe (falta a migration)." : error.message, lidos: validas.length, novos, ensaio };
    novos += data?.length ?? 0;
  }
  return { ok: true, lidos: validas.length, novos, ensaio };
}

// ─── Classificação pela IA ────────────────────────────────────────────────────

export interface ResultadoClassificacao { ok: boolean; erro?: string; pendentes: number; classificados: number; chamadas: number; ensaio: boolean }

/** Classifica, em lotes, o que ninguém classificou. Só escreve onde ainda está sem categoria (a pessoa sempre ganha). */
export async function classificarPendentes(op: { limite?: number; ensaio?: boolean } = {}): Promise<ResultadoClassificacao> {
  const limite = Math.min(Math.max(op.limite ?? 60, 1), 300);
  const ensaio = !!op.ensaio;
  const { data, error } = await supabaseAdmin.from("entrega_ajustes").select("id, card_id, texto, fonte")
    .is("categorias", null).order("em", { ascending: false }).limit(limite);
  if (error) return { ok: false, erro: semTabela(error.code) ? "A tabela entrega_ajustes ainda não existe (falta a migration)." : error.message, pendentes: 0, classificados: 0, chamadas: 0, ensaio };
  const pendentes = data ?? [];
  if (ensaio || !pendentes.length) return { ok: true, pendentes: pendentes.length, classificados: 0, chamadas: 0, ensaio };

  const pedidos = await pedidosDosCards([...new Set(pendentes.map((p) => p.card_id as string))]);
  let classificados = 0, chamadas = 0;
  const erros: string[] = [];
  for (let i = 0; i < pendentes.length; i += LOTE_CLASSIFICAR) {
    const lote: AjusteParaClassificar[] = pendentes.slice(i, i + LOTE_CLASSIFICAR).map((p) => ({
      id: p.id as string, texto: String(p.texto), fonte: p.fonte as FonteAjuste, pedido: pedidos.get(p.card_id as string) ?? null,
    }));
    const { user, ids } = mensagemClassificar(lote);
    chamadas++;
    const r = await chatJson({
      origem: "social:classificar-ajustes", model: MODELO_RAPIDO, system: SYSTEM_CLASSIFICAR, user,
      schema: SCHEMA_CLASSIFICAR as unknown as Record<string, unknown>, schemaName: "classificar_ajustes",
      maxTokens: 80 * lote.length + 200, temperature: 0,
    });
    if (!r.ok || !r.data) { erros.push(r.error ?? "sem resposta da IA"); break; }
    const agora = new Date().toISOString();
    for (const c of lerClassificacao(r.data, ids)) {
      const { data: feito, error: eUp } = await supabaseAdmin.from("entrega_ajustes")
        .update({ categorias: c.categorias, causa: c.causa, confianca: c.confianca, classificado_por: "ia", classificado_em: agora })
        .eq("id", c.id).is("categorias", null).select("id");
      if (eUp) { erros.push(eUp.message); continue; }
      classificados += feito?.length ?? 0;
    }
  }
  // Falha da IA aparece como falha, com o que deu tempo de fazer.
  return { ok: erros.length === 0, erro: erros[0], pendentes: pendentes.length, classificados, chamadas, ensaio };
}

/** O pedido do social ao designer de cada card (o do vínculo, senão o mais recente), senão o briefing do card. */
async function pedidosDosCards(cardIds: string[]): Promise<Map<string, string>> {
  const saida = new Map<string, string>();
  for (let i = 0; i < cardIds.length; i += 200) {
    const fatia = cardIds.slice(i, i + 200);
    const [{ data: cards }, { data: pedidos }] = await Promise.all([
      supabaseAdmin.from("content_cards").select("id, title, briefing, design_request_id").in("id", fatia),
      supabaseAdmin.from("design_requests").select("id, content_card_id, briefing, created_at").in("content_card_id", fatia).order("created_at", { ascending: false }),
    ]);
    for (const c of cards ?? []) {
      const doVinculo = (pedidos ?? []).find((p) => p.id === c.design_request_id) ?? (pedidos ?? []).find((p) => p.content_card_id === c.id);
      const texto = [c.title, (doVinculo?.briefing as string) || (c.briefing as string)].filter(Boolean).join(" — ");
      if (texto.trim()) saida.set(c.id as string, texto);
    }
  }
  return saida;
}

// ─── Correção pela pessoa ─────────────────────────────────────────────────────

export async function corrigirAjuste(p: { id: string; categorias: unknown; causa: unknown; quem: string }): Promise<{ ok: true } | { ok: false; status: number; erro: string }> {
  const categorias = lerCategorias(p.categorias);
  if (!categorias.length) return { ok: false, status: 422, erro: "Escolha pelo menos uma categoria." };
  const { data, error } = await supabaseAdmin.from("entrega_ajustes").update({
    categorias, causa: lerCausa(p.causa) ?? "indefinida", classificado_por: "pessoa", classificado_em: new Date().toISOString(), confianca: 1, corrigido_por: p.quem,
  }).eq("id", p.id).select("id");
  if (error) return { ok: false, status: 500, erro: error.message };
  if (!data?.length) return { ok: false, status: 404, erro: "Ajuste não encontrado. Recarregue o card." };
  return { ok: true };
}

// ─── O que mais volta neste cliente ───────────────────────────────────────────

/** null = não deu para ler (tabela faltando ou erro): quem chama segue sem o resumo, nunca quebra. */
export async function aprendizadoDoCliente(clientId: string, dias = 120): Promise<Aprendizado | null> {
  const desde = new Date(Date.now() - dias * 86_400_000).toISOString();
  const [aj, pecas] = await Promise.all([
    supabaseAdmin.from("entrega_ajustes").select("texto, fonte, categorias, causa, em").eq("client_id", clientId).gte("em", desde).order("em", { ascending: false }).limit(300),
    supabaseAdmin.from("registro_entrega").select("versoes, aprovada_de_primeira").eq("client_id", clientId).gte("created_at", desde).is("archived_at", null).limit(1000),
  ]);
  if (aj.error || pecas.error) return null;
  const linhas = pecas.data ?? [];
  const comArte = linhas.filter((l) => (l.versoes as number) > 0).length;
  const deprimeira = linhas.filter((l) => l.aprovada_de_primeira === true).length;
  return resumirAprendizado((aj.data ?? []) as AjusteLido[], { comArte, deprimeira, total: linhas.length });
}
