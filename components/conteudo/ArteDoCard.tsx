"use client";

// components/conteudo/ArteDoCard.tsx — a arte à vista, inteira, sem abrir o card (dez/2026, pedido dos
// sociais). Imagem que não é a arte entregue aparece apagada e com o nome do que é.

import { ImageOff, Images, Link2 } from "lucide-react";
import SignedImage from "@/components/shared/SignedImage";
import { cn } from "@/lib/utils";
import { ROTULO_MINIATURA, arteNoCard } from "@/lib/conteudo/arte-no-card";
import type { ContentCard } from "@/lib/types";

export default function ArteDoCard({ card, className, faixa, miudo }: {
  card: ContentCard;
  /** Tamanho do quadro da arte (ex.: "aspect-square"). */
  className: string;
  /** Sem imagem, vira uma faixa baixa em vez de ocupar o quadro todo. */
  faixa?: boolean;
  miudo?: boolean;
}) {
  const { situacao, url, total } = arteNoCard(card);
  const rotulo = ROTULO_MINIATURA[situacao];
  if (!url) {
    const Icone = situacao === "sem_previa" ? Link2 : ImageOff;
    return (
      <span className={cn("flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed px-1 text-center font-medium",
        miudo ? "text-[10px]" : "text-[11px]", faixa ? (miudo ? "h-7" : "h-9") : className,
        situacao === "sem_previa" ? "border-lone-success text-lone-success" : "border-border text-muted-foreground")}>
        <Icone size={miudo ? 10 : 12} className="shrink-0" aria-hidden /> <span className="truncate">{rotulo}</span>
      </span>
    );
  }
  const feita = situacao === "pronta";
  return (
    <span className={cn("relative block w-full overflow-hidden rounded-md bg-muted", className)}>
      <SignedImage src={url} alt={feita ? `Arte de ${card.title}` : `${rotulo}: ${card.title}`} className={cn("h-full w-full object-contain", !feita && "opacity-40")} />
      {!feita && (
        <span className={cn("absolute inset-x-1 bottom-1 truncate rounded bg-overlay px-1.5 py-0.5 text-center font-semibold text-overlay-foreground", miudo ? "text-[9px]" : "text-[11px]")}>{rotulo}</span>
      )}
      {feita && total > 1 && (
        <span className="absolute right-1 top-1 inline-flex items-center gap-1 rounded bg-overlay px-1.5 py-0.5 text-[10px] font-semibold text-overlay-foreground" title={`${total} artes`}>
          <Images size={10} aria-hidden /> {total}
        </span>
      )}
    </span>
  );
}
