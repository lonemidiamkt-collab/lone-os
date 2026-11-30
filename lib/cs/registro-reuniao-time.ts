// O TIME AVISA O LONINHO QUE MARCOU A REUNIÃO — e ele anota de verdade.
//
// 30/11/2026. Caso real (25/11, sem nome de cliente): a social combinou com o cliente no grupo dele
// "Marcado para amanhã às 14:30" e escreveu no grupo do time "Reunião [cliente] dia 25 às 14:30
// loninho". Não havia comando para isso: a frase caiu no papo, e a IA respondeu "Reunião do
// [cliente] dia 25 às 14:30 tá anotada 📅". Nada foi gravado — sem agenda, sem lembrete — e o "dia
// 25" (que era HOJE, quando o combinado era amanhã) passou sem ninguém ver.
//
// Duas correções aqui, as duas puras:
//   1. `lerRegistroDeReuniao`: reconhece "Lone, reunião do X quinta 15h" / "reunião X dia 26 às
//      14:30 loninho" e o dia sai do parser (calendário de SP), não da IA.
//   2. `afirmaQueRegistrou`: a resposta do papo que diz "anotei / agendei / registrei" sem nada ter
//      sido gravado não sai (o mesmo freio que já existia para "vou marcar como feita").
// E a confirmação diz "hoje"/"amanhã" e o dia da semana por extenso: "dia 25" escrito no lugar de
// "dia 26" vira "*hoje*, quarta-feira, 25 de novembro" — o erro fica à vista de quem marcou.

import { lerHorario, horarioPlausivel, porExtenso, semAcento } from "./parse-horario";
import { componentesSP } from "@/lib/prospeccao/tempo";

export type PedidoDeRegistro =
  | { tipo: "registrar"; iso: string; trecho: string }
  /** É o comando, mas falta o dia ou a hora exata: pergunta, não chuta. */
  | { tipo: "falta_horario" }
  /** Dia e hora lidos, mas impossíveis (passado, domingo, madrugada). */
  | { tipo: "horario_invalido"; motivo: string };

const RX_CHAMA = /\blon(?:e|inho|ezinho)\b/;
const RX_REUNIAO = /\b(?:reuniao|call|meet)\b/;
/** Outros comandos de reunião, que já têm dono: preparar, resumir, transcrever. */
const RX_OUTRO_COMANDO = /\b(?:prepar\w*|briefing|resumo|resumir|resume|ata|transcri\w*|pauta)\b/;
/** Relato do que já aconteceu não é agenda. */
const RX_PASSADO = /\b(?:foi|teve|tivemos|aconteceu|ontem|semana passada)\b/;
/** Mudar ou cancelar a que existe é pela tela (ela avisa os dois lados e limpa os lembretes). */
const RX_MUDAR = /\b(?:remarc\w*|desmarc\w*|cancel\w*|adiar?|adiou|adiad[oa])\b/;
const RX_VERBO = /\b(?:marc\w*|agend\w*|anot\w*|registr\w*)\b/;

/**
 * A mensagem do TIME é o aviso de uma reunião marcada? Null quando não é este comando.
 *
 * Exige o nome do agente e a palavra reunião. Com dia E hora explícitos, registra; com só um deles
 * (ou o turno, "à tarde"), devolve `falta_horario` — anotar uma reunião às 15h porque alguém disse
 * "à tarde" é chutar.
 */
export function lerRegistroDeReuniao(texto: string, agora = new Date()): PedidoDeRegistro | null {
  const t = semAcento(texto || "");
  if (!RX_CHAMA.test(t.replace(/\blone\s*midia\b/g, "")) || !RX_REUNIAO.test(t)) return null;
  if (RX_OUTRO_COMANDO.test(t) || RX_PASSADO.test(t) || RX_MUDAR.test(t)) return null;
  if (t.length > 240) return null;   // relato longo que cita uma reunião não é o comando

  const h = lerHorario(texto, agora);
  if (h?.horaExplicita) {
    const p = horarioPlausivel(h.iso, agora);
    return p.ok ? { tipo: "registrar", iso: h.iso, trecho: h.trecho } : { tipo: "horario_invalido", motivo: p.motivo ?? "horário improvável" };
  }
  // Sem dia e hora completos, só é o comando se pediu para marcar.
  return RX_VERBO.test(t) || h ? { tipo: "falta_horario" } : null;
}

/** "hoje", "amanhã" ou "" — dito junto da data, para o erro de dia aparecer. */
export function relativoAoDia(iso: string, agora = new Date()): string {
  const alvo = componentesSP(new Date(iso)).ymd;
  const hoje = componentesSP(agora);
  if (alvo === hoje.ymd) return "hoje";
  const amanha = componentesSP(new Date(agora.getTime() + 86400_000)).ymd;
  return alvo === amanha ? "amanhã" : "";
}

/** O que o agente responde no grupo do time depois de gravar. */
export function textoReuniaoRegistrada(
  cliente: string, iso: string, responsavel: string | null, avisos: string, agora = new Date(),
): string {
  const rel = relativoAoDia(iso, agora);
  const quando = `${rel ? `${rel}, ` : ""}${porExtenso(iso)}`;
  return `📅 Anotei na agenda: reunião com *${cliente}* — *${quando}*${responsavel ? ` · ${responsavel}` : ""}.\n`
    + `Não mandei nada pro cliente.${avisos ? ` ${avisos.replace(/\.$/, "")} (equipe e cliente).` : ""}\n`
    + `_Data errada? Corrige ou cancela na aba Reuniões._`;
}

export function textoRegistroSemHorario(cliente?: string | null): string {
  return `📅 Pra anotar na agenda preciso do dia e da hora. Manda assim: *Lone, reunião do ${cliente || "[cliente]"} quinta 15h*.`;
}

export function textoRegistroSemCliente(): string {
  return `📅 De qual cliente é a reunião? Manda assim: *Lone, reunião do [cliente] quinta 15h*.`;
}

export function textoRegistroHorarioInvalido(motivo: string): string {
  return `📅 Não anotei: esse horário ficou ${motivo === "data no passado" ? "no passado" : `estranho (${motivo})`}. Manda de novo com o dia e a hora, ex.: *quinta 15h*.`;
}

export function textoJaTemReuniao(cliente: string, iso: string, agora = new Date()): string {
  const rel = relativoAoDia(iso, agora);
  return `📅 A *${cliente}* já tem reunião marcada: *${rel ? `${rel}, ` : ""}${porExtenso(iso)}*. Não criei outra. `
    + `Pra mudar o horário, edita na aba Reuniões — ela avisa todo mundo e acerta os lembretes.`;
}

// ── O PAPO QUE DIZ QUE ANOTOU ────────────────────────────────────────────────

const RX_AFIRMA_REGISTRO =
  /\b(?:anotei|anotad[oa]s?|agendei|marquei|registrei|cadastrei|lancei|coloquei\s+n[ao]|deixei\s+(?:anotad|marcad|agendad|registrad)\w*|t[áa]\s+(?:anotad|agendad|registrad)\w*|j[áa]\s+(?:anotad|agendad|registrad)\w*|t[áa]\s+n[ao]\s+(?:agenda|calend[áa]rio|sistema))\b/i;

/** A resposta do papo afirma ter gravado algo? Sem gravação de verdade, essa frase não pode sair. */
export function afirmaQueRegistrou(resposta: string): boolean {
  return RX_AFIRMA_REGISTRO.test(resposta || "");
}

export const RESPOSTA_NAO_REGISTREI =
  "Isso eu não registrei no sistema — por conversa eu só anoto reunião (*Lone, reunião do [cliente] quinta 15h*). "
  + "O resto é pelo painel ou pelos comandos do manual (*Loninho, me manda o manual*).";
