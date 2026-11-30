// lib/conteudo/novo-card.ts — PARA ONDE VAI O CARD QUE O SOCIAL ACABOU DE CRIAR. Puro (testado em
// tests/conteudo-novo-card.test.ts); a tela é o "Novo Conteúdo" (components/social/NovoConteudoModal.tsx).
//
// POR QUE EXISTE (chamado de 30/11/2026). O social criou o card de um post do dia pelo "Novo
// Conteúdo" e contou que tinha mandado ao designer — o designer não viu nada. O modal sempre criou o
// card na PAUTA, sem pedido de arte, e o designer só enxerga card com pedido (lib/conteudo/fila-designer.ts).
// O segundo passo (arrastar para "Com o designer") era separado, e o próprio modal dizia "sem data e
// horário a demanda não segue pro designer" — com data e horário, parecia que seguia. Em 30 dias,
// 11 pedidos nasceram de 10 minutos a 28 horas depois do card, um deles depois do dia do post.
//
// Agora o modal pergunta (marcado por padrão: é o que se faz em quase todo card) e, depois de criar,
// diz onde o card ficou. A etapa continua mudando só pela transição de design (producao-server.ts).

import { statusDaEtapa, type StatusDoCard } from "./etapas";

export interface PlanoDoNovoCard {
  /** Status com que o card é gravado: sempre a Pauta; o pedido de arte é a transição que o leva adiante. */
  status: StatusDoCard;
  /** Abrir o pedido de arte logo depois de criar (e de subir as referências). */
  pedirArte: boolean;
}

export function planoDoNovoCard(p: { mandarAoDesigner: boolean }): PlanoDoNovoCard {
  return { status: statusDaEtapa("pauta"), pedirArte: p.mandarAoDesigner };
}

/** O texto da caixa "mandar para o designer" no modal: de quem é a fila em que o card vai cair. */
export function textoMandarAoDesigner(designerDoCliente: string | null | undefined): { rotulo: string; dica: string } {
  const designer = (designerDoCliente ?? "").trim();
  return {
    rotulo: "Mandar para o designer agora",
    dica: designer
      ? `Vai para a fila de ${designer}.`
      : "O cliente não tem designer na ficha: o sistema escolhe quem já faz as artes dele ou quem está com menos demanda.",
  };
}

/**
 * O que a tela diz quando o card ficou na Pauta (sem pedido de arte).
 * - `escolha`: a pessoa desmarcou "mandar para o designer";
 * - `falhou`: o card foi criado, mas o pedido de arte não abriu.
 * Nos dois casos o designer NÃO vê o card — e a frase diz isso e o que fazer.
 */
export function avisoDoCardNaPauta(p: { titulo: string; motivo: "escolha" | "falhou" }): { tom: "info" | "aviso"; texto: string } {
  const t = `"${p.titulo}"`;
  const comoMandar = `Para mandar, arraste para "Com o designer" ou use "Pedir arte" no card.`;
  if (p.motivo === "falhou") {
    return { tom: "aviso", texto: `${t} foi criado, mas ficou na Pauta: o designer ainda não vê. ${comoMandar}` };
  }
  return { tom: "info", texto: `${t} ficou na Pauta e ainda não foi para o designer. ${comoMandar}` };
}
