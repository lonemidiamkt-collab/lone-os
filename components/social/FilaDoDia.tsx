"use client";

// components/social/FilaDoDia.tsx — o que o social faz agora (dez/2026): cinco filas por AÇÃO, não por
// etapa. Escolhe a fila, vê os cards e resolve. Regras em lib/conteudo/semana-social.ts.

import { useState } from "react";
import { CalendarCheck, Check, Eye, MessageCircle, ShieldCheck, Undo2, type LucideIcon } from "lucide-react";
import SignedImage from "@/components/shared/SignedImage";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { rotuloDoStatus } from "@/lib/conteudo/etapas";
import { ddmm } from "@/lib/conteudo/lacunas";
import { DIAS_PARADO, diasNaEtapa, type FilaDoDia as Fila, type GrupoDaFila } from "@/lib/conteudo/semana-social";
import type { ItemQuadro } from "@/lib/conteudo/quadro";
import type { ContentCard } from "@/lib/types";

const INFO: Record<GrupoDaFila, { rotulo: string; icone: LucideIcon; acao: string; vazio: string }> = {
  hoje: { rotulo: "Sai hoje", icone: CalendarCheck, acao: "Abrir", vazio: "Nenhum post marcado para hoje." },
  travados: { rotulo: "Travados no designer", icone: Undo2, acao: "Resolver", vazio: "Nada travado no designer." },
  conferir: { rotulo: "Artes para conferir", icone: Eye, acao: "Conferir", vazio: "Nenhuma arte esperando você." },
  cobrar: { rotulo: "Esperando o cliente", icone: MessageCircle, acao: "Abrir", vazio: "Nenhum cliente devendo resposta." },
  confirmar: { rotulo: "Confirmar que foi ao ar", icone: ShieldCheck, acao: "Confirmar", vazio: "Tudo confirmado." },
};
const LIMITE = 5;

function detalhe(it: ItemQuadro, grupo: GrupoDaFila, agoraMs: number): { texto: string; alerta: boolean } {
  const dias = diasNaEtapa(it.card, agoraMs);
  const ha = dias === null ? "" : dias === 0 ? "desde hoje" : `há ${dias} dia${dias > 1 ? "s" : ""}`;
  if (grupo === "hoje") {
    const pronto = it.etapa === "agendado";
    return { texto: `${rotuloDoStatus(it.card.status)}${it.card.dueTime ? ` · ${it.card.dueTime.slice(0, 5)}` : ""}`, alerta: !pronto };
  }
  if (grupo === "travados") {
    if (it.estado === "bloqueado") return { texto: `Devolvido: ${it.card.blockedReason || ha}`, alerta: true };
    return { texto: `Arte atrasada${it.designer ? ` · ${it.designer.split(" ")[0]}` : ""}`, alerta: true };
  }
  if (grupo === "confirmar") return { texto: it.card.dueDate ? `Era para ${ddmm(it.card.dueDate)}` : "Sem data", alerta: false };
  return { texto: grupo === "conferir" ? `Entregue ${ha}`.trim() : `Com o cliente ${ha}`.trim(), alerta: (dias ?? 0) >= 2 };
}

export default function FilaDoDia({ filas, agoraMs, onAbrir, onConfirmar }: {
  filas: Fila[];
  agoraMs: number;
  onAbrir: (card: ContentCard) => void;
  onConfirmar: (card: ContentCard) => void;
}) {
  const [escolhida, setEscolhida] = useState<GrupoDaFila | null>(null);
  const [todos, setTodos] = useState(false);
  // Sem escolha, abre na primeira que tem trabalho vivo; só parados fica para depois.
  const atual = filas.find((f) => f.id === escolhida) ?? filas.find((f) => f.itens.length > f.parados) ?? filas.find((f) => f.itens.length > 0) ?? filas[0];
  const info = INFO[atual.id];
  const visiveis = todos ? atual.itens : atual.itens.slice(0, LIMITE);

  return (
    <section aria-label="O que fazer agora" className="overflow-hidden rounded-xl border border-border bg-card">
      <div role="tablist" aria-label="Filas do dia" className="grid grid-cols-2 gap-px bg-border sm:grid-cols-3 lg:grid-cols-5">
        {filas.map((f) => {
          const { rotulo, icone: Icone } = INFO[f.id];
          const ativa = f.id === atual.id;
          return (
            <button key={f.id} type="button" role="tab" aria-selected={ativa} aria-controls="painel-fila"
              onClick={() => { setEscolhida(f.id); setTodos(false); }}
              className={cn("relative flex flex-col items-start max-lg:last:col-span-2 gap-1 bg-card px-4 py-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                ativa ? "bg-accent" : "hover:bg-accent/50")}>
              {ativa && <span className="absolute inset-x-0 top-0 h-0.5 bg-[var(--acao)]" aria-hidden />}
              <span className="flex w-full items-center gap-1.5 text-xs text-muted-foreground"><Icone size={13} className="shrink-0" aria-hidden /> <span className="truncate">{rotulo}</span></span>
              <span className="flex items-baseline gap-2">
                <span className={cn("text-2xl font-semibold tabular-nums leading-none", f.itens.length ? "text-foreground" : "text-muted-foreground")}>{f.itens.length}</span>
                {f.parados > 0 && <span className="text-[11px] text-muted-foreground" title={`Parados há ${DIAS_PARADO} dias ou mais`}>{f.parados} parado{f.parados > 1 ? "s" : ""}</span>}
              </span>
            </button>
          );
        })}
      </div>

      <div id="painel-fila" role="tabpanel" aria-label={info.rotulo} className="border-t border-border">
        {atual.itens.length === 0 ? (
          <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground"><Check size={15} className="text-lone-success" aria-hidden /> {info.vazio}</p>
        ) : (
          <ul className="divide-y divide-border">
            {visiveis.map((it) => {
              const d = detalhe(it, atual.id, agoraMs);
              return (
                <li key={it.card.id} className="flex items-center gap-3 px-4 py-2.5">
                  <button type="button" onClick={() => onAbrir(it.card)} aria-label={`Abrir ${it.card.title}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-[10px] text-muted-foreground">
                      {it.card.imageUrl ? <SignedImage src={it.card.imageUrl} alt="" className="h-full w-full object-cover" /> : "Sem arte"}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium text-foreground">{it.card.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{[it.card.clientName, it.card.format, it.card.dueDate && `post ${ddmm(it.card.dueDate)}`].filter(Boolean).join(" · ")}</span>
                    </span>
                  </button>
                  <span className={cn("hidden max-w-[260px] truncate text-xs tabular-nums sm:block", d.alerta ? "text-lone-warning" : "text-muted-foreground")}>{d.texto}</span>
                  <Button size="sm" variant="outline" onClick={() => (atual.id === "confirmar" ? onConfirmar : onAbrir)(it.card)}>{info.acao}</Button>
                </li>
              );
            })}
          </ul>
        )}
        {atual.itens.length > LIMITE && (
          <button type="button" onClick={() => setTodos((v) => !v)} className="w-full border-t border-border py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground">
            {todos ? "Mostrar menos" : `Ver todos os ${atual.itens.length}`}
          </button>
        )}
      </div>
    </section>
  );
}
