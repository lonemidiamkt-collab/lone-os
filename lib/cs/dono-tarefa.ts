// Quem é o dono de uma tarefa, quando ela foi atribuída a um PAPEL e não a uma pessoa.
//
// PRA QUE: a cobrança diária listava a mesma pessoa duas vezes — pelo nome e pelo papel ("designer") —, cada bloco
// com metade das tarefas dela. Tarefas em papel genérico ("social", "designer", "traffic") quase sempre têm cliente,
// então dá pra descobrir o dono de verdade.
//
// A regra é simples: a tarefa é de um cliente, o cliente tem responsável por área, e é esse o dono. A regra em si mora
// em lib/tarefas/dono.ts (pura), que o Meu Trabalho também usa (01/12/2026, auditoria B15): quem é cobrado por uma
// tarefa a vê na própria tela. Aqui fica só a leitura dos clientes no banco.

import { supabaseAdmin } from "@/lib/supabase/server";
import { donoDaTarefa, ehPapelGenerico, responsaveisDoBanco } from "@/lib/tarefas/dono";

export { ehPapelGenerico };

/**
 * Resolve papel → pessoa usando o cliente da tarefa.
 *
 * Devolve `null` quando não dá: cliente sem responsável naquela área, ou tarefa sem cliente. Nesses
 * casos a tarefa aparece como "sem dono" de propósito — é uma pendência de cadastro, e escondê-la
 * atrás de um nome chutado faria a cobrança ir para a pessoa errada.
 */
export async function resolverDonos(
  tarefas: { id: string; assigned_to?: string | null; client_id?: string | null }[],
): Promise<Map<string, string | null>> {
  const saida = new Map<string, string | null>();

  const precisamResolver = tarefas.filter((t) => ehPapelGenerico(t.assigned_to) && t.client_id);
  for (const t of tarefas) {
    if (!ehPapelGenerico(t.assigned_to)) saida.set(t.id, donoDaTarefa(t.assigned_to));
  }
  if (!precisamResolver.length) {
    // Papel genérico sem cliente: nada a resolver, fica sem dono.
    for (const t of tarefas) if (!saida.has(t.id)) saida.set(t.id, null);
    return saida;
  }

  const ids = [...new Set(precisamResolver.map((t) => t.client_id as string))];
  const { data: clientes } = await supabaseAdmin
    .from("clients").select("id, assigned_social, assigned_designer, assigned_traffic").in("id", ids);
  const porId = new Map((clientes ?? []).map((c) => [c.id as string, c]));

  for (const t of precisamResolver) {
    saida.set(t.id, donoDaTarefa(t.assigned_to, responsaveisDoBanco(porId.get(t.client_id as string))));
  }
  // Papel genérico sem cliente: nada a resolver, fica sem dono.
  for (const t of tarefas) if (!saida.has(t.id)) saida.set(t.id, null);
  return saida;
}
