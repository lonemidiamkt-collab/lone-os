"use client";

// components/social/MapaDaSemana.tsx — cliente × dia (dez/2026). Responde "está faltando post?" sem
// abrir nada: o dia de post vazio aparece tracejado e um clique cria o card na Pauta. Substitui a
// lista "Lacunas de pauta". Regras em lib/conteudo/semana-social.ts.

import { useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, ImageIcon, Loader, Plus } from "lucide-react";
import SignedImage from "@/components/shared/SignedImage";
import { useCriarLacuna } from "@/components/social/useCriarLacuna";
import { cn } from "@/lib/utils";
import { corDoStatus, rotuloCompleto } from "@/lib/conteudo/etapas";
import { chaveDaLacuna, ddmm, segundaDaSemana } from "@/lib/conteudo/lacunas";
import { somarDias } from "@/lib/conteudo/no-ar";
import { mapaDaSemana, paraPauta } from "@/lib/conteudo/semana-social";
import type { Client, ContentCard } from "@/lib/types";

const DIAS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const GRADE = "grid grid-cols-[200px_repeat(5,minmax(124px,1fr))_repeat(2,minmax(72px,.55fr))]";

export default function MapaDaSemana({ clientes, cards, hoje, podeCriar, mostrarSocial, onAbrir, onCliente }: {
  clientes: Client[];
  cards: ContentCard[];
  hoje: string;
  podeCriar: boolean;
  /** Na visão do time inteiro, diz de quem é cada cliente. */
  mostrarSocial?: boolean;
  onAbrir: (card: ContentCard) => void;
  onCliente: (clientId: string) => void;
}) {
  const estaSemana = segundaDaSemana(hoje);
  const proxima = somarDias(estaSemana, 7);
  const [segunda, setSegunda] = useState(estaSemana);
  const [soFalta, setSoFalta] = useState(false);
  const { criar, criando } = useCriarLacuna(clientes);

  const base = useMemo(() => clientes.map(paraPauta), [clientes]);
  const mapa = useMemo(() => mapaDaSemana({ clientes: base, cards, segunda, hoje }), [base, cards, segunda, hoje]);
  const faltamPor = useMemo(() => new Map([estaSemana, proxima].map((s) => [s, mapaDaSemana({ clientes: base, cards, segunda: s, hoje }).faltam])),
    [base, cards, estaSemana, proxima, hoje]);
  const linhas = soFalta ? mapa.linhas.filter((l) => l.faltam > 0) : mapa.linhas;
  const pct = mapa.contratados ? Math.round((mapa.cobertos / mapa.contratados) * 100) : 100;

  return (
    <section aria-labelledby="titulo-mapa" className="overflow-hidden rounded-xl border border-border bg-card">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border px-4 py-3.5">
        <div className="min-w-0">
          <h2 id="titulo-mapa" className="text-[17px] font-semibold tracking-tight text-foreground">
            {mapa.faltam > 0
              ? <>{mapa.faltam === 1 ? "Falta 1 post" : `Faltam ${mapa.faltam} posts`} em {mapa.clientesComFalta} cliente{mapa.clientesComFalta > 1 ? "s" : ""}</>
              : mapa.linhas.length > 0 ? "Semana toda planejada" : "Nenhum cliente com post nesta semana"}
          </h2>
          <div className="mt-1.5 flex items-center gap-2.5 text-xs text-muted-foreground">
            <span className="h-1.5 w-32 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className={cn("block h-full rounded-full", pct === 100 ? "bg-lone-success" : "bg-lone-warning")} style={{ width: `${pct}%` }} />
            </span>
            <span className="tabular-nums">{mapa.cobertos} de {mapa.contratados} posts contratados têm card</span>
          </div>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex cursor-pointer select-none items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={soFalta} onChange={(e) => setSoFalta(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--acao)]" />
            Só quem tem falta
          </label>
          <div className="inline-flex items-center rounded-lg bg-muted p-1">
            {[{ s: estaSemana, r: "Esta semana" }, { s: proxima, r: "Próxima" }].map(({ s, r }) => (
              <button key={s} type="button" aria-pressed={segunda === s} onClick={() => setSegunda(s)}
                className={cn("inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  segunda === s ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                {r}
                {(faltamPor.get(s) ?? 0) > 0 && <span className="tabular-nums text-lone-warning" title={`${faltamPor.get(s)} posts sem card`}>{faltamPor.get(s)}</span>}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <button type="button" aria-label="Semana anterior" onClick={() => setSegunda(somarDias(segunda, -7))} className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-accent hover:text-foreground"><ChevronLeft size={15} /></button>
            <span className="min-w-[84px] text-center tabular-nums">{ddmm(segunda)} a {ddmm(somarDias(segunda, 6))}</span>
            <button type="button" aria-label="Semana seguinte" onClick={() => setSegunda(somarDias(segunda, 7))} className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-accent hover:text-foreground"><ChevronRight size={15} /></button>
          </div>
        </div>
      </header>

      <div className="overflow-x-auto">
        <div className="min-w-[1000px]">
          <div className={cn(GRADE, "border-b border-border text-[11px] text-muted-foreground")}>
            <span className="sticky left-0 z-10 bg-card px-4 py-2">Cliente</span>
            {DIAS.map((d, i) => {
              const data = somarDias(segunda, i);
              return (
                <span key={d} className={cn("px-2 py-2", data === hoje && "font-semibold text-foreground")}>
                  {d} <span className="tabular-nums">{ddmm(data)}</span>{data === hoje && " · hoje"}
                </span>
              );
            })}
          </div>

          {linhas.length === 0 && (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">
              {soFalta && mapa.linhas.length > 0 ? "Ninguém com post faltando nesta semana." : "Nenhum cliente com post contratado neste quadro."}
            </p>
          )}

          <ul className="divide-y divide-border">
            {linhas.map((l) => {
              const abertas = l.dias.flatMap((d) => (d.falta && !d.falta.passou ? [d.falta] : []));
              return (
                <li key={l.clientId} className={GRADE}>
                  <div className="sticky left-0 z-10 flex flex-col justify-center gap-0.5 bg-card px-4 py-2.5">
                    <button type="button" onClick={() => onCliente(l.clientId)} title="Abrir o quadro deste cliente"
                      className="truncate rounded text-left text-[13px] font-medium text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{l.nome}</button>
                    <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      {l.faltam === 0
                        ? <span className="inline-flex items-center gap-1 text-lone-success"><Check size={11} aria-hidden /> {l.planejados} de {l.contratados}</span>
                        : <span className="tabular-nums text-lone-warning">{l.planejados} de {l.contratados} · falta{l.faltam > 1 ? "m" : ""} {l.faltam}</span>}
                      {mostrarSocial && l.social && <span className="truncate">· {l.social.split(" ")[0]}</span>}
                    </p>
                    {podeCriar && abertas.length > 1 && (
                      <button type="button" disabled={abertas.some((a) => criando.has(chaveDaLacuna(l.clientId, a.data)))}
                        onClick={async () => { for (const a of abertas) await criar(l.clientId, a); }}
                        className="self-start text-[11px] font-medium text-foreground underline-offset-2 hover:underline disabled:opacity-50">
                        Criar os {abertas.length}
                      </button>
                    )}
                  </div>
                  {l.dias.map((d, i) => (
                    <div key={d.data} className={cn("min-w-0 space-y-1 p-1.5", d.data === hoje && "bg-accent/40", i > 4 && "bg-muted/20")}>
                      {d.cards.map((c) => (
                        <button key={c.id} type="button" onClick={() => onAbrir(c)} title={`${c.title} · ${rotuloCompleto(c.status)}`}
                          className="flex w-full min-w-0 items-center gap-1.5 rounded-lg border border-border bg-background/40 p-1 text-left outline-none transition-colors hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring">
                          <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground", i > 4 && "hidden")}>
                            {c.imageUrl ? <SignedImage src={c.imageUrl} alt="" className="h-full w-full object-cover" /> : <ImageIcon size={12} aria-hidden />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[11px] font-medium text-foreground">{c.title}</span>
                            <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                              <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", corDoStatus(c.status))} aria-hidden />
                              <span className="truncate">{rotuloCompleto(c.status)}</span>
                            </span>
                          </span>
                        </button>
                      ))}
                      {d.falta && (d.falta.passou || !podeCriar ? (
                        <span className="flex h-[42px] items-center justify-center rounded-lg border border-dashed border-lone-danger-border px-1 text-center text-[10px] leading-tight text-lone-danger">
                          {d.data === hoje ? "Sem post hoje" : d.falta.passou ? "Ficou sem post" : "Falta post"}
                        </span>
                      ) : (() => {
                        const f = d.falta;
                        const ocupado = criando.has(chaveDaLacuna(l.clientId, f.data));
                        return (
                          <button type="button" disabled={ocupado} onClick={() => void criar(l.clientId, f)}
                            aria-label={`Criar ${f.formatoSugerido} de ${l.nome} para ${f.rotuloDia} ${ddmm(f.data)}`}
                            className="flex h-[42px] w-full items-center justify-center gap-1 rounded-lg border border-dashed border-lone-warning-border bg-transparent text-[11px] font-medium text-lone-warning outline-none transition-colors hover:bg-lone-warning-bg focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
                            {ocupado ? <Loader size={12} className="animate-spin" aria-hidden /> : <Plus size={12} aria-hidden />}
                            {ocupado ? "Criando" : `Falta ${f.formatoSugerido === "Reels" ? "Reels" : "post"}`}
                          </button>
                        );
                      })())}
                    </div>
                  ))}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </section>
  );
}
