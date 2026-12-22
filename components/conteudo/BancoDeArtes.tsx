"use client";

// O BANCO DE ARTES APROVADAS do cliente (lib/conteudo/banco-artes-server.ts): toda arte final que o cliente aprovou ou que
// foi publicada, com tema, formato e legenda. Contexto para o time agora e para a IA de imagem depois.

import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, Loader } from "lucide-react";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import type { ArteDoBanco } from "@/lib/conteudo/banco-artes-server";

const ddmm = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", timeZone: "America/Sao_Paulo" }) : "");

export default function BancoDeArtes({ clientId }: { clientId: string }) {
  const [artes, setArtes] = useState<ArteDoBanco[] | null>(null);
  const [total, setTotal] = useState(0);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [formato, setFormato] = useState<string>("todos");
  const [limite, setLimite] = useState(24);

  const ler = useCallback(async () => {
    setErro(null);
    try {
      const r = await authedFetch(`/api/clients/${clientId}/banco-artes?limite=${limite}`);
      const j = await r.json().catch(() => ({}));
      if (j.semTabela) { setAviso("O banco de artes ainda não foi ligado no servidor."); setArtes([]); return; }
      if (!r.ok) { setErro(j.error ?? "Não consegui ler o banco de artes."); return; }
      setArtes(j.artes as ArteDoBanco[]); setTotal(j.total as number);
    } catch { setErro("Sem conexão para ler o banco de artes."); }
  }, [clientId, limite]);
  useEffect(() => { void ler(); }, [ler]);

  const formatos = useMemo(() => [...new Set((artes ?? []).map((a) => a.formato || "Outro"))], [artes]);
  const visiveis = (artes ?? []).filter((a) => formato === "todos" || (a.formato || "Outro") === formato);

  if (erro) return <p className="text-xs text-destructive" role="alert">{erro} <button type="button" onClick={() => void ler()} className="underline">Tentar de novo</button></p>;
  if (!artes) return <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Loader size={12} className="animate-spin" aria-hidden /> Lendo o banco de artes…</p>;
  if (aviso) return <p className="text-xs text-muted-foreground">{aviso}</p>;
  if (!artes.length) return <p className="text-xs text-muted-foreground">Nenhuma arte aprovada guardada ainda. A partir de agora, toda arte que o cliente aprovar entra aqui sozinha.</p>;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">{total} arte{total > 1 ? "s" : ""} aprovada{total > 1 ? "s" : ""} guardada{total > 1 ? "s" : ""}</span>
        {["todos", ...formatos].map((f) => (
          <button key={f} type="button" onClick={() => setFormato(f)} aria-pressed={formato === f}
            className={"text-xs px-2.5 py-1 rounded-full border " + (formato === f ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:text-foreground")}>
            {f === "todos" ? "Todas" : f}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {visiveis.map((a) => (
          <figure key={a.id} className="space-y-1">
            <a href={a.url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg border border-border bg-muted aspect-[4/5]">
              {/* eslint-disable-next-line @next/next/no-img-element -- arquivo do Storage, sem otimização do Next */}
              <img src={a.url} alt={a.tema ? `Arte: ${a.tema}` : "Arte aprovada"} loading="lazy" className="h-full w-full object-cover" />
            </a>
            <figcaption className="text-[11px] leading-snug">
              <span className="block truncate text-foreground" title={a.tema ?? ""}>{a.tema || "Sem tema"}{a.n > 1 ? ` (${a.n})` : ""}</span>
              <span className="text-muted-foreground">{a.formato || "—"} · {ddmm(a.publicadoEm ?? a.aprovadoEm)}</span>
              {a.igPermalink && (
                <a href={a.igPermalink} target="_blank" rel="noopener noreferrer" className="ml-1 inline-flex items-center gap-0.5 text-primary">
                  <ExternalLink size={10} aria-hidden /> no ar
                </a>
              )}
            </figcaption>
          </figure>
        ))}
      </div>
      {total > artes.length && (
        <button type="button" onClick={() => setLimite((l) => Math.min(l + 48, 300))} className="text-xs px-3 py-1.5 rounded-lg border border-border hover:border-primary/40">Ver mais</button>
      )}
    </div>
  );
}
