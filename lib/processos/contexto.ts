// lib/processos/contexto.ts — os PROCESSOS DA CASA em texto, para o Loninho e os agentes usarem.
//
// Pedido do Roberto (18/12/2026): as gavetas servem "também para dar contexto para o Lone OS e para o
// Loninho, para a gente aprimorar". Aqui sai, por setor, o texto dos processos PUBLICADOS (a mesma
// montagem do PDF — ./documento.ts) e dos PDFs anexados que têm texto, resumido e com LIMITE de tamanho:
// prompt não é depósito, e um manual de 40 páginas não pode empurrar a pergunta para fora da janela.
//
// ── ONDE ESTÁ LIGADO E COMO LIGAR ────────────────────────────────────────────────────────────────────
// Ponto ligado: o treinamento do Loninho na conversa com o time (lib/cs/treinamento.ts →
// treinamentoBase(), que entra no system prompt de lib/cs/conversa.ts). Interruptor DESLIGADO por padrão,
// no mesmo padrão dos interruptores do Cérebro (lib/cerebro/no-prompt.ts):
//
//   agency_settings.key = 'processos_loninho'   value = 'on'   → o Loninho lê os processos publicados
//   qualquer outro valor, ou a linha não existir                 → como era (só o texto fixo de PROCESSOS)
//
//   Ligar:    INSERT INTO agency_settings (key, value) VALUES ('processos_loninho', 'on')
//             ON CONFLICT (key) DO UPDATE SET value = 'on';
//   Desligar: UPDATE agency_settings SET value = 'off' WHERE key = 'processos_loninho';
//   (vale em até 1 minuto, sem deploy; está listado na Central de Agentes › Conversa com o time)
//
// A gaveta Administrativo/Financeiro NUNCA entra no Loninho do grupo (o grupo tem gente de todo setor e
// a gaveta é só da gestão). Outro agente pode chamar contextoDosProcessos(['adm']) quando quem pergunta
// for gestão — a regra de quem vê está em ./permissoes.ts.
//
// Falha ao ler não derruba o agente: devolve null e o agente segue com o contexto de sempre.

import { documentoEmTexto, type DocProcesso } from "./documento";
import { AREAS_PROCESSO, rotuloDaArea, type AreaProcesso } from "./gavetas";

/** Limite padrão do bloco (caracteres). ~1,5 mil tokens: cabe ao lado do resto do prompt do Loninho. */
export const LIMITE_PADRAO = 6000;
/** Quanto de cada PDF anexado entra, no máximo (o começo do manual costuma ser o índice e o essencial). */
export const MAX_POR_ANEXO = 1500;

export interface AnexoComTexto { area: string; titulo: string; texto: string }

const CABECALHO = "# Processos da Lone (versão publicada — é assim que a casa trabalha)";
const AVISO = "(Se o que o time perguntar estiver aqui, responda pelo processo e cite o código. Se não estiver, não invente: diga que o processo não está escrito.)";

function compacto(d: DocProcesso): string {
  const passos = d.passos.map((s) => `${s.n}. ${s.titulo}`).join("; ");
  return `## ${d.codigo} — ${d.titulo} (${d.setor})${d.prazo ? `\nPrazo: ${d.prazo.slice(0, 120)}` : ""}${passos ? `\nPassos: ${passos}` : ""}`;
}

function enxugarAnexo(t: string, max: number): string {
  const limpo = t.replace(/\s+\n/g, "\n").replace(/[ \t]{2,}/g, " ").trim();
  return limpo.length > max ? `${limpo.slice(0, Math.max(0, max - 1)).trimEnd()}…` : limpo;
}

/**
 * Monta o bloco com limite (puro — é o que o teste cobre). Ordem: processos (completos enquanto cabem,
 * depois na forma compacta), e só então os PDFs anexados. O que não coube é DITO no fim (o agente
 * sabe que existe e não afirma que "não há processo"). Nunca passa de `limite`.
 */
export function montarContexto(docs: DocProcesso[], anexos: AnexoComTexto[], limite = LIMITE_PADRAO): string {
  const comTexto = anexos.filter((a) => a.texto.trim());
  if (!docs.length && !comTexto.length) return "";
  const partes: string[] = [CABECALHO];
  let usado = CABECALHO.length;
  const reservaFim = 220; // espaço para o aviso e a lista do que ficou de fora
  const fora: string[] = [];

  const cabe = (t: string) => usado + 2 + t.length <= limite - reservaFim;
  const poe = (t: string) => { partes.push(t); usado += 2 + t.length; };

  for (const d of docs) {
    const completo = documentoEmTexto(d);
    if (cabe(completo)) { poe(completo); continue; }
    const curto = compacto(d);
    if (cabe(curto)) { poe(curto); continue; }
    fora.push(d.codigo);
  }

  for (const a of comTexto) {
    const cab = `## PDF anexado (${rotuloDaArea(a.area)}): ${a.titulo}\n`;
    const sobra = limite - reservaFim - usado - 2 - cab.length;
    if (sobra < 200) { fora.push(`PDF "${a.titulo}"`); continue; }
    poe(cab + enxugarAnexo(a.texto, Math.min(MAX_POR_ANEXO, sobra)));
  }

  if (fora.length) partes.push(`(Não couberam aqui: ${fora.join(", ").slice(0, 150)}. Estão em Processos, no painel.)`);
  partes.push(AVISO);
  const texto = partes.join("\n\n");
  // Rede de segurança: o limite é contrato, nunca promessa.
  return texto.length > limite ? `${texto.slice(0, limite - 1)}…` : texto;
}

/**
 * O contexto de um ou mais setores, lido do banco. null quando não há nada publicado ou a leitura
 * falhou (o erro vai para o log; o agente segue sem o bloco).
 */
export async function contextoDosProcessos(
  setores: AreaProcesso | AreaProcesso[],
  opcoes: { limite?: number } = {},
): Promise<string | null> {
  const areas = (Array.isArray(setores) ? setores : [setores]).filter((a) => AREAS_PROCESSO.includes(a));
  if (!areas.length) return null;
  try {
    const { carregarPublicados } = await import("./carregar");
    const { temTabelaAnexos, listarAnexos } = await import("./anexos");
    const publicados = await carregarPublicados(areas);
    let anexos: AnexoComTexto[] = [];
    if (await temTabelaAnexos()) {
      const lista = (await listarAnexos(areas)).filter((a) => a.has_text);
      if (lista.length) {
        const { supabaseAdmin } = await import("@/lib/supabase/server");
        const { data, error } = await supabaseAdmin.from("process_attachments")
          .select("id, extracted_text").in("id", lista.map((a) => a.id));
        if (error) throw new Error(`process_attachments: ${error.message}`);
        const txt = new Map((data ?? []).map((r) => [r.id as string, (r.extracted_text as string) ?? ""]));
        anexos = lista.map((a) => ({ area: a.area, titulo: a.title, texto: txt.get(a.id) ?? "" }));
      }
    }
    const ordem = (a: string) => areas.indexOf(a as AreaProcesso);
    const docs = publicados.sort((x, y) => ordem(x.area) - ordem(y.area)).map((p) => p.doc);
    const bloco = montarContexto(docs, anexos, opcoes.limite ?? LIMITE_PADRAO);
    return bloco || null;
  } catch (e) {
    console.error("[processos] contexto dos processos fora do prompt:", e instanceof Error ? e.message : e);
    return null;
  }
}

// ── Interruptor do Loninho ──────────────────────────────────────────────────────────────────────────
export const INTERRUPTOR_PROCESSOS_LONINHO = "processos_loninho";

/** Gavetas que o Loninho do grupo do time lê: todas, menos as que são só da gestão. */
export const GAVETAS_DO_LONINHO: AreaProcesso[] = AREAS_PROCESSO.filter((a) => a !== "adm");

const CACHE_MS = 60_000;
let cache: { ligado: boolean; ate: number } | null = null;
let cacheBloco: { texto: string | null; ate: number } | null = null;

async function ligado(): Promise<boolean> {
  if (cache && cache.ate > Date.now()) return cache.ligado;
  const { supabaseAdmin } = await import("@/lib/supabase/server");
  const { data, error } = await supabaseAdmin.from("agency_settings").select("value")
    .eq("key", INTERRUPTOR_PROCESSOS_LONINHO).maybeSingle();
  if (error) { console.error(`[processos] não li ${INTERRUPTOR_PROCESSOS_LONINHO}:`, error.message); return false; }
  const v = String(data?.value ?? "").trim().toLowerCase() === "on";
  cache = { ligado: v, ate: Date.now() + CACHE_MS };
  return v;
}

/** O bloco de processos para o prompt do Loninho, ou null (desligado, nada publicado ou falha). */
export async function processosNoPromptDoLoninho(limite = LIMITE_PADRAO): Promise<string | null> {
  try {
    if (!(await ligado())) return null;
    if (cacheBloco && cacheBloco.ate > Date.now()) return cacheBloco.texto;
    const texto = await contextoDosProcessos(GAVETAS_DO_LONINHO, { limite });
    cacheBloco = { texto, ate: Date.now() + CACHE_MS };
    return texto;
  } catch (e) {
    console.error("[processos] bloco do Loninho:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Só para teste. */
export function limparCacheDosProcessos(): void { cache = null; cacheBloco = null; }
