"use client";

// components/conteudo/ConflitoDoCardModal.tsx — outra pessoa mudou o mesmo campo: as duas versões lado
// a lado e quem está salvando escolhe (Onda 2, 2.1). Nada vem marcado: escolher é a decisão da pessoa.

import { useState } from "react";
import { GitCompare } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { CAMPOS_QUE_JUNTAM, ROTULO_DO_CAMPO, type CampoDaEdicao, type CampoEmConflito, type Escolha } from "@/lib/conteudo/edicao-card";

const ROTULO: Record<Escolha, string> = { atual: "Ficar com o que está no card", minha: "Usar o que escrevi", juntar: "Juntar os dois" };

function ddmmaaaa(campo: CampoDaEdicao, v: string): string {
  return campo === "dueDate" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10).split("-").reverse().join("/") : v;
}

export default function ConflitoDoCardModal({ conflitos, onResolver, onVoltar }: {
  conflitos: CampoEmConflito[];
  onResolver: (escolhas: Partial<Record<CampoDaEdicao, Escolha>>) => Promise<unknown>;
  /** Fecha sem salvar: o que a pessoa escreveu continua no card aberto. */
  onVoltar: () => void;
}) {
  const [escolhas, setEscolhas] = useState<Partial<Record<CampoDaEdicao, Escolha>>>({});
  const [salvando, setSalvando] = useState(false);
  const faltam = conflitos.filter((c) => !escolhas[c.campo]).length;

  const confirmar = async () => {
    if (faltam || salvando) return;
    setSalvando(true);
    try { await onResolver(escolhas); } finally { setSalvando(false); }
  };

  return (
    <Dialog open onOpenChange={(aberto) => { if (!aberto && !salvando) onVoltar(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] p-0 gap-0 flex flex-col overflow-hidden">
        <div className="p-5 pr-12 border-b border-border">
          <DialogTitle className="text-lone-h2 text-foreground flex items-center gap-2"><GitCompare size={15} className="text-lone-warning" aria-hidden="true" /> Outra pessoa mudou este card</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground mt-1">Nada foi salvo ainda. Escolha o que fica em cada campo.</DialogDescription>
        </div>
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {conflitos.map((c) => (
            <fieldset key={c.campo} className="space-y-2 min-w-0">
              <legend className="text-sm font-medium text-foreground first-letter:uppercase">{ROTULO_DO_CAMPO[c.campo]}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {([["Está no card agora", c.atual], ["Você escreveu", c.seu]] as const).map(([titulo, texto]) => (
                  <div key={titulo} className="rounded-lg border border-border bg-muted/40 p-3 min-w-0">
                    <p className="text-[11px] font-medium text-muted-foreground">{titulo}</p>
                    <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-xs text-foreground leading-relaxed">{texto ? ddmmaaaa(c.campo, texto) : <span className="italic text-muted-foreground">(em branco)</span>}</p>
                  </div>
                ))}
              </div>
              <div role="radiogroup" aria-label={`O que fica em ${ROTULO_DO_CAMPO[c.campo]}`} className="flex flex-wrap gap-2">
                {(["atual", "minha", ...(CAMPOS_QUE_JUNTAM.includes(c.campo) && c.atual && c.seu ? ["juntar" as const] : [])] as Escolha[]).map((e) => (
                  <label key={e} className={cn("inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs cursor-pointer transition-colors",
                    escolhas[c.campo] === e ? "border-primary bg-primary/10 text-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground")}>
                    <input type="radio" name={`conflito-${c.campo}`} checked={escolhas[c.campo] === e} onChange={() => setEscolhas((m) => ({ ...m, [c.campo]: e }))} className="accent-primary" />
                    {ROTULO[e]}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
        <div className="p-5 border-t border-border flex flex-wrap items-center justify-end gap-2">
          <button type="button" onClick={onVoltar} disabled={salvando} className="h-9 px-4 rounded-lg text-sm text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40">Voltar a editar</button>
          <button type="button" onClick={() => void confirmar()} disabled={faltam > 0 || salvando}
            className="h-9 px-4 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 disabled:opacity-40">
            {salvando ? "Salvando…" : faltam ? `Falta escolher ${faltam}` : "Salvar com esta escolha"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
