// lib/tarefas/dono.ts — QUEM é o dono de uma tarefa. Módulo PURO: roda no servidor (cobrança) e na tela (Meu Trabalho).
//
// Tarefa pode ser atribuída a uma pessoa ("Fulana") ou a um PAPEL ("designer", "social", "traffic"). No papel, o dono
// é o responsável daquela área no cliente da tarefa. A cobrança das 9h já resolvia o papel assim
// (lib/cs/dono-tarefa.ts), mas o Meu Trabalho comparava `assigned_to` com o nome de quem abriu a tela: a pessoa era
// cobrada no grupo por uma tarefa que não aparecia em lugar nenhum para ela (01/12/2026, auditoria B15). Agora as
// duas pontas usam esta mesma regra.

import { mesmaPessoa } from "@/lib/equipe/pessoa";

export type AreaDoPapel = "social" | "designer" | "traffic";

const PAPEIS: Record<string, AreaDoPapel> = {
  social: "social",
  "social media": "social",
  designer: "designer",
  design: "designer",
  traffic: "traffic",
  trafego: "traffic",
  "tráfego": "traffic",
};

/** A área de um papel genérico ("Designer" → "designer"); `null` quando é nome de pessoa (ou vazio). */
export function areaDoPapel(valor?: string | null): AreaDoPapel | null {
  if (!valor) return null;
  return PAPEIS[valor.trim().toLowerCase()] ?? null;
}

export function ehPapelGenerico(valor?: string | null): boolean {
  return areaDoPapel(valor) !== null;
}

/** Os responsáveis do cliente por área, já no formato neutro (o banco usa snake_case e a tela camelCase). */
export type ResponsaveisDoCliente = Partial<Record<AreaDoPapel, string | null | undefined>>;

/**
 * O dono da tarefa. Nome de pessoa → ele mesmo. Papel → o responsável daquela área no cliente.
 *
 * Devolve `null` quando não dá: papel sem cliente, ou cliente sem responsável na área. A tarefa fica "sem dono" de
 * propósito — é pendência de cadastro, e chutar um nome faria a cobrança ir para a pessoa errada.
 */
export function donoDaTarefa(assignedTo: string | null | undefined, responsaveis?: ResponsaveisDoCliente | null): string | null {
  const area = areaDoPapel(assignedTo);
  if (!area) return (assignedTo ?? "").trim() || null;
  return String(responsaveis?.[area] ?? "").trim() || null;
}

/** Cliente da tela (stores/useClientsStore) → responsáveis por área. */
export function responsaveisDaTela(c?: { assignedSocial?: string | null; assignedDesigner?: string | null; assignedTraffic?: string | null } | null): ResponsaveisDoCliente | null {
  return c ? { social: c.assignedSocial, designer: c.assignedDesigner, traffic: c.assignedTraffic } : null;
}

/** Linha de `clients` do banco → responsáveis por área. */
export function responsaveisDoBanco(c?: { assigned_social?: string | null; assigned_designer?: string | null; assigned_traffic?: string | null } | null): ResponsaveisDoCliente | null {
  return c ? { social: c.assigned_social, designer: c.assigned_designer, traffic: c.assigned_traffic } : null;
}

/**
 * A tarefa é desta pessoa? É o filtro do Meu Trabalho (Hoje e Tarefas). Mesma regra da cobrança: quem é cobrado por
 * uma tarefa a vê na própria tela.
 */
export function tarefaEhDe(
  tarefa: { assignedTo?: string | null; clientId?: string | null },
  pessoa: string | null | undefined,
  responsaveisPorCliente: (clientId: string) => ResponsaveisDoCliente | null | undefined,
): boolean {
  const resp = ehPapelGenerico(tarefa.assignedTo) && tarefa.clientId ? responsaveisPorCliente(tarefa.clientId) : null;
  return mesmaPessoa(donoDaTarefa(tarefa.assignedTo, resp), pessoa);
}
