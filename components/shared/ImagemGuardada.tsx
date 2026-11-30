"use client";

// <img> para arquivo já guardado que PODE ser HEIC (cadastro e portal aceitavam a foto do iPhone crua):
// o Chrome e o Windows não mostram e a miniatura aparecia quebrada. Aqui vira um cartão "Foto HEIC" com
// "Converter e ver" e "Baixar". Arquivo novo já sobe em JPEG (lib/upload/preparar-imagens.ts).

import { useEffect, useState } from "react";
import { Download, Eye, Loader2 } from "lucide-react";
import { urlEhHeic } from "@/lib/upload/imagem";

export default function ImagemGuardada({ src, alt, className, abrirSozinha = false }: {
  src: string;
  alt: string;
  className?: string;
  /** Já converte ao abrir (visualização em tamanho grande). */
  abrirSozinha?: boolean;
}) {
  const heic = urlEhHeic(src);
  const [convertida, setConvertida] = useState<string | null>(null);
  const [estado, setEstado] = useState<"parado" | "convertendo" | "falhou">("parado");
  const [tentativa, setTentativa] = useState(abrirSozinha ? 1 : 0);

  useEffect(() => { setConvertida(null); setEstado("parado"); setTentativa(abrirSozinha ? 1 : 0); }, [src, abrirSozinha]);

  useEffect(() => {
    if (!heic || !tentativa) { setEstado("parado"); return; }
    let vivo = true;
    let url: string | null = null;
    setEstado("convertendo");
    (async () => {
      try {
        const r = await fetch(src);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const { prepararImagens } = await import("@/lib/upload/preparar-imagens");
        const { prontos } = await prepararImagens([new File([await r.blob()], "foto.heic")]);
        if (!prontos.length) throw new Error("não converteu");
        if (!vivo) return;
        url = URL.createObjectURL(prontos[0]);
        setConvertida(url);
        setEstado("parado");
      } catch {
        if (vivo) setEstado("falhou");
      }
    })();
    return () => { vivo = false; if (url) URL.revokeObjectURL(url); };
  }, [heic, src, tentativa]);

  // eslint-disable-next-line @next/next/no-img-element -- arquivo do storage ou blob local
  if (!heic || convertida) return <img src={convertida ?? src} alt={alt} className={className} />;

  // stopPropagation/preventDefault: o cartão costuma estar dentro de um link ou de uma miniatura clicável.
  const parar = (e: React.SyntheticEvent) => { e.preventDefault(); e.stopPropagation(); };
  return (
    <div className="flex h-full min-h-20 w-full flex-col items-center justify-center gap-1.5 bg-muted p-2 text-center">
      <p className="text-[11px] font-medium text-foreground">Foto HEIC</p>
      {estado === "falhou" && <p role="alert" className="text-[10px] text-destructive">Não consegui converter. Baixe para ver.</p>}
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <button type="button" disabled={estado === "convertendo"} onClick={(e) => { parar(e); setTentativa((n) => n + 1); }}
          className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] text-foreground hover:border-primary disabled:opacity-60">
          {estado === "convertendo" ? <Loader2 size={11} className="animate-spin" aria-hidden="true" /> : <Eye size={11} aria-hidden="true" />}
          {estado === "convertendo" ? "Convertendo…" : estado === "falhou" ? "Tentar de novo" : "Converter e ver"}
        </button>
        <button type="button" onClick={(e) => { parar(e); window.open(src, "_blank", "noopener,noreferrer"); }}
          className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] text-foreground hover:border-primary">
          <Download size={11} aria-hidden="true" /> Baixar
        </button>
      </div>
    </div>
  );
}
