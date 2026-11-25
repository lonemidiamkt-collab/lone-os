"use client";

// Preparo de imagem com o "Convertendo 2 de 5…" para a tela. `convertendo` ≠ null trava o botão de
// enviar: senão a pessoa envia antes de a foto do iPhone entrar na lista.

import { useCallback, useRef, useState } from "react";
import { prepararImagens, textoConvertendo, type Preparo } from "@/lib/upload/preparar-imagens";

export function usePrepararImagens(opcoes: { manterOriginal?: boolean } = {}) {
  const [convertendo, setConvertendo] = useState<string | null>(null);
  const emAndamento = useRef(0);
  const manterOriginal = !!opcoes.manterOriginal;

  const preparar = useCallback(async (arquivos: readonly File[]): Promise<Preparo> => {
    emAndamento.current++;
    try {
      return await prepararImagens(arquivos, {
        manterOriginal,
        aoProgredir: (n, total) => setConvertendo(textoConvertendo(n, total)),
      });
    } finally {
      emAndamento.current--;
      if (!emAndamento.current) setConvertendo(null);
    }
  }, [manterOriginal]);

  return { preparar, convertendo };
}
