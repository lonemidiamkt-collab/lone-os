"use client";

// components/ui/LinhaPendencia.tsx — uma pendência = uma linha que abre (dez/2026, correção 3 do Raio-X).
// Antes cada aviso era um bloco aberto, com cor e formato próprios, empilhado em cima do trabalho.
// <BandejaPendencias> junta as linhas numa caixa só e some quando nenhuma linha tem o que mostrar.

import { useId, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type TomPendencia = "atencao" | "critico" | "ok" | "neutro";

const COR: Record<TomPendencia, string> = {
  atencao: "text-lone-warning", critico: "text-lone-danger", ok: "text-lone-success", neutro: "text-muted-foreground",
};

export function BandejaPendencias({ rotulo, children, className }: { rotulo: string; children: React.ReactNode; className?: string }) {
  return (
    <section aria-label={rotulo} className={cn("divide-y divide-border overflow-hidden rounded-xl border border-border bg-card empty:hidden", className)}>
      {children}
    </section>
  );
}

interface Props {
  icone: LucideIcon;
  titulo: string;
  /** O resumo do lado direito: o número que faz a pessoa decidir se abre. */
  resumo?: React.ReactNode;
  tom?: TomPendencia;
  /** Com href, a linha leva a outra tela em vez de abrir. */
  href?: string;
  children?: React.ReactNode;
}

export default function LinhaPendencia({ icone: Icone, titulo, resumo, tom = "atencao", href, children }: Props) {
  const [aberto, setAberto] = useState(false);
  const id = useId();
  const classe = "flex min-h-11 w-full items-center gap-2.5 px-4 py-2 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
  const miolo = (
    <>
      <Icone size={15} className={cn("shrink-0", COR[tom])} aria-hidden />
      <span className="text-[13px] font-medium text-foreground">{titulo}</span>
      <span className={cn("ml-auto text-right text-xs tabular-nums", COR[tom])}>{resumo}</span>
      {href
        ? <ChevronRight size={14} className="shrink-0 text-muted-foreground" aria-hidden />
        : <ChevronDown size={14} className={cn("shrink-0 text-muted-foreground transition-transform", aberto && "rotate-180")} aria-hidden />}
    </>
  );
  if (href) return <Link href={href} className={classe}>{miolo}</Link>;
  return (
    <div>
      <button type="button" onClick={() => setAberto((v) => !v)} aria-expanded={aberto} aria-controls={id} className={classe}>{miolo}</button>
      {aberto && <div id={id} className="px-4 pb-4 pt-1">{children}</div>}
    </div>
  );
}
