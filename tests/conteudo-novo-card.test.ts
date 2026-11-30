// O "Novo Conteúdo" do social (lib/conteudo/novo-card.ts): o card criado chega à fila do designer.
// Chamado de 30/11/2026: o social criou o card de um post do dia, achou que tinha mandado ao designer, e
// o designer não viu — o card nasceu na Pauta, sem pedido de arte. Nomes inventados.
import { describe, it, expect } from "vitest";
import { avisoDoCardNaPauta, planoDoNovoCard, textoMandarAoDesigner } from "@/lib/conteudo/novo-card";
import { planejarTransicao } from "@/lib/conteudo/producao";
import { montarFila } from "@/lib/conteudo/fila-designer";
import { montarItens, passaNoFiltro } from "@/lib/conteudo/quadro";
import type { ContentCard, DesignRequest } from "@/lib/types";

const HOJE = "2026-11-30";
const clientes = [{ id: "k1", assignedDesigner: "Renato Prado" }];

/** O card como o modal grava. */
function cardCriado(status: ContentCard["status"]): ContentCard {
  return {
    id: "c1", title: "SEG 30 - TELHA", clientId: "k1", clientName: "Loja Exemplo", socialMedia: "Bia Social",
    status, priority: "medium", format: "Post", dueDate: HOJE, dueTime: "15:30",
  } as ContentCard;
}

/** O que a transição "pedir_arte" grava (o mesmo plano que o servidor executa). */
function pedirArte(card: ContentCard): { card: ContentCard; pedido: DesignRequest } {
  const r = planejarTransicao({ tipo: "pedir_arte" }, {
    id: card.id, status: card.status, archivedAt: null, dueDate: card.dueDate ?? null, designRequestId: null,
    designerDeliveredAt: null, alteracaoPendenteEm: null,
  }, null, `${HOJE}T17:11:25Z`);
  if (!r.ok) throw new Error(r.erro);
  const pedido = {
    id: "p1", title: `Arte: ${card.title}`, clientId: "k1", clientName: card.clientName, requestedBy: "Bia Social",
    priority: "medium", status: "queued", format: "Post", briefing: "", contentCardId: card.id, assignedDesigner: "Renato Prado",
  } as DesignRequest;
  return { card: { ...card, status: r.plano.card.status as ContentCard["status"], designRequestId: pedido.id }, pedido };
}

function naFilaDe(designer: string, cards: ContentCard[], pedidos: DesignRequest[]) {
  const itens = montarItens(cards, pedidos, clientes).filter((it) => passaNoFiltro(it, { pessoa: designer, modo: "designer" }));
  return montarFila(itens, { hoje: HOJE }).find((c) => c.id === "na_fila")!.itens.map((it) => it.card.id);
}

describe("o card do Novo Conteúdo chega ao designer", () => {
  it("o defeito: card na Pauta, sem pedido de arte, não está na fila do designer", () => {
    expect(naFilaDe("Renato Prado", [cardCriado("ideas")], [])).toEqual([]);
  });

  it("marcado por padrão: o plano pede a arte, e depois do pedido o card está na fila do designer do cliente", () => {
    const plano = planoDoNovoCard({ mandarAoDesigner: true });
    expect(plano).toEqual({ status: "ideas", pedirArte: true });
    const { card, pedido } = pedirArte(cardCriado(plano.status));
    expect(card.status).toBe("in_production");
    expect(naFilaDe("Renato Prado", [card], [pedido])).toEqual(["c1"]);
    expect(naFilaDe("Outro Designer", [card], [pedido])).toEqual([]);
  });

  it("desmarcado: fica na Pauta e a tela diz que o designer ainda não vê", () => {
    expect(planoDoNovoCard({ mandarAoDesigner: false })).toEqual({ status: "ideas", pedirArte: false });
    const a = avisoDoCardNaPauta({ titulo: "SEG 30 - TELHA", motivo: "escolha" });
    expect(a.tom).toBe("info");
    expect(a.texto).toContain("ainda não foi para o designer");
    expect(a.texto).toContain("Com o designer");
  });

  it("criou mas o pedido não abriu: falha aparece como falha, com o que fazer", () => {
    const a = avisoDoCardNaPauta({ titulo: "SEG 30 - TELHA", motivo: "falhou" });
    expect(a.tom).toBe("aviso");
    expect(a.texto).toContain("foi criado, mas ficou na Pauta");
    expect(a.texto).toContain("Pedir arte");
  });

  it("a caixa diz de quem é a fila; sem designer na ficha, diz como o sistema escolhe", () => {
    expect(textoMandarAoDesigner(" Renato Prado ").dica).toBe("Vai para a fila de Renato Prado.");
    expect(textoMandarAoDesigner(null).dica).toContain("não tem designer na ficha");
  });
});
