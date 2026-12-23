"use client";

// components/conteudo/SeletorDeCliente.tsx — escolher o cliente digitando parte do nome (23/12/2026). Setas sobem e
// descem, Enter escolhe, Esc fecha. Busca sem acento e sem diferença de maiúscula.

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";

export interface OpcaoDeCliente { id: string; nome: string; detalhe?: string }

const normal = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export default function SeletorDeCliente({ opcoes, valor, onEscolher, desabilitado, motivoDesabilitado }: {
  opcoes: OpcaoDeCliente[];
  valor: string;
  onEscolher: (id: string) => void;
  desabilitado?: boolean;
  motivoDesabilitado?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState("");
  const [foco, setFoco] = useState(0);
  const caixa = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  const atual = opcoes.find((o) => o.id === valor) ?? null;

  const lista = useMemo(() => {
    const q = normal(busca.trim());
    return q ? opcoes.filter((o) => normal(o.nome).includes(q)) : opcoes;
  }, [opcoes, busca]);

  useEffect(() => { setFoco(0); }, [busca]);
  useEffect(() => {
    if (!aberto) return;
    campo.current?.focus();
    const fora = (e: MouseEvent) => { if (!caixa.current?.contains(e.target as Node)) setAberto(false); };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, [aberto]);

  const escolher = (id: string) => { onEscolher(id); setAberto(false); setBusca(""); };

  return (
    <div ref={caixa} className="relative min-w-[16rem] flex-1 sm:max-w-sm">
      <button type="button" disabled={desabilitado} title={desabilitado ? motivoDesabilitado : undefined}
        aria-haspopup="listbox" aria-expanded={aberto} aria-label={atual ? `Cliente: ${atual.nome}` : "Escolher cliente"}
        onClick={() => setAberto((a) => !a)}
        className="flex h-9 w-full items-center gap-2 rounded-lg border border-border bg-background px-3 text-left text-[13px] text-foreground outline-none transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60">
        <span className={cn("min-w-0 flex-1 truncate", !atual && "text-muted-foreground")}>{atual ? atual.nome : "Escolha o cliente…"}</span>
        <ChevronDown size={14} className="shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {aberto && (
        <div className="absolute z-30 mt-1 w-full overflow-hidden rounded-lg border border-border bg-popover shadow-xl">
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search size={14} className="shrink-0 text-muted-foreground" aria-hidden />
            <input ref={campo} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cliente…" aria-label="Buscar cliente"
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setFoco((f) => Math.min(f + 1, lista.length - 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setFoco((f) => Math.max(f - 1, 0)); }
                else if (e.key === "Enter") { e.preventDefault(); if (lista[foco]) escolher(lista[foco].id); }
                else if (e.key === "Escape") { e.preventDefault(); setAberto(false); }
              }}
              className="h-9 w-full bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground" />
          </div>
          <ul role="listbox" aria-label="Clientes" className="max-h-64 overflow-y-auto py-1">
            {lista.length === 0 && <li className="px-3 py-2 text-xs text-muted-foreground">Nenhum cliente com “{busca}”.</li>}
            {lista.map((o, i) => (
              <li key={o.id} role="option" aria-selected={o.id === valor}>
                <button type="button" onMouseEnter={() => setFoco(i)} onClick={() => escolher(o.id)}
                  className={cn("flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px]", i === foco ? "bg-accent text-foreground" : "text-foreground")}>
                  <span className="min-w-0 flex-1 truncate">{o.nome}</span>
                  {o.detalhe && <span className="shrink-0 text-[10px] text-muted-foreground">{o.detalhe}</span>}
                  {o.id === valor && <Check size={13} className="shrink-0 text-primary" aria-hidden />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
