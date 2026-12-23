// lib/integracoes/pares.ts — COMPLETAR O PAR Instagram ↔ Página do Facebook (23/12/2026). Puro.
//
// O programador publica no IG pelo ig_business_account_id e no FB pelo fb_page_id. A ligação automática da descoberta
// já grava os dois juntos, mas quem ligou pela ficha (ou pelo discover) às vezes ficou com um lado só — em 23/12 eram
// 28 clientes, corrigidos à mão. Aqui a descoberta completa sozinha, todo dia, o lado que falta.
//
// Não é palpite: cada Instagram profissional que a Lone acessa vem da Página a que está ligado (a Meta diz qual).
// Só completa quando é único dos dois lados — a Página (ou o IG) não está em outro cliente e o recurso não aparece
// duas vezes. Quem tem só o @ público e a conta da Página é outra arroba não é tocado (trocar é decisão da pessoa).

import type { Recurso } from "./casamento";

export interface ClienteDoPar {
  id: string;
  ativo: boolean;
  ig: string | null;
  pagina: string | null;
  arrobaPublica: string | null;
}

export interface Completar {
  clientId: string;
  campo: "fb_page_id" | "ig_business_account_id";
  valor: string;
  /** O @ do Instagram (para o cache de nome quando o IG entra). */
  arroba: string | null;
  motivo: string;
}

const arroba = (s: string | null | undefined) => (s ?? "").trim().replace(/^@/, "").toLowerCase();

export function completarPares(clientes: readonly ClienteDoPar[], instagrams: readonly Recurso[]): Completar[] {
  const igPorId = new Map<string, Recurso>();
  const igsPorPagina = new Map<string, Recurso[]>();
  for (const r of instagrams) {
    igPorId.set(r.chave, r);
    const p = r.extra?.pageId;
    if (p) igsPorPagina.set(p, [...(igsPorPagina.get(p) ?? []), r]);
  }
  const contar = (vals: (string | null)[]) => {
    const m = new Map<string, number>();
    for (const v of vals) if (v) m.set(v, (m.get(v) ?? 0) + 1);
    return m;
  };
  const paginasUsadas = contar(clientes.map((c) => c.pagina));
  const igsUsados = contar(clientes.map((c) => c.ig));

  const out: Completar[] = [];
  for (const c of clientes) {
    if (!c.ativo) continue;
    if (c.ig && !c.pagina) {
      const r = igPorId.get(c.ig);
      const pagina = r?.extra?.pageId;
      if (!pagina || paginasUsadas.has(pagina) || (igsUsados.get(c.ig) ?? 0) > 1) continue;
      out.push({ clientId: c.id, campo: "fb_page_id", valor: pagina, arroba: r.extra?.username ?? null, motivo: `Página do Instagram @${r.extra?.username ?? c.ig} já ligado` });
    } else if (c.pagina && !c.ig) {
      const lista = igsPorPagina.get(c.pagina) ?? [];
      if (lista.length !== 1 || (paginasUsadas.get(c.pagina) ?? 0) > 1) continue;
      const r = lista[0];
      if (igsUsados.has(r.chave)) continue;
      if (c.arrobaPublica && arroba(c.arrobaPublica) !== arroba(r.extra?.username)) continue;
      out.push({ clientId: c.id, campo: "ig_business_account_id", valor: r.chave, arroba: r.extra?.username ?? null, motivo: `Instagram da Página já ligada (@${r.extra?.username ?? r.chave})` });
    }
  }
  return out;
}
