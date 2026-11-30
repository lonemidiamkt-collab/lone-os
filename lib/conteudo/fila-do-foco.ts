// lib/conteudo/fila-do-foco.ts — em que card o Modo foco está e para onde vai (Onda 2, 2.2).
//
// O DEFEITO (25/11/2026). O foco guardava a POSIÇÃO na fila. A fila recarrega sozinha: entrava um card
// antes do atual e a tela trocava de card com a arte colada na mão — ela era apagada ou, pior, ia para
// o cliente seguinte. Agora guarda o ID; a fila se mexe à vontade e só a pessoa troca de card.

/** Posição do card na fila; -1 quando ele não está mais nela. */
export function posicaoNaFila(fila: readonly string[], id: string | null): number {
  return id === null ? -1 : fila.indexOf(id);
}

/**
 * Para onde ir a partir de `id`. `ultimaPosicao` = onde ele estava quando ainda era da fila (para
 * seguir do mesmo lugar quando ele saiu). Na ponta, fica onde está.
 */
export function destinoNaFila(fila: readonly string[], id: string | null, passo: 1 | -1, ultimaPosicao: number): string | null {
  if (!fila.length) return id;
  const pos = posicaoNaFila(fila, id);
  if (pos >= 0) return fila[Math.max(0, Math.min(fila.length - 1, pos + passo))];
  const alvo = passo === 1 ? ultimaPosicao : ultimaPosicao - 1;
  return fila[Math.max(0, Math.min(fila.length - 1, alvo))];
}

/** Depois de entregar: o próximo, no lugar de onde o entregue saiu. null = acabou a fila. */
export function depoisDeEntregar(fila: readonly string[], entregue: string, ultimaPosicao: number): string | null {
  const resto = fila.filter((x) => x !== entregue);
  if (!resto.length) return null;
  return resto[Math.max(0, Math.min(resto.length - 1, ultimaPosicao))];
}

/** O que mudou na fila desde que a pessoa olhou. null = nada. */
export function oQueMudouNaFila(antes: readonly string[], agora: readonly string[]): string | null {
  const entraram = agora.filter((x) => !antes.includes(x)).length;
  const sairam = antes.filter((x) => !agora.includes(x)).length;
  if (!entraram && !sairam) return antes.join() === agora.join() ? null : "A fila mudou de ordem.";
  const partes = [
    entraram && (entraram === 1 ? "entrou 1 arte" : `entraram ${entraram} artes`),
    sairam && (sairam === 1 ? "saiu 1 arte" : `saíram ${sairam} artes`),
  ].filter(Boolean);
  return `A fila mudou: ${partes.join(" e ")}. Você continua no mesmo card.`;
}
