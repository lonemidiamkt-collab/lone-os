"use client";

// components/social/MapaDaSemana.tsx — cliente × dia (dez/2026): o que já saiu no Instagram, o que está
// programado e o que falta programar. Regras em lib/conteudo/semana-social.ts.

import { useMemo, useState, type DragEvent } from "react";
import { toast } from "sonner";
import { AlertTriangle, CalendarCheck, CalendarClock, CalendarPlus, Check, ChevronLeft, ChevronRight, Clock, ImageOff, Instagram, Loader, Plus } from "lucide-react";
import ArteDoCard from "@/components/conteudo/ArteDoCard";
import LeituraDaMeta from "@/components/social/LeituraDaMeta";
import InformarProgramacao from "@/components/social/InformarProgramacao";
import { useCriarLacuna } from "@/components/social/useCriarLacuna";
import { useProgramacao } from "@/components/social/useProgramacao";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import ProgramarPost from "@/components/conteudo/ProgramarPost";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import Skeleton from "@/components/ui/Skeleton";
import { useRole } from "@/lib/context/RoleContext";
import { cn } from "@/lib/utils";
import { corDoStatus, rotuloCompleto } from "@/lib/conteudo/etapas";
import { chaveDaLacuna, ddmm, segundaDaSemana } from "@/lib/conteudo/lacunas";
import { estaNoAr, prontoParaIrAoAr, somarDias } from "@/lib/conteudo/no-ar";
import { horaSaoPauloParaISO } from "@/lib/conteudo/programador";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import { useContentStore } from "@/stores/useContentStore";
import { mapaDaSemana, paraPauta, resumoDaSemana, type DiaDoMapa } from "@/lib/conteudo/semana-social";
import type { Client, ContentCard } from "@/lib/types";

const DIAS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const novaOperacao = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** O que está sendo arrastado: só anda dentro da linha do próprio cliente, para hoje ou depois. */
type Arrasto =
  | { tipo: "card"; id: string; titulo: string; clientId: string; de: string }
  | { tipo: "lone"; cardId: string; titulo: string; clientId: string; de: string; hora: string };
const GRADE = "grid grid-cols-[200px_repeat(5,minmax(124px,1fr))_repeat(2,minmax(72px,.55fr))]";

/** O post como saiu. Ligado a um card, abre o card; senão, abre no Instagram. */
function PostPublicado({ post, onAbrir }: { post: DiaDoMapa<ContentCard>["posts"][number]; onAbrir: (c: ContentCard) => void }) {
  const [semImagem, setSemImagem] = useState(!post.thumb);
  const card = post.card;
  const classe = "block w-full min-w-0 rounded-lg border border-border bg-background/40 p-1 text-left outline-none transition-colors hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring";
  const dentro = (
    <>
      <span className="flex h-28 w-full items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
        {semImagem ? <ImageOff size={14} aria-hidden /> : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={post.thumb!} alt={card ? `Post: ${card.title}` : "Post do Instagram"} loading="lazy" onError={() => setSemImagem(true)} className="h-full w-full object-contain" />
        )}
      </span>
      <span className="mt-1 block min-w-0 px-0.5">
        {card && <span className="block truncate text-[11px] font-medium text-foreground">{card.title}</span>}
        <span className="flex items-center gap-1 text-[10px] text-lone-success"><Instagram size={10} className="shrink-0" aria-hidden /> Publicado</span>
      </span>
    </>
  );
  if (card) return <button type="button" onClick={() => onAbrir(card)} className={classe}>{dentro}</button>;
  return post.permalink ? <a href={post.permalink} target="_blank" rel="noreferrer" title="Abrir no Instagram" className={classe}>{dentro}</a> : <div className={classe}>{dentro}</div>;
}

const ESTADO = {
  programado: { rotulo: "Programado", cor: "text-lone-success" },
  so_facebook: { rotulo: "Só no Facebook", cor: "text-lone-danger" },
  nao_publicado: { rotulo: "Não publicou", cor: "text-lone-danger" },
} as const;

/** Programado na Meta: a arte e a hora. Passada a hora, diz se faltou o Instagram ou as duas redes. */
function PostProgramado({ post, onAbrir, arrastar, fimDoArrasto }: { post: DiaDoMapa<ContentCard>["agendados"][number]; onAbrir: (c: ContentCard) => void; arrastar?: (e: DragEvent) => void; fimDoArrasto?: () => void }) {
  const [semImagem, setSemImagem] = useState(!post.thumb);
  const { card } = post, { rotulo, cor } = ESTADO[post.estado];
  const nome = card?.title ?? post.legenda;
  const classe = cn("block w-full min-w-0 rounded-lg border bg-background/40 p-1 text-left", post.estado === "programado" ? "border-border" : "border-lone-danger-border");
  const dentro = (
    <>
      <span className="flex h-28 w-full items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
        {semImagem ? <ImageOff size={14} aria-hidden /> : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={post.thumb!} alt="" loading="lazy" onError={() => setSemImagem(true)} className="h-full w-full object-contain" />
        )}
      </span>
      <span className="mt-1 block min-w-0 px-0.5">
        {nome && <span className="block truncate text-[11px] font-medium text-foreground">{nome}</span>}
        <span className={cn("flex items-center gap-1 text-[10px]", cor)}><Clock size={10} className="shrink-0" aria-hidden /> <span className="truncate">{rotulo} {post.hora}</span></span>
      </span>
    </>
  );
  return card
    ? <button type="button" onClick={() => onAbrir(card)} title={arrastar ? `${rotulo} ${post.hora} · arraste para outro dia para reprogramar` : `${rotulo} ${post.hora}`}
      draggable={!!arrastar} onDragStart={arrastar} onDragEnd={fimDoArrasto} className={cn(classe, "outline-none transition-colors hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring", arrastar && "cursor-grab active:cursor-grabbing")}>{dentro}</button>
    : <div title={post.legenda ?? `${rotulo} ${post.hora}`} className={classe}>{dentro}</div>;
}

/** Título da grade de programação: o que dá para programar já e os dias que ainda estão vazios (de hoje em diante). */
export function resumoParaProgramar(dias: DiaDoMapa<ContentCard>[], podeProgramar: boolean): string {
  const prontos = dias.reduce((n, d) => n + d.cards.filter((c) => prontoParaIrAoAr(c)).length, 0);
  const vazios = dias.filter((d) => d.situacao === "falta").length;
  const partes = [
    prontos && podeProgramar ? `${prontos} ${prontos > 1 ? "posts prontos" : "post pronto"} para programar` : "",
    vazios ? `${vazios} ${vazios > 1 ? "dias" : "dia"} sem post` : "",
  ].filter(Boolean);
  return partes.length ? partes.join(" · ") : "Semana programada";
}

export default function MapaDaSemana({ clientes, cards, hoje, podeCriar, mostrarSocial, onAbrir, onCliente, onNovoCard, onProgramarSolto, modo = "conferir" }: {
  clientes: Client[];
  cards: ContentCard[];
  hoje: string;
  podeCriar: boolean;
  /** Na visão do time inteiro, diz de quem é cada cliente. */
  mostrarSocial?: boolean;
  onAbrir: (card: ContentCard) => void;
  onCliente: (clientId: string) => void;
  /** "+" do dia: abre o Novo conteúdo com o cliente e a data já preenchidos. */
  onNovoCard?: (clientId: string, data: string) => void;
  /** "+" do dia: abre o post solto da aba Programar com o cliente e a data já preenchidos. */
  onProgramarSolto?: (clientId: string, data: string) => void;
  /**
   * conferir  (Início) o que saiu e o que não saiu; só olha.
   * programar (aba Programar) a mesma grade para fazer a semana: arrastar, + do dia e Programar no card pronto.
   */
  modo?: "conferir" | "programar";
}) {
  const estaSemana = segundaDaSemana(hoje);
  const proxima = somarDias(estaSemana, 7);
  const [segunda, setSegunda] = useState(estaSemana);
  const [soFalta, setSoFalta] = useState(false);
  /** Cliente clicado ao abrir a janela do "programado até"; [] = todos de uma vez; null = fechada. */
  const [informar, setInformar] = useState<string[] | null>(null);
  const [verMeta, setVerMeta] = useState(false);
  const { role } = useRole();
  const { criar, criando } = useCriarLacuna(clientes);
  const { dados, erro, recarregar, salvar, salvando } = useProgramacao(segunda < estaSemana ? segunda : estaSemana, somarDias(estaSemana, 6));
  const updateContentCard = useContentStore((s) => s.updateContentCard);
  const [arrasto, setArrasto] = useState<Arrasto | null>(null);
  /** Célula sob o arrasto (cliente|data), para acender o destino. */
  const [alvo, setAlvo] = useState<string | null>(null);
  const [movendo, setMovendo] = useState(false);
  /** Card aberto na janela do Programar (só no modo programar). */
  const [programando, setProgramando] = useState<ContentCard | null>(null);
  const planejar = modo === "programar" && podeCriar;

  const podeSoltar = (clientId: string, data: string) => !!arrasto && !movendo && arrasto.clientId === clientId && data >= hoje && data !== arrasto.de;

  /** Muda a data do post do card (o mesmo que a Agenda faz ao arrastar). O store desfaz e avisa se falhar. */
  const moverCard = async (a: Extract<Arrasto, { tipo: "card" }>, para: string, voltando = false) => {
    try {
      await updateContentCard(a.id, { dueDate: para });
    } catch { return; } // o store já avisou e voltou a tela
    if (voltando) { toast.success(`"${a.titulo}" voltou para ${ddmm(para)}.`); return; }
    toast.success(`"${a.titulo}" passou para ${ddmm(para)}.`, {
      action: { label: "Desfazer", onClick: () => void moverCard({ ...a, de: para }, a.de, true) },
    });
  };

  /** Reprograma o post que o Lone OS vai publicar, na mesma hora, em outro dia. */
  const moverProgramado = async (a: Extract<Arrasto, { tipo: "lone" }>, para: string, voltando = false) => {
    const iso = horaSaoPauloParaISO(para, a.hora);
    if (!iso) { toast.error("Não entendi a hora deste post. Reprograme pela aba Programar."); return; }
    setMovendo(true);
    try {
      const r = await authedFetch("/api/conteudo/publicacoes", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acao: "reprogramar", cardId: a.cardId, operationId: novaOperacao(), publicarEm: iso }),
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) { toast.error(`Não reprogramei "${a.titulo}": ${j.error || `erro ${r.status}`}. Continua em ${ddmm(a.de)} às ${a.hora}.`); return; }
      await recarregar();
      if (voltando) { toast.success(`"${a.titulo}" voltou para ${ddmm(para)} às ${a.hora}.`); return; }
      toast.success(`"${a.titulo}" reprogramado para ${ddmm(para)} às ${a.hora}.`, {
        action: { label: "Desfazer", onClick: () => void moverProgramado({ ...a, de: para }, a.de, true) },
      });
    } catch {
      toast.error(`Sem conexão: "${a.titulo}" continua em ${ddmm(a.de)} às ${a.hora}.`);
    } finally {
      setMovendo(false);
    }
  };

  const comecar = (e: DragEvent, a: Arrasto) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", a.titulo);
    // Depois do dragstart: mexer na tela durante ele faz o Chrome cancelar o arrasto.
    setTimeout(() => setArrasto(a), 0);
  };
  const terminar = () => { setArrasto(null); setAlvo(null); };
  const soltar = (e: DragEvent, clientId: string, data: string) => {
    e.preventDefault();
    const a = arrasto;
    terminar();
    if (!a || a.clientId !== clientId || data < hoje || data === a.de) return;
    if (a.tipo === "card") void moverCard(a, data);
    else void moverProgramado(a, data);
  };

  const base = useMemo(() => clientes.map(paraPauta), [clientes]);
  const [mapa, desta, daProxima] = useMemo(() => (dados
    ? [segunda, estaSemana, proxima].map((s) => mapaDaSemana({ clientes: base, cards, segunda: s, hoje, programacao: dados }))
    : [null, null, null]), [dados, base, cards, segunda, estaSemana, proxima, hoje]);

  if (!mapa || !dados) {
    if (!erro) return <Skeleton className="h-80 rounded-xl" />;
    return (
      <section className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-5 text-[13px] text-lone-warning">
        <AlertTriangle size={14} className="shrink-0" aria-hidden /> Não consegui ler o que já saiu e o que está programado.
        <Button size="sm" variant="outline" onClick={() => void recarregar()}>Tentar de novo</Button>
      </section>
    );
  }
  const podeInformar = podeCriar && dados.ativa;
  const linhas = soFalta ? mapa.linhas.filter((l) => l.faltam > 0 || l.naoSairam > 0) : mapa.linhas;
  const pct = mapa.contratados ? Math.round((mapa.cobertos / mapa.contratados) * 100) : 100;

  return (
    <section aria-labelledby={`titulo-mapa-${modo}`} className="overflow-hidden rounded-xl border border-border bg-card">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border px-4 py-3.5">
        <div className="min-w-0">
          <h2 id={`titulo-mapa-${modo}`} className="text-[17px] font-semibold tracking-tight text-foreground">
            {modo === "programar" ? resumoParaProgramar(mapa.linhas.flatMap((l) => l.dias.filter((d) => d.data >= hoje)), planejar) : resumoDaSemana(mapa)}
          </h2>
          <div className="mt-1.5 flex items-center gap-2.5 text-xs text-muted-foreground">
            <span className="h-1.5 w-32 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className={cn("block h-full rounded-full", pct === 100 ? "bg-lone-success" : "bg-lone-warning")} style={{ width: `${pct}%` }} />
            </span>
            <span className="tabular-nums">{mapa.cobertos} de {mapa.contratados} posts publicados ou programados</span>
          </div>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex cursor-pointer select-none items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={soFalta} onChange={(e) => setSoFalta(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--acao)]" />
            Só quem precisa de ação
          </label>
          <div className="inline-flex items-center rounded-lg bg-muted p-1">
            {[{ s: estaSemana, r: "Esta semana", n: desta?.faltam ?? 0 }, { s: proxima, r: "Próxima", n: daProxima?.faltam ?? 0 }].map(({ s, r, n }) => (
              <button key={s} type="button" aria-pressed={segunda === s} onClick={() => setSegunda(s)}
                className={cn("inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  segunda === s ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                {r}
                {n > 0 && <span className="tabular-nums text-lone-warning" title={`${n} posts por programar`}>{n}</span>}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <button type="button" aria-label="Semana anterior" onClick={() => setSegunda(somarDias(segunda, -7))} className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-accent hover:text-foreground"><ChevronLeft size={15} /></button>
            <span className="min-w-[84px] text-center tabular-nums">{ddmm(segunda)} a {ddmm(somarDias(segunda, 6))}</span>
            <button type="button" aria-label="Semana seguinte" onClick={() => setSegunda(somarDias(segunda, 7))} className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-accent hover:text-foreground"><ChevronRight size={15} /></button>
          </div>
          {dados.meta && modo === "conferir" && <Button size="sm" variant="outline" onClick={() => setVerMeta(true)}>Leitura da Meta</Button>}
          {podeInformar && <Button size="sm" variant="outline" onClick={() => setInformar([])}><CalendarCheck size={14} className="mr-1.5" aria-hidden /> Já programei tudo</Button>}
        </div>
        {(erro || (podeCriar && !dados.ativa)) && (
          <p className="flex w-full items-center gap-1.5 text-xs text-lone-warning">
            <AlertTriangle size={12} className="shrink-0" aria-hidden />
            {erro ? "Não consegui atualizar agora: o mapa pode estar desatualizado." : "Ainda não dá para informar a programação: falta aplicar a atualização do banco."}
          </p>
        )}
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
              {soFalta && mapa.linhas.length > 0 ? "Ninguém precisando de ação nesta semana." : "Nenhum cliente com post contratado neste quadro."}
            </p>
          )}

          <ul className="divide-y divide-border">
            {linhas.map((l) => {
              const abertas = l.dias.flatMap((d) => (d.lacuna ? [d.lacuna] : []));
              const venceu = !!l.programadoAte && l.programadoAte < hoje;
              return (
                <li key={l.clientId} className={GRADE}>
                  <div className="sticky left-0 z-10 flex flex-col justify-center gap-0.5 bg-card px-4 py-2.5">
                    <button type="button" onClick={() => onCliente(l.clientId)} title="Abrir o quadro deste cliente"
                      className="truncate rounded text-left text-[13px] font-medium text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{l.nome}</button>
                    {podeInformar ? (
                      <button type="button" onClick={() => setInformar([l.clientId])} title={l.programadoAte ? "Mudar a data" : "Informar até quando está programado"}
                        className={cn("inline-flex items-center gap-1 self-start rounded text-left text-[11px] font-medium outline-none underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring",
                          !l.programadoAte ? "font-normal text-muted-foreground" : venceu || l.faltam > 0 ? "text-lone-warning" : "text-lone-success")}>
                        {l.programadoAte && !venceu ? <Check size={11} className="shrink-0" aria-hidden /> : <CalendarPlus size={11} className="shrink-0" aria-hidden />}
                        {!l.programadoAte ? "Marcar data" : venceu ? `Acabou em ${ddmm(l.programadoAte)}` : `Programado até ${ddmm(l.programadoAte)}`}
                      </button>
                    ) : (
                      <p className="text-[11px] text-muted-foreground">{l.programadoAte ? `Programado até ${ddmm(l.programadoAte)}` : "Sem data de programação"}</p>
                    )}
                    <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span className="tabular-nums">
                        {l.publicados} de {l.contratados} no ar{l.faltam > 0 && <span className="text-lone-warning"> · falta{l.faltam > 1 ? "m" : ""} {l.faltam}</span>}
                      </span>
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
                  {l.dias.map((d, i) => {
                    const chave = `${l.clientId}|${d.data}`;
                    const solta = podeSoltar(l.clientId, d.data);
                    return (
                    <div key={d.data}
                      onDragOver={solta ? (e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (alvo !== chave) setAlvo(chave); } : undefined}
                      onDragLeave={solta ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAlvo((x) => (x === chave ? null : x)); } : undefined}
                      onDrop={solta ? (e) => soltar(e, l.clientId, d.data) : undefined}
                      className={cn("group/dia relative min-w-0 space-y-1 p-1.5 transition-colors", d.data === hoje && "bg-accent/40", i > 4 && "bg-muted/20",
                        solta && "outline-dashed outline-1 -outline-offset-2 outline-border", alvo === chave && "bg-accent outline-foreground/40")}>
                      {d.posts.map((p) => <PostPublicado key={p.id} post={p} onAbrir={onAbrir} />)}
                      {d.agendados.map((a) => {
                        const daLone = planejar && a.id.startsWith("lone:") && !!a.cardId && a.estado === "programado" && d.data >= hoje;
                        return <PostProgramado key={a.id} post={a} onAbrir={onAbrir} fimDoArrasto={terminar}
                          arrastar={daLone ? (e) => comecar(e, { tipo: "lone", cardId: a.cardId!, titulo: a.card?.title || a.legenda?.slice(0, 40) || "Post", clientId: l.clientId, de: d.data, hora: a.hora }) : undefined} />;
                      })}
                      {d.cards.map((c) => {
                        const anda = planejar && !estaNoAr(c.status);
                        const pronto = planejar && prontoParaIrAoAr(c);
                        return (
                        <div key={c.id} className="space-y-1">
                        <button type="button" onClick={() => onAbrir(c)}
                          title={anda ? `${c.title} · ${rotuloCompleto(c.status)} · arraste para outro dia para mudar a data do post` : `${c.title} · ${rotuloCompleto(c.status)}`}
                          draggable={anda} onDragStart={anda ? (e) => comecar(e, { tipo: "card", id: c.id, titulo: c.title || "Card", clientId: l.clientId, de: d.data }) : undefined}
                          onDragEnd={terminar}
                          className={cn("block w-full min-w-0 rounded-lg border border-border bg-background/40 p-1 text-left outline-none transition-colors hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring",
                            anda && "cursor-grab active:cursor-grabbing", arrasto?.tipo === "card" && arrasto.id === c.id && "opacity-40")}>
                          <ArteDoCard card={c} className="h-28" faixa miudo />
                          <span className="mt-1 block min-w-0 px-0.5">
                            <span className="block truncate text-[11px] font-medium text-foreground">{c.title}</span>
                            <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                              <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", corDoStatus(c.status))} aria-hidden />
                              <span className="truncate">{rotuloCompleto(c.status)}</span>
                            </span>
                          </span>
                        </button>
                        {pronto && (
                          <button type="button" onClick={() => setProgramando(c)} aria-label={`Programar ${c.title}`}
                            className="flex h-7 w-full items-center justify-center gap-1 rounded-md bg-primary/10 text-[11px] font-medium text-primary outline-none transition-colors hover:bg-primary/20 focus-visible:ring-2 focus-visible:ring-ring">
                            <CalendarClock size={12} aria-hidden /> Programar
                          </button>
                        )}
                        </div>
                        );
                      })}
                      {d.situacao === "programado" && (
                        <span className="flex h-[42px] items-center justify-center gap-1 rounded-lg bg-lone-success-bg px-1 text-[11px] font-medium text-lone-success"><Check size={12} aria-hidden /> Programado</span>
                      )}
                      {d.situacao === "nao_saiu" && modo === "conferir" && (
                        <span className="flex h-[42px] items-center justify-center rounded-lg border border-dashed border-lone-danger-border px-1 text-center text-[10px] text-lone-danger">Não saiu post</span>
                      )}
                      {d.situacao === "falta" && (() => {
                        const f = d.lacuna;
                        if (!f || !podeCriar) return <span className="flex h-[42px] items-center justify-center rounded-lg border border-dashed border-lone-warning-border px-1 text-center text-[10px] text-lone-warning">{d.data === hoje ? "Nada programado hoje" : "Falta programar"}</span>;
                        const ocupado = criando.has(chaveDaLacuna(l.clientId, f.data));
                        return (
                          <button type="button" disabled={ocupado} onClick={() => void criar(l.clientId, f)} title="Criar o card na Pauta"
                            aria-label={`Criar ${f.formatoSugerido} de ${l.nome} para ${f.rotuloDia} ${ddmm(f.data)}`}
                            className="flex h-[42px] w-full items-center justify-center gap-1 rounded-lg border border-dashed border-lone-warning-border bg-transparent text-[11px] font-medium text-lone-warning outline-none transition-colors hover:bg-lone-warning-bg focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
                            {ocupado ? <Loader size={12} className="animate-spin" aria-hidden /> : <Plus size={12} aria-hidden />}
                            {ocupado ? "Criando" : `Falta ${f.formatoSugerido === "Reels" ? "Reels" : "post"}`}
                          </button>
                        );
                      })()}
                      {planejar && d.data >= hoje && (onNovoCard || onProgramarSolto) && !arrasto && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button type="button" aria-label={`Novo post de ${l.nome} em ${DIAS[i]} ${ddmm(d.data)}`} title="Novo post neste dia"
                              className="flex h-6 w-full items-center justify-center rounded-md text-muted-foreground opacity-0 outline-none transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover/dia:opacity-100 data-[state=open]:opacity-100">
                              <Plus size={13} aria-hidden />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="center" className="w-52">
                            {onNovoCard && (
                              <DropdownMenuItem onSelect={() => onNovoCard(l.clientId, d.data)}>
                                <CalendarPlus size={14} className="mr-2" aria-hidden /> Novo card para {ddmm(d.data)}
                              </DropdownMenuItem>
                            )}
                            {onProgramarSolto && (
                              <DropdownMenuItem onSelect={() => onProgramarSolto(l.clientId, d.data)}>
                                <CalendarClock size={14} className="mr-2" aria-hidden /> Programar post solto
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                    );
                  })}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <p className="border-t border-border px-4 py-2.5 text-[11px] text-muted-foreground">
        {dados.meta && "Programado com hora vem do Facebook, lido a cada 30 minutos; o Instagram é conferido depois que o post sai. "}
        Publicado vem do Instagram{dados.meta ? "" : ", lido às 3h e às 12h"}. Card em produção aparece no dia do post marcado no card.
        {planejar && " Arraste um card ou um post programado pelo Lone OS para outro dia; o + do dia cria card ou programa post solto."}
      </p>
      {programando && (
        <Dialog open onOpenChange={(aberto) => { if (!aberto) { setProgramando(null); void recarregar(); } }}>
          <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
            <DialogTitle className="text-base">{programando.title || "Card sem título"}</DialogTitle>
            <DialogDescription className="text-xs">Programar o post deste card. A legenda e a arte vêm do card.</DialogDescription>
            <ProgramarPost cardId={programando.id} legendaNaoSalva={false} />
          </DialogContent>
        </Dialog>
      )}
      {verMeta && (
        <LeituraDaMeta dados={dados} podeLer={role === "admin" || role === "manager"} onLido={recarregar} onFechar={() => setVerMeta(false)}
          clientes={mapa.linhas.map((l) => ({ id: l.clientId, nome: l.nome, social: l.social })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))} />
      )}
      {informar && (
        <InformarProgramacao inicial={informar} sugerirTodos={!mostrarSocial} hoje={hoje} salvando={salvando} onSalvar={salvar} onFechar={() => setInformar(null)}
          clientes={mapa.linhas.map((l) => ({ id: l.clientId, nome: l.nome, ate: l.programadoAte })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))} />
      )}
    </section>
  );
}
