"use client";

// O card aberto na página. O link (?card=, de um aviso) nunca abre por cima de um card já aberto: o texto digitado nele
// se perderia ou apareceria no outro. Espera a pessoa fechar (Onda 3, 3.7).

import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import type { ContentCard } from "@/lib/types";

export function useCardAberto() {
  const [card, setCard] = useState<ContentCard | null>(null);
  const aberto = useRef(card);
  aberto.current = card;
  const proximo = useRef<ContentCard | null>(null);

  const abrirPeloLink = useCallback((c: ContentCard) => {
    if (aberto.current && aberto.current.id !== c.id) {
      proximo.current = c;
      toast.info(`“${c.title}” abre quando você fechar este card.`);
    } else setCard(c);
  }, []);
  const fechar = useCallback(() => { const p = proximo.current; proximo.current = null; setCard(p); }, []);

  return { card, setCard, abrirPeloLink, fechar };
}
