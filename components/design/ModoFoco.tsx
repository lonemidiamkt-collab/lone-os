"use client";

// components/design/ModoFoco.tsx — MODO FOCO DO DESIGNER (Leva 7B, N19).
//
// Um card por vez, em tela cheia: o que pedir (briefing, padrão do cliente, alteração fixada), o
// kit da marca ao lado e a entrega por COLAR — Ctrl+V a arte (print, Figma, Photoshop) e Enter
// entrega, sem salvar em disco e sem abrir modal. → vai para o próximo, ← volta, Esc sai.
//
// A fila é a mesma do quadro (lib/conteudo/quadro.ts): o que o designer ainda deve (fila, fazendo,
// alteração), o que pede ação primeiro e depois o prazo mais perto. A entrega é a operação única de
// sempre (/api/upload-art com tipo "entrega" → /api/ops/entregar-arte); o card sai da fila sozinho.

import { useAvisarAoSair } from "@/lib/hooks/useAvisarAoSair";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, ClipboardPaste, ExternalLink, Loader, Play, RotateCcw, Sparkles, Upload, X } from "lucide-react";
import { toast } from "sonner";
import SignedImage from "@/components/shared/SignedImage";
import { MarkdownView } from "@/components/Markdown";
import KitDaMarca from "@/components/conteudo/KitDaMarca";
import CompararVersoes from "@/components/conteudo/CompararVersoes";
import { CronometroDaEtapa } from "@/components/conteudo/Cronometro";
import { aplicarEntregaNoStore, depoisDaEntrega, dizerQueda } from "@/components/conteudo/entrega";
import { useProducao } from "@/components/conteudo/useProducao";
import { useContentStore } from "@/stores/useContentStore";
import { useClientsStore } from "@/stores/useClientsStore";
import { useNotificationsStore } from "@/stores/useNotificationsStore";
import { chamar } from "@/lib/api/chamar";
import { trilha } from "@/lib/obs/trilha";
import { cn, todaySP } from "@/lib/utils";
import { imagensDoPaste, imagensDoDrop } from "@/lib/upload/imagens-coladas";
import { entregarArte, novoOperationId } from "@/lib/ops/entregar-arte";
import { usePrepararImagens } from "@/lib/hooks/usePrepararImagens";
import { TEXTO_DO_LIMITE, frasesDeRecusa, separarArquivos } from "@/lib/upload/limites-arte";
import { bloqueioDoFoco, versaoAnteriorParaTirar } from "@/lib/conteudo/entrega-anexos";
import { designerDeve, ROTULO_ESTADO_DESIGN } from "@/lib/conteudo/producao";
import { compararItens, montarItens, passaNoFiltro } from "@/lib/conteudo/quadro";
import { cronometroDaEtapa } from "@/lib/conteudo/capacidade";
import { depoisDeEntregar, destinoNaFila, oQueMudouNaFila, posicaoNaFila } from "@/lib/conteudo/fila-do-foco";
import type { CardAttachment, ContentCard } from "@/lib/types";

const SEM_ARTES: File[] = [];

function ddmmaaaa(ymd: string): string {
  return ymd.slice(0, 10).split("-").reverse().join("/");
}

export default function ModoFoco({ pessoa, onClose, onAbrirCard, pedeSair = false, onFicar }: {
  /** De quem é a fila ("Todos" = o time). */
  pessoa: string;
  onClose: () => void;
  onAbrirCard?: (card: ContentCard) => void;
  /** A pessoa clicou num aviso que abre um card (Onda 3, 3.7): o card abriria POR TRÁS do foco. Sai (perguntando) ou fica. */
  pedeSair?: boolean;
  onFicar?: () => void;
}) {
  const cards = useContentStore((s) => s.contentCards);
  const pedidos = useContentStore((s) => s.designRequests);
  const clientes = useClientsStore((s) => s.clients);
  const pushNotification = useNotificationsStore((s) => s.push);
  const { acao } = useProducao();

  const [entregando, setEntregando] = useState(false);
  // Todos os cards, e a fila (o que esta pessoa ainda deve). O card atual sai da fila quando alguém mexe
  // nele — continua na tela até a pessoa sair dele.
  const itens = useMemo(
    () => montarItens(cards, pedidos, clientes.map((c) => ({ id: c.id, assignedDesigner: c.assignedDesigner }))),
    [cards, pedidos, clientes],
  );
  const fila = useMemo(() => itens
    .filter((it) => it.etapa === "com_designer" && designerDeve(it.estado))
    .filter((it) => passaNoFiltro(it, { pessoa, modo: "designer" }))
    .sort(compararItens), [itens, pessoa]);
  const ids = useMemo(() => fila.map((it) => it.card.id), [fila]);

  // O CARD, NÃO A POSIÇÃO (Onda 2, 2.2): a fila recarrega sozinha e a posição passava a ser outro card.
  const [cardId, setCardId] = useState<string | null>(() => ids[0] ?? null);
  const ultimaPosicao = useRef(0);
  const ultimoItem = useRef<(typeof itens)[number] | null>(null);
  const posicao = posicaoNaFila(ids, cardId);
  const vivo = posicao >= 0 ? fila[posicao] : (itens.find((it) => it.card.id === cardId) ?? null);
  const atual = vivo ?? (cardId && ultimoItem.current?.card.id === cardId ? ultimoItem.current : null);
  const foraDaFila = !!atual && posicao < 0 && !entregando; // durante a própria entrega ele sai mesmo
  const [idsVistos, setIdsVistos] = useState<string[]>(ids);
  const avisoDaFila = oQueMudouNaFila(idsVistos, ids);
  useEffect(() => { if (posicao >= 0) ultimaPosicao.current = posicao; if (vivo) ultimoItem.current = vivo; }, [posicao, vivo]);
  // Fila que chega depois de abrir (carga inicial) ou depois de esvaziar: começa pelo primeiro.
  useEffect(() => { if (!cardId && ids.length) { setCardId(ids[0]); setIdsVistos(ids); } }, [cardId, ids]);
  const filaAtual = useRef(ids);
  useEffect(() => { filaAtual.current = ids; }, [ids]);

  // O que foi colado é DO CARD em que foi colado: trocar de card e voltar encontra tudo lá.
  const [coladasPor, setColadasPor] = useState<Record<string, File[]>>({});
  const coladas = (cardId && coladasPor[cardId]) || SEM_ARTES;
  const coladasAtuais = useRef<Record<string, File[]>>({});
  const mudarColadas = useCallback((id: string, f: (atuais: File[]) => File[]) => {
    const { [id]: antes = SEM_ARTES, ...outros } = coladasAtuais.current;
    const depois = f(antes);
    coladasAtuais.current = depois.length ? { ...outros, [id]: depois } : outros;
    setColadasPor(coladasAtuais.current);
  }, []);
  const pendentes = Object.keys(coladasPor);
  const [previas, setPrevias] = useState<string[]>([]);
  const [substituir, setSubstituir] = useState(true);
  const [anexos, setAnexos] = useState<CardAttachment[] | null>(null);
  // A lista que não carrega NÃO vira lista vazia (24/10/2026, 2.13): com ela vazia o foco entregava
  // sem tirar a versão anterior e as duas iam ao cliente. Erro fica na tela, com "tentar de novo".
  const [erroAnexos, setErroAnexos] = useState<string | null>(null);
  const [tentativaAnexos, setTentativaAnexos] = useState(0);
  const [arrastando, setArrastando] = useState(false);
  // A operação vale para AQUELAS artes: com outra arte é outra entrega (a mesma operação devolveria a anterior sem a nova).
  const operacoes = useRef(new Map<string, { id: string; artes: string }>());
  // Artes que já subiram mas cuja entrega falhou: a nova tentativa sobe só o que falta. Por card.
  const subidas = useRef(new Map<string, { arquivos: File[]; anexos: CardAttachment[] }>());
  /** O card que está sendo entregue agora. */
  const emEntrega = useRef<string | null>(null);

  // A lista do card: carrega na troca de card e no "Tentar de novo" (sem apagar o que foi colado).
  useEffect(() => {
    setAnexos(null);
    setErroAnexos(null);
    if (!cardId) return;
    let vivo = true;
    chamar<{ attachments?: CardAttachment[] }>(`/api/cards/${cardId}/attachments`).then((r) => {
      if (!vivo) return;
      if (r.ok) setAnexos(r.data?.attachments ?? []);
      else { trilha("foco:anexos:erro", { card: cardId, status: r.status }); setErroAnexos(r.erro ?? "erro ao carregar"); }
    });
    return () => { vivo = false; };
  }, [cardId, tentativaAnexos]);

  // Miniaturas do que foi colado (URLs locais, liberadas na troca).
  useEffect(() => {
    const urls = coladas.map((f) => URL.createObjectURL(f));
    setPrevias(urls);
    return () => { urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [coladas]);

  // Mesma regra das outras telas: HEIC vira JPEG, e o que fica de fora sai com o motivo (antes o 11º
  // arquivo sumia calado). A conversão demora: a arte entra no card em que foi COLADA, mesmo que a
  // pessoa já esteja em outro — nunca no seguinte, e nunca se perde.
  const { preparar, convertendo } = usePrepararImagens();
  const cardAtual = useRef<string | null>(cardId);
  useEffect(() => { cardAtual.current = cardId; }, [cardId]);
  const receber = useCallback(async (arquivos: File[]) => {
    const doCard = cardAtual.current;
    if (!arquivos.length || !doCard) return;
    // Colar no meio da entrega: não entra nesta (já saiu) nem é adivinhado para o próximo card. A imagem continua copiada.
    if (emEntrega.current === doCard) {
      toast.warning("Esta arte ainda está sendo entregue. Espere terminar e cole de novo — a imagem continua copiada.", { duration: 8000 });
      return;
    }
    const titulo = ultimoItem.current?.card.id === doCard ? ultimoItem.current.card.title : "outro card";
    const { prontos, recusados: naoConvertidos } = await preparar(arquivos);
    const { aceitos, recusados } = separarArquivos(prontos, (coladasAtuais.current[doCard] ?? SEM_ARTES).length);
    const recusa = frasesDeRecusa([...naoConvertidos, ...recusados]);
    if (recusa) toast.error(recusa, { duration: 12_000 });
    if (!aceitos.length) return;
    mudarColadas(doCard, (c) => [...c, ...aceitos]);
    if (cardAtual.current !== doCard) toast.info(`A foto terminou de converter e ficou em "${titulo}", onde você colou.`, { duration: 10_000 });
  }, [preparar, mudarColadas]);

  const irPara = useCallback((id: string | null) => { setCardId(id); setIdsVistos(filaAtual.current); }, []);
  const ir = useCallback((passo: 1 | -1) => {
    irPara(destinoNaFila(filaAtual.current, cardAtual.current, passo, ultimaPosicao.current));
  }, [irPara]);

  // Sair com arte colada e não entregue pergunta (vale para o navegador também).
  const podeSair = useCallback(() => !pendentes.length || window.confirm(
    `Você colou arte em ${pendentes.length === 1 ? "1 card e ainda não entregou" : `${pendentes.length} cards e ainda não entregou`}. Sair descarta o que foi colado.\n\nSair mesmo assim?`), [pendentes.length]);
  const sair = useCallback(() => { if (podeSair()) onClose(); }, [podeSair, onClose]);
  useEffect(() => {
    if (!pedeSair || entregando) return; // entregando: espera terminar, como o Esc
    if (podeSair()) onClose(); else onFicar?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- pergunta uma vez por clique no aviso
  }, [pedeSair, entregando]);
  const temPendente = pendentes.length > 0;
  useAvisarAoSair(temPendente);

  const bloqueio = bloqueioDoFoco({ carregando: anexos === null && !erroAnexos, erro: erroAnexos });

  const entregar = useCallback(async () => {
    if (!atual || !coladas.length || entregando || convertendo) return;
    if (foraDaFila) { toast.error("Este card saiu da sua fila — confira o que mudou antes de entregar. A arte colada continua aqui."); return; }
    // Sem a lista do card não dá pra saber o que substituir — entregar agora deixaria as duas versões.
    if (anexos === null) { toast.error(bloqueioDoFoco({ carregando: !erroAnexos, erro: erroAnexos }) ?? "Espere carregar as artes do card."); return; }
    const card = atual.card;
    const enviadas = coladas;
    setEntregando(true);
    emEntrega.current = card.id;
    try {
      // 1) Sobe as artes como ENTREGA do card (ou reaproveita as que subiram numa tentativa que falhou).
      const antes = subidas.current.get(card.id);
      const faltam = enviadas.filter((f) => !antes?.arquivos.includes(f));
      let novos = antes?.anexos ?? [];
      if (faltam.length) {
        const fd = new FormData();
        fd.append("cardId", card.id);
        fd.append("tipo", "entrega");
        for (const f of faltam) fd.append("file", f);
        const up = await chamar<{ attachments?: CardAttachment[] }>("/api/upload-art", fd);
        const subiram = up.data?.attachments ?? [];
        if (!up.ok || !subiram.length) { toast.error(up.erro ?? "Não consegui subir a arte."); return; }
        novos = [...novos, ...subiram];
        subidas.current.set(card.id, { arquivos: enviadas, anexos: novos });
      }

      // 2) A operação única de entrega (versão, pedido fechado, card na Revisão interna).
      const artes = novos.map((a) => a.id).join(",");
      const anterior = operacoes.current.get(card.id);
      const operationId = anterior?.artes === artes ? anterior.id : novoOperationId();
      operacoes.current.set(card.id, { id: operationId, artes });
      const r = await entregarArte({ cardId: card.id, designRequestId: card.designRequestId ?? null, attachmentIds: novos.map((a) => a.id), operationId });
      if (r.recusa?.refazer) operacoes.current.delete(card.id);
      if (!r.ok || !r.data?.card) { toast.error(r.erro ?? r.data?.error ?? "Não consegui entregar."); return; }
      operacoes.current.delete(card.id);
      subidas.current.delete(card.id);
      const proximo = depoisDeEntregar(filaAtual.current, card.id, ultimaPosicao.current);
      aplicarEntregaNoStore(card, r.data);
      trilha("foco:entregue", { card: card.id, artes: novos.length });

      // 3) A versão anterior sai do card (o arquivo fica guardado para a comparação de versões).
      const idsAnteriores = versaoAnteriorParaTirar(anexos, novos.map((n) => n.id), substituir);
      // A remoção que falha não passa calada: a versão velha ficaria no card ao lado da nova.
      const tiradas: string[] = [];
      let erroAoTirar: string | null = null;
      for (const id of idsAnteriores) {
        const del = await chamar(`/api/cards/${card.id}/attachments/${id}`, undefined, { method: "DELETE" });
        if (del.ok) tiradas.push(id); else erroAoTirar = del.erro;
      }
      if (tiradas.length) {
        useContentStore.setState((s) => ({
          contentCards: s.contentCards.map((c) => c.id === card.id ? { ...c, imageUrl: novos[0].url, cardAttachments: [...(c.cardAttachments ?? []).filter((x) => !tiradas.includes(x.id)), ...novos] } : c),
        }));
      }
      if (erroAoTirar) {
        const ficaram = idsAnteriores.length - tiradas.length;
        toast.warning(`Entregue, mas ${ficaram === 1 ? "1 arte da versão anterior não saiu" : `${ficaram} artes da versão anterior não saíram`} do card (${erroAoTirar}). Abra o card e remova antes de enviar ao cliente.`, { duration: 12_000 });
      }

      pushNotification("content", "Arte entregue pelo Designer", `"${card.title}" (${card.clientName}) — arte pronta para conferir.`, card.clientId, card.id);
      depoisDaEntrega(card);
      dizerQueda(r.data);
      // Sai só o que foi entregue. Se sobrou arte (entrou no último instante), ela fica à vista e a tela não anda.
      mudarColadas(card.id, (c) => c.filter((f) => !enviadas.includes(f)));
      if (coladasAtuais.current[card.id]?.length) {
        toast.warning(`Entregue: "${card.title}". Uma arte colada durante o envio não entrou e continua aqui.`, { duration: 12_000 });
        return;
      }
      toast.success(`Entregue: "${card.title}".${proximo ? " Próximo da fila." : " Fila terminada."}`);
      // Só anda se a pessoa continua no card que entregou (ela pode ter ido para outro durante o envio).
      if (cardAtual.current === card.id) { setCardId(proximo); setIdsVistos(filaAtual.current.filter((x) => x !== card.id)); }
    } finally {
      emEntrega.current = null;
      setEntregando(false);
    }
  }, [atual, coladas, entregando, convertendo, foraDaFila, substituir, anexos, erroAnexos, pushNotification, mudarColadas]);

  // Teclado e colar: → próximo, ← anterior, Esc sai, Enter entrega o que foi colado.
  useEffect(() => {
    const emCampo = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
    const outraJanela = () => document.querySelector("[role='dialog']") !== null;
    const tecla = (e: KeyboardEvent) => {
      if (e.defaultPrevented || outraJanela() || emCampo(e.target)) return;
      if (e.key === "ArrowRight") { e.preventDefault(); ir(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); ir(-1); }
      else if (e.key === "Escape") { e.preventDefault(); if (!entregando) sair(); }
      else if (e.key === "Enter" && coladas.length) { e.preventDefault(); void entregar(); } // entregar() recusa sem a lista do card
    };
    const colar = (e: ClipboardEvent) => {
      if (outraJanela() || emCampo(e.target)) return;
      const imgs = imagensDoPaste(e);
      if (!imgs.length) return;
      e.preventDefault();
      void receber(imgs);
    };
    window.addEventListener("keydown", tecla);
    window.addEventListener("paste", colar);
    return () => { window.removeEventListener("keydown", tecla); window.removeEventListener("paste", colar); };
  }, [ir, sair, entregar, receber, coladas.length, entregando]);

  // Sem rolagem da página por trás.
  useEffect(() => {
    const antes = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = antes; };
  }, []);

  const card = atual?.card;
  const referencias = (anexos ?? []).filter((a) => a.tipo === "referencia");
  const entregaAnterior = (anexos ?? []).filter((a) => a.tipo === "entrega");
  const cronometro = atual ? cronometroDaEtapa(atual, Date.now()) : null;
  const hoje = todaySP();

  // No <body>, por cima do menu lateral e do cabeçalho (z-[100]); o diálogo de versões usa uma camada acima.
  return createPortal(
    <section aria-label="Modo foco" className="fixed inset-0 z-[100] bg-background flex flex-col">
      {/* Barra do topo */}
      <header className="flex flex-wrap items-center gap-3 px-5 py-3 border-b border-border">
        <span className="text-sm font-medium text-foreground">Modo foco</span>
        <span className="text-xs text-muted-foreground tabular-nums">{posicao >= 0 ? `${posicao + 1} de ${fila.length}` : fila.length ? `fora da fila · ${fila.length} na fila` : "fila vazia"}{pessoa !== "Todos" ? ` · fila de ${pessoa}` : ""}</span>
        <span className="hidden md:inline text-[11px] text-muted-foreground ml-2">
          <kbd className="px-1 rounded border border-border">Ctrl</kbd>+<kbd className="px-1 rounded border border-border">V</kbd> cola a arte · <kbd className="px-1 rounded border border-border">Enter</kbd> entrega · <kbd className="px-1 rounded border border-border">←</kbd><kbd className="px-1 rounded border border-border">→</kbd> navega · <kbd className="px-1 rounded border border-border">Esc</kbd> sai
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button type="button" onClick={() => ir(-1)} disabled={posicao === 0 || !fila.length} aria-label="Card anterior"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-30"><ArrowLeft size={16} /></button>
          <button type="button" onClick={() => ir(1)} disabled={!fila.length || posicao === fila.length - 1} aria-label="Próximo card"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-30"><ArrowRight size={16} /></button>
          <button type="button" onClick={sair} disabled={entregando} aria-label="Sair do modo foco"
            className="ml-2 h-8 px-3 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent"><X size={14} /> Sair</button>
        </div>
      </header>

      {(avisoDaFila || pendentes.some((id) => id !== cardId)) && (
        <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2 border-b border-border bg-muted/40 text-xs text-muted-foreground">
          {avisoDaFila && <span>{avisoDaFila}</span>}
          {pendentes.filter((id) => id !== cardId).map((id) => (
            <button key={id} type="button" onClick={() => irPara(id)} className="text-primary hover:underline">
              Arte colada e não entregue em “{itens.find((it) => it.card.id === id)?.card.title ?? "outro card"}” — abrir
            </button>
          ))}
        </div>
      )}

      {!atual || !card ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 text-center px-6">
          <p className="text-lone-h1 text-foreground tracking-tight">Nada na fila</p>
          <p className="text-sm text-muted-foreground">Nenhuma arte a fazer{pessoa !== "Todos" ? ` para ${pessoa}` : ""} agora.</p>
          <button type="button" onClick={sair} className="mt-3 h-9 px-4 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:opacity-90">Voltar ao quadro</button>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
          {/* O card */}
          <div className="flex-1 min-w-0 overflow-y-auto p-6 space-y-5">
            <div className="space-y-1">
              <p className="text-xs text-primary font-medium">{card.clientName} · {card.format || "Post"}</p>
              <h2 className="text-lone-hero text-foreground tracking-tight">{card.title}</h2>
              <p className="text-xs text-muted-foreground">
                {ROTULO_ESTADO_DESIGN[atual.estado]}
                {atual.prazoArte ? ` · prazo da arte ${ddmmaaaa(atual.prazoArte)}${atual.prazoArte < hoje ? " (vencido)" : atual.prazoArte === hoje ? " (hoje)" : ""}` : " · sem prazo"}
                {card.socialMedia ? ` · social ${card.socialMedia}` : ""}
              </p>
              {cronometro && <CronometroDaEtapa cronometro={cronometro} className="max-w-sm pt-1" />}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {atual.estado === "na_fila" && (
                <button type="button" onClick={() => void acao(card, { tipo: "iniciar" })}
                  className="h-8 px-3 rounded-lg text-xs font-medium bg-muted text-foreground hover:bg-accent inline-flex items-center gap-1.5"><Play size={13} aria-hidden="true" /> Pegar esta arte</button>
              )}
              {onAbrirCard && (
                <button type="button" onClick={() => { if (!podeSair()) return; onClose(); onAbrirCard(card); }} title="Sai do modo foco e abre o card completo"
                  className="h-8 px-3 rounded-lg text-xs font-medium border border-border bg-card text-foreground hover:border-primary/40 inline-flex items-center gap-1.5"><ExternalLink size={13} aria-hidden="true" /> Abrir o card</button>
              )}
              <CompararVersoes cardId={card.id} alteracaoPendente={atual.estado === "alteracao" ? card.alteracaoMotivo : null} gatilho={card.designerDeliveredAt ?? card.alteracaoPendenteEm} camada="z-[110]" />
            </div>

            {atual.estado === "alteracao" && card.alteracaoMotivo && (
              <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4">
                <p className="text-xs font-medium text-destructive flex items-center gap-1.5"><RotateCcw size={12} aria-hidden="true" /> O que mudar</p>
                <p className="mt-1 text-sm text-foreground leading-relaxed whitespace-pre-wrap">{card.alteracaoMotivo}</p>
              </div>
            )}

            {foraDaFila && (
              <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-lone-warning-border bg-lone-warning-bg p-4 text-xs text-lone-warning">
                <span className="flex-1 min-w-[220px]">
                  Este card saiu da sua fila enquanto você estava nele ({vivo ? ROTULO_ESTADO_DESIGN[vivo.estado] : "arquivado ou removido"}).
                  {coladas.length > 0 ? " A arte colada continua aqui: baixe antes de sair, se precisar dela." : ""}
                </span>
                {coladas.map((f, i) => previas[i] && (
                  <a key={previas[i]} href={previas[i]} download={f.name || `arte-${i + 1}.png`} className="h-7 px-2.5 rounded-md border border-border bg-card text-foreground inline-flex items-center">Baixar arte {i + 1}</a>
                ))}
                <button type="button" onClick={() => (fila.length ? ir(1) : sair())} className="h-7 px-2.5 rounded-md border border-border bg-card text-foreground">{fila.length ? "Ir para a fila" : "Voltar ao quadro"}</button>
              </div>
            )}

            {/* Entrega por colar */}
            <div
              onDragOver={(e) => { e.preventDefault(); setArrastando(true); }}
              onDragLeave={() => setArrastando(false)}
              onDrop={(e) => { e.preventDefault(); setArrastando(false); void receber(imagensDoDrop(e)); }}
              className={cn("rounded-xl border-2 border-dashed p-5 transition-colors",
                arrastando ? "border-primary bg-primary/5" : coladas.length ? "border-primary/40 bg-card" : "border-border bg-muted/30")}>
              {coladas.length === 0 ? (
                <div className="flex flex-col items-center gap-1.5 text-center py-4">
                  <ClipboardPaste size={22} className="text-muted-foreground" aria-hidden="true" />
                  <p className="text-sm font-medium text-foreground">Cole a arte aqui (Ctrl+V) ou arraste o arquivo</p>
                  <p className="text-xs text-muted-foreground">Carrossel: cole uma por uma, na ordem. {TEXTO_DO_LIMITE}.</p>
                  {convertendo && <p role="status" className="inline-flex items-center gap-1.5 text-xs text-foreground"><Loader size={12} className="animate-spin" aria-hidden="true" /> {convertendo}</p>}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    {previas.map((u, i) => (
                      <div key={u} className="relative w-28 aspect-[4/5] rounded-lg overflow-hidden border border-border bg-muted">
                        {/* eslint-disable-next-line @next/next/no-img-element -- blob local da arte colada */}
                        <img src={u} alt={`Arte ${i + 1}`} className="w-full h-full object-cover" />
                        <span className="absolute top-1 left-1 text-[10px] px-1.5 rounded bg-overlay text-overlay-foreground tabular-nums">{i + 1}</span>
                        <button type="button" onClick={() => { subidas.current.delete(card.id); mudarColadas(card.id, (c) => c.filter((_, j) => j !== i)); }} disabled={entregando} aria-label={`Tirar a arte ${i + 1}`}
                          className="absolute top-1 right-1 w-5 h-5 rounded-full bg-overlay text-overlay-foreground flex items-center justify-center"><X size={11} /></button>
                      </div>
                    ))}
                  </div>
                  {entregaAnterior.length > 0 && (
                    <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                      <input type="checkbox" checked={substituir} onChange={(e) => setSubstituir(e.target.checked)} className="w-4 h-4 accent-primary" />
                      Substituir a versão anterior no card ({entregaAnterior.length} arte{entregaAnterior.length > 1 ? "s" : ""}) — ela continua guardada para a comparação
                    </label>
                  )}
                  {bloqueio && (
                    <div role={erroAnexos ? "alert" : "status"} className={cn("flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs",
                      erroAnexos ? "border-lone-danger-border bg-lone-danger-bg text-destructive" : "border-border bg-muted text-muted-foreground")}>
                      <span className="flex-1 min-w-[200px]">{bloqueio}</span>
                      {erroAnexos && (
                        <button type="button" onClick={() => setTentativaAnexos((n) => n + 1)}
                          className="h-7 px-2.5 rounded-md border border-border bg-card text-foreground hover:border-primary inline-flex items-center gap-1.5">
                          <RotateCcw size={12} aria-hidden="true" /> Tentar de novo
                        </button>
                      )}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => void entregar()} disabled={entregando || foraDaFila || !!bloqueio || !!convertendo}
                      className="h-9 px-4 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-1.5">
                      {entregando ? <Loader size={14} className="animate-spin" aria-hidden="true" /> : <Upload size={14} aria-hidden="true" />}
                      {entregando ? "Entregando…" : convertendo ?? `Entregar ${coladas.length} arte${coladas.length > 1 ? "s" : ""}`}
                    </button>
                    <button type="button" onClick={() => { subidas.current.delete(card.id); mudarColadas(card.id, () => []); }} disabled={entregando} className="h-9 px-3 rounded-lg text-sm text-muted-foreground hover:text-foreground hover:bg-accent">Limpar</button>
                    <span className="text-[11px] text-muted-foreground">Enter entrega · vai para a Revisão interna</span>
                  </div>
                </div>
              )}
            </div>

            {card.briefing && (
              <div className="space-y-1.5">
                <p className="text-lone-eyebrow uppercase text-muted-foreground">Briefing</p>
                <div className="rounded-xl border border-border bg-card px-4 py-3"><MarkdownView source={card.briefing} /></div>
              </div>
            )}
            {atual.pedido?.briefingIa && (
              <details className="rounded-xl border border-primary/20 bg-primary/5 p-4" open>
                <summary className="cursor-pointer text-xs font-medium text-primary flex items-center gap-1.5"><Sparkles size={12} aria-hidden="true" /> Padrão deste cliente — leia antes de começar</summary>
                <div className="mt-2"><MarkdownView source={atual.pedido.briefingIa} /></div>
              </details>
            )}
            {atual.pedido?.briefing && atual.pedido.briefing.trim() !== (card.briefing ?? "").trim() && (
              <div className="space-y-1.5">
                <p className="text-lone-eyebrow uppercase text-muted-foreground">Briefing enviado com o pedido</p>
                <div className="rounded-xl border border-border bg-card px-4 py-3"><MarkdownView source={atual.pedido.briefing} /></div>
              </div>
            )}
            {referencias.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-lone-eyebrow uppercase text-muted-foreground">Referências do social ({referencias.length})</p>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {referencias.map((r, i) => (
                    <a key={r.id} href={r.url} target="_blank" rel="noopener noreferrer" className="block aspect-square rounded-lg overflow-hidden border border-border bg-muted hover:border-primary/40">
                      <SignedImage src={r.url} alt={`Referência ${i + 1}`} className="w-full h-full object-cover" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Kit da marca, ao lado */}
          <aside className="lg:w-[380px] shrink-0 border-t lg:border-t-0 lg:border-l border-border overflow-y-auto p-4">
            <KitDaMarca clientId={card.clientId} cardId={card.id} className="border-0 bg-transparent" />
          </aside>
        </div>
      )}
    </section>,
    document.body,
  );
}
