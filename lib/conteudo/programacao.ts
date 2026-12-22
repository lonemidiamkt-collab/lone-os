// lib/conteudo/programacao.ts — "programado até": o que a tela manda e recebe (dez/2026). Puro.

import { somarDias } from "./no-ar";

export interface Programacao { ate: string | null; por: string | null; em: string | null }
export interface PostNoAr { id: string; clientId: string; data: string; thumb: string | null; permalink: string | null }
/** Post programado lido da Meta. `estado` nunca é "publicado" nem "retirado" aqui: o primeiro já vem em `posts`. */
export interface AgendadoNoMapa {
  id: string; clientId: string; data: string; hora: string; legenda: string | null; thumb: string | null; estado: "programado" | "so_facebook" | "nao_publicado";
  /** Programado pelo Lone OS (Programador): já se sabe o card, sem casar pela legenda. */
  cardId?: string | null;
}
/** Última leitura do cliente na Meta. `confiavel`: em dia, sem erro, e a Meta já devolveu programado deste cliente. */
export interface LeituraDaMeta { lidoEm: string | null; programados: number | null; erro: string | null; confiavel: boolean }
export interface ItemProgramacao { clientId: string; ate: string | null }

export interface DadosDaProgramacao {
  /** false = a tabela ainda não existe neste banco: dá para ver o mapa, não para informar. */
  ativa: boolean;
  porCliente: Record<string, Programacao>;
  posts: PostNoAr[];
  /** Último dia INTEIRO que o painel já leu do Instagram de cada cliente. Sem entrada = nunca leu. */
  lidoAte: Record<string, string>;
  agendados: AgendadoNoMapa[];
  /** null = as tabelas da leitura da Meta ainda não existem neste banco. */
  meta: Record<string, LeituraDaMeta> | null;
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const dataValida = (s: unknown): s is string =>
  typeof s === "string" && DATA.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && somarDias(s, 0) === s;

/** Confere o pedido inteiro: um item ruim recusa tudo, para não gravar pela metade. */
export function validarItens(bruto: unknown, hoje: string): { itens: ItemProgramacao[] } | { erro: string } {
  if (!Array.isArray(bruto) || !bruto.length) return { erro: "Escolha pelo menos um cliente." };
  if (bruto.length > 300) return { erro: "Clientes demais de uma vez." };
  const itens = new Map<string, ItemProgramacao>();
  for (const b of bruto as { clientId?: unknown; ate?: unknown }[]) {
    if (typeof b?.clientId !== "string" || !UUID.test(b.clientId)) return { erro: "Cliente inválido." };
    if (b.ate !== null && !dataValida(b.ate)) return { erro: "Data inválida." };
    // Ano digitado errado calaria o aviso de falta por muito tempo.
    if (b.ate && b.ate > somarDias(hoje, 180)) return { erro: "A data está a mais de 6 meses. Confira o ano." };
    itens.set(b.clientId, { clientId: b.clientId, ate: b.ate as string | null });
  }
  return { itens: [...itens.values()] };
}

/** Último dia do mês da data (somando meses). */
export function fimDoMes(ymd: string, mais = 0): string {
  const [a, m] = ymd.split("-").map(Number);
  return new Date(Date.UTC(a, m + mais, 0, 12)).toISOString().slice(0, 10);
}
