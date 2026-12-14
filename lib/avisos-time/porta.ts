// lib/avisos-time/porta.ts — o que vai para os grupos da equipe e de artes: texto na hora ou fila do boletim.
//
// POR QUE (Roberto, 12/12/2026): "tirar mensagem nos grupos equipe e designer, tem que ser tudo PDF".
// Decisões dele no mesmo dia:
//   • URGENTE (cliente aprovou, cliente sem resposta, risco de sair, reclamação) continua em texto,
//     na hora, com o nome do dono e um TETO por grupo por dia. Passou do teto, vai para a fila.
//   • DECISÃO (pedido de cliente que o time aprova) vai no boletim em PDF com o CÓDIGO de cada um;
//     o time responde "ok a1b2" / "não a1b2" no grupo, como já funcionava no resumo das 8h.
//   • INFORMATIVO vai no boletim em PDF.
// O boletim sai às 8h, 11h, 14h e 17h nos dias úteis (app/api/system/boletim-time).
//
// QUEM ENTRA AQUI. Só envio que DECLARA prioridade (CsSendMeta.prioridade) e vai para um dos dois
// grupos. Sem prioridade sai como sempre saiu: resposta do Loninho a um pedido do time, confirmação
// de "ok", conversa — o que não pode esperar um boletim nem virar PDF sem quebrar o fluxo.
//
// INTERRUPTOR SEM DEPLOY: agency_settings.avisos_time_modo = "boletim" liga; qualquer outro valor (ou
// nenhum) deixa como sempre foi. NASCE DESLIGADO de propósito: se a porta ligasse no deploy e a linha
// do boletim-time ainda não estivesse no crontab da VPS, os avisos ficariam presos na fila sem
// ninguém ver. Ordem certa: migration → crontab → ensaio (?dry=1) → liga.
// O teto mora em agency_settings.avisos_time_teto_urgente (padrão 8).
//
// NUNCA ENGOLE AVISO: se a fila não gravar, ou se a leitura do modo falhar, o aviso sai em texto.

import type { CsSendMeta } from "@/lib/cs/notify";

export type Prioridade = "urgente" | "decisao" | "info";
export type Modo = "boletim" | "texto";
export const MODO_PADRAO: Modo = "texto";
export const TETO_URGENTE_PADRAO = 8;

/** Os dois grupos que o Roberto citou: artes/designer (CS_INTERNAL_GROUP_JID) e equipe (CS_TEAM_GROUP_JID). */
export function gruposDoTime(env: Record<string, string | undefined> = process.env): string[] {
  return [env.CS_INTERNAL_GROUP_JID, env.CS_TEAM_GROUP_JID].map((j) => (j ?? "").trim()).filter(Boolean);
}

export function ehGrupoDoTime(jid: string, env: Record<string, string | undefined> = process.env): boolean {
  return !!jid && gruposDoTime(env).includes(jid.trim());
}

export type Canal = "texto" | "fila";

/**
 * A regra, sem banco: dado o aviso e o estado do dia, sai em texto agora ou vai para a fila?
 * Urgente passa do teto → fila como decisão (alguém ainda precisa agir, só que no próximo boletim).
 */
export function decidirCanal(p: {
  prioridade: Prioridade | undefined;
  grupoDoTime: boolean;
  respostaCitada: boolean;
  modo: Modo;
  urgentesHoje: number;
  teto: number;
}): { canal: Canal; prioridadeNaFila?: "decisao" | "info"; motivo: string } {
  if (!p.prioridade) return { canal: "texto", motivo: "sem prioridade declarada" };
  if (!p.grupoDoTime) return { canal: "texto", motivo: "não é grupo da equipe nem de artes" };
  if (p.respostaCitada) return { canal: "texto", motivo: "resposta citando uma mensagem" };
  if (p.modo === "texto") return { canal: "texto", motivo: "modo texto (interruptor)" };
  if (p.prioridade === "urgente") {
    return p.urgentesHoje < p.teto
      ? { canal: "texto", motivo: "urgente dentro do teto" }
      : { canal: "fila", prioridadeNaFila: "decisao", motivo: `teto de ${p.teto} urgentes no dia` };
  }
  return { canal: "fila", prioridadeNaFila: p.prioridade, motivo: p.prioridade };
}

/** Título do item quando o aviso não abre com um cabeçalho em negrito. */
const ROTULO_ORIGEM: Record<string, string> = {
  "cs-vigilancia": "Cobrança do dia",
  "cs-pauta": "Pauta da semana",
  "regra-proposta": "Regra nova para salvar?",
  "regras-propostas": "Regras propostas da semana",
  "regras-revisao": "Revisão das regras dos clientes",
  "fila:aviso-demanda": "Nova demanda",
  "portal-upload": "Material enviado pelo cliente",
  "cs-eventos-lembrete": "Lembrete de evento",
  "cs-roteiro-falta-briefing": "Roteiro sem briefing",
  "conferencia-entrega": "Conferência de entrega",
};

const CABECALHO = /^([\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\u200D\s]*)\*([^*]+)\*\s*$/u;

/** A primeira linha com texto é um cabeçalho (inteira em negrito, com ou sem emoji)? Devolve o texto dele. */
export function cabecalhoDe(texto: string): string | null {
  const linha = (texto ?? "").split("\n").map((l) => l.trim()).find((l) => /[\p{L}\p{N}]/u.test(l));
  const m = linha?.match(CABECALHO);
  return m ? m[2].trim().slice(0, 160) : null;
}

/**
 * Título do item no boletim: o cabeçalho do aviso, quando ele tem; senão o nome da rotina que o mandou.
 * Nunca um pedaço do corpo — um título cortado no meio da frase escondia o resto do texto.
 */
export function tituloDoTexto(texto: string, origem?: string): string {
  const linha = (texto ?? "").split("\n").map((l) => l.trim()).find((l) => /[\p{L}\p{N}]/u.test(l)) ?? "";
  // "⚠️ *6 clientes ficaram sem a mensagem* — falta o grupo": o trecho em negrito do começo é o assunto.
  const abertura = linha.match(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\uFE0F\u200D\s]*\*([^*]{4,})\*/u)?.[1]?.trim();
  return cabecalhoDe(texto) ?? (origem && ROTULO_ORIGEM[origem]) ?? abertura?.slice(0, 160) ?? "Aviso";
}

async function lerAjustes(): Promise<{ modo: Modo; teto: number }> {
  const { supabaseAdmin } = await import("@/lib/supabase/server");
  const { data, error } = await supabaseAdmin.from("agency_settings").select("key, value")
    .in("key", ["avisos_time_modo", "avisos_time_teto_urgente"]);
  if (error) throw new Error(error.message);
  const val = (k: string) => String((data ?? []).find((r) => r.key === k)?.value ?? "").trim().toLowerCase();
  const v = val("avisos_time_modo");
  const modo: Modo = v === "boletim" ? "boletim" : v === "texto" ? "texto" : MODO_PADRAO;
  const n = Number(val("avisos_time_teto_urgente"));
  return { modo, teto: Number.isFinite(n) && n >= 0 && val("avisos_time_teto_urgente") !== "" ? n : TETO_URGENTE_PADRAO };
}

async function urgentesDeHoje(jid: string): Promise<number> {
  const { supabaseAdmin } = await import("@/lib/supabase/server");
  const dia = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const { count, error } = await supabaseAdmin.from("cs_outbound").select("id", { count: "exact", head: true })
    .eq("dia", dia).eq("group_jid", jid).eq("prioridade", "urgente").eq("enviado", true);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/**
 * Chamado pela porta do envio (csSendGroupText, enviarAviso). Devolve enfileirado=true quando o aviso
 * ficou para o boletim — quem chamou não manda nada. Qualquer falha → enfileirado=false (sai em texto).
 */
export async function talvezEnfileirar(p: {
  jid: string;
  texto: string;
  meta?: CsSendMeta;
  titulo?: string;
  mencionados?: string[];
  respostaCitada?: boolean;
}): Promise<{ enfileirado: boolean; motivo: string }> {
  const prioridade = p.meta?.prioridade;
  if (!prioridade || !ehGrupoDoTime(p.jid)) return { enfileirado: false, motivo: "fora da porta" };
  try {
    const { modo, teto } = await lerAjustes();
    const urgentesHoje = prioridade === "urgente" && modo === "boletim" ? await urgentesDeHoje(p.jid) : 0;
    const d = decidirCanal({ prioridade, grupoDoTime: true, respostaCitada: !!p.respostaCitada, modo, urgentesHoje, teto });
    if (d.canal === "texto") return { enfileirado: false, motivo: d.motivo };

    const { supabaseAdmin } = await import("@/lib/supabase/server");
    const { error } = await supabaseAdmin.from("avisos_time_fila").insert({
      grupo_jid: p.jid,
      prioridade: d.prioridadeNaFila,
      titulo: (p.titulo ?? tituloDoTexto(p.texto, p.meta?.origem)).slice(0, 160),
      texto: p.texto.slice(0, 8000),
      codigo: p.meta?.codigo ?? null,
      client_id: p.meta?.clientId ?? null,
      mencionados: p.mencionados?.length ? p.mencionados : null,
      origem: p.meta?.origem ?? "desconhecida",
    });
    if (error) {
      console.error("[avisos-time] fila não gravou — vai em texto:", error.message);
      return { enfileirado: false, motivo: `fila falhou: ${error.message}` };
    }
    return { enfileirado: true, motivo: d.motivo };
  } catch (e) {
    console.error("[avisos-time] não consegui decidir — vai em texto:", e instanceof Error ? e.message : e);
    return { enfileirado: false, motivo: "erro ao decidir" };
  }
}
