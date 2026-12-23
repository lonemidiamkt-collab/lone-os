"use client";

// components/conteudo/MotivoModal.tsx — a pergunta "por quê?" antes de uma transição que precisa de
// motivo: pedir alteração da arte (social), devolver o card ao social (designer) e levar para Agendado/No ar sem arte.

import { useState } from "react";
import { ImageOff, RotateCcw, Undo2 } from "lucide-react";
import { podeDescartar } from "@/lib/ui/descarte";
import { CATEGORIAS_AJUSTE, CAUSAS_AJUSTE, type CategoriaAjuste, type CausaAjuste } from "@/lib/conteudo/ajustes";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/** Motivos prontos de devolução — os mesmos que o designer usava no quadro antigo. */
export const MOTIVOS_DEVOLUCAO = [
  "Falta de dados / briefing incompleto",
  "Texto/copy muito longo ou inadequado",
  "Referência visual ruim ou ausente",
  "Aguardando aprovação prévia",
  "Assets do cliente não recebidos",
  "Formato/dimensão indefinido",
];

/** Motivos prontos de post sem arte. */
export const MOTIVOS_SEM_ARTE = ["Post só de texto", "Repost ou compartilhamento", "O cliente mandou a arte pronta por fora"];

export type TipoMotivo = "alteracao" | "devolver" | "sem_arte";

/** Só no "pedir alteração": o que o social marcou (o registro da entrega). Vazio = a IA classifica depois. */
export interface ExtraDoMotivo { categorias: CategoriaAjuste[]; causa: CausaAjuste | null }

const TEXTOS: Record<TipoMotivo, { titulo: string; ajuda: string; placeholder: string; botao: string }> = {
  alteracao: {
    titulo: "Pedir alteração da arte",
    ajuda: "O card volta pro designer com este pedido. A entrega anterior fica no histórico.",
    placeholder: "O que precisa mudar? Ex.: trocar a foto do produto, preço errado no rodapé…",
    botao: "Mandar pro designer",
  },
  devolver: {
    titulo: "Devolver ao social",
    ajuda: "O card fica marcado como bloqueado até o social resolver. Ele é avisado.",
    placeholder: "Ou descreva o que está faltando…",
    botao: "Devolver card",
  },
  sem_arte: {
    titulo: "Este card não tem arte entregue",
    ajuda: "Dá para seguir sem arte. Diga por quê — fica no card, com o seu nome.",
    placeholder: "Ou escreva o motivo…",
    botao: "Seguir sem arte",
  },
};

export default function MotivoModal({ tipo, tituloCard, onConfirmar, onClose, inicial }: {
  tipo: TipoMotivo;
  tituloCard: string;
  /** Texto que já vem escrito (ex.: "Falta no pedido: briefing, formato."). */
  inicial?: string;
  /** Devolve true quando deu certo (fecha o modal); false mantém aberto com o texto. */
  onConfirmar: (motivo: string, extra?: ExtraDoMotivo) => Promise<boolean>;
  onClose: () => void;
}) {
  const t = TEXTOS[tipo];
  const [motivo, setMotivo] = useState(inicial ?? "");
  const [enviando, setEnviando] = useState(false);
  const [categorias, setCategorias] = useState<CategoriaAjuste[]>([]);
  const [causa, setCausa] = useState<CausaAjuste | null>(null);
  const alternar = (c: CategoriaAjuste) => setCategorias((atual) => atual.includes(c) ? atual.filter((x) => x !== c) : [...atual, c].slice(-3));
  const Icone = tipo === "alteracao" ? RotateCcw : tipo === "devolver" ? Undo2 : ImageOff;
  const prontos = tipo === "devolver" ? MOTIVOS_DEVOLUCAO : tipo === "sem_arte" ? MOTIVOS_SEM_ARTE : [];
  const curto = motivo.trim().length < (tipo === "sem_arte" ? 3 : 1);

  const confirmar = async () => {
    const m = motivo.trim();
    if (curto || enviando) return;
    setEnviando(true);
    const ok = await onConfirmar(m, tipo === "alteracao" ? { categorias, causa } : undefined);
    setEnviando(false);
    if (ok) onClose();
  };

  const fechar = () => {
    if (enviando) return;
    const escreveu = motivo.trim() !== (inicial ?? "").trim() && !prontos.includes(motivo);
    if (podeDescartar(escreveu, "O motivo que você escreveu")) onClose();
  };

  // Dialog do Radix (não um div fixo): abre por cima do card aberto sem perder o foco nem o clique.
  return (
    <Dialog open onOpenChange={(aberto) => { if (!aberto) fechar(); }}>
      <DialogContent className="max-w-md p-0 gap-0 overflow-hidden">
        <div className="p-5 pr-12 border-b border-border">
          <DialogTitle className="text-lone-h2 text-foreground flex items-center gap-2"><Icone size={15} className="text-destructive" aria-hidden="true" /> {t.titulo}</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground mt-1 truncate">{tituloCard}</DialogDescription>
        </div>
        <div className="p-5 space-y-3">
          <p className="text-xs text-muted-foreground">{t.ajuda}</p>
          {prontos.length > 0 && (
            <div className="space-y-1.5">
              {prontos.map((m) => (
                <button key={m} type="button" aria-pressed={motivo === m} onClick={() => setMotivo(m)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs border transition-colors ${
                    motivo === m ? "bg-destructive/10 text-destructive border-destructive/30" : "bg-muted/40 text-muted-foreground border-transparent hover:bg-muted"
                  }`}>
                  {m}
                </button>
              ))}
            </div>
          )}
          {tipo === "alteracao" && (
            <div className="space-y-2">
              <p className="text-[11px] text-muted-foreground">O que é? <span className="opacity-70">(um clique — é assim que a gente aprende o que mais volta)</span></p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipo de ajuste">
                {CATEGORIAS_AJUSTE.map((c) => (
                  <button key={c.id} type="button" aria-pressed={categorias.includes(c.id)} title={c.dica || undefined} onClick={() => alternar(c.id)}
                    className={`px-2.5 h-7 rounded-full text-[11px] border transition-colors ${
                      categorias.includes(c.id) ? "bg-primary/10 text-primary border-primary/40" : "bg-muted/40 text-muted-foreground border-transparent hover:bg-muted"
                    }`}>
                    {c.rotulo}
                  </button>
                ))}
              </div>
              {categorias.length > 0 && (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Por que aconteceu">
                  {CAUSAS_AJUSTE.filter((c) => c.id !== "indefinida").map((c) => (
                    <button key={c.id} type="button" aria-pressed={causa === c.id} onClick={() => setCausa(causa === c.id ? null : c.id)}
                      className={`px-2.5 h-7 rounded-full text-[11px] border transition-colors ${
                        causa === c.id ? "bg-foreground/10 text-foreground border-foreground/30" : "bg-transparent text-muted-foreground border-border hover:bg-muted"
                      }`}>
                      {c.rotulo}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <textarea
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void confirmar(); }}
            rows={3}
            autoFocus={tipo === "alteracao"}
            placeholder={t.placeholder}
            aria-label="Motivo"
            className="w-full bg-background border border-input rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-primary/50 resize-none"
          />
        </div>
        <div className="p-5 border-t border-border flex gap-2">
          <button onClick={fechar} disabled={enviando} className="flex-1 h-9 rounded-lg text-sm text-muted-foreground hover:text-foreground hover:bg-accent transition-colors">Cancelar</button>
          <button onClick={() => void confirmar()} disabled={curto || enviando}
            className="flex-1 h-9 rounded-lg bg-destructive/10 text-destructive border border-destructive/30 text-sm font-medium hover:bg-destructive/20 transition-colors disabled:opacity-40">
            {enviando ? "Enviando…" : t.botao}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
