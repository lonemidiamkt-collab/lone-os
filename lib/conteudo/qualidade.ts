// lib/conteudo/qualidade.ts — os 4 números da entrega, por cliente, social e designer (23/12/2026). Puro.
//
// Quatro e não trinta: % aprovada de primeira, ajustes por peça, horas do pedido à primeira arte e % no ar no
// dia combinado. Serve para achar onde o processo falha — "faltou no pedido" pesa tanto quanto erro de arte —,
// não para punir ninguém (por isso a causa aparece ao lado).

import { rotuloCategoria, type CausaAjuste } from "@/lib/conteudo/ajustes";

export interface LinhaRegistro {
  card_id: string;
  client_id: string | null;
  client_name: string | null;
  social_media: string | null;
  designer: string | null;
  versoes: number;
  ajustes_total: number;
  aprovada_de_primeira: boolean | null;
  pedido_em: string | null;
  primeira_entrega_em: string | null;
  postado_no_dia: boolean | null;
  referencias: number;
  pedido_tamanho: number;
}

export interface AjusteDoPeriodo { card_id: string; categorias: string[] | null; causa: string | null }

export interface Numeros {
  chave: string;
  nome: string;
  pecas: number;
  comArte: number;
  /** 0–1; null sem peça com arte. */
  primeira: number | null;
  ajustesPorPeca: number | null;
  /** Mediana, em horas, do pedido ao designer à primeira arte entregue. */
  horasAteArte: number | null;
  /** 0–1 sobre as peças que têm post real ligado e data combinada. */
  noDia: number | null;
  topCategoria: string | null;
  causas: Partial<Record<CausaAjuste, number>>;
}

export type Agrupamento = "cliente" | "social" | "designer";

function mediana(v: number[]): number | null {
  if (!v.length) return null;
  const o = [...v].sort((a, b) => a - b);
  const m = Math.floor(o.length / 2);
  return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2;
}

const chaveDe = (l: LinhaRegistro, por: Agrupamento): { chave: string; nome: string } | null => {
  if (por === "cliente") return l.client_id ? { chave: l.client_id, nome: l.client_name || "Cliente" } : null;
  const nome = String((por === "social" ? l.social_media : l.designer) ?? "").trim();
  return nome ? { chave: nome.toLowerCase(), nome } : null;
};

export function numerosDaEntrega(linhas: LinhaRegistro[], ajustes: AjusteDoPeriodo[], por: Agrupamento): Numeros[] {
  const ajustesDoCard = new Map<string, AjusteDoPeriodo[]>();
  for (const a of ajustes) ajustesDoCard.set(a.card_id, [...(ajustesDoCard.get(a.card_id) ?? []), a]);

  const grupos = new Map<string, { nome: string; linhas: LinhaRegistro[] }>();
  for (const l of linhas) {
    const k = chaveDe(l, por);
    if (!k) continue;
    const g = grupos.get(k.chave) ?? { nome: k.nome, linhas: [] };
    g.linhas.push(l);
    grupos.set(k.chave, g);
  }

  const saida: Numeros[] = [];
  for (const [chave, g] of grupos) {
    const comArte = g.linhas.filter((l) => l.versoes > 0);
    const deprimeira = comArte.filter((l) => l.aprovada_de_primeira === true).length;
    const horas = comArte
      .filter((l) => l.pedido_em && l.primeira_entrega_em)
      .map((l) => (Date.parse(l.primeira_entrega_em!) - Date.parse(l.pedido_em!)) / 3_600_000)
      .filter((h) => h >= 0 && h < 24 * 60);
    const comPost = g.linhas.filter((l) => l.postado_no_dia !== null);
    const cats = new Map<string, number>();
    const causas: Partial<Record<CausaAjuste, number>> = {};
    for (const l of g.linhas) {
      for (const a of ajustesDoCard.get(l.card_id) ?? []) {
        for (const c of a.categorias ?? []) if (c !== "outro") cats.set(c, (cats.get(c) ?? 0) + 1);
        if (a.causa) causas[a.causa as CausaAjuste] = (causas[a.causa as CausaAjuste] ?? 0) + 1;
      }
    }
    const top = [...cats.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const h = mediana(horas);
    saida.push({
      chave, nome: g.nome, pecas: g.linhas.length, comArte: comArte.length,
      primeira: comArte.length ? deprimeira / comArte.length : null,
      ajustesPorPeca: comArte.length ? comArte.reduce((s, l) => s + l.ajustes_total, 0) / comArte.length : null,
      horasAteArte: h === null ? null : Math.round(h * 10) / 10,
      noDia: comPost.length ? comPost.filter((l) => l.postado_no_dia).length / comPost.length : null,
      topCategoria: top ? rotuloCategoria(top) : null,
      causas,
    });
  }
  // Quem tem mais peça primeiro: o número de quem fez 2 peças engana.
  return saida.sort((a, b) => b.comArte - a.comArte || a.nome.localeCompare(b.nome));
}

/** O pedido com referência sai melhor? Compara % de primeira com e sem referência anexada. */
export function efeitoDaReferencia(linhas: LinhaRegistro[]): { com: { n: number; primeira: number | null }; sem: { n: number; primeira: number | null } } {
  const comArte = linhas.filter((l) => l.versoes > 0);
  const taxa = (ls: LinhaRegistro[]) => ({ n: ls.length, primeira: ls.length ? ls.filter((l) => l.aprovada_de_primeira === true).length / ls.length : null });
  return { com: taxa(comArte.filter((l) => l.referencias > 0)), sem: taxa(comArte.filter((l) => l.referencias === 0)) };
}
