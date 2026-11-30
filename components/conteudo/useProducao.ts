"use client";

// components/conteudo/useProducao.ts — o que a tela faz quando alguém move um card ou mexe na arte.
// Uma regra só (lib/conteudo/producao.ts → planejarMovimento), usada pelo quadro, pelo seletor de
// etapa do card e pelo card aberto. Quem precisa de dado extra (arquivos, motivo) recebe de volta
// o pedido para abrir o modal certo.

import { toast } from "sonner";
import { useContentStore } from "@/stores/useContentStore";
import { useRole } from "@/lib/context/RoleContext";
import { infoEtapa, statusDaEtapa, statusNaEtapa, type Etapa } from "@/lib/conteudo/etapas";
import { avisoDoPedidoDeArte, papelPode, planejarMovimento, ROTULO_ESTADO_DESIGN, type AcaoDesign, type Movimento } from "@/lib/conteudo/producao";
import { pedidoDoCard, paraPedidoDesign } from "@/lib/conteudo/quadro";
import type { ContentCard } from "@/lib/types";

/** O que o chamador precisa abrir depois de um movimento. */
export type Pendencia = null | { tipo: "entregar"; card: ContentCard } | { tipo: "alteracao"; card: ContentCard }
  /** Agendado/No ar sem arte entregue: confirma e diz por quê (4.7). */
  | { tipo: "sem_arte"; card: ContentCard; destino: Etapa; aprovar?: boolean };

const SUCESSO: Partial<Record<AcaoDesign["tipo"], (titulo: string) => string>> = {
  iniciar: (t) => `Você pegou "${t}".`,
  pedir_alteracao: (t) => `"${t}" voltou pro designer com o pedido de alteração.`,
  bloquear: (t) => `"${t}" foi devolvido ao social.`,
  desbloquear: (t) => `"${t}" voltou pra fila do designer.`,
  cancelar_pedido: (t) => `Pedido de arte de "${t}" cancelado — o card voltou pra Pauta.`,
};

/** Quanto tempo o "Desfazer" do pedido de arte fica na tela. */
const DESFAZER_MS = 10_000;

export function useProducao() {
  const { role, currentUser } = useRole();
  const pedidos = useContentStore((s) => s.designRequests);
  const updateContentCard = useContentStore((s) => s.updateContentCard);
  const transicaoDesign = useContentStore((s) => s.transicaoDesign);

  /** Planeja o arraste do card para `destino` (sem executar). */
  const planejar = (card: ContentCard, destino: Etapa): Movimento => planejarMovimento(
    {
      id: card.id, status: card.status, archivedAt: card.archivedAt ?? null, dueDate: card.dueDate ?? null,
      designRequestId: card.designRequestId ?? null, designerDeliveredAt: card.designerDeliveredAt ?? null,
      alteracaoPendenteEm: card.alteracaoPendenteEm ?? null,
    },
    paraPedidoDesign(pedidoDoCard(card, pedidos)),
    destino,
    role,
  );

  /** Uma ação na arte (servidor). true = deu certo. A falha vira toast com a frase do servidor. */
  const acao = async (card: ContentCard, a: AcaoDesign, extras?: { briefing?: string | null }): Promise<boolean> => {
    try {
      const r = await transicaoDesign(card.id, a, extras);
      if (r.card?.archivedAt) return true;
      if (a.tipo === "pedir_arte") {
        if (r.semEfeito) { toast.info(`"${card.title}" já estava com o designer.`); return true; }
        const aviso = avisoDoPedidoDeArte({ titulo: card.title, cliente: card.clientName, semDesigner: r.semDesigner, designer: r.designer, atribuicao: r.atribuicao });
        // DESFAZER (24/10/2026, 2.6): pedir arte por engano não tinha volta para o social. Por alguns
        // segundos o aviso oferece desfazer; depois, "Cancelar pedido" no card enquanto ninguém começou.
        // Só o pedido que ESTE clique abriu: desfazer um pedido reaberto apagaria o histórico dele.
        const podeDesfazer = !!r.pedidoCriado && papelPode(role, "cancelar_pedido");
        const opcoes = {
          duration: podeDesfazer || aviso.tom === "aviso" ? DESFAZER_MS : undefined,
          action: podeDesfazer ? { label: "Desfazer", onClick: () => { void desfazerPedido(card); } } : undefined,
        };
        if (aviso.tom === "aviso") toast.warning(aviso.texto, opcoes);
        else toast.success(aviso.texto, opcoes);
        return true;
      }
      const msg = SUCESSO[a.tipo]?.(card.title);
      if (!msg) return true;
      // Pegar e devolver também se desfazem (Onda 4, 4.11): só o que ESTE clique fez.
      const voltar: { acao: AcaoDesign; extras?: { desassumir?: boolean }; ok: string } | null =
        a.tipo === "iniciar" && r.comecou && papelPode(role, "soltar") ? { acao: { tipo: "soltar" }, extras: { desassumir: !!r.assumiu }, ok: `"${card.title}" voltou para a fila.` }
        : a.tipo === "bloquear" && !r.semEfeito && statusNaEtapa(card.status, "com_designer") && papelPode(role, "desbloquear") ? { acao: { tipo: "desbloquear" }, ok: `Devolução desfeita — "${card.title}" continua com o designer.` }
        : null;
      toast.success(msg, voltar ? { duration: DESFAZER_MS, action: { label: "Desfazer", onClick: () => { void desfazer(card, voltar); } } } : undefined);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não consegui mexer na arte.");
      return false;
    }
  };

  const desfazer = async (card: ContentCard, v: { acao: AcaoDesign; extras?: { desassumir?: boolean }; ok: string }) => {
    try {
      await transicaoDesign(card.id, v.acao, v.extras);
      toast.success(v.ok);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não consegui desfazer.");
    }
  };

  /** O "Desfazer" do pedido de arte: cancela o pedido (o servidor recusa se o designer já pegou). */
  const desfazerPedido = async (card: ContentCard) => {
    try {
      await transicaoDesign(card.id, { tipo: "cancelar_pedido" });
      toast.success(`Pedido desfeito — "${card.title}" voltou pra Pauta.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não consegui desfazer o pedido.");
    }
  };

  /**
   * Move o card para `destino`. Devolve o que ainda falta a pessoa fazer (anexar a arte, dizer o
   * motivo da alteração) — ou null quando já está feito (ou foi recusado, com o motivo no toast).
   */
  const mover = async (card: ContentCard, destino: Etapa): Promise<Pendencia> => {
    const mov = planejar(card, destino);
    switch (mov.tipo) {
      case "nada": return null;
      case "recusar": toast.error(mov.motivo); return null;
      case "entregar": return { tipo: "entregar", card };
      case "alteracao": return { tipo: "alteracao", card };
      case "design": await acao(card, mov.acao); return null;
      case "confirmar_sem_arte": return { tipo: "sem_arte", card, destino };
      case "status": await trocar(card, mov.status, destino); return null;
    }
  };

  /** Só a etapa: hora, nome e os outros carimbos são do servidor (4.4). true = gravou. */
  const trocar = async (card: ContentCard, status: ContentCard["status"], destino: Etapa, semArteMotivo?: string): Promise<boolean> => {
    try {
      await updateContentCard(card.id, { status }, semArteMotivo ? { semArteMotivo } : undefined);
      toast.success(`"${card.title}" → ${infoEtapa(destino).rotulo}.`);
      return true;
    } catch { return false; } // o store já avisou e desfez
  };

  /** Depois do motivo: leva o card sem arte para Agendado/No ar. */
  const moverSemArte = (card: ContentCard, destino: Etapa, motivo: string) => trocar(card, statusDaEtapa(destino), destino, motivo);

  return { mover, moverSemArte, acao, planejar, papel: role, eu: currentUser, rotuloEstado: ROTULO_ESTADO_DESIGN };
}
