// lib/tarefas/cobranca.ts — regras PURAS da cobrança de tarefas no grupo da equipe (task-reminders).
//
// 25/10/2026 (auditoria 13.2): a cobrança das 9h/10h marca `last_reminded_at` para não cobrar duas vezes no dia. Antes
// marcava TODAS as tarefas da rodada, inclusive as da pessoa cujo PDF e texto não saíram — e a rodada das 10h, vendo a
// marca, não tentava de novo. Agora só conta como cobrada a tarefa de quem recebeu alguma coisa (PDF, texto ou envio
// incerto).
//
// 01/12/2026 (auditoria B14): a mesma pessoa recebia DOIS PDFs no dia. A rodada das 9h cobrava atrasadas e as que
// vencem hoje; a das 10h cobrava as de véspera (vencem amanhã). Quem tinha as duas coisas recebia um PDF às 9h e outro
// às 10h. Agora tudo entra a partir das 9h, a rodada das 10h é só repescagem de quem não recebeu, e cada envio fica
// registrado por pessoa e dia (lib/tarefas/cobranca-registro.ts).

import { chaveDaPessoa } from "@/lib/equipe/pessoa";

export type TipoCobranca = "atrasada" | "hoje" | "vespera";

/** Hora (SP) a partir da qual a cobrança sai. Antes das 9h nada é cobrado. */
export const HORA_DA_COBRANCA = 9;

/**
 * Em que categoria a tarefa entra na cobrança de hoje, ou `null` se não entra.
 * `due`, `hoje` e `amanha` são AAAA-MM-DD no fuso de São Paulo; `hora` é a hora de SP.
 *
 * Véspera entra junto com o resto, a partir das 9h. Antes era só às 10h, e foi isso que gerou o segundo PDF do dia.
 */
export function tipoDaCobranca(due: string, hoje: string, amanha: string, hora: number): TipoCobranca | null {
  if (hora < HORA_DA_COBRANCA) return null;
  if (due < hoje) return "atrasada";
  if (due === hoje) return "hoje";
  if (due === amanha) return "vespera";
  return null;
}

/** Ids das tarefas cuja pessoa recebeu a cobrança. `pessoa` é o dono resolvido ("sem dono" quando não há). */
export function idsCobrados(itens: readonly { id: string; pessoa: string }[], receberam: ReadonlySet<string>): string[] {
  return itens.filter((it) => receberam.has(it.pessoa)).map((it) => it.id);
}

/** A chave com que a pessoa é gravada no registro de envios (ignora acento, caixa e espaço). */
export function chaveDoRegistro(pessoa: string): string {
  return chaveDaPessoa(pessoa) || "sem dono";
}

/**
 * Separa quem ainda pode receber hoje de quem JÁ recebeu (no máximo um PDF por pessoa por dia).
 * `jaReceberam` traz as chaves do registro (chaveDoRegistro).
 */
export function separarQuemJaRecebeu<T>(
  porPessoa: ReadonlyMap<string, T>,
  jaReceberam: ReadonlySet<string>,
): { aEnviar: Map<string, T>; jaCobrados: string[] } {
  const aEnviar = new Map<string, T>();
  const jaCobrados: string[] = [];
  for (const [pessoa, v] of porPessoa) {
    if (jaReceberam.has(chaveDoRegistro(pessoa))) jaCobrados.push(pessoa);
    else aEnviar.set(pessoa, v);
  }
  return { aEnviar, jaCobrados };
}

/** Início do dia `ymd` em São Paulo, como instante ISO (SP é UTC−3, sem horário de verão desde 2019). */
export function inicioDoDiaSP(ymd: string): string {
  return new Date(`${ymd}T00:00:00-03:00`).toISOString();
}
