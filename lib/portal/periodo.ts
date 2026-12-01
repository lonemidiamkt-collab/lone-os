// lib/portal/periodo.ts — janela de cada período do portal e a janela de comparação, no calendário de
// São Paulo. Fica fora do buildSnapshot para o cache (./snapshotCache) conferir o período do snapshot
// guardado sem depender da busca na Meta.
import { hojeSP } from "@/lib/clients/pausa";
import type { PeriodKind } from "./types";

// ── Datas do período ──────────────────────────────────────────────────────
// Tudo em "YYYY-MM-DD" de São Paulo: o container roda em UTC, e a conta com setDate/setMonth no
// relógio local fazia "ontem" e "começo do mês" pularem um dia à noite.
export function somaDias(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function inicioDoMes(ymd: string, offset = 0): string {
  const [y, m] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1, 12)).toISOString().slice(0, 10);
}

function fimDoMes(ymd: string, offset = 0): string {
  const [y, m] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m + offset, 0, 12)).toISOString().slice(0, 10);
}

export function diasNoIntervalo(inicio: string, fim: string): number {
  return Math.round((Date.parse(`${fim}T12:00:00Z`) - Date.parse(`${inicio}T12:00:00Z`)) / 86_400_000) + 1;
}

const LABELS: Record<PeriodKind, string> = {
  today: "Hoje",
  last_week: "Últimos 7 dias",
  last_2_weeks: "Últimas 2 semanas",
  this_month: "Este mês",
  last_month: "Mês passado",
};

/** Janela do período e a janela de comparação, no calendário de São Paulo. Pura (testada). */
export function calcPeriod(kind: PeriodKind, now: Date) {
  const hoje = hojeSP(now);
  const ontem = somaDias(hoje, -1);

  let start: string, end: string, prevStart: string, prevEnd: string;

  if (kind === "today") {
    // Hoje (até agora) × ontem — a comparação "até a mesma hora" é feita no buildSnapshot, por hora.
    start = hoje; end = hoje;
    prevStart = ontem; prevEnd = ontem;
  } else if (kind === "last_week" || kind === "last_2_weeks") {
    const dias = kind === "last_week" ? 7 : 14;
    end = ontem;
    start = somaDias(ontem, -(dias - 1));
    prevEnd = somaDias(start, -1);
    prevStart = somaDias(prevEnd, -(dias - 1));
  } else if (kind === "this_month") {
    start = inicioDoMes(hoje);
    // Dia 1º: "ontem" é do mês passado — a janela vira só hoje, nunca início depois do fim.
    end = ontem < start ? hoje : ontem;
    // Compara com os MESMOS dias do mês passado (1º a N), que é o que "que o mês passado" promete.
    prevStart = inicioDoMes(hoje, -1);
    const fimMesPassado = fimDoMes(hoje, -1);
    const candidato = somaDias(prevStart, diasNoIntervalo(start, end) - 1);
    prevEnd = candidato < fimMesPassado ? candidato : fimMesPassado;
  } else {
    start = inicioDoMes(hoje, -1);
    end = fimDoMes(hoje, -1);
    prevStart = inicioDoMes(hoje, -2);
    prevEnd = fimDoMes(hoje, -2);
  }

  return {
    start,
    end,
    label: LABELS[kind],
    previous_start: prevStart,
    previous_end: prevEnd,
  };
}

/**
 * O período, contado por DIA, ainda inclui o dia de hoje (que está correndo)? Pura (testada).
 * Só acontece com "Este mês" no dia 1º (a janela vira só hoje). Aí não há comparação justa por dia
 * inteiro: meio dia de hoje contra o dia 1º inteiro do mês passado dava "−80%". O "Hoje" fica de fora:
 * ele já compara por hora, com ontem até a mesma hora.
 */
export function periodoEmAndamento(kind: PeriodKind, period: { end: string }, now: Date): boolean {
  return kind !== "today" && period.end >= hojeSP(now);
}
