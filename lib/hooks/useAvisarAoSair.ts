"use client";

import { useEffect } from "react";

/** F5, fechar a aba ou trocar de endereço com algo não salvo: o navegador pergunta (Onda 2, 2.8). */
export function useAvisarAoSair(temAlgo: boolean) {
  useEffect(() => {
    if (!temAlgo) return;
    const perguntar = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", perguntar);
    return () => window.removeEventListener("beforeunload", perguntar);
  }, [temAlgo]);
}
