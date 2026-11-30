// ENTENDER "terça que vem às 15h" — o parser de data e hora da conversa.
//
// PRA QUE (Roberto, 02/09): "a IA já pode oferecer pra marcar essa reunião, marcar com o cliente
// ali no grupo. E aí o cliente marcando ela já coloca na agenda desse social media."
//
// O cliente não escreve "2026-09-18T14:00". Ele escreve "pode ser quinta 14h", "dia 18 às 10:30",
// "amanhã de manhã". Este arquivo transforma isso em data — e, mais importante, RECUSA quando
// está ambíguo demais.
//
// A regra que organiza tudo: **na dúvida, devolve null**. Uma reunião marcada no dia errado é pior
// que uma reunião não marcada — o cliente fica esperando sozinho numa chamada, e a agência
// aparenta descaso. Quem chama este parser deve perguntar quando vier null, nunca chutar.

import { componentesSP, somarDias } from "@/lib/prospeccao/tempo";

/** Tudo em horário de São Paulo — o parser não trabalha em UTC para não errar por 3h. */
const TZ_OFFSET = "-03:00";

const DIAS_SEMANA: Record<string, number> = {
  domingo: 0, segunda: 1, terca: 2, terça: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6, sábado: 6,
};

const MESES: Record<string, number> = {
  janeiro: 1, fevereiro: 2, marco: 3, março: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};

export const semAcento = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export interface HorarioLido {
  /** ISO com fuso de São Paulo. */
  iso: string;
  /** O trecho do texto que gerou a data — para o agente confirmar com as palavras da pessoa. */
  trecho: string;
  /** false quando a hora não foi dita e assumimos um padrão. Quem usa deve confirmar. */
  horaExplicita: boolean;
}

/** Monta o ISO a partir de partes, sempre no fuso de SP. */
function iso(ano: number, mes: number, dia: number, hora: number, minuto: number): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${ano}-${p(mes)}-${p(dia)}T${p(hora)}:${p(minuto)}:00${TZ_OFFSET}`;
}

/**
 * Extrai a HORA do texto. Devolve null quando não há hora dita.
 *
 * Aceita "15h", "15:30", "15h30", "às 9", "9 da manhã", "2 da tarde".
 */
export function lerHora(texto: string): { hora: number; minuto: number; explicita: boolean } | null {
  const t = semAcento(texto);
  // "3h" num contexto de tarde vira 15h — o time não marca reunião às 3 da manhã.
  const noTurno = (h: number) => (/\b(?:tarde|noite)\b/.test(t) && h < 12 ? h + 12 : h);

  // "15h30", "15:30", "15h", "15 h", "15hs", "15hrs"
  const m1 = /\b([01]?\d|2[0-3])\s*(?:hrs?|hs|h|:)\s*([0-5]\d)?\b/.exec(t);
  if (m1) {
    const min = m1[2] ? parseInt(m1[2], 10) : 0;
    return { hora: noTurno(parseInt(m1[1], 10)), minuto: min, explicita: true };
  }

  // "15 horas", mas não "em 2 horas" nem "reunião de 2 horas": aí é duração, não horário. O
  // lookbehind fica colado no dígito pelo mesmo motivo do `(?<!dia\s)` logo abaixo.
  const mHoras = /(?<!\b(?:em|de|por|ha|uns|umas|durante|a)\s)\b([01]?\d|2[0-3])\s*horas?\b(?:\s*e\s*([0-5]\d)\b)?/.exec(t);
  if (mHoras) {
    const min = mHoras[2] ? parseInt(mHoras[2], 10) : 0;
    return { hora: noTurno(parseInt(mHoras[1], 10)), minuto: min, explicita: true };
  }

  // "às 9 da manhã", "2 da tarde"
  //
  // O `(?<!dia\s)` não é detalhe: sem ele, "reunião dia 18 de manhã" casava aqui e virava "18
  // horas da manhã" — uma reunião marcada às 18h porque o cliente disse o DIA 18. O número depois
  // de "dia" é data, nunca hora.
  const m2 = /(?:as|às)?\s*(?<!dia\s)\b([01]?\d|2[0-3])\s*(?:da|de)\s*(manha|tarde|noite)\b/.exec(t);
  if (m2) {
    let h = parseInt(m2[1], 10);
    const periodo = m2[2];
    if ((periodo === "tarde" || periodo === "noite") && h < 12) h += 12;
    if (periodo === "manha" && h === 12) h = 0;
    return { hora: h, minuto: 0, explicita: true };
  }

  // "10 e meia", "meio-dia", "meio dia e meia"
  const mMeia = /\b([01]?\d|2[0-3])\s+e\s+meia\b/.exec(t);
  if (mMeia) return { hora: noTurno(parseInt(mMeia[1], 10)), minuto: 30, explicita: true };
  const mMeioDia = /\bmeio[\s-]?dia(\s+e\s+meia)?\b/.exec(t);
  if (mMeioDia) return { hora: 12, minuto: mMeioDia[1] ? 30 : 0, explicita: true };

  // "às 10". O "as" sem acento também é artigo ("as 10 artes"), então só vale no fim da frase ou
  // antes do que costuma vir depois de um horário.
  const mAs = /\bas\s+([01]?\d|2[0-3])(?![\d/:])(?=[ \t]*(?:$|[,.;!?)]|(?:fica|pode|seria|esta|ta|ok|entao|por|pra|para|ou|e|se|mesmo|certo|blz|beleza|confirmad[ao]|combinad[ao]|marcad[ao]|fechad[ao]|na|no|com)\b))/m.exec(t);
  if (mAs) return { hora: noTurno(parseInt(mAs[1], 10)), minuto: 0, explicita: true };

  // Só o período: assume um horário comercial padrão, mas marca como NÃO explícito para quem
  // chamou pedir confirmação. "De manhã" não é um horário — é uma faixa de quatro horas.
  if (/\bde\s*manha\b/.test(t)) return { hora: 10, minuto: 0, explicita: false };
  if (/\ba\s*tarde\b|\bde\s*tarde\b/.test(t)) return { hora: 15, minuto: 0, explicita: false };

  return null;
}

// ── O DIA (sem hora) ─────────────────────────────────────────────────────
//
// 30/11/2026. A agenda de datas do cliente (cs_client_events) deixava a IA transformar "sexta" e
// "Black Friday" em data, e ela errava o calendário. Em produção:
//   • segunda 16/11, "Sexta feira 7:30 as 13hs"  → gravou quarta 18/11 (era sexta 20/11);
//   • terça 10/11, "Entre sábado e domingo"      → gravou quinta 12/11 (era sábado 14/11);
//   • "Black Friday" → gravou 25/11 e 26/11 em mensagens diferentes (foi sexta 27/11).
// Conta de calendário é do código. A IA só aponta o trecho; o dia sai daqui.

export interface DiaLido {
  /** YYYY-MM-DD no calendário de São Paulo. */
  ymd: string;
  /** O trecho que gerou a data. */
  trecho: string;
}

const p2 = (n: number) => String(n).padStart(2, "0");
const ymdDe = (a: number, m: number, d: number) => `${a}-${p2(m)}-${p2(d)}`;

/** O dia existe? "31/11" não existe — devolver 01/12 seria inventar. */
function diaExiste(a: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(a, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Dias corridos entre dois YYYY-MM-DD. */
const diasEntre = (de: string, ate: string) =>
  Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);

/**
 * Data sem ano: este ano, a menos que já tenha passado há mais de 60 dias — aí é o ano que vem.
 * Em dezembro, "05/01" é janeiro que vem; em 30/11, "28/11" é anteontem (quem chama decide se uma
 * data passada serve), não novembro de 2027.
 */
function anoProvavel(hojeYmd: string, ano: number, m: number, d: number): number {
  return diasEntre(ymdDe(ano, m, d), hojeYmd) > 60 ? ano + 1 : ano;
}

/** O n-ésimo dia da semana (0=dom) de um mês. */
function enesimoDiaDaSemana(ano: number, mes: number, semana: number, n: number): number {
  const primeiro = new Date(Date.UTC(ano, mes - 1, 1)).getUTCDay();
  return 1 + ((semana - primeiro + 7) % 7) + (n - 1) * 7;
}

/** Datas comemorativas que o cliente cita pelo nome. Só as de dia fixo ou calculável. */
const COMEMORATIVAS: { rx: RegExp; dia: (ano: number) => [number, number] }[] = [
  // Black Friday: a sexta depois da 4ª quinta de novembro.
  { rx: /\bblack\s*friday\b/, dia: (a) => [11, enesimoDiaDaSemana(a, 11, 4, 4) + 1] },
  { rx: /\bcyber\s*monday\b/, dia: (a) => [11, enesimoDiaDaSemana(a, 11, 4, 4) + 4] },
  { rx: /\bvespera\s+de\s+natal\b/, dia: () => [12, 24] },
  { rx: /\bnatal\b/, dia: () => [12, 25] },
  { rx: /\breveillon\b|\bvirada\s+do\s+ano\b/, dia: () => [12, 31] },
  { rx: /\bano\s+novo\b/, dia: () => [1, 1] },
  { rx: /\bdia\s+das\s+maes\b/, dia: (a) => [5, enesimoDiaDaSemana(a, 5, 0, 2)] },
  { rx: /\bdia\s+dos\s+pais\b/, dia: (a) => [8, enesimoDiaDaSemana(a, 8, 0, 2)] },
  { rx: /\bdia\s+dos\s+namorados\b/, dia: () => [6, 12] },
  { rx: /\bdia\s+das\s+criancas\b/, dia: () => [10, 12] },
  { rx: /\bdia\s+do\s+consumidor\b/, dia: () => [3, 15] },
  { rx: /\bdia\s+da\s+mulher\b/, dia: () => [3, 8] },
];

const RX_DIA_SEMANA = /\b(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:\s*-?\s*feira)?\b/;

/**
 * Lê o DIA de uma frase, relativo a `agora` (instante real), no calendário de São Paulo.
 *
 * "18/09", "18/09/2027", "dia 18", "dia 18 de outubro", "18 de outubro", "hoje", "amanhã",
 * "depois de amanhã", "sexta", "sexta que vem" e, com `comemorativas`, "Black Friday", "Natal"…
 * Com dois dias da semana ("entre sábado e domingo"), vale o primeiro citado.
 * Na dúvida (dia que não existe, nada reconhecível) devolve null.
 */
export function lerDia(texto: string, agora = new Date(), opts: { comemorativas?: boolean } = {}): DiaLido | null {
  const t = semAcento(texto || "");
  if (!t.trim()) return null;
  const hoje = componentesSP(agora);

  // ── 1. "18/09" ou "18/09/2026" ──────────────────────────────────────────
  const mData = /\b(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{2,4}))?\b/.exec(t);
  if (mData) {
    const d = parseInt(mData[1], 10), m = parseInt(mData[2], 10);
    let a = mData[3] ? parseInt(mData[3], 10) : anoProvavel(hoje.ymd, hoje.ano, m, d);
    if (a < 100) a += 2000;
    if (diaExiste(a, m, d)) return { ymd: ymdDe(a, m, d), trecho: mData[0] };
  }

  // ── 2. "dia 18 de setembro" / "18 de setembro" / "dia 18" ───────────────
  for (const mDiaMes of t.matchAll(/\b(?:dia\s+(\d{1,2})(?:\s+de\s+([a-z]+))?|(\d{1,2})\s+de\s+([a-z]+))\b/g)) {
    const d = parseInt(mDiaMes[1] ?? mDiaMes[3], 10);
    const nomeMes = mDiaMes[2] ?? mDiaMes[4];
    const mesDito = nomeMes ? MESES[nomeMes] : undefined;
    // "18 de abril" só vale com nome de mês de verdade; "2 de desconto" não é data.
    if (mDiaMes[3] !== undefined && !mesDito) continue;
    let m = mesDito ?? hoje.mes;
    let a = hoje.ano;
    if (mesDito) a = anoProvavel(hoje.ymd, a, m, d);
    // "dia 3" quando hoje é dia 20 significa o mês que vem — ninguém marca para trás.
    else if (d < hoje.dia) { m += 1; if (m > 12) { m = 1; a += 1; } }
    return diaExiste(a, m, d) ? { ymd: ymdDe(a, m, d), trecho: mDiaMes[0] } : null;
  }

  const daquiA = (dias: number, trecho: string): DiaLido => ({ ymd: componentesSP(somarDias(agora, dias)).ymd, trecho });

  // ── 3. "hoje" / "amanhã" ────────────────────────────────────────────────
  if (/\bhoje\b/.test(t)) return daquiA(0, "hoje");
  if (/\bdepois\s+de\s+amanha\b/.test(t)) return daquiA(2, "depois de amanhã");
  if (/\bamanha\b/.test(t)) return daquiA(1, "amanhã");

  // ── 4. Datas comemorativas pelo nome ────────────────────────────────────
  if (opts.comemorativas) {
    for (const c of COMEMORATIVAS) {
      const mc = c.rx.exec(t);
      if (!mc) continue;
      let [m, d] = c.dia(hoje.ano);
      let a = hoje.ano;
      // Já passou este ano: é a do ano que vem.
      if (ymdDe(a, m, d) < hoje.ymd) { a += 1; [m, d] = c.dia(a); }
      return { ymd: ymdDe(a, m, d), trecho: mc[0] };
    }
  }

  // ── 5. Dia da semana: o PRIMEIRO citado ─────────────────────────────────
  const mSem = RX_DIA_SEMANA.exec(t);
  if (mSem) {
    const alvo = DIAS_SEMANA[mSem[1]];
    let delta = (alvo - hoje.diaSemana + 7) % 7;
    // "quinta" dita numa quinta significa a PRÓXIMA quinta, não hoje.
    if (delta === 0) delta = 7;
    // "que vem" / "próxima" empurra uma semana — mas só se já não tivermos pulado a semana.
    if (/\b(que\s+vem|proxima|proximo)\b/.test(t) && delta < 7) delta += 7;
    return daquiA(delta, mSem[0]);
  }

  return null;
}

/**
 * Lê data e hora de uma frase, relativas a `agora`.
 *
 * Formatos suportados, do mais específico ao mais vago:
 *   "dia 18/09 às 14h" · "18/09" · "dia 18 às 10h" · "quinta que vem 15h" · "amanhã 14h" · "hoje 16h"
 *
 * `agora` é o instante REAL (`new Date()`), nunca o `spNow()`. O calendário é o de São Paulo em
 * qualquer fuso de servidor: o container roda em UTC, e das 21h em diante `agora.getDate()` já era
 * amanhã. "Amanhã 10h" dito na quarta à noite virava sexta, e "quinta 10h" virava a semana que vem.
 *
 * O dia vem de `lerDia` (30/11/2026): antes este parser tinha a própria conta e não virava o ano —
 * "05/01 às 10h" dito em dezembro caía em janeiro DESTE ano, no passado, e a reunião não marcava.
 */
export function lerHorario(texto: string, agora = new Date()): HorarioLido | null {
  const hora = lerHora(texto);
  // Sem hora nenhuma, uma data solta não vira reunião — vira intenção. Quem chama deve perguntar.
  if (!hora) return null;
  const dia = lerDia(texto, agora);
  if (!dia) return null;
  const [a, m, d] = dia.ymd.split("-").map(Number);
  return { iso: iso(a, m, d, hora.hora, hora.minuto), trecho: dia.trecho, horaExplicita: hora.explicita };
}

/** Escreve a data como uma pessoa diria — para o agente confirmar sem parecer robô. */
export function porExtenso(isoStr: string): string {
  const d = new Date(isoStr);
  const dia = d.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", timeZone: "America/Sao_Paulo" });
  const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  return `${dia} às ${hora}`;
}

/** Recusa horários impossíveis ou improváveis para uma reunião de trabalho. */
export function horarioPlausivel(isoStr: string, agora = new Date()): { ok: boolean; motivo?: string } {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return { ok: false, motivo: "data inválida" };
  if (d.getTime() < agora.getTime() - 60 * 60 * 1000) return { ok: false, motivo: "data no passado" };
  if (d.getTime() > agora.getTime() + 120 * 86400000) return { ok: false, motivo: "mais de 4 meses à frente" };

  // Hora local de SP para a checagem de expediente.
  const h = Number(d.toLocaleString("en-US", { hour: "2-digit", hour12: false, timeZone: "America/Sao_Paulo" }));
  if (h < 7 || h >= 21) return { ok: false, motivo: "fora do horário comercial" };
  const diaSemana = new Date(d.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" })).getDay();
  if (diaSemana === 0) return { ok: false, motivo: "domingo" };
  return { ok: true };
}
