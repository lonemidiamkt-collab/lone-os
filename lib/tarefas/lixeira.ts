// lib/tarefas/lixeira.ts — quem pode excluir uma tarefa e quanto tempo dura o "Desfazer". Módulo PURO.
//
// 01/12/2026 (auditoria B17): /api/tasks/delete apagava a linha de vez e só conferia se havia sessão — qualquer pessoa
// logada excluía qualquer tarefa, sem volta. Agora só exclui quem criou, o dono (pessoa ou responsável do papel no
// cliente, a mesma regra da cobrança e do Meu Trabalho — lib/tarefas/dono.ts) ou a gestão; a tarefa vai para a
// lixeira (tabela tarefas_lixeira) e a tela oferece "Desfazer" antes de chamar o servidor.

import { mesmaPessoa } from "@/lib/equipe/pessoa";

/** Por quanto tempo o aviso "Tarefa excluída · Desfazer" fica na tela. O servidor só é chamado depois disso. */
export const PRAZO_DESFAZER_EXCLUSAO_MS = 8000;

/** Gestão = admin ou manager (os papéis de team_members.role que a casa já usa para "vê tudo"). */
export function ehGestao(papel: string | null | undefined, isAdmin = false): boolean {
  return isAdmin || papel === "admin" || papel === "manager";
}

/**
 * Pode excluir: gestão, quem criou, ou o dono. `dono` é o dono resolvido (papel → responsável no cliente);
 * `atribuidaA` é o que está gravado, que vale também (tarefa no nome da pessoa).
 */
export function podeExcluirTarefa(
  quem: { gestao: boolean; nome: string | null | undefined },
  tarefa: { criadaPor?: string | null; atribuidaA?: string | null; dono?: string | null },
): boolean {
  if (quem.gestao) return true;
  if (!quem.nome) return false;
  return mesmaPessoa(tarefa.criadaPor, quem.nome)
    || mesmaPessoa(tarefa.atribuidaA, quem.nome)
    || mesmaPessoa(tarefa.dono, quem.nome);
}

/** O erro do PostgREST/Postgres é "a tabela não existe" (migration da lixeira ainda não aplicada)? */
export function ehTabelaAusente(erro: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!erro) return false;
  if (erro.code === "42P01" || erro.code === "PGRST205") return true;
  return /tarefas_lixeira/.test(erro.message ?? "") && /(does not exist|could not find|não existe)/i.test(erro.message ?? "");
}
