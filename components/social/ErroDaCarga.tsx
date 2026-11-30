"use client";

// components/social/ErroDaCarga.tsx — esta parte NÃO carregou (onboarding, acessos, marca). Não é "nenhum" (Onda 2).

import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { useOperationalStore } from "@/stores/useOperationalStore";

export default function ErroDaCarga({ oQue, motivo }: { oQue: string; motivo: string | null }) {
  const recarregar = useOperationalStore((s) => s.recarregar);
  const [tentando, setTentando] = useState(false);
  if (!motivo) return null;
  const tentar = async () => { setTentando(true); try { await recarregar(); } finally { setTentando(false); } };
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-lone-danger-border bg-lone-danger-bg px-4 py-3">
      <p className="text-sm text-lone-danger">Não consegui carregar {oQue} ({motivo}). O que aparece aqui pode estar incompleto.</p>
      <button type="button" onClick={() => void tentar()} disabled={tentando}
        className="inline-flex items-center gap-1.5 rounded-lg border border-lone-danger-border bg-card px-3 py-1.5 text-xs font-medium text-lone-danger hover:opacity-90 disabled:opacity-60">
        <RotateCcw size={12} aria-hidden="true" className={tentando ? "animate-spin" : undefined} /> {tentando ? "Tentando…" : "Tentar de novo"}
      </button>
    </div>
  );
}
