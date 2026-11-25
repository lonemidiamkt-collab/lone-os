// lib/conteudo/chave-envio.ts — a chave de um envio de formulário (Onda 2, 2.3).
//
// Uma por formulário aberto, mais o conteúdo: repetir o MESMO envio (duplo clique, resposta que se
// perdeu) devolve o card que já nasceu; mudar título, data, hora ou formato e enviar de novo é outro
// card — devolver o antigo engoliria a mudança calado.

export function novoFormulario(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function chaveDoEnvio(formulario: string, c: { clientId: string; title: string; dueDate?: string | null; dueTime?: string | null; format?: string | null }): string {
  return ["form", formulario, c.clientId, c.title.trim().toLowerCase(), c.dueDate ?? "", c.dueTime ?? "", c.format ?? ""].join("|");
}
