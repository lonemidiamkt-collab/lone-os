// lib/auth/nova-senha.ts — troca de senha por link de uso único. Puro (sem banco): testado em tests/nova-senha.test.ts.
//
// POR QUE (18/12/2026). Não existia "esqueci a senha": quando o login de alguém da equipe parava (senha trocada
// na auditoria de 01/12, por exemplo), só um admin conseguia definir uma senha por ele em /api/auth/set-password,
// e a senha nova tinha de ser combinada fora do sistema. Agora o admin gera um link (/api/auth/link-nova-senha),
// manda à pessoa, e ela mesma escolhe a senha em /nova-senha. O link é o de recuperação do próprio Supabase Auth:
// vale uma vez só e expira sozinho.

/** Caminho público da tela onde a pessoa escolhe a senha nova. */
export const CAMINHO_NOVA_SENHA = "/nova-senha";

export const SENHA_MINIMA = 8;

/** O código do link é o hash de recuperação do GoTrue: hexadecimal comprido, sem espaço. */
export function codigoValido(t: unknown): t is string {
  return typeof t === "string" && /^[0-9a-f]{20,128}$/i.test(t.trim());
}

/** Endereço do link que vai para a pessoa. */
export function linkNovaSenha(origem: string, codigo: string): string {
  return `${origem.replace(/\/+$/, "")}${CAMINHO_NOVA_SENHA}?t=${encodeURIComponent(codigo)}`;
}

/** Problema da senha escolhida, em português; null = pode gravar. */
export function problemaDaSenha(senha: unknown, confirmacao?: unknown): string | null {
  if (typeof senha !== "string" || senha.length < SENHA_MINIMA) return `A senha precisa ter pelo menos ${SENHA_MINIMA} caracteres.`;
  if (senha.length > 72) return "A senha pode ter no máximo 72 caracteres.";
  if (senha.trim() !== senha) return "A senha não pode começar nem terminar com espaço.";
  if (confirmacao !== undefined && confirmacao !== senha) return "As duas senhas não estão iguais.";
  return null;
}

/** Erro do GoTrue ao conferir o link → frase para a pessoa. Link vencido ou já usado é o caso comum. */
export function fraseDoErroDoLink(mensagem: string | null | undefined): string {
  const m = (mensagem || "").toLowerCase();
  if (/expired|invalid|not found|otp/.test(m)) return "Este link já foi usado ou venceu. Peça um link novo a um administrador.";
  if (/banned/.test(m)) return "Este acesso está bloqueado. Fale com um administrador.";
  if (/rate|too many/.test(m)) return "Muitas tentativas seguidas. Espere alguns minutos e tente de novo.";
  return "Não consegui conferir o link agora. Tente de novo em instantes.";
}
