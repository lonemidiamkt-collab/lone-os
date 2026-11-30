"use client";

// Preparo de imagem com o "Convertendo 2 de 5…" para a tela. `convertendo` ≠ null trava o botão de
// enviar: senão a pessoa envia antes de a foto do iPhone entrar na lista.

import { useCallback, useRef, useState } from "react";
import { prepararImagens, textoConvertendo, type Preparo } from "@/lib/upload/preparar-imagens";

export function usePrepararImagens(opcoes: { manterOriginal?: boolean } = {}) {
  const [convertendo, setConvertendo] = useState<string | null>(null);
  const emAndamento = useRef(0);
  // Na ordem em que chegaram: um PNG colado depois não passa na frente do HEIC que ainda converte (carrossel).
  const fila = useRef<Promise<unknown>>(Promise.resolve());
  const manterOriginal = !!opcoes.manterOriginal;

  const preparar = useCallback(async (arquivos: readonly File[]): Promise<Preparo> => {
    emAndamento.current++;
    const vez = fila.current.then(() => prepararImagens(arquivos, {
      manterOriginal,
      aoProgredir: (n, total) => setConvertendo(textoConvertendo(n, total)),
    }));
    fila.current = vez.catch(() => undefined);
    try {
      return await vez;
    } finally {
      emAndamento.current--;
      if (!emAndamento.current) setConvertendo(null);
    }
  }, [manterOriginal]);

  return { preparar, convertendo };
}
