"use client";

// components/portal/LembrarAparelho.tsx — guarda no aparelho que este link abriu (11/12/2026).
// Chama app/portal/[token]/lembrar/route.ts, que confere o link e grava o cookie httpOnly de /portal. Se depois um
// link antigo do grupo chegar cortado neste aparelho, a página abre o link inteiro (lib/portal/link-cortado.ts).
// Não desenha nada e falha calada: a memória é um atalho, o painel não depende dela.

import { useEffect } from "react";

export default function LembrarAparelho({ token }: { token: string }) {
  useEffect(() => {
    fetch(`/portal/${encodeURIComponent(token)}/lembrar`, { method: "POST", credentials: "same-origin", keepalive: true }).catch(() => {});
  }, [token]);
  return null;
}
