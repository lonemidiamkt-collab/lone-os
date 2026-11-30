// lib/cs/plano-abrir.ts — a resposta de "Criar no board" e como ela é contada na tela. Puro (Onda 2, 2.4).

import { ddmm } from "@/lib/conteudo/lacunas";

export interface ItemDoPlano { data: string; titulo: string }
export interface ResultadoDoPlano {
  criados: (ItemDoPlano & { cardId: string })[];
  jaExistiam: (ItemDoPlano & { cardId: string })[];
  falharam: (ItemDoPlano & { motivo: string })[];
  /** Há OUTRO card de plano neste dia (título diferente): não foi criado, a pessoa decide. */
  ocupadas: (ItemDoPlano & { cardId: string; tituloAtual: string })[];
}

/** Geração parada há mais que isto não volta: o servidor reiniciou no meio. */
export const GERACAO_PARADA_MS = 10 * 60_000;

export function geracaoParou(criadaEm: string | null | undefined, agora: number): boolean {
  const t = new Date(criadaEm ?? "").getTime();
  return Number.isFinite(t) && agora - t > GERACAO_PARADA_MS;
}

const n = (q: number, um: string, varios: string) => `${q} ${q === 1 ? um : varios}`;

export function fraseDoResultado(r: ResultadoDoPlano): string {
  const partes: string[] = [];
  if (r.criados.length) partes.push(n(r.criados.length, "card criado no board", "cards criados no board"));
  if (r.jaExistiam.length) partes.push(`${n(r.jaExistiam.length, "já estava", "já estavam")} no board (${r.jaExistiam.map((i) => ddmm(i.data)).join(", ")})`);
  if (r.falharam.length) partes.push(`${n(r.falharam.length, "não foi criado", "não foram criados")}`);
  if (r.ocupadas.length) partes.push(`${n(r.ocupadas.length, "dia já tem", "dias já têm")} outro card do plano`);
  return partes.length ? `${partes.join(" · ")}.` : "Nada para criar.";
}
