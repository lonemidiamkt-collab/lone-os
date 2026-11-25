// lib/portal/conteudo.ts — as artes que o CLIENTE vê no portal. Puro (Onda 4, 4.3; decisão D1 do dono, 25/11/2026):
// o cliente só vê a arte depois da revisão do social, ou seja, a partir de "Com o cliente".

import { ETAPAS_FINAIS, statusNaEtapa } from "@/lib/conteudo/etapas";
import { podePedirAlteracao } from "@/lib/portal/agenda";

export interface LinhaCardPortal {
  id: string;
  title?: string | null;
  format?: string | null;
  status?: string | null;
  due_date?: string | null;
  scheduled_at?: string | null;
  publish_verified_at?: string | null;
  designer_delivered_at?: string | null;
  client_approved_at?: string | null;
  alteracao_pendente_em?: string | null;
  archived_at?: string | null;
}

export interface ItemConteudo {
  id: string;
  title: string;
  format: string;
  status: string;
  imageUrl: string;
  date: string | null;
  entregueEm: string | null;
  pendente: boolean;
  aprovada: boolean;
  podeAlterar: boolean;
}

/** Quantas artes a tela mostra. As que esperam o cliente nunca ficam de fora do corte. */
export const MAX_ITENS_PORTAL = 12;

/** A arte já passou pela revisão do social? Só então ela é do cliente. */
export function clientePodeVer(c: LinhaCardPortal): boolean {
  // Arquivado só se foi publicado: a equipe arquiva depois de postar; arquivar também é como se descarta arte recusada.
  if (c.archived_at) return statusNaEtapa(c.status, "no_ar") || !!c.publish_verified_at;
  return statusNaEtapa(c.status, "com_cliente", ...ETAPAS_FINAIS) || !!c.client_approved_at;
}

/** Esperando o aceite DESTE cliente: com ele, entregue, sem aprovação e sem alteração pedida. */
export function esperaOCliente(c: LinhaCardPortal): boolean {
  return statusNaEtapa(c.status, "com_cliente") && !!c.designer_delivered_at && !c.client_approved_at && !c.alteracao_pendente_em && !c.archived_at;
}

/** Os itens da tela: pendentes primeiro, depois os mais recentes. ORDENA ANTES DE CORTAR. `capas` = arte da entrega atual. */
export function itensDoPortal(cards: readonly LinhaCardPortal[], capas: ReadonlyMap<string, string>): ItemConteudo[] {
  const vistos = new Set<string>();
  const itens: ItemConteudo[] = [];
  for (const c of cards) {
    const imageUrl = capas.get(c.id);
    if (vistos.has(c.id) || !clientePodeVer(c) || !imageUrl) continue;
    vistos.add(c.id);
    itens.push({
      id: c.id,
      title: c.title || "Post",
      format: c.format || "",
      status: c.status || "",
      imageUrl,
      date: c.publish_verified_at || c.scheduled_at || c.due_date || null,
      // Quando a arte foi ENTREGUE pelo time — é por ela que o portal filtra "entregue no período".
      entregueEm: c.designer_delivered_at || null,
      pendente: esperaOCliente(c),
      aprovada: !!c.client_approved_at,
      podeAlterar: podePedirAlteracao(c),
    });
  }
  itens.sort((a, b) => Number(b.pendente) - Number(a.pendente) || (b.date ?? "").localeCompare(a.date ?? "") || a.id.localeCompare(b.id));
  const pendentes = itens.filter((i) => i.pendente).length;
  return itens.slice(0, Math.max(MAX_ITENS_PORTAL, pendentes));
}
