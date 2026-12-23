"use client";

// components/conteudo/AbaProgramar.tsx — a aba Programar do Social (23/12/2026).
//
// Pedido do Roberto: uma aba para programar, porque "às vezes ele pega um post que estava solto, que não estava ali e
// programa" e "às vezes ele quer programar um vídeo". Aqui fica a fila inteira do Programador (posts de card e
// avulsos, Instagram e Facebook juntos) e o "Novo post": cliente → destinos → mídia (imagem, carrossel ou vídeo) →
// legenda → dia e hora → prévia → confirmar.
//
// Erro recuperável: cada arquivo enviado tem Trocar e Remover; o rascunho fica salvo no aparelho; o que o servidor
// recusar aparece com a frase dele; programar tem "Desfazer" (cancela antes de sair).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, CalendarClock, CheckCircle2, ExternalLink, Facebook, Film, ImageIcon, Instagram, Loader, Plus, RefreshCw, Send, Sparkles, Trash2, Upload, X } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import {
  avisoDoFormatoDoVideo,
  horaSaoPauloParaISO,
  LIMITE_ARTES,
  LIMITE_HASHTAGS,
  LIMITE_IMAGEM_MB,
  LIMITE_LEGENDA,
  LIMITE_VIDEO_MB,
  VIDEO_MAX_SEG,
  VIDEO_MIN_SEG,
  type Destino,
  type EstadoPublicacao,
} from "@/lib/conteudo/programador";
import type { ResultadoConferencia } from "@/lib/conteudo/conferir-legenda";
import ConferenciaDaLegenda from "@/components/conteudo/ConferenciaDaLegenda";
import PreviaDoPostSocial from "@/components/conteudo/PreviaDoPostSocial";
import SeletorDeCliente from "@/components/conteudo/SeletorDeCliente";
import FerramentasDaLegenda from "@/components/conteudo/FerramentasDaLegenda";
import { comprimirVideo, precisaComprimir, type Compressao } from "@/lib/conteudo/comprimir-video";

// ─── Tipos da tela ─────────────────────────────────────────────────────────

interface Cliente { id: string; nome: string; instagram: boolean; facebook: boolean }
interface DestinoNaFila { id: string; destino: Destino; estado: EstadoPublicacao; erro: string | null; motivo: string | null; permalink: string | null }
interface Item {
  grupo: string; ids: string[]; clientId: string; cliente: string; cardId: string | null; titulo: string | null; origem: string;
  midia: "imagem" | "carrossel" | "video"; publicarEm: string; quando: { data: string; hora: string }; legenda: string;
  thumb: string | null; video: string | null; programadoPor: string; destinos: DestinoNaFila[];
}
interface Leitura { ligado: boolean; semTabela: boolean; itens: Item[]; clientes: Cliente[] }

type Midia =
  | { chave: string; tipo: "imagem"; path: string; url: string; nome: string }
  | { chave: string; tipo: "video"; path: string; url: string; nome: string; duracaoSeg: number; aviso: string | null };
/** Slot da mídia na tela: enviando, enviado ou com erro (o erro fica no lugar do arquivo, com Trocar/Remover). */
type Slot = { chave: string; estado: "enviando"; nome: string } | { chave: string; estado: "comprimindo"; nome: string; pct: number; mbOriginal: number } | { chave: string; estado: "erro"; nome: string; erro: string } | ({ estado: "ok" } & Midia);

export interface CardParaLigar { id: string; titulo: string; clientId: string }

const NOME: Record<Destino, string> = { instagram: "Instagram", facebook: "Facebook" };
const ROTULO: Record<EstadoPublicacao, string> = {
  sugerido: "Sugerido", programado: "Programado", precisa_reconfirmar: "Reconfirmar no card", segurado: "Segurado",
  preparando: "Preparando na Meta", publicando: "Publicando", duvida: "Conferindo se saiu", no_ar: "No ar", falhou: "Falhou", cancelado: "Cancelado",
};
const TOM: Partial<Record<EstadoPublicacao, string>> = {
  precisa_reconfirmar: "text-lone-warning", segurado: "text-lone-warning", sugerido: "text-lone-info", falhou: "text-destructive", no_ar: "text-lone-success",
};
const MIDIA: Record<Item["midia"], string> = { imagem: "Imagem", carrossel: "Carrossel", video: "Vídeo" };
const botao = "inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-border bg-card text-foreground hover:border-primary/40 transition-colors disabled:opacity-40 disabled:pointer-events-none";
const botaoForte = "inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium bg-primary text-primary-foreground hover:opacity-90 transition-opacity disabled:opacity-40 disabled:pointer-events-none";
const campo = "h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground";
const RASCUNHO = "programar-avulso:rascunho";
const ACEITA = "image/png,image/jpeg,image/webp,video/mp4,video/quicktime,.mov,.mp4";

const ddmm = (d: string) => d.split("-").reverse().slice(0, 2).join("/");
const diaDaSemana = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "long", timeZone: "UTC" });
const novaOperacao = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const hojeSP = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const somarDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function postar(url: string, corpo: Record<string, unknown>): Promise<{ ok: boolean; dados: Record<string, unknown> }> {
  try {
    const r = await authedFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const dados = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok) return { ok: false, dados: { error: (dados.error as string) || `O servidor recusou (erro ${r.status}). Nada mudou.` } };
    return { ok: true, dados };
  } catch {
    return { ok: false, dados: { error: "Sem conexão. Nada mudou; tente de novo." } };
  }
}

/** Duração e tamanho da tela pelo próprio navegador, antes de enviar (o servidor confere de novo pelos bytes). */
function lerVideoNoNavegador(f: File): Promise<{ duracao: number; largura: number; altura: number } | null> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(f);
    const fim = (r: { duracao: number; largura: number; altura: number } | null) => { URL.revokeObjectURL(url); resolve(r); };
    v.preload = "metadata";
    v.onloadedmetadata = () => fim({ duracao: v.duration, largura: v.videoWidth, altura: v.videoHeight });
    v.onerror = () => fim(null);
    setTimeout(() => fim(null), 15_000);
    v.src = url;
  });
}

/** O que dá para recusar antes de enviar (limite dito antes, não depois de esperar o envio). */
const ehVideo = (f: File) => f.type.startsWith("video/") || /\.(mp4|mov)$/i.test(f.name);

/** `vaiComprimir`: vídeo acima do limite que o navegador vai comprimir — aí só a duração é conferida aqui. */
async function conferirAntes(f: File, vaiComprimir = false): Promise<string | null> {
  const video = ehVideo(f);
  if (video) {
    if (!vaiComprimir && f.size > LIMITE_VIDEO_MB * 1024 * 1024) return `tem ${(f.size / 1024 / 1024).toFixed(1)} MB; o limite de vídeo é ${LIMITE_VIDEO_MB} MB. Exporte com qualidade menor (1080p, 30 fps).`;
    const info = await lerVideoNoNavegador(f);
    if (info && Number.isFinite(info.duracao)) {
      if (info.duracao < VIDEO_MIN_SEG) return `tem ${info.duracao.toFixed(1)} s; o Instagram pede pelo menos ${VIDEO_MIN_SEG} s.`;
      if (info.duracao > VIDEO_MAX_SEG) return `tem ${Math.round(info.duracao / 60)} min; o limite do Reels é ${VIDEO_MAX_SEG / 60} min.`;
    }
    return null;
  }
  if (!/^image\/(png|jpeg|webp)$/.test(f.type) && !/\.(png|jpe?g|webp)$/i.test(f.name)) return "não é imagem (PNG, JPEG, WebP) nem vídeo (MP4, MOV).";
  if (f.size > LIMITE_IMAGEM_MB * 1024 * 1024) return `tem ${(f.size / 1024 / 1024).toFixed(1)} MB; o limite de imagem é ${LIMITE_IMAGEM_MB} MB.`;
  return null;
}

// ─── A aba ─────────────────────────────────────────────────────────────────

export default function AbaProgramar({ cards, onAbrirCard, abrirCom, grade }: {
  cards: CardParaLigar[]; onAbrirCard: (cardId: string) => void;
  /** A grade da semana (modo programar): fica logo depois do Novo post e antes da fila. */
  grade?: ReactNode;
  /** Vindo do "+" do mapa da semana: abre o post solto com este cliente e este dia. */
  abrirCom?: { clientId: string; data: string; chave: number } | null;
}) {
  const [leitura, setLeitura] = useState<Leitura | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [negado, setNegado] = useState<string | null>(null);
  const [dias, setDias] = useState(14);
  const [filtroCliente, setFiltroCliente] = useState("");
  const [novo, setNovo] = useState(false);
  const [lendo, setLendo] = useState(false);

  const ler = useCallback(async () => {
    setLendo(true);
    try {
      const de = hojeSP();
      const r = await authedFetch(`/api/conteudo/publicacoes/fila?de=${de}&ate=${somarDias(de, dias)}`);
      const d = (await r.json().catch(() => null)) as (Leitura & { error?: string }) | null;
      if (r.status === 403 || r.status === 401) { setNegado(d?.error || "Seu perfil não programa posts."); return; }
      if (!r.ok || !d) { setErro(d?.error || `Não consegui ler a fila do Programador (erro ${r.status}).`); return; }
      setErro(null);
      setLeitura(d);
    } catch {
      setErro("Sem conexão para ler a fila do Programador.");
    } finally {
      setLendo(false);
    }
  }, [dias]);

  useEffect(() => {
    void ler();
    const t = setInterval(() => { if (document.visibilityState === "visible") void ler(); }, 60_000);
    return () => clearInterval(t);
  }, [ler]);

  // Rascunho guardado: o formulário abre sozinho para não parecer perdido.
  useEffect(() => { try { if (localStorage.getItem(RASCUNHO)) setNovo(true); } catch { /* sem localStorage */ } }, []);
  useEffect(() => {
    if (!abrirCom) return;
    setNovo(true);
    // O formulário abre embaixo da grade: leva a pessoa até ele.
    const t = setTimeout(() => document.getElementById("programar-novo-post")?.scrollIntoView?.({ behavior: "smooth", block: "start" }), 80);
    return () => clearTimeout(t);
  }, [abrirCom]);

  if (negado) return <p className="text-sm text-muted-foreground py-6">{negado}</p>;

  const itens = (leitura?.itens ?? []).filter((i) => !filtroCliente || i.clientId === filtroCliente);
  const porDia = new Map<string, Item[]>();
  for (const i of itens) porDia.set(i.quando.data, [...(porDia.get(i.quando.data) ?? []), i]);
  const hoje = hojeSP();

  return (
    <div className="space-y-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <CalendarClock size={16} className="text-primary" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-foreground">Programar</h2>
        {leitura && !leitura.ligado && <span className="text-[10px] uppercase tracking-wide text-muted-foreground">teste da gestão</span>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select className={campo} value={filtroCliente} onChange={(e) => setFiltroCliente(e.target.value)} aria-label="Filtrar por cliente">
            <option value="">Todos os clientes</option>
            {(leitura?.clientes ?? []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
          <select className={campo} value={dias} onChange={(e) => setDias(Number(e.target.value))} aria-label="Período">
            <option value={7}>Próximos 7 dias</option>
            <option value={14}>Próximos 14 dias</option>
            <option value={30}>Próximos 30 dias</option>
            <option value={60}>Próximos 60 dias</option>
          </select>
          <button type="button" className={botao} onClick={() => void ler()} disabled={lendo} aria-label="Atualizar">
            <RefreshCw size={13} className={lendo ? "animate-spin" : ""} />
          </button>
          {!novo && <button type="button" className={botaoForte} onClick={() => setNovo(true)} disabled={!leitura || leitura.semTabela}><Plus size={13} /> Novo post</button>}
        </div>
      </div>

      {leitura?.semTabela && <p className="text-xs text-lone-warning">O Programador ainda não foi instalado no banco. Avise a gestão.</p>}
      {erro && <p className="text-xs text-destructive">{erro} <button type="button" className="underline" onClick={() => void ler()}>Tentar de novo</button></p>}

      {novo && leitura && (
        <div id="programar-novo-post" className="scroll-mt-4"><NovoPost key={abrirCom?.chave ?? 0} preenchido={abrirCom ?? null} clientes={leitura.clientes} cards={cards} aoFechar={() => setNovo(false)} aoProgramar={() => { setNovo(false); void ler(); }} /></div>
      )}

      {grade}

      {!leitura && !erro && <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Loader size={12} className="animate-spin" /> Lendo a fila…</p>}
      {leitura && !itens.length && !leitura.semTabela && (
        <p className="text-sm text-muted-foreground py-4">
          Nada programado {filtroCliente ? "para este cliente " : ""}nos próximos {dias} dias. Programe pelo card aprovado ou em <span className="text-foreground">Novo post</span>.
        </p>
      )}

      {[...porDia.entries()].map(([dia, lista]) => (
        <section key={dia} className="space-y-1.5" aria-label={`Posts de ${ddmm(dia)}`}>
          <h3 className="text-xs font-medium text-muted-foreground">
            {dia < hoje ? "Atrasados / esperando decisão — " : dia === hoje ? "Hoje — " : ""}{ddmm(dia)} · {diaDaSemana(dia)}
          </h3>
          <ul className="rounded-xl border border-border bg-card divide-y divide-border">
            {lista.map((i) => <LinhaDaFila key={i.grupo} item={i} onAbrirCard={onAbrirCard} aoMudar={ler} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}

// ─── Uma linha da fila ─────────────────────────────────────────────────────

function LinhaDaFila({ item, onAbrirCard, aoMudar }: { item: Item; onAbrirCard: (id: string) => void; aoMudar: () => void }) {
  const [modo, setModo] = useState<null | "reprogramar" | "cancelar" | "agora">(null);
  const [data, setData] = useState(item.quando.data);
  const [hora, setHora] = useState(item.quando.hora);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const pendentes = item.destinos.filter((d) => d.estado !== "no_ar" && d.estado !== "cancelado");
  const mexivel = pendentes.length > 0 && pendentes.every((d) => ["programado", "segurado", "preparando", "falhou"].includes(d.estado));
  const reconfirmar = pendentes.some((d) => d.estado === "precisa_reconfirmar" || d.estado === "sugerido");
  const saiAgora = pendentes.length > 0 && pendentes.every((d) => d.estado === "segurado" || d.estado === "falhou");
  const idsPendentes = pendentes.map((d) => d.id);

  const agir = async (corpo: Record<string, unknown>, sucesso: string) => {
    setOcupado(true);
    setErro(null);
    const r = await postar("/api/conteudo/publicacoes/fila", { ...corpo, ids: idsPendentes, operationId: novaOperacao() });
    setOcupado(false);
    if (!r.ok) { setErro(r.dados.error as string); return; }
    toast.success(sucesso);
    setModo(null);
    aoMudar();
  };

  return (
    <li className="p-3 flex gap-3">
      <div className="w-14 h-14 shrink-0 rounded-lg overflow-hidden bg-muted flex items-center justify-center">
        {item.midia === "video"
          ? <Film size={20} className="text-muted-foreground" aria-label="Vídeo" />
          : item.thumb ? <img src={item.thumb} alt="" className="w-full h-full object-cover" /> : <ImageIcon size={20} className="text-muted-foreground" aria-hidden />}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          <span className="font-semibold text-foreground tabular-nums">{item.quando.hora}</span>
          <span className="font-medium text-foreground">{item.cliente}</span>
          <span className="px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground text-[10px]">{MIDIA[item.midia]}</span>
          {item.cardId
            ? <button type="button" className="text-primary underline truncate max-w-[16rem]" onClick={() => onAbrirCard(item.cardId!)}>{item.titulo ?? "Card"}</button>
            : <span className="text-muted-foreground">Post avulso</span>}
        </div>
        <p className="text-xs text-muted-foreground line-clamp-1">{item.legenda || "(sem legenda)"}</p>
        <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
          {item.destinos.map((d) => (
            <li key={d.id} className="flex items-center gap-1">
              <span className="text-foreground">{NOME[d.destino]}:</span>
              <span className={TOM[d.estado] ?? "text-foreground"}>{ROTULO[d.estado]}</span>
              {d.permalink && <a href={d.permalink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-primary underline">ver <ExternalLink size={10} /></a>}
            </li>
          ))}
        </ul>
        {item.destinos.filter((d) => d.erro || d.motivo).map((d) => (
          <p key={`m-${d.id}`} className={`text-[11px] ${d.estado === "falhou" ? "text-destructive" : "text-lone-warning"}`}>{NOME[d.destino]}: {d.motivo || d.erro}</p>
        ))}

        {modo === "reprogramar" && (
          <div className="flex flex-wrap items-center gap-2">
            <input type="date" className={campo} value={data} onChange={(e) => setData(e.target.value)} aria-label="Novo dia" />
            <input type="time" className={campo} value={hora} onChange={(e) => setHora(e.target.value)} aria-label="Nova hora" />
            <button type="button" className={botaoForte} disabled={ocupado || !horaSaoPauloParaISO(data, hora)}
              onClick={() => void agir({ acao: "reprogramar", publicarEm: horaSaoPauloParaISO(data, hora) }, `Reprogramado para ${ddmm(data)} às ${hora}.`)}>Salvar novo horário</button>
            <button type="button" className={botao} disabled={ocupado} onClick={() => setModo(null)}>Voltar</button>
          </div>
        )}
        {modo === "cancelar" && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-foreground">Cancelar este post? Nada vai sair. Dá para programar de novo depois.</span>
            <button type="button" className={botaoForte} disabled={ocupado} onClick={() => void agir({ acao: "cancelar" }, "Cancelado. Nada vai sair.")}>Sim, cancelar</button>
            <button type="button" className={botao} disabled={ocupado} onClick={() => setModo(null)}>Não</button>
          </div>
        )}
        {modo === "agora" && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-foreground">Publicar em 2 minutos? Depois de sair, só apagando pelo aplicativo.</span>
            <button type="button" className={botaoForte} disabled={ocupado} onClick={() => void agir({ acao: "publicar_agora" }, "Vai sair em 2 minutos. Acompanhe aqui.")}>Sim, publicar</button>
            <button type="button" className={botao} disabled={ocupado} onClick={() => setModo(null)}>Não</button>
          </div>
        )}
        {erro && <p className="text-xs text-destructive">{erro}</p>}
        {!modo && (
          <div className="flex flex-wrap gap-2 pt-0.5">
            {saiAgora && <button type="button" className={botaoForte} disabled={ocupado} onClick={() => setModo("agora")}><Send size={13} /> Publicar agora</button>}
            {mexivel && <button type="button" className={botao} disabled={ocupado} onClick={() => setModo("reprogramar")}><CalendarClock size={13} /> Reprogramar</button>}
            {(mexivel || reconfirmar) && <button type="button" className={botao} disabled={ocupado} onClick={() => setModo("cancelar")}><X size={13} /> Cancelar</button>}
            {reconfirmar && item.cardId && <button type="button" className={botaoForte} onClick={() => onAbrirCard(item.cardId!)}>Abrir card para confirmar</button>}
            {!mexivel && !reconfirmar && pendentes.length > 0 && <span className="text-[11px] text-muted-foreground">Enviado à Meta: espere a conferência.</span>}
          </div>
        )}
      </div>
    </li>
  );
}

// ─── Novo post (avulso) ────────────────────────────────────────────────────

interface Rascunho { clientId: string; destinos: Destino[]; legenda: string; data: string; hora: string; cardId: string; midias: Midia[] }

function lerRascunho(): Rascunho | null {
  try { const s = localStorage.getItem(RASCUNHO); return s ? (JSON.parse(s) as Rascunho) : null; } catch { return null; }
}

function NovoPost({ clientes, cards, aoFechar, aoProgramar, preenchido }: {
  clientes: Cliente[]; cards: CardParaLigar[]; aoFechar: () => void; aoProgramar: () => void;
  preenchido?: { clientId: string; data: string } | null;
}) {
  // Vindo do "+" do mapa: usa cliente e dia, a não ser que haja um post começado (esse não se perde).
  const [inicial, manteveRascunho] = useMemo((): [Rascunho | null, boolean] => {
    const r = lerRascunho();
    const comecado = !!r && (!!r.legenda?.trim() || (r.midias?.length ?? 0) > 0);
    if (!preenchido || comecado) return [r, !!preenchido && comecado];
    return [{ clientId: preenchido.clientId, destinos: r?.destinos ?? ["instagram", "facebook"], legenda: "", data: preenchido.data, hora: r?.hora ?? "", cardId: "", midias: [] }, false];
  }, [preenchido]);
  const [clientId, setClientId] = useState(inicial?.clientId ?? "");
  const [destinos, setDestinos] = useState<Destino[]>(inicial?.destinos ?? ["instagram", "facebook"]);
  const [slots, setSlots] = useState<Slot[]>(() => (inicial?.midias ?? []).map((m) => ({ ...m, estado: "ok" as const })));
  const [legenda, setLegenda] = useState(inicial?.legenda ?? "");
  const [data, setData] = useState(inicial?.data ?? "");
  const [hora, setHora] = useState(inicial?.hora ?? "");
  const [cardId, setCardId] = useState(inicial?.cardId ?? "");
  const [operacao, setOperacao] = useState(novaOperacao);
  const [previa, setPrevia] = useState<Record<string, unknown> | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [conferencia, setConferencia] = useState<ResultadoConferencia | null>(null);
  const [conferindo, setConferindo] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);
  const trocando = useRef<string | null>(null);
  const [soltando, setSoltando] = useState(false);
  /** Compressões em andamento, por slot: Remover/Cancelar para a conversão. */
  const compressoes = useRef(new Map<string, Compressao>());
  const [revisao, setRevisao] = useState<RevisaoIa | null>(null);
  const [revisando, setRevisando] = useState(false);
  const [tema, setTema] = useState("");
  const caixaLegenda = useRef<HTMLTextAreaElement>(null);
  const [gerando, setGerando] = useState(false);
  /** A última legenda gerada: a nota e a conferência valem enquanto o texto for esse. */
  const [geracao, setGeracao] = useState<{ texto: string; nota: string; conferencia: ResultadoConferencia | null } | { erro: string } | null>(null);

  const cliente = clientes.find((c) => c.id === clientId) ?? null;
  const prontas = slots.filter((s): s is Extract<Slot, { estado: "ok" }> => s.estado === "ok");
  const video = prontas.find((m) => m.tipo === "video") ?? null;
  const imagens = prontas.filter((m) => m.tipo === "imagem");
  const enviando = slots.some((s) => s.estado === "enviando" || s.estado === "comprimindo");
  const iso = data && hora ? horaSaoPauloParaISO(data, hora) : null;
  const tags = legenda.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0;
  const cardsDoCliente = cards.filter((k) => k.clientId === clientId);
  const destinosValidos = destinos.filter((d) => cliente?.[d]);

  // Rascunho no aparelho (ponto 8): só a mídia já enviada entra; o que está enviando não.
  useEffect(() => {
    const r: Rascunho = { clientId, destinos, legenda, data, hora, cardId, midias: prontas.map(({ estado: _e, ...m }) => m as Midia) };
    const vazio = !clientId && !legenda && !prontas.length && !data;
    try { if (vazio) localStorage.removeItem(RASCUNHO); else localStorage.setItem(RASCUNHO, JSON.stringify(r)); } catch { /* cheio ou bloqueado */ }
  }, [clientId, destinos, legenda, data, hora, cardId, slots]); // eslint-disable-line react-hooks/exhaustive-deps

  // Qualquer mudança depois da prévia exige ver a prévia de novo.
  useEffect(() => { setPrevia(null); }, [clientId, destinos, legenda, data, hora, cardId, slots]);
  useEffect(() => { setConferencia(null); setRevisao(null); }, [legenda, clientId]);
  useEffect(() => () => { for (const c of compressoes.current.values()) c.cancelar(); }, []);

  const enviarArquivo = async (f: File, substituir: string | null) => {
    const chave = substituir ?? novaOperacao();
    const marcar = (s: Slot) => setSlots((atual) => (atual.some((x) => x.chave === chave) ? atual.map((x) => (x.chave === chave ? s : x)) : [...atual, s]));
    marcar({ chave, estado: "enviando", nome: f.name });
    const grande = ehVideo(f) && precisaComprimir(f.size);
    const antes = await conferirAntes(f, grande);
    if (antes) { marcar({ chave, estado: "erro", nome: f.name, erro: `"${f.name}" ${antes}` }); return; }
    let arquivo = f;
    if (grande) {
      // Vídeo acima do limite: o navegador converte para 1080p antes de subir (ver comprimir-video.ts).
      const mbOriginal = Math.round(f.size / 1024 / 1024);
      marcar({ chave, estado: "comprimindo", nome: f.name, pct: 0, mbOriginal });
      const c = comprimirVideo(f, (fr) => marcar({ chave, estado: "comprimindo", nome: f.name, pct: Math.round(fr * 100), mbOriginal }));
      compressoes.current.set(chave, c);
      const r = await c.pronto;
      compressoes.current.delete(chave);
      if ("erro" in r) {
        if (r.cancelado) { setSlots((atual) => atual.filter((x) => x.chave !== chave)); return; }
        marcar({ chave, estado: "erro", nome: f.name, erro: `"${f.name}" ${r.erro}` });
        return;
      }
      arquivo = r.arquivo;
      toast.success(`Vídeo comprimido: de ${mbOriginal} MB para ${r.mb} MB. Enviando…`);
      marcar({ chave, estado: "enviando", nome: f.name });
    }
    const fd = new FormData();
    fd.append("clientId", clientId);
    fd.append("file", arquivo);
    try {
      const r = await authedFetch("/api/conteudo/publicacoes/midia", { method: "POST", body: fd });
      const d = (await r.json().catch(() => ({}))) as { midia?: Record<string, unknown>; error?: string };
      if (!r.ok || !d.midia) { marcar({ chave, estado: "erro", nome: f.name, erro: d.error || `Não consegui enviar "${f.name}" (erro ${r.status}).` }); return; }
      const m = d.midia;
      if (m.tipo === "video") {
        marcar({ chave, estado: "ok", tipo: "video", path: String(m.path), url: String(m.url), nome: String(m.nome), duracaoSeg: Number(m.duracaoSeg), aviso: (m.aviso as string | null) ?? avisoDoFormatoDoVideo(m.largura as number, m.altura as number) });
      } else {
        marcar({ chave, estado: "ok", tipo: "imagem", path: String(m.path), url: String(m.url), nome: String(m.nome) });
      }
    } catch {
      marcar({ chave, estado: "erro", nome: f.name, erro: `Sem conexão ao enviar "${f.name}". Tente de novo.` });
    }
  };

  const escolher = (lista: FileList | null) => {
    if (!lista?.length) return;
    const arquivos = [...lista];
    const substituir = trocando.current;
    trocando.current = null;
    if (substituir) { void enviarArquivo(arquivos[0], substituir); return; }
    const temVideoNovo = arquivos.some((f) => f.type.startsWith("video/") || /\.(mp4|mov)$/i.test(f.name));
    if (temVideoNovo && (arquivos.length > 1 || slots.length)) {
      toast.error("Um post leva imagens OU um vídeo. Para vídeo, envie só ele (remova as imagens antes).");
      return;
    }
    if (video) { toast.error("Este post já tem um vídeo. Remova o vídeo para usar imagens."); return; }
    if (slots.length + arquivos.length > LIMITE_ARTES) { toast.error(`O carrossel aceita até ${LIMITE_ARTES} imagens.`); return; }
    for (const f of arquivos) void enviarArquivo(f, null);
  };

  const mover = (chave: string, delta: number) => setSlots((atual) => {
    const i = atual.findIndex((s) => s.chave === chave), j = i + delta;
    if (i < 0 || j < 0 || j >= atual.length) return atual;
    const novo = [...atual];
    [novo[i], novo[j]] = [novo[j], novo[i]];
    return novo;
  });

  const conferir = async () => {
    setConferindo(true);
    const r = await postar("/api/conteudo/conferir-legenda", { clientId, legenda });
    setConferindo(false);
    if (!r.ok) { toast.error(r.dados.error as string); return; }
    setConferencia(r.dados.conferencia as ResultadoConferencia);
  };

  /** Regras fixas (na hora) e IA com o briefing do cliente, juntas num botão só. */
  const revisar = async () => {
    setRevisando(true);
    setRevisao(null);
    void conferir();
    const r = await postar("/api/conteudo/publicacoes/revisar", { clientId, legenda, imagens: imagens.map((m) => m.path) });
    setRevisando(false);
    if (!r.ok) { setRevisao({ erro: (r.dados.error as string) || "A revisão com IA não rodou. Tente de novo." }); return; }
    setRevisao(r.dados as unknown as RevisaoIa);
  };

  /** Lê as imagens enviadas e escreve pelo briefing, ficha de legenda e exemplos do cliente. Não apaga o que já havia sem Desfazer. */
  const gerar = async () => {
    setGerando(true);
    setGeracao(null);
    const r = await postar("/api/conteudo/publicacoes/legenda", { clientId, tema, imagens: imagens.map((m) => m.path) });
    setGerando(false);
    if (!r.ok) { setGeracao({ erro: (r.dados.error as string) || "A IA não gerou a legenda. Tente de novo." }); return; }
    const hashtags = String(r.dados.hashtags ?? "").trim();
    const nova = [String(r.dados.legenda ?? "").trim(), hashtags].filter(Boolean).join("\n\n");
    if (!nova) { setGeracao({ erro: "A IA devolveu a legenda vazia. Tente de novo." }); return; }
    const antes = legenda;
    setLegenda(nova);
    setGeracao({ texto: nova, nota: String(r.dados.nota ?? ""), conferencia: (r.dados.conferencia as ResultadoConferencia | null) ?? null });
    if (antes.trim()) toast.success("Legenda trocada pela gerada.", { action: { label: "Desfazer", onClick: () => setLegenda(antes) } });
  };

  const usarCorrigida = (nova: string) => {
    const antes = legenda;
    setLegenda(nova);
    toast.success("Legenda trocada pela versão corrigida.", { action: { label: "Desfazer", onClick: () => setLegenda(antes) } });
  };

  const pedir = async (confirmar: boolean) => {
    if (!iso) { setErro("Escolha o dia e a hora."); return; }
    setOcupado(true);
    setErro(null);
    const r = await postar("/api/conteudo/publicacoes/fila", {
      acao: "programar_avulso", operationId: operacao, clientId, cardId: cardId || null, destinos: destinosValidos, publicarEm: iso, legenda,
      imagens: imagens.map((m) => m.path), video: video?.path ?? null, confirmar,
    });
    setOcupado(false);
    if (!r.ok) { setErro(r.dados.error as string); return; }
    if (!confirmar) { setPrevia(r.dados.resumo as Record<string, unknown>); return; }
    const ids = ((r.dados.publicacoes as { id: string }[]) ?? []).map((p) => p.id);
    try { localStorage.removeItem(RASCUNHO); } catch { /* ok */ }
    setOperacao(novaOperacao());
    toast.success(`Programado: ${cliente?.nome ?? ""} em ${ddmm(data)} às ${hora}.`, {
      duration: 10_000,
      action: {
        label: "Desfazer",
        onClick: () => void postar("/api/conteudo/publicacoes/fila", { acao: "cancelar", ids, operationId: novaOperacao() }).then((d) =>
          d.ok ? (toast.success("Programação desfeita. Nada vai sair."), aoProgramar()) : toast.error(d.dados.error as string)),
      },
    });
    aoProgramar();
  };

  const descartar = () => {
    try { localStorage.removeItem(RASCUNHO); } catch { /* ok */ }
    aoFechar();
  };

  const falta = !clientId ? "Escolha o cliente."
    : !destinosValidos.length ? "Escolha pelo menos um destino ligado no cadastro do cliente."
    : !prontas.length ? "Envie a mídia: uma imagem, um carrossel ou um vídeo."
    : enviando ? "Espere o envio da mídia terminar."
    : slots.some((s) => s.estado === "erro") ? "Troque ou remova o arquivo com erro."
    : !legenda.trim() ? "Escreva a legenda."
    : legenda.length > LIMITE_LEGENDA ? `A legenda passa de ${LIMITE_LEGENDA} caracteres.`
    : tags > LIMITE_HASHTAGS ? `A legenda tem ${tags} hashtags; o limite é ${LIMITE_HASHTAGS}.`
    : !iso ? "Escolha o dia e a hora." : null;

  const bloco = "rounded-xl border border-border bg-background/40 p-3.5 space-y-2.5";
  const tituloBloco = "text-[13px] font-semibold text-foreground";

  return (
    <section className="rounded-xl border border-primary/30 bg-card p-4 space-y-4" aria-label="Novo post">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-foreground">Novo post</h3>
        <span className="text-[11px] text-muted-foreground">Imagem, carrossel ou vídeo (Reels), sem precisar de card.</span>
        <div className="ml-auto flex gap-2">
          {inicial && <button type="button" className={botao} onClick={descartar}><Trash2 size={13} /> Descartar rascunho</button>}
          <button type="button" className={botao} onClick={aoFechar} aria-label="Fechar (o rascunho fica salvo)"><X size={13} /> Fechar</button>
        </div>
      </div>

      {manteveRascunho && (
        <p className="text-xs text-lone-warning">Você já tinha um post começado: ele continua aqui. Para o dia que escolheu no mapa, termine ou limpe este primeiro.</p>
      )}
      {preenchido && !manteveRascunho && clientId === preenchido.clientId && !cliente && (
        <p className="text-xs text-lone-warning">Este cliente não está entre os que podem receber post por aqui. Confira o cadastro dele.</p>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-3">
          {/* 1. Postar em */}
          <div className={bloco}>
            <p className={tituloBloco}>Postar em</p>
            <div className="flex flex-wrap items-center gap-3">
              <SeletorDeCliente valor={clientId} desabilitado={slots.length > 0}
                motivoDesabilitado="Remova a mídia para trocar o cliente (ela foi guardada na pasta deste cliente)."
                onEscolher={(id) => { setClientId(id); setCardId(""); }}
                opcoes={clientes.map((c) => ({ id: c.id, nome: c.nome, detalhe: !c.instagram && !c.facebook ? "sem rede ligada" : undefined }))} />
              {cliente && (
                <div className="flex gap-2" role="group" aria-label="Onde postar">
                  {(Object.keys(NOME) as Destino[]).map((d) => {
                    const ligado = !!cliente[d], marcado = ligado && destinos.includes(d);
                    const Icone = d === "instagram" ? Instagram : Facebook;
                    return (
                      <button key={d} type="button" disabled={!ligado} aria-pressed={marcado}
                        title={ligado ? (marcado ? `Tirar o ${NOME[d]}` : `Postar também no ${NOME[d]}`) : `${NOME[d]} não ligado no cadastro do cliente`}
                        onClick={() => setDestinos((atual) => (marcado ? atual.filter((x) => x !== d) : [...new Set([...atual, d])]))}
                        className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                          marcado
                            ? d === "instagram" ? "border-pink-500/60 bg-gradient-to-tr from-amber-500/15 via-pink-500/15 to-purple-600/15 text-foreground" : "border-[#1877f2]/70 bg-[#1877f2]/15 text-foreground"
                            : "border-border bg-background text-muted-foreground hover:text-foreground"}`}>
                        <Icone size={15} className={marcado ? (d === "instagram" ? "text-pink-400" : "text-[#4d94ff]") : ""} aria-hidden />
                        {NOME[d]}
                        {marcado && <CheckCircle2 size={13} className="text-lone-success" aria-hidden />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {slots.length > 0 && <p className="text-[11px] text-muted-foreground">Para trocar o cliente, remova a mídia.</p>}
            {cliente && !cliente.instagram && !cliente.facebook && (
              <p className="text-xs text-lone-warning">Este cliente não tem Instagram nem Página ligados no cadastro. Ligue em Integrações do cliente para programar.</p>
            )}
          </div>

          {/* 2. Mídia */}
          {cliente && (
            <div className={bloco}>
              <div>
                <p className={tituloBloco}>Mídia</p>
                <p className="text-[11px] text-muted-foreground">
                  Imagem PNG/JPEG/WebP até {LIMITE_IMAGEM_MB} MB (até {LIMITE_ARTES} no carrossel, todas do mesmo tamanho, de 4:5 a 1,91:1) ou um vídeo MP4/MOV
                  até {LIMITE_VIDEO_MB} MB, de {VIDEO_MIN_SEG} s a {VIDEO_MAX_SEG / 60} min — recomendado em pé, 9:16 (1080×1920).
                </p>
              </div>
              {slots.length === 0 ? (
                <button type="button"
                  onClick={() => { trocando.current = null; entrada.current?.click(); }}
                  onDragOver={(e) => { e.preventDefault(); setSoltando(true); }} onDragLeave={() => setSoltando(false)}
                  onDrop={(e) => { e.preventDefault(); setSoltando(false); escolher(e.dataTransfer.files); }}
                  className={`flex w-full flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed py-8 text-xs transition-colors ${soltando ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground"}`}>
                  <Upload size={20} aria-hidden />
                  <span className="font-medium">Enviar imagem ou vídeo</span>
                  <span className="text-[11px]">ou arraste o arquivo para cá</span>
                </button>
              ) : (
                <ul className="flex flex-wrap gap-2"
                  onDragOver={(e) => { if (!video && slots.length < LIMITE_ARTES) { e.preventDefault(); setSoltando(true); } }} onDragLeave={() => setSoltando(false)}
                  onDrop={(e) => { e.preventDefault(); setSoltando(false); escolher(e.dataTransfer.files); }}>
                  {slots.map((s, i) => (
                    <li key={s.chave} className="w-32 rounded-lg border border-border bg-background p-1.5 space-y-1">
                      <div className="h-24 rounded-md bg-muted overflow-hidden flex items-center justify-center">
                        {s.estado === "enviando" && <Loader size={18} className="animate-spin text-muted-foreground" aria-label="Enviando" />}
                        {s.estado === "comprimindo" && (
                          <span className="flex w-full flex-col items-center gap-1.5 px-2" role="progressbar" aria-valuenow={s.pct} aria-valuemin={0} aria-valuemax={100} aria-label="Comprimindo o vídeo">
                            <span className="text-[11px] font-medium tabular-nums text-foreground">{s.pct}%</span>
                            <span className="h-1.5 w-full overflow-hidden rounded-full bg-background"><span className="block h-full rounded-full bg-primary transition-all" style={{ width: `${s.pct}%` }} /></span>
                          </span>
                        )}
                        {s.estado === "erro" && <X size={18} className="text-destructive" aria-label="Erro" />}
                        {s.estado === "ok" && s.tipo === "imagem" && <img src={s.url} alt={s.nome} className="w-full h-full object-cover" />}
                        {s.estado === "ok" && s.tipo === "video" && <video src={s.url} className="w-full h-full object-cover" muted preload="metadata" />}
                      </div>
                      <p className="text-[10px] text-foreground truncate" title={s.nome}>{slots.length > 1 ? `${i + 1}. ` : ""}{s.nome}</p>
                      {s.estado === "ok" && s.tipo === "video" && <p className="text-[10px] text-muted-foreground">{Math.round(s.duracaoSeg)} s</p>}
                      {s.estado === "ok" && s.tipo === "video" && s.aviso && <p className="text-[10px] text-lone-warning">{s.aviso}</p>}
                      {s.estado === "erro" && <p className="text-[10px] text-destructive">{s.erro}</p>}
                      {s.estado === "enviando" && <p className="text-[10px] text-muted-foreground">Enviando…</p>}
                      {s.estado === "comprimindo" && <p className="text-[10px] text-muted-foreground">Comprimindo {s.mbOriginal} MB para 1080p. Não feche esta aba.</p>}
                      <div className="flex flex-wrap gap-1">
                        {s.estado !== "comprimindo" && (
                          <button type="button" className="text-[10px] underline text-primary disabled:opacity-40" disabled={s.estado === "enviando"}
                            onClick={() => { trocando.current = s.chave; entrada.current?.click(); }}>Trocar</button>
                        )}
                        <button type="button" className="text-[10px] underline text-destructive disabled:opacity-40" disabled={s.estado === "enviando"}
                          onClick={() => { compressoes.current.get(s.chave)?.cancelar(); setSlots((atual) => atual.filter((x) => x.chave !== s.chave)); }}>
                          {s.estado === "comprimindo" ? "Cancelar" : "Remover"}
                        </button>
                        {slots.length > 1 && (
                          <>
                            <button type="button" className="text-muted-foreground disabled:opacity-30" disabled={i === 0} onClick={() => mover(s.chave, -1)} aria-label="Mover para a esquerda"><ArrowUp size={11} className="-rotate-90" /></button>
                            <button type="button" className="text-muted-foreground disabled:opacity-30" disabled={i === slots.length - 1} onClick={() => mover(s.chave, 1)} aria-label="Mover para a direita"><ArrowDown size={11} className="-rotate-90" /></button>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                  {!video && slots.length < LIMITE_ARTES && (
                    <li>
                      <button type="button" className={`w-32 h-[9.25rem] rounded-lg border border-dashed text-xs flex flex-col items-center justify-center gap-1 ${soltando ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:border-primary/50"}`}
                        onClick={() => { trocando.current = null; entrada.current?.click(); }}>
                        <Upload size={16} /> Mais imagens
                      </button>
                    </li>
                  )}
                </ul>
              )}
              <input ref={entrada} type="file" accept={ACEITA} multiple className="hidden" onChange={(e) => { escolher(e.target.files); e.target.value = ""; }} />
            </div>
          )}

          {/* 3. Legenda */}
          {cliente && (
            <div className={bloco}>
              <span className={tituloBloco}>Legenda</span>
              <div className="flex flex-wrap items-center gap-2">
                <input className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground" value={tema} maxLength={300}
                  onChange={(e) => setTema(e.target.value)} aria-label="Tema do post (opcional)"
                  placeholder={imagens.length ? "Tema ou oferta (opcional): ajuda a IA" : "Tema do post: a IA escreve por ele"} />
                <button type="button" disabled={gerando || enviando || (!imagens.length && !tema.trim())} onClick={() => void gerar()}
                  title="Lê a imagem enviada e escreve com o briefing, a ficha de legenda e os exemplos aprovados do cliente"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-medium text-primary transition-colors hover:bg-primary/20 disabled:opacity-40">
                  {gerando ? <Loader size={13} className="animate-spin" aria-hidden /> : <Sparkles size={13} aria-hidden />}
                  {gerando ? "Escrevendo…" : "Gerar legenda com IA"}
                </button>
              </div>
              {geracao && "erro" in geracao && <p role="alert" className="text-[11px] text-destructive">{geracao.erro}</p>}
              {geracao && "texto" in geracao && geracao.texto === legenda && geracao.nota && (
                <p className="text-[11px] text-muted-foreground">{geracao.nota} Revise antes de programar.</p>
              )}
              <label className="block">
                <span className="sr-only">Legenda</span>
                <textarea ref={caixaLegenda} className="w-full min-h-32 rounded-lg border border-border bg-background p-2.5 text-[13px] leading-relaxed text-foreground" value={legenda}
                  onChange={(e) => setLegenda(e.target.value)} placeholder="Escreva a legenda como vai sair, com as hashtags." />
              </label>
              <FerramentasDaLegenda clientId={clientId} legenda={legenda} onMudar={setLegenda} caixa={caixaLegenda} />
              <div className="flex flex-wrap items-center gap-3 text-[11px]">
                <span className={legenda.length > LIMITE_LEGENDA ? "text-destructive" : "text-muted-foreground"}>{legenda.length}/{LIMITE_LEGENDA}</span>
                <span className={tags > LIMITE_HASHTAGS ? "text-destructive" : "text-muted-foreground"}>{tags}/{LIMITE_HASHTAGS} hashtags</span>
                <button type="button" disabled={!legenda.trim() || revisando || conferindo} onClick={() => void revisar()}
                  title="Confere com o briefing e as regras do cliente, a arte enviada e o português"
                  className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-medium text-primary transition-colors hover:bg-primary/20 disabled:opacity-40">
                  {revisando ? <Loader size={13} className="animate-spin" aria-hidden /> : <Sparkles size={13} aria-hidden />}
                  {revisando ? "Revisando…" : "Revisar com IA"}
                </button>
              </div>
              {conferencia ? <ConferenciaDaLegenda conferencia={conferencia} />
                : geracao && "texto" in geracao && geracao.texto === legenda && geracao.conferencia && <ConferenciaDaLegenda conferencia={geracao.conferencia} />}
              {revisao && <RevisaoDaLegenda revisao={revisao} atual={legenda} onUsar={usarCorrigida} />}
            </div>
          )}

          {/* 4. Quando (e card, opcional) */}
          {cliente && (
            <div className={bloco}>
              <p className={tituloBloco}>Programar</p>
              <div className="flex flex-wrap items-center gap-3">
                <label className="text-xs text-muted-foreground flex items-center gap-1.5">Dia <input type="date" className={campo} value={data} onChange={(e) => setData(e.target.value)} /></label>
                <label className="text-xs text-muted-foreground flex items-center gap-1.5">Hora <input type="time" className={campo} value={hora} onChange={(e) => setHora(e.target.value)} /></label>
                {cardsDoCliente.length > 0 && (
                  <label className="text-xs text-muted-foreground flex items-center gap-1.5">É de um card? (opcional)
                    <select className={`${campo} max-w-[16rem]`} value={cardId} onChange={(e) => setCardId(e.target.value)}>
                      <option value="">Não, é avulso</option>
                      {cardsDoCliente.map((k) => <option key={k.id} value={k.id}>{k.titulo}</option>)}
                    </select>
                  </label>
                )}
              </div>
              {cardId && <p className="text-[11px] text-muted-foreground">Ligado ao card: quando o post sair, o card vai para No ar. A mídia é a enviada aqui, não a do card.</p>}
            </div>
          )}

          {/* 5. Resumo e programar */}
          {!falta && iso && (
            <p className="text-xs text-foreground">
              Sai <strong>{diaDaSemana(data)}, {ddmm(data)} às {hora}</strong> no {destinosValidos.map((d) => NOME[d]).join(" e ")}
              {video ? ", como vídeo (Reels no Instagram)" : imagens.length > 1 ? `, carrossel de ${imagens.length} imagens` : ", com 1 imagem"}.
              {video && <span className="text-muted-foreground"> O vídeo vai para a Meta 30 minutos antes para ser processado.</span>}
            </p>
          )}

          {erro && <p className="text-xs text-destructive">{erro}</p>}
          {falta && cliente && <p className="text-[11px] text-muted-foreground">Falta: {falta}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${botaoForte} h-9 px-4`} disabled={ocupado || !!falta} onClick={() => void pedir(true)}>
              {ocupado ? <Loader size={14} className="animate-spin" /> : <CalendarClock size={14} />} Programar post
            </button>
          </div>
          <p className="text-[11px] text-muted-foreground">Até a hora marcada dá para reprogramar ou cancelar aqui. Depois de sair, só apagando pelo aplicativo do Instagram ou do Facebook.</p>
        </div>

        {/* Prévia do feed, ao lado: aparece desde o primeiro arquivo e acompanha a legenda. */}
        <aside className="min-w-0 lg:sticky lg:top-4 lg:self-start">
          <PreviaDoPostSocial nome={cliente?.nome ?? ""} redes={destinosValidos} legenda={legenda} data={data} hora={hora}
            midias={prontas.map((m) => ({ tipo: m.tipo, url: m.url, nome: m.nome }))} />
        </aside>
      </div>
    </section>
  );
}

// ─── Revisão com IA da legenda ─────────────────────────────────────────────

type RevisaoIa =
  | { erro: string }
  | {
      aprovado: boolean; resumo: string; nota?: string; legenda_corrigida: string | null;
      problemas: { gravidade: "alta" | "media" | "baixa"; area: string; detalhe: string; sugestao: string | null }[];
    };

const COR_GRAVIDADE = { alta: "text-destructive", media: "text-lone-warning", baixa: "text-muted-foreground" } as const;

/** O que a IA achou: veredito, problemas com sugestão e, quando o conserto é só no texto, a legenda pronta para usar. */
function RevisaoDaLegenda({ revisao, atual, onUsar }: { revisao: RevisaoIa; atual: string; onUsar: (nova: string) => void }) {
  if ("erro" in revisao) return <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-2.5 text-xs text-destructive">Revisão com IA: {revisao.erro}</p>;
  const corrigida = revisao.legenda_corrigida && revisao.legenda_corrigida.trim() !== atual.trim() ? revisao.legenda_corrigida : null;
  return (
    <div className={`space-y-2 rounded-lg border p-3 text-xs ${revisao.aprovado ? "border-lone-success-border bg-lone-success-bg" : "border-lone-warning-border bg-lone-warning-bg"}`}>
      <p className="flex items-center gap-1.5 font-medium text-foreground">
        <Sparkles size={13} className="text-primary" aria-hidden />
        {revisao.aprovado ? "Pode seguir: " : "Vale ajustar: "}{revisao.resumo}
      </p>
      {revisao.problemas.length > 0 && (
        <ul className="space-y-1.5">
          {revisao.problemas.map((p, i) => (
            <li key={i} className="leading-snug">
              <span className={`font-medium ${COR_GRAVIDADE[p.gravidade] ?? ""}`}>{p.gravidade === "alta" ? "Importante" : p.gravidade === "media" ? "Atenção" : "Detalhe"}:</span>{" "}
              <span className="text-foreground">{p.detalhe}</span>
              {p.sugestao && <span className="block text-muted-foreground">Sugestão: {p.sugestao}</span>}
            </li>
          ))}
        </ul>
      )}
      {corrigida && (
        <div className="space-y-1.5 rounded-md border border-border bg-background/60 p-2">
          <p className="text-[11px] font-medium text-muted-foreground">Legenda corrigida pela IA</p>
          <p className="whitespace-pre-line text-foreground">{corrigida}</p>
          <button type="button" className={botao} onClick={() => onUsar(corrigida)}><CheckCircle2 size={13} /> Usar esta legenda</button>
        </div>
      )}
      {revisao.nota && <p className="text-[11px] text-muted-foreground">{revisao.nota}</p>}
      <p className="text-[10px] text-muted-foreground">Sugestão da IA: confira antes de usar. Nada foi mudado sem você clicar.</p>
    </div>
  );
}
