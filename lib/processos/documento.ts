// lib/processos/documento.ts — o processo PUBLICADO montado como documento: o que vai no PDF e o
// que vai para os agentes (./contexto.ts). Uma montagem só, para o PDF e o Loninho dizerem o mesmo.
//
// Puro (sem banco): recebe as linhas de `processes`, `process_versions` e `process_steps` e devolve
// a estrutura do documento — capa, objetivo, quem faz, prazo, passo a passo com checklist, "como
// saber que ficou pronto" e erros comuns. Campo vazio some do documento (nada de "—" ou "a definir":
// o PDF não pode parecer mais completo do que o processo é).
//
// SÓ VERSÃO PUBLICADA. Quem chama passa a versão ativa (processes.active_version_id). Rascunho não
// vira PDF: o PDF é "é assim que a Lone trabalha", e rascunho ainda não é.

import { rotuloDaArea } from "./gavetas";

/** As linhas do banco, só com o que o documento usa. */
export interface LinhaProcesso {
  code: string; title: string; area: string; doc_type?: string | null; summary?: string | null;
}
export interface LinhaVersao {
  version: string; status?: string | null;
  objective?: string | null; problem?: string | null; scope?: string | null;
  trigger_event?: string | null; frequency?: string | null;
  inputs?: string | null; outputs?: string | null;
  completion_criteria?: string | null; quality_criteria?: string | null; sla?: string | null;
  risks?: unknown; exceptions?: unknown;
  approved_at?: string | null; created_at?: string | null; updated_at?: string | null;
}
export interface LinhaPasso {
  seq: number; title: string; instruction?: string | null; role?: string | null;
  system_ref?: string | null; evidence_type?: string | null; sla_minutes?: number | null;
  optional?: boolean | null;
}

export interface PassoDoc {
  n: number;
  titulo: string;
  instrucao: string | null;
  quem: string | null;
  onde: string | null;
  prazo: string | null;
  /** Itens de conferência do passo (o "ticar" de quem executa). Nunca vazio: no mínimo, "Passo concluído". */
  checklist: string[];
  opcional: boolean;
}

export interface DocProcesso {
  codigo: string;
  titulo: string;
  area: string;
  setor: string;
  tipo: string | null;
  resumo: string | null;
  versao: string;
  /** Data da publicação (dd/mm/aaaa, fuso de São Paulo). */
  data: string | null;
  objetivo: string | null;
  problema: string | null;
  quando: string | null;
  frequencia: string | null;
  /** Papéis que aparecem nos passos, sem repetição, na ordem em que entram. */
  quemFaz: string[];
  prazo: string | null;
  entradas: string | null;
  saidas: string | null;
  passos: PassoDoc[];
  pronto: string | null;
  qualidade: string | null;
  errosComuns: { erro: string; comoEvitar: string | null }[];
}

const ROTULO_TIPO: Record<string, string> = {
  sop: "Passo a passo", checklist: "Checklist", processo: "Processo",
  playbook: "Playbook", politica: "Política", template: "Modelo",
};

/** Rótulo do papel de processo (vocabulário de lib/processos/redator.ts → PAPEIS). */
const ROTULO_PAPEL: Record<string, string> = {
  admin: "Gestão", gestor: "Gestão", manager: "Gestão", trafego: "Tráfego", traffic: "Tráfego",
  social: "Social media", designer: "Designer", editor: "Editor de vídeo", comercial: "Comercial",
  cliente: "Cliente",
};

const limpo = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t : null;
};

export function rotuloPapel(p: string | null | undefined): string | null {
  const t = limpo(p);
  if (!t) return null;
  return ROTULO_PAPEL[t.toLowerCase()] ?? t.charAt(0).toUpperCase() + t.slice(1);
}

export function dataBR(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

function prazoDoPasso(min: number | null | undefined): string | null {
  if (min == null || !Number.isFinite(min) || min <= 0) return null;
  if (min < 60) return `${min} min`;
  if (min < 60 * 24) {
    const h = Math.round((min / 60) * 10) / 10;
    return `${String(h).replace(".", ",")} h`;
  }
  const d = Math.round((min / (60 * 24)) * 10) / 10;
  return `${String(d).replace(".", ",")} ${d === 1 ? "dia" : "dias"}`;
}

/** Lista JSON do banco → só os objetos (o jsonb pode vir nulo, vazio ou com lixo de versão antiga). */
function objetos(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : [];
}

export function montarDocumento(p: LinhaProcesso, v: LinhaVersao, passos: LinhaPasso[]): DocProcesso {
  const ordenados = [...passos].sort((a, b) => a.seq - b.seq);

  const quemFaz: string[] = [];
  for (const s of ordenados) {
    const r = rotuloPapel(s.role);
    if (r && !quemFaz.includes(r)) quemFaz.push(r);
  }

  const passosDoc: PassoDoc[] = ordenados.map((s, i) => {
    const titulo = limpo(s.title) ?? `Passo ${i + 1}`;
    const prova = limpo(s.evidence_type);
    // O título já está escrito logo acima; o checklist é o que se TICA: feito, e a prova deixada.
    const checklist = ["Passo concluído"];
    if (prova) checklist.push(`Prova registrada: ${prova}`);
    return {
      n: i + 1,
      titulo,
      instrucao: limpo(s.instruction),
      quem: rotuloPapel(s.role),
      onde: limpo(s.system_ref),
      prazo: prazoDoPasso(s.sla_minutes),
      checklist,
      opcional: !!s.optional,
    };
  });

  // "Erros comuns": os riscos (o que costuma dar errado → como se evita) e as exceções (quando foge
  // do normal → o que fazer). São os dois campos em que o processo já diz onde a coisa quebra.
  const errosComuns: DocProcesso["errosComuns"] = [];
  for (const r of objetos(v.risks)) {
    const erro = limpo(r.risco);
    if (erro) errosComuns.push({ erro, comoEvitar: limpo(r.controle) });
  }
  for (const e of objetos(v.exceptions)) {
    const erro = limpo(e.situacao);
    if (!erro) continue;
    const trat = limpo(e.tratamento);
    const escalar = limpo(e.escalonarPara) ?? limpo(e.escalonar_para);
    errosComuns.push({ erro, comoEvitar: [trat, escalar ? `Escalar para: ${escalar}` : null].filter(Boolean).join(" ") || null });
  }

  return {
    codigo: p.code,
    titulo: p.title,
    area: p.area,
    setor: rotuloDaArea(p.area),
    tipo: p.doc_type ? ROTULO_TIPO[p.doc_type] ?? p.doc_type : null,
    resumo: limpo(p.summary),
    versao: limpo(v.version) ?? "1.0",
    data: dataBR(v.approved_at ?? v.updated_at ?? v.created_at ?? null),
    objetivo: limpo(v.objective),
    problema: limpo(v.problem),
    quando: limpo(v.trigger_event),
    frequencia: limpo(v.frequency),
    quemFaz,
    prazo: limpo(v.sla),
    entradas: limpo(v.inputs),
    saidas: limpo(v.outputs),
    passos: passosDoc,
    pronto: limpo(v.completion_criteria),
    qualidade: limpo(v.quality_criteria),
    errosComuns,
  };
}

/**
 * O documento em texto corrido, enxuto — para o Loninho e os agentes (./contexto.ts). Mesma
 * informação do PDF, sem capa nem enfeite. `maxPassoChars` corta a instrução de cada passo.
 */
export function documentoEmTexto(d: DocProcesso, maxPassoChars = 220): string {
  const corta = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
  const linhas: string[] = [`## ${d.codigo} — ${d.titulo} (${d.setor}, v${d.versao})`];
  if (d.objetivo) linhas.push(`Objetivo: ${corta(d.objetivo, 300)}`);
  if (d.quemFaz.length) linhas.push(`Quem faz: ${d.quemFaz.join(", ")}`);
  if (d.prazo) linhas.push(`Prazo: ${corta(d.prazo, 200)}`);
  if (d.passos.length) {
    linhas.push("Passos:");
    for (const s of d.passos) {
      const extra = [s.quem, s.prazo].filter(Boolean).join(", ");
      linhas.push(`${s.n}. ${s.titulo}${extra ? ` [${extra}]` : ""}${s.instrucao ? ` — ${corta(s.instrucao, maxPassoChars)}` : ""}`);
    }
  }
  if (d.pronto) linhas.push(`Pronto quando: ${corta(d.pronto, 250)}`);
  if (d.errosComuns.length) {
    linhas.push(`Erros comuns: ${d.errosComuns.slice(0, 4).map((e) => corta(e.erro, 120)).join(" · ")}`);
  }
  return linhas.join("\n");
}
