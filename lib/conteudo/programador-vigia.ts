// lib/conteudo/programador-vigia.ts — quem vigia a fila do Programador (22/12/2026).
//
// A rodada roda dentro do worker a cada minuto. Se o worker parar, nada publica e ninguém fica sabendo: o vigia,
// chamado pelo crontab a cada 5 minutos, olha a batida de vida e avisa. Também avisa os posts que o card mudou
// depois de programar (a marca vem do gatilho do banco, que não manda aviso) com a mesma chave da rodada: o mesmo
// post nunca é avisado duas vezes. E cria as sugestões de quem aprovou (lib/conteudo/programador-sugerir.ts).

import { supabaseAdmin } from "@/lib/supabase/server";
import { avisar } from "./programador-avisos";
import { sugerirAprovados, type ResultadoSugerir } from "./programador-sugerir";
import { limparVideosAntigos } from "./programador-avulso-server";

export const PARADA_MIN = 5;
const JANELA_MIN = 15;
const NA_FILA = ["programado", "preparando", "publicando", "duvida"];

export interface ResultadoVigia {
  ok: boolean;
  erro?: string;
  semTabela?: boolean;
  parada: boolean;
  esperando: number;
  reconfirmar: number;
  /** Vídeos tirados do bucket na limpeza do dia (só na rodada das 4h). */
  videosApagados?: number;
  avisados: number;
  /** Pré-programação dos cards que o cliente aprovou (clientes com a chave ligada). */
  sugestoes?: ResultadoSugerir;
}

export async function vigiar(op: { agora?: number; ensaio?: boolean } = {}): Promise<ResultadoVigia> {
  const agora = op.agora ?? Date.now();
  const r: ResultadoVigia = { ok: true, parada: false, esperando: 0, reconfirmar: 0, avisados: 0 };

  const [estado, fila, rec] = await Promise.all([
    supabaseAdmin.from("programador_estado").select("ultima_rodada").eq("id", 1).maybeSingle(),
    supabaseAdmin.from("publicacoes").select("id, publicar_em").in("estado", NA_FILA).lte("publicar_em", new Date(agora + JANELA_MIN * 60_000).toISOString()),
    supabaseAdmin.from("publicacoes").select("id, card_id, client_id, publicar_em, foto_hash").eq("estado", "precisa_reconfirmar").gte("publicar_em", new Date(agora - 86_400_000).toISOString()),
  ]);
  const e = estado.error ?? fila.error ?? rec.error;
  if (e) {
    if (e.code === "42P01" || e.code === "PGRST205") return { ...r, semTabela: true };
    return { ...r, ok: false, erro: e.message };
  }

  r.esperando = fila.data?.length ?? 0;
  const ultima = estado.data?.ultima_rodada ? Date.parse(estado.data.ultima_rodada as string) : null;
  r.parada = r.esperando > 0 && (ultima === null || agora - ultima > PARADA_MIN * 60_000);
  r.reconfirmar = rec.data?.length ?? 0;
  if (op.ensaio) return { ...r, sugestoes: await sugerirAprovados({ agora, ensaio: true }) };

  if (r.parada) {
    const desde = ultima ? ` Última rodada: ${new Date(ultima).toISOString().slice(11, 16)} UTC.` : " A fila nunca rodou.";
    // Uma vez por hora enquanto continuar parada.
    if (await avisar("fila_parada", `fila_parada:${new Date(agora).toISOString().slice(0, 13)}`, { detalhe: `${r.esperando} post(s) esperando.${desde}` })) r.avisados++;
  }
  for (const p of rec.data ?? []) {
    const ok = await avisar("reconfirmar", `${p.id}:reconfirmar:${p.foto_hash}`, { clientId: p.client_id as string, cardId: (p.card_id as string | null) ?? null, publicarEm: p.publicar_em as string });
    if (ok) r.avisados++;
  }
  r.sugestoes = await sugerirAprovados({ agora });
  if (!r.sugestoes.ok) return { ...r, ok: false, erro: r.sugestoes.erro };
  // Uma vez por dia (a rodada das 4h de Brasília): tira do bucket os vídeos de post que já saiu há uma semana.
  if (horaDaLimpeza(agora)) {
    const l = await limparVideosAntigos({ agora });
    r.videosApagados = l.apagados;
    if (!l.ok) console.error("[programador-vigia] limpeza de vídeos:", l.erro);
  }
  return r;
}

/** 04:00–04:04 em São Paulo (07:00–07:04 UTC): o vigia roda a cada 5 min, então cai uma vez por dia. */
export const horaDaLimpeza = (agora: number) => { const d = new Date(agora); return d.getUTCHours() === 7 && d.getUTCMinutes() < 5; };
