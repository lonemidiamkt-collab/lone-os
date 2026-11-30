// Para onde o clique no aviso leva (Onda 3, 3.7). Puro. Uma regra para a central e para o toast.

/** Onde o card abre para este papel: o designer trabalha em /design; os outros, no quadro do social. */
export function linkDoCard(cardId: string, papel?: string | null): string {
  return `${papel === "designer" ? "/design" : "/social"}?card=${encodeURIComponent(cardId)}`;
}

/** null = não há para onde ir (o item aparece como texto, sem convite ao clique). */
export function destinoDaNotificacao(n: { title?: string; cardId?: string; clientId?: string }, papel?: string | null): string | null {
  // O designer não abre a lista de arquivadas do social: vai ao card (o /design avisa que está arquivado).
  if (/arquivad/i.test(n.title ?? "") && !(papel === "designer" && n.cardId)) return "/social?arquivadas=1";
  if (n.cardId) return linkDoCard(n.cardId, papel);
  if (n.clientId) return `/clients/${encodeURIComponent(n.clientId)}`;
  return null;
}
