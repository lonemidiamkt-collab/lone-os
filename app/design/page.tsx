"use client";

// /design — a tela do Designer.
//
// Leva 5b juntou os quadros num só, com as seis etapas do card — e o designer passou a ver o quadro
// do social inteiro ("tá bugado, como se eu fosse o social", Rodrigo, set/2026). Agora o /design abre
// na FILA DE ARTES (components/design/FilaDoDesigner.tsx): cinco colunas com nome de trabalho de
// designer — Na fila, Fazendo, Ajustes pedidos, Entregue, Aprovado / No ar — lidas do mesmo dado do
// quadro (lib/conteudo/fila-designer.ts). O card abre no modo arte (components/design/CardDoDesigner.tsx).
// A gestão e o social trocam para o "Quadro de produção" (as seis etapas, Por cliente, Por designer).

import { chaveDaPessoa, mesmaPessoa } from "@/lib/equipe/pessoa";
import Header from "@/components/Header";
import CarteiraDoDesigner from "@/components/design/CarteiraDoDesigner";
import SignedImage from "@/components/shared/SignedImage";
import CsAgentInbox from "@/components/cs/CsAgentInbox";
import ContentCardModal from "@/components/ContentCardModal";
import QuadroProducao from "@/components/conteudo/QuadroProducao";
import FilaDoDesigner from "@/components/design/FilaDoDesigner";
import ModoFoco from "@/components/design/ModoFoco";
import { CargaDosDesigners } from "@/components/conteudo/Cronometro";
import { cargaPorDesigner } from "@/lib/conteudo/capacidade";
import KanbanErrorBoundary from "@/components/KanbanErrorBoundary";
import MonthObservancesAlert from "@/components/MonthObservancesAlert";
import { quadrosDisponiveis, contagemPorQuadro, demandasVivas, guardaEscolhaDeFila, quadroInicial, SEM_DONO } from "@/lib/design/dono";
import { useClientsStore } from "@/stores/useClientsStore";
import { useContentStore } from "@/stores/useContentStore";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { useCardAberto } from "@/lib/hooks/useCardAberto";
import ErroCargaCards from "@/components/conteudo/ErroCargaCards";
import { chamar } from "@/lib/api/chamar";
import { useNotificationsStore } from "@/stores/useNotificationsStore";
import { cn, spDateStr, todaySP } from "@/lib/utils";
import { Clock, CheckCircle, Loader, X, AlertTriangle, ImageIcon, Plus, RotateCcw, Palette, Focus, Search, Inbox } from "lucide-react";
import { useState, useMemo, useRef, useEffect } from "react";
import { useRole } from "@/lib/context/RoleContext";
import { useNav } from "@/lib/context/NavContext";
import type { ContentCard } from "@/lib/types";
import { infoDoStatus, statusNaEtapa } from "@/lib/conteudo/etapas";
import { arteEmAvaliacao } from "@/lib/conteudo/avaliacao";
import { primeiraEntrega, situacaoDoPrazo, type SituacaoDoPrazo } from "@/lib/conteudo/arte-pronta";
import { designerDeve } from "@/lib/conteudo/producao";
import { lerVista, montarItens, passaNoFiltro, compararItens, type Vista } from "@/lib/conteudo/quadro";
import { LIMITE_FAZENDO, resumirFila } from "@/lib/conteudo/fila-designer";
import { diasEntre, somarDias } from "@/lib/conteudo/no-ar";
import NovaTarefaModal from "@/components/design/NovaTarefaModal";

// Abas: "producao" é a fila/quadro; "kanbans" e "requests" são os nomes antigos (links, ⌘K,
// favoritos) e caem nela. "clientes" saiu na Leva 5a (a lista de clientes é uma só).
type TabView = "producao" | "performance" | "history";
/** Fila de artes (do designer) ou o quadro de produção inteiro (seis etapas). */
type Modo = "fila" | "quadro";

function ddmm(ymd: string): string {
  return ymd.slice(0, 10).split("-").reverse().slice(0, 2).join("/");
}

/** Selo do prazo: sem prazo é neutro (Onda 4, 4.10). */
const SELO_PRAZO: Record<SituacaoDoPrazo, { rotulo: string; ponto: string; selo: string }> = {
  no_prazo: { rotulo: "No prazo", ponto: "bg-lone-success", selo: "bg-lone-success-bg text-lone-success border-lone-success-border" },
  atrasada: { rotulo: "Atrasado", ponto: "bg-destructive", selo: "bg-destructive/10 text-destructive border-destructive/20" },
  sem_prazo: { rotulo: "Sem prazo", ponto: "bg-muted-foreground", selo: "bg-muted text-muted-foreground border-border" },
};

export default function DesignPage() {
  const clients = useClientsStore((s) => s.clients);
  // Rodrigo (11/09/2026): "todas as demandas sumiram". O dono da arte é resolvido pela lista de
  // clientes; enquanto ela não chega, a fila não pode afirmar que está vazia.
  const clientesCarregados = useClientsStore((s) => s.initialized);
  const clientesErro = useClientsStore((s) => s.erro);
  const initClients = useClientsStore((s) => s.init);
  const subClients = useClientsStore((s) => s.subscribeRealtime);

  const contentCards = useContentStore((s) => s.contentCards);
  const designRequests = useContentStore((s) => s.designRequests);
  const conteudoCarregado = useContentStore((s) => s.initialized);
  const conteudoErro = useContentStore((s) => s.loadError);
  const addDesignRequest = useContentStore((s) => s.addDesignRequest);
  const initContent = useContentStore((s) => s.init);
  const subContent = useContentStore((s) => s.subscribeRealtime);
  const refreshContent = useContentStore((s) => s.refresh);

  const pushNotification = useNotificationsStore((s) => s.push);

  const { role, currentUser, hydrated } = useRole();
  const ehDesigner = role === "designer";

  useEffect(() => {
    initClients();
    initContent();
    const u1 = subClients();
    const u2 = subContent();
    return () => { u1(); u2(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Polling leve — realtime OFF no servidor (RAM). Sem isso, o designer fica congelado no snapshot do
  // load: uma alteração pedida DEPOIS pelo social nunca aparecia.
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") refreshContent(); };
    const interval = setInterval(tick, 45000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => { clearInterval(interval); document.removeEventListener("visibilitychange", tick); window.removeEventListener("focus", tick); };
  }, [refreshContent]);

  // ── DE QUEM É A FILA (10/09/2026). Cada designer abre na PRÓPRIA; trocar serve pra ajudar o outro —
  // esconder a fila do colega quebraria justamente esse pedido.
  const [quadro, setQuadroRaw] = useState<string | null>(null); // null = ainda não decidiu
  const setQuadro = (valor: string) => {
    setQuadroRaw(valor);
    // PATCH: a rota não tem POST — com o padrão do `chamar` a escolha nunca foi gravada (30/11/2026).
    if (guardaEscolhaDeFila(ehDesigner)) void chamar("/api/preferences", { key: "design_workspace", value: valor }, { method: "PATCH" });
  };
  const [tab, setTab] = useState<TabView>("producao");
  // O designer vê só a fila; a gestão e o social escolhem (modoEscolhido) — ver `modo` abaixo.
  const [modoEscolhido, setModoEscolhido] = useState<Modo>("fila");
  const modo: Modo = ehDesigner ? "fila" : modoEscolhido;
  const [vista, setVista] = useState<Vista>("meus");
  const [clienteFiltro, setClienteFiltro] = useState("");
  const [busca, setBusca] = useState("");
  const { pendingTab, setPendingTab, setCurrentTab, secondaryOpen } = useNav();

  // Aba pedida pelo painel lateral ou pela busca ⌘K (só consome o pedido que é desta tela).
  useEffect(() => {
    if (!pendingTab) return;
    if (pendingTab === "clientes") {
      setPendingTab("");
      window.location.assign("/clients?resp=mine");
      return;
    }
    if (pendingTab === "performance" || pendingTab === "history") {
      setTab(pendingTab);
      setPendingTab("");
      return;
    }
    // producao/kanbans → fila; requests (Quadro de Tarefas) → quadro Por designer (gestão).
    const v = pendingTab === "producao" ? null : lerVista(pendingTab);
    if (pendingTab === "producao" || v) {
      setTab("producao");
      if (v === "designer" || v === "cliente") { setModoEscolhido("quadro"); setVista(v); }
      else setModoEscolhido("fila");
      setPendingTab("");
    }
  }, [pendingTab, setPendingTab]);

  useEffect(() => {
    setCurrentTab(tab);
  }, [tab, setCurrentTab]);

  const { card: detailCard, setCard: setDetailCard, abrirPeloLink, fechar: fecharCard } = useCardAberto();
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  // Modo foco (Leva 7B, N19): um card por vez, em tela cheia, com a entrega por colar.
  const [focoAberto, setFocoAberto] = useState(false);

  // ?card=<id> (Meu Trabalho, avisos) abre o card; ?vista= escolhe fila ou quadro; ?foco=1 abre o
  // modo foco (atalho do Meu Trabalho).
  // O ?card= vem do roteador: quem já está em /design e clica no aviso não remonta a página.
  const cardDoLink = useSearchParams().get("card");
  const cardBuscadoRef = useRef<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const bruto = q.get("vista");
    const v = lerVista(bruto);
    if (bruto === "quadro") { setTab("producao"); setModoEscolhido("quadro"); }
    else if (v === "designer" || v === "cliente") { setTab("producao"); setModoEscolhido("quadro"); setVista(v); }
    else if (v || bruto === "fila") { setTab("producao"); setModoEscolhido("fila"); }
    if (q.get("foco") === "1") setFocoAberto(true);
    if (!q.get("card") && (bruto || q.get("foco"))) window.history.replaceState(null, "", window.location.pathname);
  }, []);
  useEffect(() => {
    if (!cardDoLink) { cardBuscadoRef.current = null; return; }
    if (!conteudoCarregado || focoAberto || cardBuscadoRef.current === cardDoLink) return;
    const id = cardBuscadoRef.current = cardDoLink;
    const card = contentCards.find((c) => c.id === id);
    window.history.replaceState(null, "", window.location.pathname);
    if (card) { abrirPeloLink(card); return; }
    // Fora do quadro (arquivado): busca o card e diz, como o /social. Antes o clique no aviso não fazia nada.
    void chamar<{ card: ContentCard; archived: boolean }>(`/api/data/content/card?id=${encodeURIComponent(id)}`).then((r) => {
      if (!r.ok || !r.data) { toast.error(r.status === 404 ? "Essa arte não existe mais — o card foi excluído." : `Não consegui abrir a arte: ${r.erro}`); return; }
      abrirPeloLink(r.data.card);
      if (r.data.archived) toast.info("Esse card está arquivado. Ele abre aqui, mas não aparece na fila.");
    });
  }, [cardDoLink, contentCards, conteudoCarregado, focoAberto, abrirPeloLink]);

  // ── Filas que existem hoje, tiradas do dado (ver lib/design/dono.ts).
  // Só pedidos de card vivo: arquivar não fecha o pedido, e o seletor somava fantasmas (30/11/2026).
  const pedidosVivos = useMemo(
    () => demandasVivas(designRequests, new Set(contentCards.filter((c) => !c.archivedAt).map((c) => c.id))),
    [designRequests, contentCards],
  );
  const quadros = useMemo(() => quadrosDisponiveis(pedidosVivos, clients), [pedidosVivos, clients]);
  const contagens = useMemo(() => contagemPorQuadro(pedidosVivos, clients), [pedidosVivos, clients]);

  // O designer abre sempre na própria fila; gestão e social, na última escolha (ou no time inteiro).
  useEffect(() => {
    if (quadro !== null || !hydrated) return;
    let vivo = true;
    if (ehDesigner) { setQuadroRaw(quadroInicial({ ehDesigner, eu: currentUser, salvo: null })); return; }
    chamar<{ design_workspace?: unknown }>("/api/preferences?keys=design_workspace").then((r) => {
      if (!vivo) return;
      setQuadroRaw(quadroInicial({ ehDesigner, eu: currentUser, salvo: r.data?.design_workspace }));
    });
    return () => { vivo = false; };
  }, [quadro, ehDesigner, currentUser, hydrated]);

  const quadroPedido = quadro ?? (ehDesigner ? currentUser : "Todos");
  // A preferência salva (ou o nome do login) pode ter outra grafia: vale o nome do quadro que existe.
  const quadroAtivo = quadros.find((q) => mesmaPessoa(q, quadroPedido)) ?? quadroPedido;
  // O valor ativo TEM que existir entre as opções: senão a pessoa lê um nome e está vendo outra fila.
  // O designer sempre tem a própria fila, mesmo sem nada nela ainda.
  const opcoesQuadro = useMemo(() => {
    const tem = (lista: string[], n: string) => lista.some((q) => q === n || mesmaPessoa(q, n));
    const base = quadroAtivo !== "Todos" && !tem(quadros, quadroAtivo) ? [quadroAtivo, ...quadros] : quadros;
    const comigo = ehDesigner && !tem(base, currentUser) ? [currentUser, ...base] : base;
    // A própria fila primeiro; "sem designer" por último.
    return [...comigo].sort((a, b) => Number(mesmaPessoa(b, currentUser)) - Number(mesmaPessoa(a, currentUser)) || Number(a === SEM_DONO) - Number(b === SEM_DONO));
  }, [quadros, quadroAtivo, ehDesigner, currentUser]);
  const quadroDeOutro = ehDesigner && !mesmaPessoa(quadroAtivo, currentUser);

  // Clientes da carteira da fila ativa (para o alerta de datas e a Nova Tarefa).
  const myClientIds = useMemo(() => {
    if (quadroAtivo === "Todos") return null;
    return new Set(
      clients.filter((c) => {
        const dono = (c.assignedDesigner ?? "").trim();
        return quadroAtivo === SEM_DONO ? !dono : mesmaPessoa(dono, quadroAtivo);
      }).map((c) => c.id),
    );
  }, [clients, quadroAtivo]);

  // Todos os cards com a etapa de design resolvida (a mesma conta do quadro), e os da fila ativa.
  const todosItens = useMemo(
    () => montarItens(contentCards, designRequests, clients.map((c) => ({ id: c.id, assignedDesigner: c.assignedDesigner }))),
    [contentCards, designRequests, clients],
  );
  const itens = useMemo(() => todosItens.filter((it) => passaNoFiltro(it, { pessoa: quadroAtivo, modo: "designer" })), [todosItens, quadroAtivo]);
  const itensDaFila = useMemo(
    () => itens.filter((it) => passaNoFiltro(it, { pessoa: "Todos", modo: "designer", clientId: clienteFiltro || null, busca })),
    [itens, clienteFiltro, busca],
  );
  const myContentCards = useMemo(() => itens.map((it) => it.card), [itens]);
  // 1ª entrega × prazo da ARTE: ajuste pedido depois não vira atraso do designer.
  const prazoDe = useMemo(() => new Map(itens.map((it) => [it.card.id, situacaoDoPrazo(it.prazoArte, primeiraEntrega(it.card))])), [itens]);
  const comPrazo = (s: SituacaoDoPrazo) => [...prazoDe.values()].filter((v) => v === s).length;
  const socialPeople = useMemo(() => [...new Map(myContentCards.filter((c) => c.socialMedia?.trim()).map((c) => [chaveDaPessoa(c.socialMedia), c.socialMedia.trim()])).values()].sort(), [myContentCards]);
  const cardsBySocial = useMemo(() => {
    const map: Record<string, ContentCard[]> = {};
    for (const p of socialPeople) map[p] = myContentCards.filter((c) => mesmaPessoa(c.socialMedia, p));
    return map;
  }, [myContentCards, socialPeople]);
  // O filtro lista quem tem arte na fila e a carteira inteira: cliente recém-passado aparece antes da 1ª arte (25/11/2026).
  const clientesDaFila = useMemo(() => {
    const ids = new Set(itens.filter((it) => it.estado !== "sem_pedido").map((it) => it.card.clientId));
    return clients.filter((c) => ids.has(c.id) || !!myClientIds?.has(c.id)).sort((a, b) => (a.nomeFantasia || a.name).localeCompare(b.nomeFantasia || b.name, "pt-BR"));
  }, [itens, clients, myClientIds]);
  const designersNaVista = quadroAtivo === "Todos"
    ? Math.max(1, new Set(itens.filter((it) => designerDeve(it.estado)).map((it) => it.designer ?? SEM_DONO)).size)
    : 1;

  // ── Números do topo (a mesma leitura da fila) ──
  const hoje = todaySP();
  const resumo = useMemo(() => resumirFila(itens, hoje), [itens, hoje]);
  const devendo = itens.filter((it) => it.etapa === "com_designer" && designerDeve(it.estado));
  // O que o modo foco percorre (a mesma fila de components/design/ModoFoco.tsx).
  const needsArt = devendo.length;
  // Entregues nos últimos 30 dias, pela data da entrega no card.
  const desde30 = somarDias(hoje, -30);
  const totalDone = itens.filter((it) => it.card.designerDeliveredAt && spDateStr(it.card.designerDeliveredAt) >= desde30).length;
  const proximos = [...devendo].filter((it) => it.prazoArte).sort(compararItens).slice(0, 6);

  // Carga diária do time (Leva 7B, N18): todos os designers, não só a fila ativa — quem distribui
  // precisa ver quem está livre, e o designer vê a linha dele marcada.
  const cargas = useMemo(() => {
    const nomes = [...new Set(clients.map((c) => (c.assignedDesigner ?? "").trim()).filter(Boolean))];
    return cargaPorDesigner(todosItens, hoje, { designers: nomes });
  }, [todosItens, clients, hoje]);

  const rotuloFila = (nome: string) => (mesmaPessoa(nome, currentUser) ? "Minha fila" : nome === SEM_DONO ? "Sem designer" : nome.split(" ")[0]);
  const opcoesPessoa = [...opcoesQuadro, "Todos"];
  const carregandoCarteira = !clientesCarregados && quadroAtivo !== "Todos";
  // Número de fonte que não carregou é "—", nunca 0 (3.5).
  const pronto = conteudoCarregado && !carregandoCarteira;
  const num = (n: number) => (pronto ? n : null);
  const naoCarregou = conteudoErro && !conteudoCarregado;

  return (
    <div className="flex flex-col flex-1 overflow-auto">
      <Header title="Designer" subtitle={ehDesigner ? "Sua fila de artes" : "Fila de artes do time"} />

      <div className="p-6 space-y-5 animate-fade-in">
        <MonthObservancesAlert
          proximosDias={21}
          cidades={clients.filter((c) => !myClientIds || myClientIds.has(c.id)).map((c) => c.enderecoCidade ?? "").filter(Boolean)}
        />

        {/* Abas: com o painel lateral aberto (computador) elas moram lá; no celular, aparecem aqui. */}
        <div className={`flex items-center gap-3 flex-wrap ${secondaryOpen ? "lg:hidden" : ""}`}>
          <div role="tablist" aria-label="Abas do Designer" className="flex items-center gap-1 bg-muted rounded-lg p-0.5">
            {([["producao", "Fila de artes"], ["performance", "Performance"], ["history", "Histórico"]] as const).map(([id, rotulo]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                className={`text-xs px-3 py-1.5 rounded-md transition-colors ${tab === id ? "bg-card text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                {rotulo}
              </button>
            ))}
          </div>
        </div>

        {/* ── Barra: de quem é a fila, fila ou quadro, cliente, busca, modo foco ── */}
        <div className="flex flex-wrap items-center gap-2">
          {!ehDesigner && (
            <div role="tablist" aria-label="Fila ou quadro" className="inline-flex items-center gap-1 rounded-lg bg-muted p-1">
              {([["fila", "Fila de artes"], ["quadro", "Quadro de produção"]] as const).map(([id, rotulo]) => (
                <button key={id} role="tab" aria-selected={modo === id} onClick={() => setModoEscolhido(id)}
                  className={cn("h-8 px-3 rounded-md text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    modo === id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                  {rotulo}
                </button>
              ))}
            </div>
          )}

          {opcoesPessoa.length <= 5 ? (
            <div role="radiogroup" aria-label="Fila de quem" className="inline-flex items-center gap-1 rounded-lg border border-border bg-card p-1">
              {opcoesPessoa.map((nome) => {
                const ativo = quadroAtivo === nome;
                const n = nome === "Todos" ? null : contagens[nome];
                return (
                  <button key={nome} role="radio" aria-checked={ativo} onClick={() => setQuadro(nome)}
                    className={cn("h-7 px-2.5 rounded-md text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring inline-flex items-center gap-1.5",
                      ativo ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground")}>
                    {nome === "Todos" ? "Todos os designers" : rotuloFila(nome)}
                    {n ? <span className="tabular-nums text-[10px] opacity-80">{n}</span> : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <select value={quadroAtivo} onChange={(e) => setQuadro(e.target.value)} aria-label="Fila de quem"
              className="h-9 rounded-lg border border-border bg-card px-3 text-sm text-foreground outline-none focus:border-primary/40">
              <option value="Todos">Todos os designers</option>
              {opcoesQuadro.map((nome) => <option key={nome} value={nome}>{rotuloFila(nome)}{contagens[nome] ? ` — ${contagens[nome]}` : ""}</option>)}
            </select>
          )}

          {modo === "fila" && (
            <>
              <select value={clienteFiltro} onChange={(e) => setClienteFiltro(e.target.value)} aria-label="Filtrar por cliente"
                className="h-9 max-w-[220px] rounded-lg border border-border bg-card px-3 text-sm text-foreground outline-none focus:border-primary/40">
                <option value="">Todos os clientes</option>
                {clientesDaFila.map((c) => <option key={c.id} value={c.id}>{c.nomeFantasia || c.name}</option>)}
              </select>
              <div className="relative">
                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" aria-hidden="true" />
                <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar arte…" aria-label="Buscar arte"
                  className="h-9 w-44 sm:w-52 rounded-lg border border-border bg-card pl-8 pr-7 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-primary/40" />
                {busca && (
                  <button onClick={() => setBusca("")} aria-label="Limpar busca" className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                    <X size={13} />
                  </button>
                )}
              </div>
            </>
          )}

          <div className="flex items-center gap-2 ml-auto">
            <button
              onClick={() => setFocoAberto(true)}
              disabled={needsArt === 0}
              title={needsArt ? "Um card por vez, em tela cheia: cole a arte (Ctrl+V) e Enter entrega; → próximo, Esc sai" : "Nada na fila"}
              className="flex items-center gap-1.5 px-3 h-9 rounded-lg border border-border bg-card text-foreground text-xs font-medium hover:border-primary/40 transition-colors disabled:opacity-40"
            >
              <Focus size={13} /> Modo foco{needsArt ? ` (${needsArt})` : ""}
            </button>
            <button
              onClick={() => setNewTaskOpen(true)}
              className="flex items-center gap-1.5 px-3 h-9 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 transition-opacity"
            >
              <Plus size={13} /> Nova tarefa
            </button>
          </div>
        </div>

        {quadroDeOutro && (
          <p className="text-[11px] text-lone-warning bg-lone-warning-bg border border-lone-warning-border px-2.5 py-1.5 rounded-md w-fit">
            {quadroAtivo === "Todos" ? "Você está vendo a fila de todos os designers" : `Você está na fila de ${quadroAtivo}`} — o que mexer aqui é de quem é a arte.
          </p>
        )}

        {/* Números — a mesma leitura da fila */}
        {tab === "producao" && (
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <Numero icone={<AlertTriangle size={18} />} valor={num(resumo.paraHoje)} rotulo="Para hoje (prazo hoje ou vencido)" alerta={resumo.paraHoje > 0}
              extra={resumo.vencidas > 0 ? `${resumo.vencidas} já venceu${resumo.vencidas > 1 ? "ram" : ""}` : undefined} />
            <Numero icone={<RotateCcw size={18} />} valor={num(resumo.ajustes)} rotulo="Ajustes pedidos" alerta={resumo.ajustes > 0} />
            <Numero icone={<Inbox size={18} />} valor={num(resumo.naFila)} rotulo="Na fila" destaque={resumo.naFila > 0}
              extra={resumo.devolvidos > 0 ? `+${resumo.devolvidos} devolvido${resumo.devolvidos > 1 ? "s" : ""} ao social` : undefined} />
            <Numero icone={<Palette size={18} />} valor={num(resumo.fazendo)} rotulo="Fazendo agora"
              extra={quadroAtivo !== "Todos" ? `limite de ${LIMITE_FAZENDO} por vez` : undefined} />
            <Numero icone={<CheckCircle size={18} />} valor={num(totalDone)} rotulo="Entregues (30 dias)" />
          </div>
        )}

        {/* ═══ FILA / QUADRO ═══ */}
        {tab === "producao" && carregandoCarteira && (
          <div className="card text-center py-14 animate-fade-in">
            {!clientesErro ? (
              <>
                <Loader size={18} className="mx-auto text-primary animate-spin mb-3" />
                <p className="text-sm text-muted-foreground">Carregando sua carteira para montar a fila…</p>
              </>
            ) : (
              <>
                <p className="text-sm text-lone-danger">Não consegui carregar a lista de clientes — sem ela não dá pra saber quais artes são suas.</p>
                <button onClick={() => useClientsStore.getState().init()} className="btn-ghost text-xs mt-3">Tentar de novo</button>
              </>
            )}
          </div>
        )}
        {tab === "producao" && !carregandoCarteira && (
          <div className="space-y-5">
            {/* O designer vê sempre a PRÓPRIA carteira, mesmo olhando a fila de um colega. */}
            {clientesCarregados && conteudoCarregado && (ehDesigner || (quadroAtivo !== "Todos" && quadroAtivo !== SEM_DONO)) && (
              <CarteiraDoDesigner pessoa={ehDesigner ? currentUser : quadroAtivo} minha={ehDesigner} papel={role} clientes={clients} itens={todosItens} />
            )}
            <CsAgentInbox cards={myContentCards} onOpen={setDetailCard} titulo="CS Agente — pra produzir" />

            {modo === "fila" && (
              naoCarregou ? <ErroCargaCards /> : !conteudoCarregado ? (
                <div className="flex items-center gap-2 py-10 justify-center text-sm text-muted-foreground">
                  <Loader size={16} className="animate-spin" aria-hidden="true" /> Carregando a fila…
                </div>
              ) : (
                <KanbanErrorBoundary context="Fila de artes (Designer)">
                  <FilaDoDesigner itens={itensDaFila} hoje={hoje} designersNaVista={designersNaVista}
                    mostrarDesigner={quadroAtivo === "Todos"} clientes={clients} onAbrir={setDetailCard} />
                </KanbanErrorBoundary>
              )
            )}

            {modo === "quadro" && (
              <>
                {/* Próximos prazos de arte — o que o designer ainda deve, do prazo mais perto. */}
                {proximos.length > 0 && (
                  <div className="bg-card border border-border rounded-xl p-4">
                    <p className="text-lone-eyebrow uppercase text-muted-foreground mb-3 flex items-center gap-1.5">
                      <Clock size={11} aria-hidden="true" /> Próximos prazos de arte
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {proximos.map((it) => {
                        const d = diasEntre(hoje, it.prazoArte!);
                        return (
                          <button key={it.card.id} onClick={() => setDetailCard(it.card)}
                            className={`text-left flex items-center gap-2.5 p-2.5 rounded-lg border transition-colors hover:border-primary/30 ${
                              d < 0 ? "bg-destructive/5 border-destructive/20" : d === 0 ? "bg-primary/5 border-primary/15" : "bg-muted/50 border-border"
                            }`}>
                            <span className={`w-2 h-2 rounded-full shrink-0 ${d < 0 ? "bg-destructive" : d === 0 ? "bg-lone-warning" : "bg-muted-foreground"}`} aria-hidden="true" />
                            <span className="flex-1 min-w-0">
                              <span className="block text-xs text-foreground font-medium truncate">{it.card.title}</span>
                              <span className="block text-[10px] text-muted-foreground truncate">{it.card.clientName}{it.card.socialMedia ? ` · ${it.card.socialMedia}` : ""}</span>
                            </span>
                            <span className={`text-[11px] font-medium shrink-0 ${d < 0 ? "text-destructive" : d === 0 ? "text-primary" : "text-muted-foreground"}`}>
                              {d < 0 ? `venceu ${ddmm(it.prazoArte!)}` : d === 0 ? "hoje" : ddmm(it.prazoArte!)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <KanbanErrorBoundary context="Quadro de produção (Designer)">
                  <QuadroProducao
                    pessoa={quadroAtivo}
                    modo="designer"
                    vista={vista}
                    onVista={setVista}
                    onAbrirCard={setDetailCard}
                    clientes={clients}
                  />
                </KanbanErrorBoundary>
              </>
            )}

            {pronto && <CargaDosDesigners cargas={cargas} hoje={hoje} destaque={ehDesigner ? currentUser : null} />}
          </div>
        )}
      </div>

      {tab !== "producao" && !pronto && (
        <div className="px-6 pb-6">
          {naoCarregou ? <ErroCargaCards /> : clientesErro && !clientesCarregados ? (
            <div role="alert" className="card text-center py-14">
              <p className="text-sm text-lone-danger">Não consegui carregar a lista de clientes — sem ela não dá pra saber quais artes são suas.</p>
              <button onClick={() => useClientsStore.getState().init()} className="btn-ghost text-xs mt-3">Tentar de novo</button>
            </div>
          ) : (
            <p role="status" className="flex items-center gap-2 py-10 justify-center text-sm text-muted-foreground">
              <Loader size={16} className="animate-spin" aria-hidden="true" /> Carregando as artes…
            </p>
          )}
        </div>
      )}

      {/* ═══ PERFORMANCE TAB ═══ */}
      {tab === "performance" && pronto && (
        <div className="px-6 pb-6 space-y-6 animate-fade-in">
          {/* Summary cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="card">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider mb-1">Total Entregues</p>
              <p className="text-2xl font-semibold text-foreground">{myContentCards.filter((c) => c.designerDeliveredAt).length}</p>
              <p className="text-xs text-muted-foreground">artes finalizadas</p>
            </div>
            <div className="card">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider mb-1">No Prazo</p>
              <p className="text-2xl font-semibold text-primary">
                {comPrazo("no_prazo")}
              </p>
              <p className="text-xs text-muted-foreground">1ª entrega até o prazo da arte</p>
            </div>
            <div className="card">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider mb-1">Atrasadas</p>
              <p className="text-2xl font-semibold text-destructive">
                {comPrazo("atrasada")}
              </p>
              <p className="text-xs text-muted-foreground">1ª entrega depois do prazo{comPrazo("sem_prazo") > 0 ? ` · ${comPrazo("sem_prazo")} sem prazo` : ""}</p>
            </div>
            <div className="card">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider mb-1">Pendentes</p>
              <p className="text-2xl font-semibold text-lone-warning">{needsArt}</p>
              <p className="text-xs text-muted-foreground">arte a fazer</p>
            </div>
          </div>

          {/* Delivery rate by social media person */}
          <div className="card">
            <h3 className="font-semibold text-foreground text-sm mb-4">Entregas por Social Media</h3>
            <div className="space-y-3">
              {socialPeople.map((person) => {
                const personCards = cardsBySocial[person] ?? [];
                const delivered = personCards.filter((c) => c.designerDeliveredAt).length;
                const total = personCards.filter((c) => !statusNaEtapa(c.status, "pauta")).length;
                const pct = total > 0 ? Math.round((delivered / total) * 100) : 0;
                return (
                  <div key={person}>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs text-foreground">{person}</span>
                      <span className="text-xs text-muted-foreground">{delivered}/{total} ({pct}%)</span>
                    </div>
                    <div className="h-2 bg-muted rounded-full overflow-hidden">
                      <div
                        className="h-full bg-primary rounded-full transition-all duration-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Recent deliveries */}
          <div className="card">
            <h3 className="font-semibold text-foreground text-sm mb-4">Entregas Recentes</h3>
            {myContentCards.filter((c) => c.designerDeliveredAt).length === 0 ? (
              <p className="text-xs text-muted-foreground">Nenhuma entrega registrada ainda.</p>
            ) : (
              <div className="space-y-2">
                {myContentCards
                  .filter((c) => c.designerDeliveredAt)
                  .sort((a, b) => (b.designerDeliveredAt ?? "").localeCompare(a.designerDeliveredAt ?? ""))
                  .slice(0, 10)
                  .map((c) => {
                    const prazo = SELO_PRAZO[prazoDe.get(c.id) ?? "sem_prazo"];
                    return (
                      <div key={c.id} className="flex items-center gap-3 py-2 border-b border-border/50 last:border-0">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${prazo.ponto}`} />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs text-foreground truncate">{c.title}</p>
                          <p className="text-[10px] text-muted-foreground">{c.clientName} · {c.socialMedia}</p>
                        </div>
                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium border ${prazo.selo}`}>
                          {prazo.rotulo}
                        </span>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ═══ HISTORY TAB ═══ */}
      {tab === "history" && pronto && (
        <div className="px-6 pb-6 space-y-4 animate-fade-in">
          <p className="text-xs text-muted-foreground">Cards entregues e aprovados — histórico completo de produção.</p>
          <div className="space-y-2">
            {myContentCards
              .filter((c) => c.designerDeliveredAt || statusNaEtapa(c.status, "agendado", "no_ar"))
              .sort((a, b) => (b.designerDeliveredAt ?? b.statusChangedAt ?? "").localeCompare(a.designerDeliveredAt ?? a.statusChangedAt ?? ""))
              .map((card) => {
                const client = clients.find((cl) => cl.id === card.clientId);
                const prazo = SELO_PRAZO[prazoDe.get(card.id) ?? "sem_prazo"];
                const arte = arteEmAvaliacao(card);
                return (
                  <div key={card.id} onClick={() => setDetailCard(card)}
                    className="card card-interactive p-4 flex items-center gap-4 cursor-pointer hover:border-primary/20">
                    {arte ? (
                      <div className="w-12 h-12 rounded-lg overflow-hidden bg-muted shrink-0">
                        <SignedImage src={arte} alt="" className="w-full h-full object-cover" />
                      </div>
                    ) : (
                      <div className="w-12 h-12 rounded-lg bg-muted flex items-center justify-center shrink-0">
                        <ImageIcon size={16} className="text-muted-foreground" />
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-foreground truncate">{card.title}</p>
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className="text-[10px] text-muted-foreground">{card.clientName}</span>
                        <span className="text-[10px] text-muted-foreground">·</span>
                        <span className="text-[10px] text-muted-foreground">{card.format}</span>
                        {card.designerDeliveredAt && (
                          <>
                            <span className="text-[10px] text-muted-foreground">·</span>
                            <span className="text-[10px] text-muted-foreground">Entregue {spDateStr(card.designerDeliveredAt).split("-").reverse().join("/")}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`text-[10px] px-2 py-0.5 rounded-full border font-medium ${
                        statusNaEtapa(card.status, "no_ar") ? "text-primary bg-primary/10 border-primary/20" : "text-muted-foreground bg-muted border-border"
                      }`}>
                        {statusNaEtapa(card.status, "agendado", "no_ar") ? infoDoStatus(card.status).rotulo : "Entregue"}
                      </span>
                      {card.designerDeliveredAt && (
                        <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium border ${prazo.selo}`}>
                          {prazo.rotulo}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            {myContentCards.filter((c) => c.designerDeliveredAt || statusNaEtapa(c.status, "agendado", "no_ar")).length === 0 && (
              <div className="text-center py-12">
                <Clock size={24} className="text-muted-foreground mx-auto mb-3" />
                <p className="text-xs text-muted-foreground">Nenhuma entrega no histórico ainda.</p>
              </div>
            )}
          </div>
        </div>
      )}


      {/* O designer abre o card no modo arte (briefing, referências, kit da marca, entrega); a gestão
          também, quando está na fila. O social fica no card completo — cada um troca pelo botão do topo. */}
      {detailCard && (
        <ContentCardModal key={detailCard.id} card={detailCard} onClose={fecharCard}
          modo={modo === "fila" && (role === "admin" || role === "manager") ? "arte" : undefined} />
      )}
      {focoAberto && <ModoFoco pessoa={quadroAtivo} onClose={() => setFocoAberto(false)} onAbrirCard={setDetailCard}
        pedeSair={!!cardDoLink} onFicar={() => window.history.replaceState(null, "", window.location.pathname)} />}

      {/* ═══ NOVA TAREFA ═══ */}
      {newTaskOpen && (
        <NovaTarefaModal
          clients={clients.filter((c) => !myClientIds || myClientIds.has(c.id))}
          preselectedClient={null}
          requestedBy={currentUser}
          addDesignRequest={addDesignRequest}
          pushNotification={pushNotification}
          onClose={() => setNewTaskOpen(false)}
        />
      )}
    </div>
  );
}

function Numero({ icone, valor, rotulo, destaque, alerta, extra }: {
  icone: React.ReactNode; valor: number | null; rotulo: string; destaque?: boolean; alerta?: boolean; extra?: string;
}) {
  const cor = alerta ? "text-destructive" : destaque ? "text-primary" : "text-foreground";
  const fundo = alerta ? "bg-destructive/15 text-destructive" : destaque ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground";
  return (
    <div className="card flex items-center gap-4">
      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${fundo}`} aria-hidden="true">{icone}</div>
      <div className="min-w-0">
        <p className={`text-2xl font-semibold tabular-nums ${cor}`}>{valor ?? "—"}</p>
        <p className="text-xs text-muted-foreground">{rotulo}</p>
        {extra && <p className="text-[10px] text-muted-foreground mt-0.5">{extra}</p>}
      </div>
    </div>
  );
}

