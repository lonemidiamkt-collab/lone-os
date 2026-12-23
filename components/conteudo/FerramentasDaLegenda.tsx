"use client";

// FerramentasDaLegenda — emoji e hashtags na legenda do post solto (aba Programar, 23/12/2026).
//
// Emoji: entra onde está o cursor (ou no lugar do texto selecionado). Se a ficha do cliente pede "sem emoji", o botão
// avisa — mas não proíbe (a pessoa decide).
// Hashtags: as da ficha do cliente e as que ele mais usa nas legendas. Clicar põe no bloco de hashtags do fim da
// legenda; clicar de novo tira. Nada é obrigatório: é atalho para o jeito que o social já escreve.

import { useEffect, useRef, useState, type RefObject } from "react";
import { Hash, Loader, Smile } from "lucide-react";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import { EMOJIS, alternarHashtag, inserirNoCursor, temHashtag } from "@/lib/conteudo/hashtags";
import { cn } from "@/lib/utils";

interface Props {
  clientId: string;
  legenda: string;
  onMudar: (nova: string) => void;
  caixa: RefObject<HTMLTextAreaElement | null>;
}

type Lidas = { estado: "lendo" } | { estado: "ok"; daFicha: string[]; usadas: string[]; usaEmoji: boolean | null; aviso?: string } | { estado: "erro"; erro: string };

export default function FerramentasDaLegenda({ clientId, legenda, onMudar, caixa }: Props) {
  const [lidas, setLidas] = useState<Lidas>({ estado: "lendo" });
  const [emojiAberto, setEmojiAberto] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const painel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let vivo = true;
    setLidas({ estado: "lendo" });
    (async () => {
      try {
        const r = await authedFetch(`/api/conteudo/publicacoes/hashtags?clientId=${encodeURIComponent(clientId)}`);
        const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!vivo) return;
        if (!r.ok) { setLidas({ estado: "erro", erro: (d.error as string) || `erro ${r.status}` }); return; }
        setLidas({ estado: "ok", daFicha: (d.daFicha as string[]) ?? [], usadas: (d.usadas as string[]) ?? [], usaEmoji: (d.usaEmoji as boolean | null) ?? null, aviso: d.aviso as string | undefined });
      } catch {
        if (vivo) setLidas({ estado: "erro", erro: "sem conexão" });
      }
    })();
    return () => { vivo = false; };
  }, [clientId, tentativa]);

  useEffect(() => {
    if (!emojiAberto) return;
    const fora = (e: MouseEvent) => { if (painel.current && !painel.current.contains(e.target as Node)) setEmojiAberto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setEmojiAberto(false); };
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", fora); document.removeEventListener("keydown", esc); };
  }, [emojiAberto]);

  const porEmoji = (emoji: string) => {
    const el = caixa.current;
    const ini = el?.selectionStart ?? legenda.length;
    const fim = el?.selectionEnd ?? legenda.length;
    const r = inserirNoCursor(legenda, ini, fim, emoji);
    onMudar(r.texto);
    // Volta o foco para a caixa com o cursor depois do emoji (dá para seguir escrevendo).
    requestAnimationFrame(() => { if (el) { el.focus(); el.setSelectionRange(r.cursor, r.cursor); } });
  };

  const semEmoji = lidas.estado === "ok" && lidas.usaEmoji === false;
  const todas = lidas.estado === "ok" ? [...lidas.daFicha.map((t) => ({ t, ficha: true })), ...lidas.usadas.map((t) => ({ t, ficha: false }))] : [];

  return (
    <div className="space-y-2">
      <div className="relative flex flex-wrap items-center gap-2" ref={painel}>
        <button type="button" onClick={() => setEmojiAberto((v) => !v)} aria-expanded={emojiAberto} aria-haspopup="dialog"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-muted">
          <Smile size={14} aria-hidden /> Emoji
        </button>
        {semEmoji && <span className="text-[11px] text-lone-warning">A ficha deste cliente pede legenda sem emoji.</span>}
        {emojiAberto && (
          <div role="dialog" aria-label="Escolher emoji" className="absolute left-0 top-9 z-30 w-72 rounded-xl border border-border bg-popover p-2 shadow-lg">
            {EMOJIS.map((g) => (
              <div key={g.grupo} className="mb-1.5 last:mb-0">
                <p className="px-1 pb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{g.grupo}</p>
                <div className="grid grid-cols-8 gap-0.5">
                  {g.itens.map((e) => (
                    <button key={e} type="button" onClick={() => porEmoji(e)} aria-label={`Inserir ${e}`}
                      className="h-8 rounded-md text-lg leading-none hover:bg-muted">{e}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1">
        <p className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground"><Hash size={12} aria-hidden /> Hashtags do cliente</p>
        {lidas.estado === "lendo" && <p className="flex items-center gap-1 text-[11px] text-muted-foreground"><Loader size={11} className="animate-spin" aria-hidden /> Lendo…</p>}
        {lidas.estado === "erro" && (
          <p role="alert" className="text-[11px] text-destructive">
            Não consegui ler as hashtags do cliente ({lidas.erro}).{" "}
            <button type="button" className="underline" onClick={() => setTentativa((n) => n + 1)}>Tentar de novo</button>
          </p>
        )}
        {lidas.estado === "ok" && !todas.length && (
          <p className="text-[11px] text-muted-foreground">Este cliente ainda não tem hashtags na ficha nem nas legendas. Escreva na caixa com #.</p>
        )}
        {todas.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {todas.map(({ t, ficha }) => {
              const dentro = temHashtag(legenda, t);
              return (
                <button key={t} type="button" aria-pressed={dentro} onClick={() => onMudar(alternarHashtag(legenda, t))}
                  title={`${ficha ? "Da ficha do cliente" : "Usada nas legendas do cliente"} · clique para ${dentro ? "tirar" : "pôr"}`}
                  className={cn("h-7 rounded-full border px-2.5 text-[11px] transition-colors",
                    dentro ? "border-primary bg-primary text-primary-foreground" : ficha ? "border-primary/40 text-primary hover:bg-primary/10" : "border-border text-foreground hover:bg-muted")}>
                  {t}
                </button>
              );
            })}
          </div>
        )}
        {lidas.estado === "ok" && lidas.aviso && <p className="text-[11px] text-lone-warning">{lidas.aviso}</p>}
      </div>
    </div>
  );
}
