"use client";

// components/social/InformarProgramacao.tsx — "programado até": uma data para um ou vários clientes.
// Opcional: quem programou o mês abre e salva — já vem com todo mundo marcado e o fim do mês escolhido.

import { useState } from "react";
import { Loader } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { ddmm, segundaDaSemana } from "@/lib/conteudo/lacunas";
import { somarDias } from "@/lib/conteudo/no-ar";
import { fimDoMes, type ItemProgramacao } from "@/lib/conteudo/programacao";

export interface ClienteParaProgramar { id: string; nome: string; ate: string | null }

export default function InformarProgramacao({ clientes, inicial, sugerirTodos, hoje, salvando, onSalvar, onFechar }: {
  clientes: ClienteParaProgramar[];
  /** O cliente clicado; vazio = a janela para todos. */
  inicial: string[];
  /** Na janela para todos, já marca quem não chega à data sugerida (quadro de um social só). */
  sugerirTodos: boolean;
  hoje: string;
  salvando: boolean;
  onSalvar: (itens: ItemProgramacao[]) => Promise<boolean>;
  onFechar: () => void;
}) {
  const [sugestao] = useState(() => {
    const fim = fimDoMes(hoje);
    const falta = (d: string) => clientes.filter((c) => !c.ate || c.ate < d).map((c) => c.id); // quem já vai além não encurta
    return falta(fim).length ? { data: fim, ids: falta(fim) } : { data: fimDoMes(hoje, 1), ids: falta(fimDoMes(hoje, 1)) };
  });
  const [marcados, setMarcados] = useState(() => new Set(inicial.length || !sugerirTodos ? inicial : sugestao.ids));
  const [ate, setAte] = useState(() => (inicial.length === 1 && clientes.find((c) => c.id === inicial[0])?.ate) || (inicial.length ? "" : sugestao.data));
  const domingo = somarDias(segundaDaSemana(hoje), 6);
  const atalhos = [
    { rotulo: "Fim da semana", data: domingo },
    { rotulo: "Próxima semana", data: somarDias(domingo, 7) },
    { rotulo: "Fim do mês", data: fimDoMes(hoje) },
    { rotulo: "Mês que vem", data: fimDoMes(hoje, 1) },
  ];
  const todos = clientes.length > 0 && marcados.size === clientes.length;
  const temData = clientes.some((c) => marcados.has(c.id) && c.ate);
  const enviar = async (valor: string | null) => {
    if (await onSalvar([...marcados].map((clientId) => ({ clientId, ate: valor })))) onFechar();
  };

  return (
    <Dialog open onOpenChange={(v) => { if (!v && !salvando) onFechar(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Até quando está programado?</DialogTitle>
          <DialogDescription>{inicial.length || !sugerirTodos ? "Informe o último dia com post já programado." : "Já marquei todos até o fim do mês. Desmarque quem não está programado."}</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {atalhos.map((a) => (
              <button key={a.rotulo} type="button" aria-pressed={ate === a.data} onClick={() => setAte(a.data)}
                className={cn("rounded-lg border px-3 py-1.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  ate === a.data ? "border-foreground bg-accent text-foreground" : "border-border text-muted-foreground hover:text-foreground")}>
                {a.rotulo} <span className="tabular-nums">{ddmm(a.data)}</span>
              </button>
            ))}
          </div>
          <label className="flex items-center gap-3 text-xs text-muted-foreground">
            Outra data
            <input type="date" value={ate} max={somarDias(hoje, 180)} onChange={(e) => setAte(e.target.value)}
              className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          </label>
        </div>

        <fieldset className="min-w-0">
          <legend className="sr-only">Clientes</legend>
          <label className="flex cursor-pointer items-center gap-3 border-b border-border px-1 pb-2 text-[13px] font-medium text-foreground">
            <input type="checkbox" checked={todos} onChange={() => setMarcados(todos ? new Set() : new Set(clientes.map((c) => c.id)))} className="h-4 w-4 accent-[var(--acao)]" />
            Todos os {clientes.length} clientes
          </label>
          <ul className="max-h-64 overflow-y-auto">
            {clientes.map((c) => (
              <li key={c.id}>
                <label className="flex cursor-pointer items-center gap-3 rounded-lg px-1 py-2 text-[13px] text-foreground hover:bg-muted">
                  <input type="checkbox" checked={marcados.has(c.id)} className="h-4 w-4 shrink-0 accent-[var(--acao)]"
                    onChange={() => setMarcados((m) => { const n = new Set(m); if (!n.delete(c.id)) n.add(c.id); return n; })} />
                  <span className="min-w-0 flex-1 truncate">{c.nome}</span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{c.ate ? `até ${ddmm(c.ate)}` : "não informado"}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {temData && <Button variant="ghost" size="sm" disabled={salvando} onClick={() => void enviar(null)} className="mr-auto">Retirar a data</Button>}
          <Button variant="outline" size="sm" disabled={salvando} onClick={onFechar}>Cancelar</Button>
          <Button size="sm" disabled={salvando || !ate || marcados.size === 0} onClick={() => void enviar(ate)}>
            {salvando && <Loader size={13} className="mr-1.5 animate-spin" aria-hidden />}
            {marcados.size > 0 ? `Salvar para ${marcados.size} cliente${marcados.size > 1 ? "s" : ""}` : "Escolha os clientes"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
