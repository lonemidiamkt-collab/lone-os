"use client";

import { useEffect, useRef } from "react";

/** Esc fecha a janela pela MESMA função do X e do clique fora (a que pergunta antes de descartar). */
export function useFecharComEsc(fechar: () => void) {
  const atual = useRef(fechar);
  useEffect(() => { atual.current = fechar; });
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) atual.current(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
}
