"use client";

// components/conteudo/CancelarEntrega.tsx — "Cancelar esta entrega" (Onda 4, 4.11): entregou o arquivo errado e o social
// ainda não conferiu. Some sozinho quando não dá mais (lib/conteudo/cancelar-entrega.ts).

import { useRef, useState } from "react";
import { Loader, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { chamar } from "@/lib/api/chamar";
import { trilha } from "@/lib/obs/trilha";
import { novoOperationId } from "@/lib/ops/entregar-arte";
import { porQueNaoCancela } from "@/lib/conteudo/cancelar-entrega";
import { entregaAtualDoCard } from "@/lib/conteudo/avaliacao";
import { marcarMutacao, useContentStore, type EstadoDoServidor } from "@/stores/useContentStore";
import { useRole } from "@/lib/context/RoleContext";
import type { CardAttachment, ContentCard } from "@/lib/types";

export default function CancelarEntrega({ card, className }: { card: ContentCard; className?: string }) {
  const { role, currentUser } = useRole();
  const [indo, setIndo] = useState(false);
  // A mesma entrega, o mesmo id: clique repetido (rede caiu) não cancela a versão anterior também.
  const operacao = useRef<{ entrega: string; id: string } | null>(null);
  const entrega = entregaAtualDoCard(card);
  if (!entrega || porQueNaoCancela({ ...card, entregaAtualId: entrega }, role, currentUser)) return null;

  const cancelar = async () => {
    if (indo || !window.confirm("Cancelar esta entrega? A versão anterior volta a valer; se não houver, o card volta para o designer. As artes continuam no card.")) return;
    setIndo(true);
    if (operacao.current?.entrega !== entrega) operacao.current = { entrega, id: novoOperationId() };
    const r = await chamar<EstadoDoServidor & { frase: string; entregaAtualId: string | null; anexos: CardAttachment[] | null }>("/api/ops/cancelar-entrega", { cardId: card.id, entregaId: entrega, operationId: operacao.current.id });
    setIndo(false);
    if (!r.ok || !r.data) {
      trilha("cancelar-entrega:erro", { card: card.id, status: r.status });
      if (r.status === 409) void useContentStore.getState().refresh();
      toast.error(r.erro ?? "Não consegui cancelar a entrega.", { duration: 9000 });
      return;
    }
    const d = r.data;
    useContentStore.getState().aplicarDoServidor({ card: d.card, pedido: d.pedido });
    marcarMutacao();
    useContentStore.setState((s) => ({
      contentCards: s.contentCards.map((c) => c.id === card.id ? { ...c, entregaAtualId: d.entregaAtualId, ...(d.anexos ? { cardAttachments: d.anexos } : {}) } : c),
    }));
    toast.success(d.frase);
  };

  return (
    <button type="button" disabled={indo} onClick={() => void cancelar()} className={className}>
      {indo ? <Loader size={13} className="animate-spin" aria-hidden="true" /> : <Undo2 size={13} aria-hidden="true" />} {indo ? "Cancelando…" : "Cancelar esta entrega"}
    </button>
  );
}
