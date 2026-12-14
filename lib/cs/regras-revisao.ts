// lib/cs/regras-revisao.ts — a pessoa decide o que sai das regras ativas. O sistema só aponta.
//
// lib/cs/regras-limpeza.ts acha as regras que estragam a ficha (contradição, vencida, pontual). Aqui elas
// viram PROPOSTAS na fila cs_regras_revisao, cada uma com um código, e saem num resumo no grupo interno —
// o mesmo jeito das regras novas (lib/cs/regras-propostas.ts), que o time já conhece:
//
//   ok a1b2 c3d4   → desliga essas (gestor ou admin)
//   não a1b2       → mantém; não pergunto de novo pelo mesmo motivo
//   volta a1b2     → religa uma que foi desligada, do jeito que estava (gestor ou admin)
//   ok todas       → citando o resumo: desliga as vencidas e as de peça única. Contradição NÃO entra:
//                    ali alguém precisa escolher QUAL das duas sai.
//
// Regras do dono que este arquivo garante:
//   • nada é desligado sem ok de uma pessoa — a varredura só grava proposta, e proposta sem resposta em
//     14 dias EXPIRA com a regra intacta;
//   • nada é apagado — desligar é ativo = false, com motivo_desativacao e desativada_em;
//   • tudo volta — `antes` guarda como a regra estava, e "volta <código>" devolve exatamente isso;
//   • nenhuma mensagem vai a cliente — o resumo vai SEMPRE ao grupo interno;
//   • falha aparece como falha — leitura que falha derruba a varredura em vez de virar "nenhum problema".

import { randomBytes } from "crypto";
import { supabaseAdmin } from "@/lib/supabase/server";
import { csSendGroupText } from "@/lib/cs/notify";
import { podeNoNivel, type Papel } from "@/lib/cs/autoridade";
import { chatJson, isOpenAIConfigured } from "@/lib/ai/openai";
import { MODELO_RAPIDO } from "@/lib/ai/modelos";
import { fichaDoCliente } from "@/lib/cs/guia-legendas";
import { novoCodigo } from "@/lib/cs/regras";
import {
  ROTULO_GRUPO, SCHEMA_CONFIRMACAO, analisarRegras, confirmarDuvidas, contarRepetidas, frasesDaFicha, montarRelatorio,
  promptConfirmacao, type Achado, type ConfirmadorIa, type GrupoLimpeza, type InstrucaoFixa, type RegraParaRevisar, type Relatorio,
} from "@/lib/cs/regras-limpeza";

/** Desligar ou religar muda o que o agente faz para o cliente: nível D, como ativar regra nova. Manter: C. */
export const NIVEL_DESLIGAR = "D" as const;
export const NIVEL_MANTER = "C" as const;
/** Proposta sem resposta some sozinha — e a regra fica como estava. */
export const DIAS_VALIDADE_REVISAO = 14;
/** Quantas cabem num resumo. As próximas saem no seguinte. */
export const MAX_NO_RESUMO_REVISAO = 25;

export type AcaoRevisao = "desligar" | "manter" | "religar";

// ── Leitura do comando (pura) ────────────────────────────────────────────────

const VERBO_RE = /^(ok|okay|sim|desliga|desligar|desativa|desativar|tira|tirar|nao|não|mantem|mantém|manter|mantenha|fica|volta|voltar|religa|religar|reativa|reativar)\b/i;

/** "ok a1b2", "não a1b2 c3d4", "volta a1b2", "ok todas". null = não é comando de revisão. */
export function parseDecisaoRevisao(texto: string): { acao: AcaoRevisao; codigos: string[]; todas: boolean } | null {
  const t = (texto ?? "").trim().replace(/[!.,;…]+$/g, "");
  const m = VERBO_RE.exec(t);
  if (!m) return null;
  const v = m[1].toLowerCase();
  const acao: AcaoRevisao = /^(volta|religa|reativa)/.test(v) ? "religar" : /^(n[aã]o|mant|fica)/.test(v) ? "manter" : "desligar";
  const resto = t.slice(m[0].length).trim();
  if (/^(todas|todos|tudo)$/i.test(resto)) return { acao, codigos: [], todas: true };
  const partes = resto.split(/[\s,]+/).filter(Boolean);
  if (!partes.length || !partes.every((p) => /^[a-f0-9]{4}$/i.test(p))) return null;
  return { acao, codigos: [...new Set(partes.map((p) => p.toLowerCase()))], todas: false };
}

export interface LinhaRevisao {
  id: string;
  codigo: string;
  rule_id: string;
  client_id: string;
  grupo: GrupoLimpeza;
  motivo: string;
  estado: string;
  conflito: string | null;
  antes: AntesDaRegra | null;
  cliente: string;
  texto: string;
}

export interface AntesDaRegra { ativo: boolean; estado: string; motivo_desativacao: string | null; desativada_em: string | null }

/** Qual estado cada ação aceita: desligar e manter decidem proposta aberta; religar desfaz desligada. */
const ESTADO_ALVO: Record<AcaoRevisao, string> = { desligar: "pendente", manter: "pendente", religar: "desativada" };

/** O que fazer com cada código pedido. Pura. */
export function planejarRevisao(acao: AcaoRevisao, pedidos: string[], linhas: LinhaRevisao[]): { decidir: LinhaRevisao[]; jaDecididas: LinhaRevisao[]; naoAchados: string[] } {
  const porCodigo = new Map<string, LinhaRevisao>();
  // Código repetido em linhas antigas (expirada/mantida): vale a que a ação aceita.
  for (const l of linhas) {
    const atual = porCodigo.get(l.codigo);
    if (!atual || (atual.estado !== ESTADO_ALVO[acao] && l.estado === ESTADO_ALVO[acao])) porCodigo.set(l.codigo, l);
  }
  const decidir: LinhaRevisao[] = [], jaDecididas: LinhaRevisao[] = [], naoAchados: string[] = [];
  for (const c of pedidos) {
    const l = porCodigo.get(c);
    if (!l) naoAchados.push(c);
    else if (l.estado === ESTADO_ALVO[acao]) decidir.push(l);
    else jaDecididas.push(l);
  }
  return { decidir, jaDecididas, naoAchados };
}

/** O que fica gravado na regra desligada: de onde veio, por quê e quem deu o ok. */
export function motivoDesativacao(l: Pick<LinhaRevisao, "grupo" | "motivo" | "codigo">, quem: string | null): string {
  return `revisão de regras (${ROTULO_GRUPO[l.grupo]}): ${l.motivo} — ok de ${quem ?? "?"} [${l.codigo}]`.slice(0, 400);
}

// ── Textos (puros) ───────────────────────────────────────────────────────────

export interface ItemRevisao {
  codigo: string;
  clientId: string;
  cliente: string;
  grupo: GrupoLimpeza;
  texto: string;
  motivo: string;
  criada: string;
  conflito?: string | null;
  sugerida?: boolean | null;
  outras?: { texto: string }[];
}

const dm = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "");
const ICONE: Record<GrupoLimpeza, string> = { contradicao: "⚔️", vencida: "📅", pontual: "✂️" };

/** Motivo curto para o resumo: o pedaço antes do " — " e sem o comentário da IA. */
const motivoCurto = (m: string) => m.replace(/\s*\(IA:.*\)$/, "").split(" — ")[0];

/**
 * Escolhe os itens do próximo resumo: clientes com mais problemas primeiro, e uma briga nunca é cortada
 * ao meio (as duas regras de uma contradição saem na mesma mensagem, senão não dá para escolher). Pura.
 */
export function escolherParaResumo<T extends ItemRevisao>(itens: T[], max = MAX_NO_RESUMO_REVISAO): { lista: T[]; restantes: number } {
  const porCliente = new Map<string, T[]>();
  for (const i of itens) porCliente.set(i.clientId, [...(porCliente.get(i.clientId) ?? []), i]);
  const blocos: T[][] = [];
  for (const xs of [...porCliente.values()].sort((a, b) => b.length - a.length || a[0].cliente.localeCompare(b[0].cliente))) {
    const conflitos = new Map<string, T[]>();
    for (const x of xs) {
      const k = x.grupo === "contradicao" ? `c:${x.conflito}` : `i:${x.codigo}`;
      conflitos.set(k, [...(conflitos.get(k) ?? []), x]);
    }
    blocos.push(...conflitos.values());
  }
  const lista: T[] = [];
  for (const b of blocos) {
    if (lista.length && lista.length + b.length > max) continue;
    lista.push(...b);
  }
  return { lista, restantes: itens.length - lista.length };
}

/** A mensagem do resumo, por cliente. Pura. */
export function textoResumoRevisao(itens: ItemRevisao[], restantes: number, noBoletim = false): string {
  const porCliente = new Map<string, ItemRevisao[]>();
  for (const i of itens) porCliente.set(i.clientId, [...(porCliente.get(i.clientId) ?? []), i]);
  const blocos: string[] = [];
  for (const xs of [...porCliente.values()].sort((a, b) => b.length - a.length || a[0].cliente.localeCompare(b[0].cliente))) {
    const linhas = [`*${xs[0].cliente}*`];
    const conflitos = new Map<string, ItemRevisao[]>();
    for (const x of xs.filter((y) => y.grupo === "contradicao")) conflitos.set(String(x.conflito), [...(conflitos.get(String(x.conflito)) ?? []), x]);
    for (const cs of conflitos.values()) {
      linhas.push(`${ICONE.contradicao} ${motivoCurto(cs[0].motivo).replace(/^briga com (outra regra|a ficha fixa do cliente) sobre /, "Briga sobre ")} — escolha qual sai:`);
      for (const c of [...cs].sort((a, b) => a.criada.localeCompare(b.criada))) {
        linhas.push(`• _${c.texto}_ (${dm(c.criada)}) — *${c.codigo}*${c.sugerida ? " ← sugiro tirar (mais antiga)" : ""}`);
      }
      const ditos = new Set(cs.map((c) => c.texto));
      for (const o of cs.flatMap((c) => c.outras ?? [])) {
        if (ditos.has(o.texto)) continue;
        ditos.add(o.texto);
        linhas.push(`• _${o.texto}_${/ficha fixa/.test(o.texto) ? " — não sai por aqui" : " — já em outra lista"}`);
      }
    }
    for (const x of xs.filter((y) => y.grupo !== "contradicao")) {
      linhas.push(`${ICONE[x.grupo]} _${x.texto}_ — ${motivoCurto(x.motivo)} — *${x.codigo}*`);
    }
    blocos.push(linhas.join("\n"));
  }
  return [
    `🧹 *Revisão das regras dos clientes* (${itens.length})`,
    "Estão ativas e atrapalham o que os agentes leem do cliente: ⚔️ uma briga com outra, 📅 a data já passou, ✂️ era ajuste de uma peça só.",
    "Nenhuma sai sem o seu ok, e a que sair volta com *volta <código>*.",
    "",
    blocos.join("\n\n"),
    "",
    // No boletim em PDF não há mensagem para citar: "ok todas" não acharia a lista, então só os códigos.
    noBoletim
      ? "Para desligar, mande no grupo os códigos: *ok a1b2 c3d4* (vários de uma vez). Para manter: *não a1b2*. Na briga ⚔️ você escolhe qual sai pelo código."
      : "Para desligar: *ok a1b2 c3d4*. Para manter: *não a1b2*. Respondendo esta mensagem com *ok todas*, desliga as 📅 e ✂️ — briga ⚔️ você escolhe pelo código.",
    `Sem resposta em ${DIAS_VALIDADE_REVISAO} dias, fica tudo como está.`,
    restantes > 0 ? `_Mais ${restantes} ficaram para o próximo resumo._` : "",
  ].filter((l, i, a) => l !== "" || (i > 0 && a[i - 1] !== "")).join("\n").trim();
}

export type ResultadoRevisao =
  | { tipo: "nao_achei" }
  | { tipo: "sem_autoridade"; nivelExigido: "C" | "D" }
  | {
      tipo: "decididas"; acao: AcaoRevisao; itens: LinhaRevisao[]; jaDecididas: LinhaRevisao[]; naoAchados: string[];
      /** "ok todas" não decide briga: quantas ficaram de fora esperando a escolha. */
      contradicoesPuladas: number;
      /** A regra já estava desligada por outro caminho: nada a fazer. */
      jaDesligadas: number;
      falhas: string[];
    };

/** A resposta no grupo depois da decisão. Pura. */
export function textoDaDecisao(r: Extract<ResultadoRevisao, { tipo: "decididas" }>): string {
  const linhas: string[] = [];
  const n = r.itens.length;
  if (n) {
    linhas.push(
      r.acao === "desligar" ? `🧹 ${n === 1 ? "Desliguei 1 regra" : `Desliguei ${n} regras`}:`
      : r.acao === "religar" ? `↩️ ${n === 1 ? "Religuei 1 regra" : `Religuei ${n} regras`}, do jeito que estavam:`
      : `👍 ${n === 1 ? "Mantive 1 regra" : `Mantive ${n} regras`} — não pergunto de novo pelo mesmo motivo:`,
    );
    for (const l of r.itens.slice(0, 15)) linhas.push(`• *${l.cliente}*: _${l.texto}_ (${l.codigo})`);
    if (n > 15) linhas.push(`… e mais ${n - 15}.`);
    if (r.acao === "desligar") linhas.push(`Errou? *volta ${r.itens[0].codigo}* religa.`);
  }
  if (r.contradicoesPuladas) linhas.push(`${r.contradicoesPuladas === 1 ? "1 regra de briga ficou" : `${r.contradicoesPuladas} regras de briga ficaram`} de fora: nelas você escolhe qual sai, pelo código.`);
  if (r.jaDesligadas) linhas.push(`${r.jaDesligadas === 1 ? "1 já estava desligada" : `${r.jaDesligadas} já estavam desligadas`} por outro caminho.`);
  if (r.jaDecididas.length) linhas.push(`${r.jaDecididas.length === 1 ? "1 já tinha sido decidida" : `${r.jaDecididas.length} já tinham sido decididas`} antes.`);
  if (r.naoAchados.length) linhas.push(`Não achei: ${r.naoAchados.join(", ")}.`);
  if (r.falhas.length) linhas.push(`❌ Não consegui mexer em ${r.falhas.length}: ${r.falhas.slice(0, 3).join("; ")}. Essas ficaram como estavam — tenta de novo.`);
  return linhas.join("\n") || "Nada mudou.";
}

// ── Banco ────────────────────────────────────────────────────────────────────

type Evidencia = { texto?: string; cliente?: string; outras?: { texto: string }[]; criada?: string; venceuEm?: string };

function linhaDoBanco(r: Record<string, unknown>): LinhaRevisao {
  const ev = (r.evidencia ?? {}) as Evidencia;
  return {
    id: String(r.id), codigo: String(r.codigo), rule_id: String(r.rule_id), client_id: String(r.client_id),
    grupo: r.grupo as GrupoLimpeza, motivo: String(r.motivo), estado: String(r.estado), conflito: (r.conflito as string) ?? null,
    antes: (r.antes as AntesDaRegra) ?? null, cliente: ev.cliente ?? "cliente", texto: ev.texto ?? "",
  };
}

const COLS = "id, codigo, rule_id, client_id, grupo, motivo, estado, conflito, antes, evidencia";

async function lerRevisoes(filtro: { codigos?: string[]; msgId?: string }): Promise<LinhaRevisao[]> {
  let q = supabaseAdmin.from("cs_regras_revisao").select(COLS);
  if (filtro.msgId) q = q.eq("msg_id", filtro.msgId).eq("estado", "pendente");
  else q = q.in("codigo", filtro.codigos ?? []);
  const { data, error } = await q;
  if (error) throw new Error(`cs_regras_revisao: ${error.message}`);
  return (data ?? []).map((r) => linhaDoBanco(r as Record<string, unknown>));
}

/** Decide propostas de revisão pelos códigos (ou "ok todas" citando o resumo). */
export async function decidirRevisao(d: {
  acao: AcaoRevisao; codigos: string[]; todas: boolean; quotedMsgId?: string | null;
  quem: string | null; papel: Papel | null;
}): Promise<ResultadoRevisao> {
  let alvo: { decidir: LinhaRevisao[]; jaDecididas: LinhaRevisao[]; naoAchados: string[] };
  let contradicoesPuladas = 0;
  if (d.todas) {
    // "ok todas" só vale citando um resumo de revisão; "volta todas" não existe (religar é um por um).
    if (!d.quotedMsgId || d.acao === "religar") return { tipo: "nao_achei" };
    const doResumo = await lerRevisoes({ msgId: d.quotedMsgId });
    if (!doResumo.length) return { tipo: "nao_achei" };
    const decidir = d.acao === "desligar" ? doResumo.filter((l) => l.grupo !== "contradicao") : doResumo;
    contradicoesPuladas = doResumo.length - decidir.length;
    alvo = { decidir, jaDecididas: [], naoAchados: [] };
  } else {
    if (!d.codigos.length) return { tipo: "nao_achei" };
    alvo = planejarRevisao(d.acao, d.codigos, await lerRevisoes({ codigos: d.codigos }));
    // Nenhum código é de revisão: devolve para o fluxo de regras novas e demandas responder.
    if (!alvo.decidir.length && !alvo.jaDecididas.length) return { tipo: "nao_achei" };
  }

  const nivelExigido = d.acao === "manter" ? NIVEL_MANTER : NIVEL_DESLIGAR;
  if (!podeNoNivel(d.papel, nivelExigido)) return { tipo: "sem_autoridade", nivelExigido };

  const agora = new Date().toISOString();
  const feitos: LinhaRevisao[] = [];
  const falhas: string[] = [];
  let jaDesligadas = 0;

  if (d.acao === "manter") {
    if (alvo.decidir.length) {
      const { error } = await supabaseAdmin.from("cs_regras_revisao")
        .update({ estado: "mantida", decidida_por: d.quem, decidida_em: agora })
        .in("id", alvo.decidir.map((l) => l.id)).eq("estado", "pendente");
      if (error) throw new Error(`cs_regras_revisao: ${error.message}`);
      feitos.push(...alvo.decidir);
    }
  } else if (d.acao === "desligar") {
    const ids = alvo.decidir.map((l) => l.rule_id);
    const { data: regras, error } = ids.length
      ? await supabaseAdmin.from("cs_client_rules").select("id, ativo, estado, motivo_desativacao, desativada_em").in("id", ids)
      : { data: [], error: null };
    if (error) throw new Error(`cs_client_rules: ${error.message}`);
    const porId = new Map((regras ?? []).map((r) => [String(r.id), r as AntesDaRegra & { id: string }]));
    for (const l of alvo.decidir) {
      const r = porId.get(l.rule_id);
      if (!r || !r.ativo) {
        jaDesligadas++;
        await supabaseAdmin.from("cs_regras_revisao").update({ estado: "expirada", decidida_por: "regra já estava desligada", decidida_em: agora }).eq("id", l.id);
        continue;
      }
      const antes: AntesDaRegra = { ativo: r.ativo, estado: r.estado, motivo_desativacao: r.motivo_desativacao ?? null, desativada_em: r.desativada_em ?? null };
      // Guarda o "antes" PRIMEIRO: se a regra desligar e a fila não gravar, o "volta" não teria o que devolver.
      const { error: e1 } = await supabaseAdmin.from("cs_regras_revisao").update({ antes }).eq("id", l.id).eq("estado", "pendente");
      if (e1) { falhas.push(`${l.codigo} (${e1.message.slice(0, 60)})`); continue; }
      const { data: mudou, error: e2 } = await supabaseAdmin.from("cs_client_rules")
        .update({ ativo: false, motivo_desativacao: motivoDesativacao(l, d.quem), desativada_em: agora })
        .eq("id", l.rule_id).eq("ativo", true).select("id");
      if (e2) { falhas.push(`${l.codigo} (${e2.message.slice(0, 60)})`); continue; }
      if (!mudou?.length) { jaDesligadas++; continue; }
      const { error: e3 } = await supabaseAdmin.from("cs_regras_revisao")
        .update({ estado: "desativada", decidida_por: d.quem, decidida_em: agora }).eq("id", l.id);
      if (e3) {
        // Desligou e a fila não registrou: religa na hora para não ficar regra desligada sem caminho de volta.
        await supabaseAdmin.from("cs_client_rules").update({ ativo: true, motivo_desativacao: antes.motivo_desativacao, desativada_em: antes.desativada_em }).eq("id", l.rule_id);
        falhas.push(`${l.codigo} (${e3.message.slice(0, 60)})`);
        continue;
      }
      feitos.push(l);
    }
  } else {
    for (const l of alvo.decidir) {
      const a = l.antes;
      const { error: e1 } = await supabaseAdmin.from("cs_client_rules").update({
        ativo: a?.ativo ?? true, estado: a?.estado ?? "ativa",
        motivo_desativacao: a?.motivo_desativacao ?? null, desativada_em: a?.desativada_em ?? null,
      }).eq("id", l.rule_id).eq("ativo", false);
      if (e1) { falhas.push(`${l.codigo} (${e1.message.slice(0, 60)})`); continue; }
      const { error: e2 } = await supabaseAdmin.from("cs_regras_revisao")
        .update({ estado: "desfeita", desfeita_por: d.quem, desfeita_em: agora }).eq("id", l.id).eq("estado", "desativada");
      if (e2) { falhas.push(`${l.codigo} (${e2.message.slice(0, 60)})`); continue; }
      feitos.push(l);
    }
  }

  // O briefing visível é regenerado a partir das regras ativas: sem isto, a tela mostraria a regra velha.
  if (d.acao !== "manter" && feitos.length) {
    const { sincronizarBriefingAprendido } = await import("@/lib/cs/briefing-sync");
    for (const c of new Set(feitos.map((l) => l.client_id))) await sincronizarBriefingAprendido(c).catch(() => {});
  }
  return { tipo: "decididas", acao: d.acao, itens: feitos, jaDecididas: alvo.jaDecididas, naoAchados: alvo.naoAchados, contradicoesPuladas, jaDesligadas, falhas };
}

// ── Varredura ────────────────────────────────────────────────────────────────

async function codigosEmUso(): Promise<Set<string>> {
  const [a, b, c] = await Promise.all([
    supabaseAdmin.from("cs_client_rules").select("codigo").eq("estado", "proposta").not("codigo", "is", null),
    supabaseAdmin.from("cs_demandas").select("codigo").eq("status", "pendente"),
    supabaseAdmin.from("cs_regras_revisao").select("codigo").in("estado", ["pendente", "desativada"]),
  ]);
  for (const r of [a, b, c]) if (r.error) throw new Error(`códigos em uso: ${r.error.message}`);
  return new Set([...(a.data ?? []), ...(b.data ?? []), ...(c.data ?? [])].map((x) => String((x as { codigo: string }).codigo).toLowerCase()));
}

async function lerRegrasAtivas(): Promise<RegraParaRevisar[]> {
  const out: RegraParaRevisar[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await supabaseAdmin.from("cs_client_rules")
      .select("id, client_id, texto, created_at, expires_at, clients(name, nome_fantasia)")
      .eq("ativo", true).neq("estado", "descartada").order("created_at", { ascending: true }).range(de, de + 999);
    if (error) throw new Error(`cs_client_rules: ${error.message}`);
    for (const r of data ?? []) {
      const cl = r.clients as unknown as { name?: string; nome_fantasia?: string } | null;
      out.push({
        id: String(r.id), clientId: String(r.client_id), cliente: cl?.nome_fantasia || cl?.name || "?",
        texto: String(r.texto), createdAt: String(r.created_at), expiresAt: (r.expires_at as string) ?? null,
      });
    }
    if ((data ?? []).length < 1000) return out;
  }
}

/** A ficha fixa de cada cliente (lib/cs/guia-legendas.ts), em frases, para a busca de briga. */
export function instrucoesFixas(regras: RegraParaRevisar[]): InstrucaoFixa[] {
  const clientes = new Map(regras.map((r) => [r.clientId, r.cliente]));
  return [...clientes].flatMap(([id, nome]) => {
    const f = fichaDoCliente(nome);
    return f ? frasesDaFicha(id, nome, f, "lib/cs/guia-legendas.ts") : [];
  });
}

function confirmadorIa(hoje: Date): ConfirmadorIa {
  return async (casos) => {
    const { system, user } = promptConfirmacao(casos, hoje);
    const r = await chatJson<{ itens: { i: number; confirma: boolean; motivo: string }[] }>({
      origem: "cs:revisao-regras", model: MODELO_RAPIDO, schemaName: "revisao_regras", schema: SCHEMA_CONFIRMACAO,
      maxTokens: 2500, temperature: 0, system, user,
    });
    return r.ok && r.data ? { ok: true, itens: r.data.itens ?? [] } : { ok: false, erro: r.ok ? "resposta vazia" : (r.error ?? "erro sem mensagem") };
  };
}

const paraItem = (a: Achado, codigo: string): ItemRevisao => ({
  codigo, clientId: a.clientId, cliente: a.cliente, grupo: a.grupo, texto: a.texto, motivo: a.motivo, criada: a.createdAt,
  conflito: a.conflito ?? null, sugerida: a.sugerida ?? null, outras: (a.outras ?? []).map((o) => ({ texto: o.texto })),
});

export interface ResultadoVarredura {
  ok: boolean;
  modo: "simulação" | "aplicado";
  hoje: string;
  relatorio: Relatorio;
  /** Repetidas (mesmo cliente, ≥ 60% das palavras): fora das três listas, só contadas. */
  repetidas: { total: number; exemplos: { cliente: string; velha: string; nova: string }[] };
  ia: { usada: boolean; casos: number; confirmadas: number; recusadas: number; naoConferidas: number; erros: string[] };
  /** Achados que já tinham revisão aberta, ou que alguém já mandou manter: não entram de novo. */
  jaNaFila: number;
  jaMantidas: number;
  novas: number;
  expiradas: number;
  achados: { grupo: GrupoLimpeza; cliente: string; texto: string; motivo: string; certeza: string; conflito?: string; sugerida?: boolean }[];
  recusadasPelaIa: { grupo: GrupoLimpeza; cliente: string; texto: string; motivo: string }[];
  resumo: { texto: string | null; listadas: number; enviado: boolean; erro?: string };
  avisos: string[];
}

/**
 * Varre as regras ativas. dry = só relatório e prévia do resumo, sem gravar nada. Aplicado = grava as
 * propostas na fila (nada é desligado) e, com `enviar`, manda o resumo ao grupo interno.
 */
export async function varrerRegras(opts: { dry: boolean; ia: boolean; enviar?: boolean; agora?: Date }): Promise<ResultadoVarredura> {
  const hoje = opts.agora ?? new Date();
  const avisos: string[] = [];
  const regras = await lerRegrasAtivas();

  // Revisões abertas e "mantidas": na simulação, a tabela pode ainda não existir (migração não aplicada) —
  // isso vira aviso, não silêncio. Aplicando, derruba: sem saber o que já foi perguntado, duplicaria.
  const { data: abertas, error: eAbertas } = await supabaseAdmin.from("cs_regras_revisao")
    .select("rule_id, estado, grupo, conflito").in("estado", ["pendente", "mantida"]);
  if (eAbertas) {
    if (!opts.dry) throw new Error(`cs_regras_revisao: ${eAbertas.message}`);
    avisos.push(`não li a fila de revisão (${eAbertas.message}) — a simulação conta tudo como novo`);
  }
  const pendentes = new Set((abertas ?? []).filter((a) => a.estado === "pendente").map((a) => String(a.rule_id)));
  const mantidas = new Set((abertas ?? []).filter((a) => a.estado === "mantida").map((a) => `${a.rule_id}|${a.grupo}|${a.conflito ?? ""}`));

  const achados = analisarRegras(regras, hoje, instrucoesFixas(regras));
  const usarIa = opts.ia && isOpenAIConfigured();
  if (opts.ia && !usarIa) avisos.push("IA não configurada: as dúvidas ficaram fora da lista, sem conferir");
  const conf = await confirmarDuvidas(achados, usarIa ? confirmadorIa(hoje) : null);
  if (conf.erros.length) avisos.push(`a IA falhou em ${conf.erros.length} lote(s): ${conf.erros[0].slice(0, 120)}`);

  const relatorio = montarRelatorio(conf.finais, regras);
  const jaNaFila = conf.finais.filter((a) => pendentes.has(a.ruleId)).length;
  const jaMantidas = conf.finais.filter((a) => mantidas.has(`${a.ruleId}|${a.grupo}|${a.conflito ?? ""}`)).length;
  const novos = conf.finais.filter((a) => !pendentes.has(a.ruleId) && !mantidas.has(`${a.ruleId}|${a.grupo}|${a.conflito ?? ""}`));
  const duvidas = achados.filter((a) => a.certeza === "duvida");

  const base: Omit<ResultadoVarredura, "modo" | "novas" | "expiradas" | "resumo"> = {
    ok: true, hoje: hoje.toISOString().slice(0, 10), relatorio, repetidas: contarRepetidas(regras),
    ia: {
      usada: usarIa, casos: duvidas.length, confirmadas: conf.finais.length - achados.filter((a) => a.certeza === "alta").length,
      recusadas: conf.recusadasPelaIa.length, naoConferidas: conf.naoConferidas.length, erros: conf.erros,
    },
    jaNaFila, jaMantidas,
    achados: conf.finais.map((a) => ({ grupo: a.grupo, cliente: a.cliente, texto: a.texto, motivo: a.motivo, certeza: a.certeza === "alta" ? "código" : "IA confirmou", conflito: a.conflito, sugerida: a.sugerida })),
    recusadasPelaIa: conf.recusadasPelaIa.map((a) => ({ grupo: a.grupo, cliente: a.cliente, texto: a.texto, motivo: a.motivo })),
    avisos,
  };

  if (opts.dry) {
    // Prévia com códigos de mentira ("····"): mostra a cara da mensagem sem reservar código nenhum.
    const { lista, restantes } = escolherParaResumo(novos.map((a) => paraItem(a, "····")));
    return { ...base, modo: "simulação", novas: novos.length, expiradas: 0, resumo: { texto: lista.length ? textoResumoRevisao(lista, restantes) : null, listadas: lista.length, enviado: false } };
  }

  const expiradas = await expirarRevisoes(hoje);
  const emUso = await codigosEmUso();
  const lote = `revisao-${hoje.toISOString().slice(0, 10)}-${randomBytes(2).toString("hex")}`;
  const linhas = novos.map((a) => ({
    rule_id: a.ruleId, client_id: a.clientId, grupo: a.grupo, motivo: a.motivo,
    certeza: a.certeza === "alta" ? "alta" : "ia", conflito: a.conflito ?? null, lado: a.lado ?? null, sugerida: a.sugerida ?? null,
    evidencia: { texto: a.texto, cliente: a.cliente, criada: a.createdAt, venceuEm: a.venceuEm ?? null, outras: (a.outras ?? []).map((o) => ({ texto: o.texto })) },
    codigo: novoCodigo(emUso), lote, estado: "pendente",
  }));
  for (let i = 0; i < linhas.length; i += 200) {
    const { error } = await supabaseAdmin.from("cs_regras_revisao").insert(linhas.slice(i, i + 200));
    if (error) throw new Error(`cs_regras_revisao: ${error.message}`);
  }
  const resumo = opts.enviar ? await enviarResumoRevisao({ dry: false }) : { texto: null, listadas: 0, enviado: false };
  return { ...base, modo: "aplicado", novas: linhas.length, expiradas, resumo };
}

/** Proposta sem resposta vence: a REGRA fica como estava (nunca desliga por omissão). */
export async function expirarRevisoes(agora: Date = new Date()): Promise<number> {
  const limite = new Date(agora.getTime() - DIAS_VALIDADE_REVISAO * 86400000).toISOString();
  const { data, error } = await supabaseAdmin.from("cs_regras_revisao")
    .update({ estado: "expirada", decidida_por: `sem resposta em ${DIAS_VALIDADE_REVISAO} dias`, decidida_em: agora.toISOString() })
    .eq("estado", "pendente").lt("created_at", limite).select("id");
  if (error) throw new Error(`cs_regras_revisao: ${error.message}`);
  return data?.length ?? 0;
}

/** Manda UM resumo com as propostas ainda não anunciadas e liga cada uma à mensagem ("ok todas"). */
export async function enviarResumoRevisao(opts: { dry: boolean }): Promise<{ texto: string | null; listadas: number; enviado: boolean; erro?: string }> {
  const { data, error } = await supabaseAdmin.from("cs_regras_revisao")
    .select("id, codigo, client_id, grupo, motivo, conflito, sugerida, evidencia")
    .eq("estado", "pendente").is("msg_id", null).order("created_at", { ascending: true });
  if (error) throw new Error(`cs_regras_revisao: ${error.message}`);
  const itens: (ItemRevisao & { id: string })[] = (data ?? []).map((r) => {
    const ev = (r.evidencia ?? {}) as Evidencia;
    return {
      id: String(r.id), codigo: String(r.codigo), clientId: String(r.client_id), cliente: ev.cliente ?? "cliente",
      grupo: r.grupo as GrupoLimpeza, texto: ev.texto ?? "", motivo: String(r.motivo), criada: ev.criada ?? "",
      conflito: (r.conflito as string) ?? null, sugerida: (r.sugerida as boolean) ?? null, outras: ev.outras ?? [],
    };
  });
  if (!itens.length) return { texto: null, listadas: 0, enviado: false };
  const { lista, restantes } = escolherParaResumo(itens);
  // Com o boletim ligado o resumo vai para o PDF (lib/avisos-time/porta.ts). Leitura que falha = texto, como a porta.
  const { data: modo } = await supabaseAdmin.from("agency_settings").select("value").eq("key", "avisos_time_modo").maybeSingle();
  const noBoletim = String((modo as { value?: unknown } | null)?.value ?? "").trim() === "boletim";
  const texto = textoResumoRevisao(lista, restantes, noBoletim);
  if (opts.dry) return { texto, listadas: lista.length, enviado: false };

  const destino = process.env.CS_INTERNAL_GROUP_JID || null; // SEMPRE o grupo interno, nunca o do cliente
  if (!destino) return { texto, listadas: 0, enviado: false, erro: "CS_INTERNAL_GROUP_JID não configurado" };
  const r = await csSendGroupText(destino, texto, undefined, { origem: "regras-revisao", destino: "interno", prioridade: "decisao" });
  if (!r.ok) return { texto, listadas: 0, enviado: false, erro: r.error ?? "envio falhou" };
  // Sem o id da mensagem, "ok todas" não acha a lista — mas os códigos continuam valendo. Na fila do boletim
  // não há id: marca assim mesmo como anunciada, senão o próximo resumo repetiria as mesmas regras.
  const marca = r.id ?? (r.enfileirado ? `boletim:${new Date().toISOString()}` : null);
  if (marca) {
    const { error: e2 } = await supabaseAdmin.from("cs_regras_revisao").update({ msg_id: marca }).in("id", lista.map((l) => l.id));
    if (e2) return { texto, listadas: lista.length, enviado: true, erro: `enviado, mas não marquei como anunciadas: ${e2.message}` };
  }
  return { texto, listadas: lista.length, enviado: true };
}
