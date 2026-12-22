// lib/conteudo/plano-do-mes.ts — o planejamento do mês de um cliente: o foco, o objetivo e o que
// acontece em cada dia (post planejado, data comemorativa, promoção, evento do cliente).
//
// Quem escreve: o social, na ficha do cliente (components/conteudo/PlanoDoMes.tsx).
// Quem lê: a legenda (tema do dia do card) e o Loninho (foco do mês e os próximos dias).
// Mora em content_period_plans com periodo = 'AAAA-MM' (supabase/migrations/20261222240000_plano_do_mes.sql).
//
// Puro (tests/plano-do-mes.test.ts).

import { z } from "zod";

export const TIPOS_DE_DIA = ["post", "data", "promo", "evento"] as const;
export type TipoDeDia = (typeof TIPOS_DE_DIA)[number];

export const ROTULO_TIPO: Record<TipoDeDia, string> = {
  post: "Post planejado",
  data: "Data comemorativa",
  promo: "Promoção",
  evento: "Evento do cliente",
};

export interface DiaDoPlano { dia: string; tipo: TipoDeDia; tema: string; obs?: string | null }

export interface PlanoDoMes {
  /** 'AAAA-MM' */
  mes: string;
  foco: string | null;
  objetivo: string | null;
  dias: DiaDoPlano[];
  observacoes: string | null;
  atualizadoPor?: string | null;
  atualizadoEm?: string | null;
}

export const MAX_DIAS = 80;
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const DIA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const mesValido = (m: unknown): m is string => typeof m === "string" && MES.test(m);

/** O mês ('AAAA-MM') de uma data, no fuso de Brasília. */
export function mesDe(d: Date | string): string {
  if (typeof d === "string" && DIA.test(d)) return d.slice(0, 7);
  const data = typeof d === "string" ? new Date(d) : d;
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).formatToParts(data);
  return `${p.find((x) => x.type === "year")!.value}-${p.find((x) => x.type === "month")!.value}`;
}

/** 'AAAA-MM-DD' de hoje em Brasília. */
export function hojeEmBrasilia(agora = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);
}

/** O mês seguinte/anterior. */
export function somarMes(mes: string, n: number): string {
  const [a, m] = mes.split("-").map(Number);
  const t = a * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

const NOMES_MES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const nomeDoMes = (mes: string) => `${NOMES_MES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;

/** O dia existe no calendário (31/02 não). */
function diaExiste(d: string): boolean {
  const [a, m, dd] = d.split("-").map(Number);
  const x = new Date(Date.UTC(a, m - 1, dd));
  return x.getUTCFullYear() === a && x.getUTCMonth() === m - 1 && x.getUTCDate() === dd;
}

const texto = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

export const planoDoMesSchema = z.object({
  mes: z.string().regex(MES, "Mês no formato AAAA-MM."),
  foco: texto(300),
  objetivo: texto(600),
  observacoes: texto(1500),
  dias: z.array(z.object({
    dia: z.string().regex(DIA, "Dia no formato AAAA-MM-DD.").refine(diaExiste, "Esse dia não existe no calendário."),
    tipo: z.enum(TIPOS_DE_DIA),
    tema: z.string().trim().min(2, "Escreva o tema do dia.").max(200, "Tema com até 200 caracteres."),
    obs: texto(300),
  })).max(MAX_DIAS, `No máximo ${MAX_DIAS} itens no mês.`),
}).superRefine((p, ctx) => {
  p.dias.forEach((d, i) => {
    if (d.dia.slice(0, 7) !== p.mes) ctx.addIssue({ code: "custom", path: ["dias", i, "dia"], message: `O dia ${d.dia.split("-").reverse().join("/")} não é deste mês.` });
  });
});

export type PlanoDoMesInput = z.input<typeof planoDoMesSchema>;

/** Lê a linha do banco com tolerância (jsonb torto vira lista vazia, nunca derruba a tela). */
export function lerLinhaDoPlano(row: Record<string, unknown> | null | undefined, mes: string): PlanoDoMes {
  const dias = Array.isArray(row?.dias) ? (row!.dias as unknown[]) : [];
  return {
    mes,
    foco: (row?.foco as string) || null,
    objetivo: (row?.objetivo_principal as string) || null,
    observacoes: (row?.observacoes as string) || null,
    atualizadoPor: (row?.atualizado_por as string) || null,
    atualizadoEm: (row?.updated_at as string) || null,
    dias: ordenarDias(dias.flatMap((d) => {
      const o = d as Partial<DiaDoPlano> | null;
      if (!o || typeof o.dia !== "string" || !DIA.test(o.dia) || typeof o.tema !== "string" || !o.tema.trim()) return [];
      const tipo = (TIPOS_DE_DIA as readonly string[]).includes(o.tipo as string) ? (o.tipo as TipoDeDia) : "post";
      return [{ dia: o.dia, tipo, tema: o.tema.trim(), obs: typeof o.obs === "string" && o.obs.trim() ? o.obs.trim() : null }];
    })),
  };
}

export const ordenarDias = (dias: DiaDoPlano[]) => [...dias].sort((a, b) => a.dia.localeCompare(b.dia) || a.tipo.localeCompare(b.tipo));

export const planoVazio = (p: Pick<PlanoDoMes, "foco" | "objetivo" | "dias" | "observacoes">) =>
  !p.foco && !p.objetivo && !p.observacoes && p.dias.length === 0;

const dataCurta = (d: string) => {
  const dt = new Date(`${d}T12:00:00-03:00`);
  const sem = dt.toLocaleDateString("pt-BR", { weekday: "short", timeZone: "America/Sao_Paulo" }).replace(".", "");
  return `${sem} ${d.slice(8, 10)}/${d.slice(5, 7)}`;
};

/**
 * O que a LEGENDA recebe para um post do dia `dia`: o tema do dia (se houver) + o foco do mês.
 * Vazio quando o plano não diz nada sobre esse dia nem sobre o mês.
 */
export function temaDoDiaParaLegenda(plano: PlanoDoMes | null, dia: string | null | undefined): string | null {
  if (!plano) return null;
  const doDia = dia ? plano.dias.filter((d) => d.dia === dia) : [];
  const partes = [
    ...doDia.map((d) => `${d.tema}${d.tipo !== "post" ? ` (${ROTULO_TIPO[d.tipo].toLowerCase()})` : ""}${d.obs ? ` — ${d.obs}` : ""}`),
    plano.foco ? `foco do mês: ${plano.foco}` : null,
  ].filter(Boolean);
  return partes.length ? partes.join(" · ") : null;
}

/**
 * O que o LONINHO recebe: o foco e o objetivo do mês e o que vem nos próximos `janela` dias
 * (datas, promoções e posts planejados). Curto: entra no prompt de cada pedido do cliente.
 */
export function planoParaLoninho(plano: PlanoDoMes | null, hoje: string, janela = 10, max = 8): string | null {
  if (!plano || planoVazio(plano)) return null;
  const ate = new Date(`${hoje}T12:00:00Z`);
  ate.setUTCDate(ate.getUTCDate() + janela);
  const limite = ate.toISOString().slice(0, 10);
  const proximos = plano.dias.filter((d) => d.dia >= hoje && d.dia <= limite).slice(0, max);
  const l = [
    `PLANEJAMENTO DE ${nomeDoMes(plano.mes).toUpperCase()} (feito pelo social — referência, não promessa ao cliente):`,
    plano.foco && `Foco do mês: ${plano.foco}`,
    plano.objetivo && `Objetivo: ${plano.objetivo}`,
    proximos.length
      ? `Próximos dias:\n${proximos.map((d) => `  - ${dataCurta(d.dia)} · ${ROTULO_TIPO[d.tipo]}: ${d.tema}${d.obs ? ` (${d.obs})` : ""}`).join("\n")}`
      : null,
    plano.observacoes && `Observações: ${plano.observacoes.slice(0, 400)}`,
  ].filter(Boolean) as string[];
  return l.length > 1 ? l.join("\n") : null;
}
