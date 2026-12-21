"use client";

// components/inicio/FeedAtencao.tsx — o feed ÚNICO de atenção do Início: o item mais grave em destaque
// ("Comece por aqui") e o resto numa lista por gravidade (abas) e setor (filtro).
// Um item por (cliente, problema), com uma ação. Os itens chegam prontos de /api/inicio/atencao.

import { useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  AlertOctagon, AlertTriangle, Building2, CheckCircle2, ChevronRight, ClipboardCheck, Handshake, Info, KeyRound,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import EmptyState from "@/components/ui/EmptyState";
import Skeleton from "@/components/ui/Skeleton";
import { cn } from "@/lib/utils";
import { estiloDasIniciais, iniciais } from "@/lib/notificacoes/visual";
import type { Area, ItemAtencao, Severidade } from "@/lib/inicio/tipos";

const EASE = [0.16, 1, 0.3, 1] as const;

const GRUPO: Record<Severidade, { titulo: string; dica: string; barra: string; texto: string; Icone: typeof Info }> = {
  critical: { titulo: "Agir hoje", dica: "Cliente, prazo ou verba em jogo agora", barra: "bg-lone-danger", texto: "text-lone-danger", Icone: AlertOctagon },
  warning: { titulo: "Esta semana", dica: "Resolver antes de virar urgência", barra: "bg-lone-warning", texto: "text-lone-warning", Icone: AlertTriangle },
  info: { titulo: "Acompanhar", dica: "Sem pressa, mas não esquecer", barra: "bg-lone-info", texto: "text-lone-info", Icone: Info },
};

const AREA: Record<Area, string> = {
  relacionamento: "Relacionamento", producao: "Produção", design: "Design", trafego: "Tráfego",
  cadastro: "Cadastro", tarefas: "Tarefas", comercial: "Comercial", sistema: "Sistema",
};

const ICONE_SEM_CLIENTE: Partial<Record<Area, typeof Info>> = { tarefas: ClipboardCheck, comercial: Handshake, sistema: KeyRound };

function Rosto({ item }: { item: ItemAtencao }) {
  if (item.cliente) {
    return (
      <Avatar className="h-8 w-8 rounded-lg bg-card ring-1 ring-border" title={item.cliente.nome}>
        {item.cliente.logo && <AvatarImage src={item.cliente.logo} alt="" className="object-contain p-0.5" />}
        <AvatarFallback delayMs={item.cliente.logo ? 500 : undefined} className="rounded-[inherit] text-[11px] font-semibold" style={estiloDasIniciais(item.cliente.nome)}>
          {iniciais(item.cliente.nome)}
        </AvatarFallback>
      </Avatar>
    );
  }
  const Icone = ICONE_SEM_CLIENTE[item.area] ?? Building2;
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground ring-1 ring-border">
      <Icone size={15} aria-hidden />
    </span>
  );
}

function Linha({ item, i }: { item: ItemAtencao; i: number }) {
  const g = GRUPO[item.severidade];
  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2, delay: Math.min(i, 5) * 0.03, ease: EASE }}
      className="relative flex flex-col gap-3 rounded-xl border border-border bg-card py-3 pl-4 pr-3 sm:flex-row sm:items-center"
    >
      <span className={cn("absolute bottom-3 left-0 top-3 w-[3px] rounded-full", g.barra)} aria-hidden />
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Rosto item={item} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-lone-caption text-muted-foreground">
            <span className="font-medium text-foreground/80">{item.cliente?.nome ?? item.sujeito}</span>
            <span aria-hidden> · </span>
            {AREA[item.area]}
          </p>
          <p className="text-lone-body font-medium leading-snug text-foreground">{item.titulo}</p>
          <p className="mt-0.5 line-clamp-2 text-lone-caption text-muted-foreground">{item.motivo}</p>
        </div>
      </div>
      <Link
        href={item.acao.href}
        className="inline-flex h-8 shrink-0 items-center justify-center gap-1 self-start rounded-lg border border-border px-3 text-xs font-medium text-foreground transition-colors hover:border-primary/30 hover:bg-primary/5 hover:text-primary sm:self-center"
      >
        {item.acao.label}
        <ChevronRight size={13} aria-hidden />
      </Link>
    </motion.li>
  );
}

export function FeedAtencaoSkeleton({ linhas = 4 }: { linhas?: number }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Carregando o que precisa de atenção">
      <Skeleton className="mb-3 h-5 w-40" />
      {Array.from({ length: linhas }, (_, i) => <Skeleton key={i} className="h-[74px] rounded-xl" />)}
    </div>
  );
}

// ── O topo: "comece por aqui" ──────────────────────────────────
// Dez/2026 (Raio-X): a tela abre numa decisão, não num relatório. O primeiro item mais grave vira um
// cartão grande com UM botão azul; o resto fica na lista, cada um com a sua ação.
function ComecePorAqui({ item }: { item: ItemAtencao }) {
  const g = GRUPO[item.severidade];
  return (
    <div className="relative overflow-hidden rounded-2xl border border-primary/30 bg-gradient-to-br from-primary/[0.14] via-primary/[0.05] to-transparent p-5">
      <p className="mb-3 flex items-center gap-2 text-lone-eyebrow uppercase text-lone-brand-soft">
        <span className={cn("h-1.5 w-1.5 rounded-full", g.barra)} aria-hidden />
        Comece por aqui
      </p>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <Rosto item={item} />
          <div className="min-w-0">
            <p className="text-[17px] font-semibold leading-snug tracking-tight text-foreground">{item.titulo}</p>
            <p className="mt-1 text-lone-caption text-muted-foreground">
              <span className="font-medium text-foreground/80">{item.cliente?.nome ?? item.sujeito}</span>
              <span aria-hidden> · </span>{AREA[item.area]}<span aria-hidden> · </span>{item.motivo}
            </p>
          </div>
        </div>
        <Link
          href={item.acao.href}
          className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 self-start rounded-[10px] bg-[#2b3cff] px-4 text-[13px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)] transition-[filter] hover:brightness-110 sm:self-center"
        >
          {item.acao.label}
          <ChevronRight size={15} aria-hidden />
        </Link>
      </div>
    </div>
  );
}

const ORDEM: readonly Severidade[] = ["critical", "warning", "info"];

export default function FeedAtencao({ itens, vazio }: { itens: ItemAtencao[]; vazio: { titulo: string; subtitulo: string } }) {
  const por = (s: Severidade) => itens.filter((i) => i.severidade === s);
  const primeiraAba = ORDEM.find((s) => por(s).length > 0) ?? "critical";
  const [aba, setAba] = useState<Severidade>(primeiraAba);
  const [area, setArea] = useState<Area | "todas">("todas");

  if (itens.length === 0) {
    return <EmptyState icon={<CheckCircle2 size={20} />} title={vazio.titulo} subtitle={vazio.subtitulo} />;
  }

  const primeiro = itens.find((i) => i.severidade === primeiraAba)!;
  const daAba = por(aba).filter((i) => i.id !== primeiro.id);
  // Filtro por setor: só aparece quando a lista mistura áreas (a gestão vê todas; quem executa, quase sempre uma).
  const areas = [...new Set(daAba.map((i) => i.area))];
  const lista = area === "todas" ? daAba : daAba.filter((i) => i.area === area);

  return (
    <div className="space-y-4">
      <ComecePorAqui item={primeiro} />

      <div className="flex flex-wrap items-center gap-3">
        {/* Segmentado: Agir hoje · Esta semana · Acompanhar — uma lista de cada vez. */}
        <div role="tablist" aria-label="Gravidade" className="inline-flex rounded-xl border border-border bg-card/60 p-1">
          {ORDEM.map((s) => {
            const n = por(s).length;
            const sel = aba === s;
            const g = GRUPO[s];
            return (
              <button
                key={s}
                role="tab"
                aria-selected={sel}
                onClick={() => { setAba(s); setArea("todas"); }}
                disabled={n === 0}
                className={cn(
                  "inline-flex h-8 items-center gap-2 rounded-lg px-3 text-[13px] font-medium transition-colors disabled:opacity-40",
                  sel ? "bg-accent text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span className={cn("h-1.5 w-1.5 rounded-full", g.barra)} aria-hidden />
                {g.titulo}
                <span className={cn("tabular-nums text-[11px]", sel ? "text-foreground/70" : "text-muted-foreground")}>{n}</span>
              </button>
            );
          })}
        </div>
        {areas.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {(["todas", ...areas] as const).map((a) => (
              <button
                key={a}
                onClick={() => setArea(a)}
                className={cn(
                  "h-7 rounded-full border px-2.5 text-[12px] transition-colors",
                  area === a ? "border-primary/40 bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {a === "todas" ? "Todas" : AREA[a]}
              </button>
            ))}
          </div>
        )}
      </div>

      <p className="text-lone-caption text-muted-foreground">{GRUPO[aba].dica}</p>
      {lista.length === 0
        ? <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-lone-caption text-muted-foreground">Nada mais aqui.</p>
        : <ListaPaginada key={`${aba}-${area}`} itens={lista} />}
    </div>
  );
}

function ListaPaginada({ itens }: { itens: ItemAtencao[] }) {
  const [todos, setTodos] = useState(false);
  const POR_PAGINA = 8;
  const visiveis = todos ? itens : itens.slice(0, POR_PAGINA);
  return (
    <div>
      <ul className="space-y-2">
        {visiveis.map((it, i) => <Linha key={it.id} item={it} i={i} />)}
      </ul>
      {itens.length > POR_PAGINA && (
        <button type="button" onClick={() => setTodos((v) => !v)} className="mt-2 text-xs font-medium text-primary hover:underline">
          {todos ? "Mostrar menos" : `Ver mais ${itens.length - POR_PAGINA}`}
        </button>
      )}
    </div>
  );
}
