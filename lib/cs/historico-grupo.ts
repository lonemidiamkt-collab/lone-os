// A MEMÓRIA CURTA DO LONINHO NO GRUPO DO TIME, lida do banco.
//
// 30/11/2026. Roberto: "muito erro de esquecimento". A memória do papo era um Map no processo
// (`histGrupo` no inbound) com duas falhas:
//   1. Só entrava nela a mensagem que CHEGAVA ao papo. A conversa entre colegas que não chamava o
//      agente nunca era guardada — quando alguém o chamava no meio do assunto, ele não sabia do
//      que se falava. Caso real (30/11 11:14–11:16): "tem que configurar o relatório pra [cliente]"
//      não entrou; "beleza, tem mais alguma?" entrou, e a resposta foi "Nada mais no momento" —
//      respondendo a uma pergunta que não era para ele, sobre um assunto que ele não viu.
//   2. Sumia a cada deploy (e há vários por dia).
// Tudo o que o grupo diz já é gravado em `cs_message_corpus`, e tudo o que o agente diz em
// `cs_outbound`. A memória passa a ser esses dois, intercalados no tempo.

import { supabaseAdmin } from "@/lib/supabase/server";

export interface MensagemDoGrupo { quem: string | null; texto: string | null; em: string }
export interface FalaDoAgente { texto: string | null; em: string }

export interface OpcoesHistorico {
  agora: Date;
  /** A mensagem que está sendo respondida — fica fora do histórico (vai como "AGORA"). */
  atual?: string;
  /** Quem mandou a mensagem atual. */
  autorAtual?: string | null;
  max?: number;
  horas?: number;
}

const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Intercala o que o grupo disse e o que o agente disse, do mais antigo ao mais novo. Puro. */
export function montarHistorico(entradas: MensagemDoGrupo[], saidas: FalaDoAgente[], o: OpcoesHistorico): string {
  const max = o.max ?? 12;
  const desde = o.agora.getTime() - (o.horas ?? 6) * 3600_000;
  const atual = norm(o.atual ?? "");
  const linhas: { em: number; txt: string }[] = [];

  for (const e of entradas) {
    const t = (e.texto ?? "").trim();
    const em = new Date(e.em).getTime();
    if (!t || Number.isNaN(em) || em < desde || em > o.agora.getTime() + 60_000) continue;
    // A própria mensagem (ou um dos balões juntados pelo debounce) já vai como "AGORA".
    const recente = o.agora.getTime() - em < 3 * 60_000;
    if (recente && atual && atual.includes(norm(t)) && (!o.autorAtual || !e.quem || e.quem === o.autorAtual)) continue;
    linhas.push({ em, txt: `${hhmm(e.em)} ${e.quem || "Alguém"}: ${t.slice(0, 300)}` });
  }
  for (const s of saidas) {
    const t = (s.texto ?? "").trim();
    const em = new Date(s.em).getTime();
    if (!t || Number.isNaN(em) || em < desde) continue;
    linhas.push({ em, txt: `${hhmm(s.em)} Você (Lone): ${t.slice(0, 300)}` });
  }
  return linhas.sort((a, b) => a.em - b.em).slice(-max).map((l) => l.txt).join("\n");
}

/**
 * Lê as últimas horas do grupo no banco. Falha de leitura devolve null — quem chama usa a memória
 * do processo, que é pior, mas é melhor que nenhuma.
 */
export async function carregarHistoricoDoGrupo(
  groupJid: string,
  o: Omit<OpcoesHistorico, "agora"> & { agora?: Date } = {},
): Promise<string | null> {
  const agora = o.agora ?? new Date();
  const desde = new Date(agora.getTime() - (o.horas ?? 6) * 3600_000).toISOString();
  try {
    const [ent, sai] = await Promise.all([
      supabaseAdmin.from("cs_message_corpus").select("author_name, text, created_at")
        .eq("group_jid", groupJid).gte("created_at", desde)
        .order("created_at", { ascending: false }).limit(25),
      // `dia` primeiro: é o que tem índice (idx_cs_outbound_dia). Um dia de folga cobre a virada.
      supabaseAdmin.from("cs_outbound").select("texto, created_at")
        .gte("dia", new Date(agora.getTime() - ((o.horas ?? 6) + 24) * 3600_000).toISOString().slice(0, 10))
        .eq("group_jid", groupJid).eq("enviado", true).gte("created_at", desde)
        .order("created_at", { ascending: false }).limit(10),
    ]);
    if (ent.error || sai.error) {
      console.warn("[historico-grupo] leitura falhou:", ent.error?.message ?? sai.error?.message);
      return null;
    }
    return montarHistorico(
      (ent.data ?? []).map((r) => ({ quem: r.author_name as string | null, texto: r.text as string | null, em: r.created_at as string })),
      (sai.data ?? []).map((r) => ({ texto: r.texto as string | null, em: r.created_at as string })),
      { ...o, agora },
    );
  } catch (e) {
    console.warn("[historico-grupo] leitura falhou:", e instanceof Error ? e.message : e);
    return null;
  }
}
