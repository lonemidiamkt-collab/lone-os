// lib/ui/descarte.ts — fechar um formulário com algo digitado pergunta antes (Onda 2, 2.8).
// Esc, clique fora, X e Cancelar passam todos por aqui: o que a pessoa escreveu ou colou é trabalho dela.

export function podeDescartar(temAlgo: boolean, oQue: string): boolean {
  return !temAlgo || window.confirm(`${oQue} ainda não foi salvo e vai se perder.\n\nFechar mesmo assim?`);
}
