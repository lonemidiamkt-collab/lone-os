// lib/cs/legenda-contexto-server.ts — o contexto que a legenda usa e a conferência que roda depois,
// num lugar só, para o botão do card (/api/cs/legenda) e a legenda em lote (/api/conteudo/legendas)
// não divergirem. Server-only.

import { carregarContextoLegenda, telefonesDosOutros, aberturasRecentes } from "@/lib/cs/ficha-legenda-server";
import { fichaParaPrompt, modelosParaPrompt, planoParaPrompt, type FichaLegenda } from "@/lib/cs/ficha-legenda";
import { conferirLegenda, type ResultadoConferencia } from "@/lib/conteudo/conferir-legenda";
import { leitorDePlanos } from "@/lib/conteudo/plano-do-mes-server";
import { mesDe, temaDoDiaParaLegenda } from "@/lib/conteudo/plano-do-mes";

export interface CardParaLegenda {
  id: string;
  pilar?: string | null;
  objetivo?: string | null;
  posicao_funil?: string | null;
  angulo?: string | null;
  dor_alvo?: string | null;
  por_que_agora?: string | null;
  /** O dia do post: acha o tema do dia no planejamento do mês. */
  due_date?: string | null;
}

export const COLUNAS_PLANO_DO_CARD = "pilar, objetivo, posicao_funil, angulo, dor_alvo, por_que_agora";

export interface ContextoPronto {
  ficha: FichaLegenda | null;
  fichaLegenda: string | null;
  exemplos: string | null;
  /** Para a tela: o que a IA usou. */
  usou: { ficha: "cadastro" | "guia-fixo" | null; exemplos: number; plano: boolean };
  conferir: (legenda: string, cardId?: string) => Promise<ResultadoConferencia>;
  /** O planejamento deste post: o do card + o tema do dia e o foco do mês (planejamento do mês). */
  planoDoPost: (card: CardParaLegenda) => Promise<string | null>;
}

export async function prepararContextoLegenda(clientId: string, nomeCliente: string): Promise<ContextoPronto> {
  const { ficha, modelos } = await carregarContextoLegenda(clientId, nomeCliente);
  // Os telefones dos outros clientes são lidos uma vez por chamada (o lote confere vários cards).
  let outros: Awaited<ReturnType<typeof telefonesDosOutros>> | null = null;
  const planoDoMes = leitorDePlanos(clientId);
  return {
    ficha,
    fichaLegenda: ficha ? fichaParaPrompt(ficha) : null,
    exemplos: modelosParaPrompt(modelos) || null,
    usou: { ficha: ficha?.origem ?? null, exemplos: Math.min(modelos.length, 3), plano: false },
    conferir: async (legenda, cardId) => {
      outros ??= await telefonesDosOutros(clientId).catch(() => []);
      const recentes = await aberturasRecentes(clientId, cardId).catch(() => []);
      return conferirLegenda({
        legenda,
        contato: ficha?.contato ?? null,
        palavrasProibidas: ficha?.palavrasProibidas ?? [],
        telefonesDeOutros: outros,
        aberturasRecentes: recentes,
      });
    },
    planoDoPost: async (card) => {
      const dia = card.due_date?.slice(0, 10) ?? null;
      const plano = dia ? await planoDoMes(mesDe(dia)) : null;
      return planoDoCard(card, temaDoDiaParaLegenda(plano, dia));
    },
  };
}

export function planoDoCard(card: CardParaLegenda, temaDoDia?: string | null): string | null {
  return planoParaPrompt({
    pilar: card.pilar, objetivo: card.objetivo, posicaoFunil: card.posicao_funil,
    angulo: card.angulo, dorAlvo: card.dor_alvo, porQueAgora: card.por_que_agora, temaDoDia,
  }) || null;
}
