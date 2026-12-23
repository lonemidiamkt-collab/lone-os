"use client";

// components/conteudo/PreviaDoPostSocial.tsx — a prévia ao lado do post solto (23/12/2026): como o post vai
// aparecer no feed do Instagram e do Facebook, enquanto o social monta. Só mostra: nada aqui grava nem publica.
// É uma aproximação do feed (a Meta corta a legenda e ajusta a imagem do jeito dela).

import { useEffect, useState } from "react";
import { Bookmark, ChevronLeft, ChevronRight, Facebook, Globe2, Instagram, Heart, ImageIcon, MessageCircle, MessageSquare, Send, Share2, ThumbsUp } from "lucide-react";
import { cn } from "@/lib/utils";

export type MidiaDaPrevia = { tipo: "imagem" | "video"; url: string; nome: string };
type Rede = "instagram" | "facebook";

const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function quandoSai(data: string, hora: string): string | null {
  if (!data) return null;
  const [y, m, d] = data.split("-").map(Number);
  const dia = DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${dia}, ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}${hora ? ` às ${hora}` : ""}`;
}

function Avatar({ nome, rede }: { nome: string; rede: Rede }) {
  const iniciais = nome.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?";
  return (
    <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white",
      rede === "instagram" ? "bg-gradient-to-tr from-amber-400 via-pink-500 to-purple-600 p-[2px]" : "bg-[#1877f2]")}>
      {rede === "instagram"
        ? <span className="flex h-full w-full items-center justify-center rounded-full bg-neutral-800">{iniciais}</span>
        : iniciais}
    </span>
  );
}

/** A mídia do post: imagem, carrossel com setas e pontos, ou vídeo tocando sem som. */
function Midia({ midias, rede }: { midias: MidiaDaPrevia[]; rede: Rede }) {
  const [i, setI] = useState(0);
  useEffect(() => { if (i >= midias.length) setI(Math.max(0, midias.length - 1)); }, [midias.length, i]);
  const atual = midias[i];
  if (!atual) {
    return (
      <div className="flex aspect-[4/5] w-full flex-col items-center justify-center gap-2 bg-neutral-100 text-neutral-400">
        <ImageIcon size={36} strokeWidth={1.25} aria-hidden />
        <span className="px-6 text-center text-[11px]">A arte aparece aqui assim que você enviar</span>
      </div>
    );
  }
  const varias = midias.length > 1;
  return (
    <div className="relative w-full bg-black">
      {atual.tipo === "video"
        ? <video key={atual.url} src={atual.url} className={cn("w-full object-contain", rede === "instagram" ? "aspect-[9/16] max-h-[460px]" : "max-h-[420px]")} muted loop autoPlay playsInline controls aria-label={`Vídeo: ${atual.nome}`} />
        // eslint-disable-next-line @next/next/no-img-element
        : <img key={atual.url} src={atual.url} alt={atual.nome} className="max-h-[440px] w-full object-contain" />}
      {varias && (
        <>
          <span className="absolute right-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-medium text-white tabular-nums">{i + 1}/{midias.length}</span>
          {i > 0 && (
            <button type="button" onClick={() => setI(i - 1)} aria-label="Imagem anterior"
              className="absolute left-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-neutral-800 shadow hover:bg-white"><ChevronLeft size={16} /></button>
          )}
          {i < midias.length - 1 && (
            <button type="button" onClick={() => setI(i + 1)} aria-label="Próxima imagem"
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-neutral-800 shadow hover:bg-white"><ChevronRight size={16} /></button>
          )}
        </>
      )}
      {varias && rede === "instagram" && (
        <span className="absolute -bottom-5 left-1/2 flex -translate-x-1/2 gap-1" aria-hidden>
          {midias.map((m, k) => <span key={m.url} className={cn("h-1.5 w-1.5 rounded-full", k === i ? "bg-[#0095f6]" : "bg-neutral-300")} />)}
        </span>
      )}
    </div>
  );
}

/** Legenda com "mais", como no feed: abre ao clicar. */
function Legenda({ texto, nome, rede }: { texto: string; nome: string; rede: Rede }) {
  const [aberta, setAberta] = useState(false);
  if (!texto.trim()) return <p className="text-[12px] italic text-neutral-400">A legenda aparece aqui</p>;
  const linhas = texto.split("\n");
  const longa = texto.length > 125 || linhas.length > 2;
  // Corta à mão (e não com line-clamp) para o "… mais" ficar visível no fim, como no feed.
  const curto = longa ? linhas.slice(0, 2).join("\n").slice(0, 110).trimEnd() : texto;
  const realcar = (t: string) => t.split(/(#[\p{L}\p{N}_]+|@[\w.]+)/gu).map((p, k) =>
    /^[#@]/.test(p) ? <span key={k} className={rede === "instagram" ? "text-[#00376b]" : "text-[#1877f2]"}>{p}</span> : p);
  return (
    <p className="whitespace-pre-line break-words text-[12px] leading-snug text-neutral-900">
      {rede === "instagram" && <span className="mr-1 font-semibold">{nome}</span>}
      {realcar(aberta || !longa ? texto : curto)}
      {!aberta && longa && <button type="button" onClick={() => setAberta(true)} className="text-neutral-500">… mais</button>}
    </p>
  );
}

export default function PreviaDoPostSocial({ nome, redes, midias, legenda, data, hora }: {
  nome: string;
  /** As redes marcadas e ligadas no cadastro; vazio = mostra o Instagram como modelo. */
  redes: Rede[];
  midias: MidiaDaPrevia[];
  legenda: string;
  data: string;
  hora: string;
}) {
  const opcoes: Rede[] = redes.length ? redes : ["instagram"];
  const [rede, setRede] = useState<Rede>(opcoes[0]);
  useEffect(() => { if (!opcoes.includes(rede)) setRede(opcoes[0]); }, [opcoes.join(","), rede]); // eslint-disable-line react-hooks/exhaustive-deps
  const quando = quandoSai(data, hora);
  const ehVideo = midias[0]?.tipo === "video";

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">Prévia</span>
        {opcoes.length > 1 && (
          <div className="inline-flex gap-1 rounded-lg border border-border bg-background/60 p-1" role="tablist" aria-label="Ver a prévia de">
            {opcoes.map((r) => {
              const Icone = r === "instagram" ? Instagram : Facebook;
              return (
                <button key={r} type="button" role="tab" aria-selected={rede === r} onClick={() => setRede(r)}
                  className={cn("inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold transition-colors",
                    rede === r
                      ? r === "instagram" ? "bg-gradient-to-tr from-amber-500 via-pink-500 to-purple-600 text-white shadow" : "bg-[#1877f2] text-white shadow"
                      : "text-foreground/80 hover:bg-accent hover:text-foreground")}>
                  <Icone size={13} aria-hidden />
                  {r === "instagram" ? "Instagram" : "Facebook"}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <article className="overflow-hidden rounded-xl bg-white text-neutral-900 shadow-lg ring-1 ring-black/5" aria-label={`Prévia no ${rede === "instagram" ? "Instagram" : "Facebook"}`}>
        {rede === "instagram" ? (
          <>
            <header className="flex items-center gap-2 px-3 py-2.5">
              <Avatar nome={nome} rede="instagram" />
              <span className="min-w-0 flex-1 truncate text-[12px] font-semibold">{nome || "Cliente"}</span>
              {ehVideo && <span className="text-[10px] font-medium text-neutral-500">Reels</span>}
            </header>
            <Midia midias={midias} rede="instagram" />
            <div className={cn("space-y-1.5 px-3 pb-3", midias.length > 1 ? "pt-7" : "pt-2.5")}>
              <div className="flex items-center gap-3.5 text-neutral-900" aria-hidden>
                <Heart size={20} strokeWidth={1.75} /><MessageCircle size={20} strokeWidth={1.75} className="-scale-x-100" /><Send size={19} strokeWidth={1.75} />
                <Bookmark size={20} strokeWidth={1.75} className="ml-auto" />
              </div>
              <Legenda texto={legenda} nome={nome || "cliente"} rede="instagram" />
              {quando && <p className="text-[10px] uppercase tracking-wide text-neutral-400">Programado · {quando}</p>}
            </div>
          </>
        ) : (
          <>
            <header className="flex items-center gap-2 px-3 pt-3">
              <Avatar nome={nome} rede="facebook" />
              <div className="min-w-0">
                <p className="truncate text-[12px] font-semibold">{nome || "Página"}</p>
                <p className="flex items-center gap-1 text-[10px] text-neutral-500">{quando ? `Programado · ${quando}` : "Agora mesmo"} · <Globe2 size={10} aria-hidden /></p>
              </div>
            </header>
            <div className="px-3 py-2.5"><Legenda texto={legenda} nome={nome} rede="facebook" /></div>
            <Midia midias={midias} rede="facebook" />
            <div className="grid grid-cols-3 border-t border-neutral-200 px-2 py-1.5 text-[11px] font-medium text-neutral-500" aria-hidden>
              <span className="flex items-center justify-center gap-1.5"><ThumbsUp size={14} /> Curtir</span>
              <span className="flex items-center justify-center gap-1.5"><MessageSquare size={14} /> Comentar</span>
              <span className="flex items-center justify-center gap-1.5"><Share2 size={14} /> Compartilhar</span>
            </div>
          </>
        )}
      </article>
      <p className="text-[10px] text-muted-foreground">Aproximação do feed: a Meta pode cortar a legenda e ajustar a imagem do jeito dela.</p>
    </div>
  );
}
