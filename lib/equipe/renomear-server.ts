// lib/equipe/renomear-server.ts — renomear alguém da equipe levando o nome para onde ele é a chave.
// A mudança é UMA função do banco (renomear_pessoa_equipe, migração 20261125120000). Antes de a migração ser
// aplicada, só renomeia quem não tem nada no nome antigo — senão recusa, em vez de separar a pessoa do trabalho.

import { supabaseAdmin } from "@/lib/supabase/server";
import { lerTodasAsLinhas, type PaginaLida } from "@/lib/scores/ler-tudo";
import { mesmaPessoa } from "@/lib/equipe/pessoa";

export interface Renomeacao { clientes: number; pedidos: number; cards: number; tarefas: number; demandas: number }

type Resultado =
  | { ok: true; /** null = não passou pela função (nada no nome antigo): o chamador grava só team_members. */ mudou: Renomeacao | null }
  | { ok: false; status: number; erro: string };

/** Função ainda não existe no banco (PostgREST ou Postgres). */
const FALTA_FUNCAO = new Set(["PGRST202", "42883"]);

export function fraseDaRenomeacao(r: Renomeacao): string {
  const n = (q: number, um: string, varios: string) => (q ? [`${q} ${q === 1 ? um : varios}`] : []);
  const partes = [
    ...n(r.clientes, "carteira de cliente", "carteiras de cliente"), ...n(r.pedidos, "pedido de arte", "pedidos de arte"),
    ...n(r.cards, "card", "cards"), ...n(r.tarefas, "tarefa", "tarefas"), ...n(r.demandas, "pedido de cliente", "pedidos de cliente"),
  ];
  return partes.length ? partes.join(", ") : "nenhum registro além da equipe";
}

/** Nome como o banco grava: "José" e "jose " são a mesma pessoa aqui também (lib/equipe/pessoa.ts). */
async function quantosNoNomeAntigo(nome: string): Promise<{ total: number; erro: string | null }> {
  type Linha = Record<string, string | null>;
  const contar = async (coluna: string, montar: (de: number, ate: number, c: boolean) => PromiseLike<PaginaLida<Linha>>) =>
    (await lerTodasAsLinhas<Linha>(montar)).filter((l) => mesmaPessoa(l[coluna], nome)).length;
  const op = (c: boolean) => (c ? { count: "exact" as const } : undefined);
  try {
    const ns = await Promise.all([
      ...(["assigned_traffic", "assigned_social", "assigned_designer"] as const).map((col) =>
        contar(col, (de, ate, c) => supabaseAdmin.from("clients").select(col, op(c)).order("id").range(de, ate) as unknown as PromiseLike<PaginaLida<Linha>>)),
      // Na dúvida sobre pedido concluído (o ajuste reabre o mesmo), conta: recusar é melhor que separar.
      contar("assigned_designer", (de, ate, c) => supabaseAdmin.from("design_requests").select("assigned_designer", op(c)).order("id").range(de, ate)),
      contar("social_media", (de, ate, c) => supabaseAdmin.from("content_cards").select("social_media", op(c)).is("archived_at", null).neq("status", "published").order("id").range(de, ate)),
      contar("assigned_to", (de, ate, c) => supabaseAdmin.from("tasks").select("assigned_to", op(c)).neq("status", "done").order("id").range(de, ate)),
      contar("responsavel", (de, ate, c) => supabaseAdmin.from("cs_demandas").select("responsavel", op(c)).eq("status", "pendente").order("id").range(de, ate)),
    ]);
    return { total: ns.reduce((s, n) => s + n, 0), erro: null };
  } catch (e) {
    return { total: 0, erro: e instanceof Error ? e.message : String(e) };
  }
}

export async function renomearPessoa(p: { id: string; de: string; para: string; iniciais: string; por: string }): Promise<Resultado> {
  const { data, error } = await supabaseAdmin.rpc("renomear_pessoa_equipe", { p_id: p.id, p_nome: p.para, p_iniciais: p.iniciais, p_por: p.por });
  if (!error) {
    const d = (data ?? {}) as Partial<Renomeacao>;
    return { ok: true, mudou: { clientes: d.clientes ?? 0, pedidos: d.pedidos ?? 0, cards: d.cards ?? 0, tarefas: d.tarefas ?? 0, demandas: d.demandas ?? 0 } };
  }
  if (error.code === "P0003") return { ok: false, status: 409, erro: `Já existe outra pessoa chamada "${p.para}" ou "${p.de}" na equipe. Nada mudou — use um nome que diferencie.` };
  if (!FALTA_FUNCAO.has(error.code ?? "")) return { ok: false, status: 500, erro: `Não consegui renomear (${error.message}). Nada mudou.` };

  const { total, erro } = await quantosNoNomeAntigo(p.de);
  if (erro) return { ok: false, status: 503, erro: `Não consegui conferir o que está no nome de ${p.de} (${erro}). Nada mudou.` };
  if (total) {
    return { ok: false, status: 409, erro: `${p.de} tem ${total} ${total === 1 ? "registro" : "registros"} no nome atual (clientes, cards, pedidos, tarefas) e a atualização do banco que muda tudo junto ainda não foi aplicada. Nada mudou.` };
  }
  return { ok: true, mudou: null };
}
