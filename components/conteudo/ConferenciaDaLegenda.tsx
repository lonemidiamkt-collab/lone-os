"use client";

// A conferência da legenda (lib/conteudo/conferir-legenda.ts) na tela: o que precisa de atenção
// primeiro, o que está certo recolhido. Não bloqueia nada — quem decide é o social.

import { useState } from "react";
import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import type { ResultadoConferencia } from "@/lib/conteudo/conferir-legenda";

export default function ConferenciaDaLegenda({ conferencia }: { conferencia: ResultadoConferencia }) {
  const [verTudo, setVerTudo] = useState(false);
  const problemas = conferencia.itens.filter((i) => i.nivel !== "ok");
  const certos = conferencia.itens.filter((i) => i.nivel === "ok");
  return (
    <div className="rounded-md border border-border bg-card p-2 space-y-1.5" aria-label="Conferência da legenda">
      <p className="text-[11px] font-medium text-foreground">
        {problemas.length ? `Conferência: ${problemas.length} ponto${problemas.length > 1 ? "s" : ""} para olhar` : "Conferência: tudo certo"}
      </p>
      <ul className="space-y-1">
        {problemas.map((i) => (
          <li key={i.codigo + i.texto} className="flex items-start gap-1.5 text-[11px] leading-snug">
            {i.nivel === "erro"
              ? <XCircle size={12} className="mt-0.5 shrink-0 text-destructive" aria-label="Corrigir" />
              : <AlertTriangle size={12} className="mt-0.5 shrink-0 text-lone-warning" aria-label="Atenção" />}
            <span className="text-foreground">{i.texto}</span>
          </li>
        ))}
        {verTudo && certos.map((i) => (
          <li key={i.codigo} className="flex items-start gap-1.5 text-[11px] leading-snug text-muted-foreground">
            <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-lone-success" aria-hidden /> {i.texto}
          </li>
        ))}
      </ul>
      {certos.length > 0 && (
        <button type="button" onClick={() => setVerTudo((v) => !v)} className="text-[10px] text-muted-foreground hover:text-foreground underline">
          {verTudo ? "Esconder o que está certo" : `Ver o que está certo (${certos.length})`}
        </button>
      )}
    </div>
  );
}
