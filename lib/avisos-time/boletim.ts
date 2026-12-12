// lib/avisos-time/boletim.ts — monta o texto do boletim do time (vira PDF em lib/reports/avisoPdf.ts).
//
// Ordem fixa: primeiro o que pede DECISÃO (com o código para responder no grupo), depois os avisos.
// Nada de conteúdo é descartado. Saem só três coisas que no PDF não fazem sentido:
//   · a primeira linha do aviso quando ela é o próprio título (vinha repetida logo abaixo dele);
//   · a linha "👉 Responde aqui / nesta mensagem…" de quem tem código — no PDF não há "aqui";
//   · o "@5522…" da menção, que no PDF não notifica ninguém: vira o nome da pessoa, e a menção de
//     verdade vai na legenda do documento.
// Complemento do mesmo pedido (mesmo código) entra junto do pedido, como atualização.

import { cabecalhoDe } from "./porta";

export interface ItemFila {
  id: string;
  created_at: string;
  prioridade: "decisao" | "info";
  titulo: string;
  texto: string;
  codigo: string | null;
  mencionados: string[] | null;
}

export interface Boletim {
  titulo: string;
  texto: string;
  resumo: string;
  /** JIDs para o campo `mentioned` do envio. */
  mencionados: string[];
  decisoes: number;
  avisos: number;
}

/** Número do WhatsApp (só dígitos, com DDI) → primeiro nome da pessoa da equipe. */
export type NomesDaEquipe = Map<string, string>;

const hora = (iso: string) =>
  new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

const MENCAO = /@(\d{10,15})\b/g;

/** "@5522981701631" → "*Thiago*" (ou "*equipe*" quando o número não é de ninguém do cadastro). */
export function trocarMencoes(texto: string, nomes: NomesDaEquipe): string {
  return texto.replace(MENCAO, (_m, num: string) => `*${nomes.get(num) ?? "equipe"}*`);
}

function numerosMencionados(texto: string): string[] {
  return [...texto.matchAll(MENCAO)].map((m) => m[1]);
}

/**
 * O aviso nasceu para o grupo e diz "👉 Responde aqui: ok" ou "Responde nesta mensagem: ok". No PDF
 * não há "aqui" para responder: a linha sai e o código, logo acima, diz como responder.
 */
export function semLinhaDeAcao(texto: string): string {
  const ehAcao = (l: string) => {
    const limpa = l.replace(/[*_~]/g, "").trim();
    return /^👉/u.test(limpa) || /^respond[ea]\s+(aqui|nesta mensagem)\b/i.test(limpa);
  };
  return texto.split("\n").filter((l) => !ehAcao(l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Tira a primeira linha quando ela é um cabeçalho igual ao título do item (que já vai em destaque acima).
 *  Linha comum nunca sai, mesmo parecida com o título. */
export function semTituloRepetido(texto: string, titulo: string): string {
  if (cabecalhoDe(texto) !== titulo) return texto;
  const linhas = texto.split("\n");
  const i = linhas.findIndex((l) => /[\p{L}\p{N}]/u.test(l));
  return linhas.filter((_, j) => j !== i).join("\n").replace(/^\n+/, "").trim();
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** "Boletim das 11h". A hora vem de quem chama (o cron), em BRT. */
export function tituloDoBoletim(agora: Date): string {
  const h = Number(agora.toLocaleTimeString("en-GB", { hour: "2-digit", hour12: false, timeZone: "America/Sao_Paulo" }));
  return `Boletim das ${h}h`;
}

/** Junta, por código, o pedido e os complementos que vieram depois (na ordem em que chegaram). */
function juntarPorCodigo(decisoes: ItemFila[]): { base: ItemFila; extras: ItemFila[] }[] {
  const grupos: { base: ItemFila; extras: ItemFila[] }[] = [];
  const porCodigo = new Map<string, { base: ItemFila; extras: ItemFila[] }>();
  for (const d of decisoes) {
    const g = d.codigo ? porCodigo.get(d.codigo) : undefined;
    if (g) { g.extras.push(d); continue; }
    const novo = { base: d, extras: [] as ItemFila[] };
    grupos.push(novo);
    if (d.codigo) porCodigo.set(d.codigo, novo);
  }
  return grupos;
}

export function montarBoletim(itens: ItemFila[], agora: Date, nomes: NomesDaEquipe = new Map()): Boletim {
  const ordem = [...itens].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const decisoes = juntarPorCodigo(ordem.filter((i) => i.prioridade === "decisao"));
  const avisos = ordem.filter((i) => i.prioridade === "info");
  const corpo = (i: ItemFila, comCodigo: boolean) => {
    const t = semTituloRepetido(i.texto, i.titulo);
    return trocarMencoes(comCodigo ? semLinhaDeAcao(t) : t, nomes);
  };
  const partes: string[] = [];

  if (decisoes.length) {
    partes.push(`*✅ PRECISA DE DECISÃO (${decisoes.length})*`);
    partes.push("_Responda aqui no grupo com *ok* ou *não* e o código. Ex.: ok a1b2_");
    for (const { base: d, extras } of decisoes) {
      partes.push("———");
      partes.push(`*${trocarMencoes(d.titulo, nomes)}*`);
      partes.push(d.codigo ? `_${hora(d.created_at)} · Responder: *ok ${d.codigo}* · *não ${d.codigo}*_` : `_${hora(d.created_at)}_`);
      partes.push(corpo(d, !!d.codigo));
      for (const e of extras) {
        partes.push(`_🔁 Atualizado às ${hora(e.created_at)}:_`);
        partes.push(corpo(e, true));
      }
    }
  }

  if (avisos.length) {
    if (partes.length) partes.push("———");
    partes.push(`*📋 AVISOS (${avisos.length})*`);
    for (const a of avisos) {
      partes.push("———");
      partes.push(`*${trocarMencoes(a.titulo, nomes)}*`);
      partes.push(`_${hora(a.created_at)}_`);
      partes.push(corpo(a, false));
    }
  }

  const resumoPartes = [
    decisoes.length ? plural(decisoes.length, "decisão", "decisões") : "",
    avisos.length ? plural(avisos.length, "aviso", "avisos") : "",
  ].filter(Boolean);
  // Quem foi marcado em algum aviso continua sendo notificado: pela lista `mentioned` do documento.
  const mencionados = [...new Set([
    ...ordem.flatMap((i) => i.mencionados ?? []),
    ...ordem.flatMap((i) => numerosMencionados(`${i.titulo}\n${i.texto}`)).map((n) => `${n}@s.whatsapp.net`),
  ])];

  return {
    titulo: tituloDoBoletim(agora),
    texto: partes.join("\n"),
    resumo: resumoPartes.join(" e ") + (decisoes.length ? " — responda com ok + código" : ""),
    mencionados,
    decisoes: decisoes.length,
    avisos: avisos.length,
  };
}

/** Número dentro do PDF não notifica: quem foi marcado aparece na legenda, com o @ de verdade. */
export function legendaComMencoes(resumo: string, mencionados: string[]): string {
  const marcas = mencionados.map((j) => `@${j.split("@")[0]}`).join(" ");
  return marcas ? `${resumo}\n${marcas}` : resumo;
}
