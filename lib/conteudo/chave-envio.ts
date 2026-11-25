// lib/conteudo/chave-envio.ts — a chave de um envio de formulário (Onda 2, 2.3).
//
// Uma por formulário aberto (ou por linha do lote), SEM o conteúdo. O formulário só envia de novo quando não teve
// resposta: o card que essa chave já criou é o dele. Igual = devolve; mudou algo = o servidor atualiza aquele card.
// Com o conteúdo na chave, corrigir o título criava um segundo card; sem conferir o conteúdo, a correção sumia calada.

export function novoFormulario(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function chaveDoEnvio(formulario: string): string {
  return `form|${formulario}`;
}

/** Prefixo comum às linhas do mesmo lote (duas linhas iguais são dois cards de propósito). null = não é lote. */
export function prefixoDoLote(chave: string): string | null {
  const p = chave.split("|");
  return p[0] === "lote" && p.length === 3 ? `lote|${p[1]}|` : null;
}

export interface EnvioDaBarra { formulario: string; assunto: string | null }

/**
 * A barra rápida fica sempre aberta: depois de uma tentativa sem resposta, outro cliente ou outro título é OUTRO card,
 * não a correção do anterior (com a mesma chave, o próximo card reescrevia o que já tinha nascido).
 */
export function envioDaBarra(antes: EnvioDaBarra, clientId: string, titulo: string): EnvioDaBarra {
  const assunto = `${clientId}|${titulo.trim().toLowerCase()}`;
  return { formulario: antes.assunto === null || antes.assunto === assunto ? antes.formulario : novoFormulario(), assunto };
}
