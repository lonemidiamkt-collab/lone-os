// lib/design/pedido-de-card-arquivado.ts — pedido de arte cujo card foi ARQUIVADO não é trabalho aberto.
//
// Arquivar o card (excluir no quadro, app/api/content-cards/delete, ou o "archivedAt" do update) não
// mexe no pedido de arte ligado a ele: o pedido segue "queued"/"in_progress" no banco. O enum do
// pedido (design_status) só tem queued/in_progress/done — não existe "cancelado" —, e marcar "done"
// seria dizer que a arte foi entregue. Apagar o pedido (o que a volta para a Pauta faz) perde o
// histórico e não volta ao desarquivar.
//
// Por isso a regra é a das consultas (como a fila do designer e a carga já fazem desde 30/11/2026,
// lib/design/dono.ts → demandasVivas): pedido de card arquivado sai das listas de atraso e de
// pendentes. Desarquivou o card, o pedido volta sozinho — nada foi gravado.
//
// Puro: sem banco. A leitura dos cards arquivados mora em ./pedido-de-card-arquivado-server.ts.

export interface PedidoComCard {
  content_card_id?: string | null;
  /** Marcado por quem leu os cards (ver marcarCardArquivado). */
  card_arquivado?: boolean | null;
}

/** Os ids de card distintos que os pedidos citam — o que precisa ser conferido no banco. */
export function cardsDosPedidos(pedidos: ReadonlyArray<{ content_card_id?: string | null }>): string[] {
  return [...new Set(pedidos.map((p) => p.content_card_id).filter((x): x is string => !!x))];
}

/** O card deste pedido está entre os arquivados? Pedido sem card (criativo, tarefa) nunca está. */
export function pedidoDeCardArquivado(p: { content_card_id?: string | null }, cardsArquivados: ReadonlySet<string>): boolean {
  return !!p.content_card_id && cardsArquivados.has(p.content_card_id);
}

/** Devolve os pedidos com `card_arquivado` preenchido. Pedido sem card (criativo, tarefa) nunca é arquivado. */
export function marcarCardArquivado<T extends { content_card_id?: string | null }>(
  pedidos: ReadonlyArray<T>,
  cardsArquivados: ReadonlySet<string>,
): Array<T & { card_arquivado: boolean }> {
  return pedidos.map((p) => ({ ...p, card_arquivado: pedidoDeCardArquivado(p, cardsArquivados) }));
}

/** O pedido ainda é trabalho do designer? Entregue não é; de card arquivado também não. */
export function pedidoEmAberto(p: PedidoComCard & { status?: string | null }): boolean {
  return p.status !== "done" && !p.card_arquivado;
}

/** Tira da lista os pedidos de card arquivado. */
export function semCardArquivado<T extends { content_card_id?: string | null }>(
  pedidos: ReadonlyArray<T>,
  cardsArquivados: ReadonlySet<string>,
): T[] {
  return pedidos.filter((p) => !p.content_card_id || !cardsArquivados.has(p.content_card_id));
}
