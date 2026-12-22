"use client";

// components/social/LeituraDaMeta.tsx — o que a Meta devolveu de cada cliente na última leitura, para comparar com o
// Business Suite. A rotina lê sozinha a cada 30 min; a gestão pode pedir uma leitura na hora.

import { useState } from "react";
import { AlertTriangle, Loader, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ddmm } from "@/lib/conteudo/lacunas";
import type { DadosDaProgramacao } from "@/lib/conteudo/programacao";
import { authedFetch } from "@/lib/supabase/authed-fetch";

const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default function LeituraDaMeta({ clientes, dados, podeLer, onLido, onFechar }: {
  clientes: { id: string; nome: string; social: string | null }[];
  dados: DadosDaProgramacao;
  podeLer: boolean;
  onLido: () => Promise<void>;
  onFechar: () => void;
}) {
  const [lendo, setLendo] = useState(false);
  const meta = dados.meta ?? {};
  const ate = new Map<string, string>();
  for (const a of dados.agendados) if (a.estado === "programado" && a.data > (ate.get(a.clientId) ?? "")) ate.set(a.clientId, a.data);
  const comPost = clientes.filter((c) => meta[c.id]?.programados).length;
  const ultima = clientes.map((c) => meta[c.id]?.lidoEm ?? "").sort().at(-1);

  const ler = async () => {
    setLendo(true);
    try {
      const r = await authedFetch("/api/system/social-agendados", { method: "POST" });
      const j = await r.json().catch(() => ({}));
      await onLido();
      if (!r.ok) toast.error(j.erro || j.error || "Não consegui ler a Meta agora.");
      else toast.success(`${j.programados} posts programados em ${j.comProgramacao} clientes.${j.falhas ? ` ${j.falhas} não puderam ser lidos.` : ""}`);
    } catch {
      toast.error("Não consegui ler a Meta agora.");
    } finally {
      setLendo(false);
    }
  };

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onFechar(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Programados na Meta</DialogTitle>
          <DialogDescription>
            {ultima ? `Última leitura em ${quando(ultima)}. ${comPost} de ${clientes.length} clientes com post programado.` : "Ainda não houve leitura."}
          </DialogDescription>
        </DialogHeader>
        <ul className="divide-y divide-border">
          {clientes.map((c) => {
            const m = meta[c.id];
            const fim = ate.get(c.id);
            return (
              <li key={c.id} className="flex items-start justify-between gap-4 py-2.5 text-[13px]">
                <span className="min-w-0">
                  <span className="block truncate text-foreground">{c.nome}</span>
                  {c.social && <span className="block text-[11px] text-muted-foreground">{c.social}</span>}
                </span>
                <span className="max-w-[60%] shrink-0 text-right text-xs">
                  {m?.erro ? <span className="inline-flex items-start gap-1 text-lone-warning"><AlertTriangle size={12} className="mt-0.5 shrink-0" aria-hidden /> Não consegui ler: {m.erro}</span>
                    : m?.programados ? <span className="tabular-nums text-lone-success">{m.programados} programado{m.programados > 1 ? "s" : ""}{fim && ` até ${ddmm(fim)}`}</span>
                      : m?.lidoEm ? <span className="text-muted-foreground">{m.confiavel ? "Nada programado" : "A Meta não listou nenhum"}</span>
                        : <span className="text-muted-foreground">Ainda não lido</span>}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onFechar}>Fechar</Button>
          {podeLer && (
            <Button onClick={() => void ler()} disabled={lendo}>
              {lendo ? <Loader size={14} className="mr-1.5 animate-spin" aria-hidden /> : <RefreshCw size={14} className="mr-1.5" aria-hidden />}
              {lendo ? "Lendo a Meta" : "Ler agora"}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
