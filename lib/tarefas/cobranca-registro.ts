// lib/tarefas/cobranca-registro.ts — o registro "esta pessoa já recebeu a cobrança hoje" (01/12/2026, auditoria B14).
//
// A cobrança roda às 9h e às 10h. O dedup antigo era por TAREFA (`last_reminded_at`): uma tarefa nova da mesma pessoa
// na rodada das 10h gerava um segundo PDF para ela. Agora o dedup é por PESSOA e DIA, em duas fontes:
//
//   1. a tabela `tarefas_cobranca_envios` (migration 20261201120000), com chave (dia, pessoa). A rodada RESERVA a
//      linha antes de enviar: se outra rodada (repetida, manual ou simultânea) já reservou, a inserção bate na chave
//      e o envio não sai. Se o envio falha, a reserva é apagada e a rodada seguinte tenta de novo;
//   2. as tarefas marcadas hoje (`last_reminded_at`), de qualquer status: quem teve tarefa cobrada hoje já recebeu.
//      Cobre o intervalo até a migration ser aplicada e uma tabela que falhe na leitura.
//
// Uma reserva que ficou em "enviando" (a rotina caiu no meio do envio) segura a pessoa até o dia seguinte. É de
// propósito: entre uma cobrança perdida e um PDF repetido, a regra pedida é no máximo um por dia.

import { supabaseAdmin } from "@/lib/supabase/server";
import { chaveDoRegistro, inicioDoDiaSP } from "@/lib/tarefas/cobranca";

const TABELA = "tarefas_cobranca_envios";

// Nada aqui lança: uma exceção no meio do envio cairia no "manda por texto" da rota e viraria cobrança repetida.
const motivo = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type ComoRecebeu = "pdf" | "texto" | "incerto";

/** Quem já recebeu a cobrança no dia `dia` (AAAA-MM-DD de SP). Chaves de chaveDoRegistro. */
export async function quemJaRecebeuHoje(dia: string): Promise<{ chaves: Set<string>; avisos: string[] }> {
  const chaves = new Set<string>();
  const avisos: string[] = [];

  try {
    const { data: linhas, error: eReg } = await supabaseAdmin.from(TABELA).select("pessoa").eq("dia", dia);
    if (eReg) avisos.push(`registro de envios indisponível (${eReg.message}); valeu só a marca das tarefas`);
    for (const l of (linhas ?? []) as { pessoa: string }[]) chaves.add(chaveDoRegistro(l.pessoa));
  } catch (e) {
    avisos.push(`registro de envios indisponível (${motivo(e)}); valeu só a marca das tarefas`);
  }

  try {
    const { data: marcadas, error: eMarca } = await supabaseAdmin
      .from("tasks").select("id, assigned_to, client_id").gte("last_reminded_at", inicioDoDiaSP(dia));
    if (eMarca) avisos.push(`não li as tarefas já cobradas hoje (${eMarca.message})`);
    const lista = (marcadas ?? []) as { id: string; assigned_to: string | null; client_id: string | null }[];
    if (lista.length) {
      const { resolverDonos } = await import("@/lib/cs/dono-tarefa");
      const donos = await resolverDonos(lista);
      for (const t of lista) chaves.add(chaveDoRegistro(donos.get(t.id) || "sem dono"));
    }
  } catch (e) {
    avisos.push(`não li as tarefas já cobradas hoje (${motivo(e)})`);
  }
  return { chaves, avisos };
}

/**
 * Reserva o envio de hoje para a pessoa ANTES de mandar.
 * - "reservado": pode enviar;
 * - "ja_enviado": outra rodada já reservou/enviou — não envia;
 * - "sem_registro": a tabela não respondeu (ex.: migration ainda não aplicada). Envia, valendo a checagem pelas
 *   tarefas já marcadas (quemJaRecebeuHoje).
 */
export async function reservarEnvio(
  dia: string, pessoa: string, tarefas: number,
): Promise<{ estado: "reservado" | "ja_enviado" | "sem_registro"; erro?: string }> {
  try {
    const { error } = await supabaseAdmin.from(TABELA).insert({ dia, pessoa: chaveDoRegistro(pessoa), tarefas, status: "enviando" });
    if (!error) return { estado: "reservado" };
    // 23505 = chave (dia, pessoa) já existe.
    if (error.code === "23505") return { estado: "ja_enviado" };
    return { estado: "sem_registro", erro: error.message };
  } catch (e) {
    return { estado: "sem_registro", erro: motivo(e) };
  }
}

/** Envio saiu (ou ficou incerto): a reserva vira registro definitivo do dia. */
export async function confirmarEnvio(dia: string, pessoa: string, como: ComoRecebeu): Promise<string | null> {
  try {
    const { error } = await supabaseAdmin.from(TABELA)
      .update({ status: como, enviado_em: new Date().toISOString() })
      .eq("dia", dia).eq("pessoa", chaveDoRegistro(pessoa));
    return error ? error.message : null;
  } catch (e) {
    return motivo(e);
  }
}

/** Envio falhou: apaga a reserva para a próxima rodada tentar de novo. */
export async function liberarEnvio(dia: string, pessoa: string): Promise<string | null> {
  try {
    const { error } = await supabaseAdmin.from(TABELA).delete().eq("dia", dia).eq("pessoa", chaveDoRegistro(pessoa));
    return error ? error.message : null;
  } catch (e) {
    return motivo(e);
  }
}
