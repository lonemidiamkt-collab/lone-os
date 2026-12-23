"use client";

import { mesmaPessoa } from "@/lib/equipe/pessoa";
import { toast } from "sonner";
import Header from "@/components/Header";
import EmptyState from "@/components/ui/EmptyState";
import MotivoModal from "@/components/conteudo/MotivoModal";
import QuadroProducao from "@/components/conteudo/QuadroProducao";
import ErroCargaCards from "@/components/conteudo/ErroCargaCards";
import ContentCardModal from "@/components/ContentCardModal";
import CsAgentInbox from "@/components/cs/CsAgentInbox";
import DailyClosePanel from "@/components/social/DailyClosePanel";
import ResultadosTab from "@/components/social/ResultadosTab";
import LegendasEmLote from "@/components/social/LegendasEmLote";
import FilaDoDia from "@/components/social/FilaDoDia";
import MapaDaSemana from "@/components/social/MapaDaSemana";
import PainelProgramador from "@/components/conteudo/PainelProgramador";
import AbaProgramar from "@/components/conteudo/AbaProgramar";
import Skeleton from "@/components/ui/Skeleton";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { filasDoDia } from "@/lib/conteudo/semana-social";
import { BandejaPendencias } from "@/components/ui/LinhaPendencia";
import { Button } from "@/components/ui/button";
import ArchivedDemandsModal from "@/components/ArchivedDemandsModal";
import KanbanErrorBoundary from "@/components/KanbanErrorBoundary";
import DeleteConfirmModal from "@/components/DeleteConfirmModal";
import { useCardAberto } from "@/lib/hooks/useCardAberto";
import { arteEmAvaliacao, avaliacaoDaRodada } from "@/lib/conteudo/avaliacao";
import SignedImage from "@/components/shared/SignedImage";
import { clientesDoQuadro, socialDoCard } from "@/lib/conteudo/dono-social";
import { chaveDoEnvio, envioDaBarra, novoFormulario, type EnvioDaBarra } from "@/lib/conteudo/chave-envio";
import { ETAPAS, ETAPAS_FINAIS, infoEtapa, statusDaEtapa, statusNaEtapa, type Etapa } from "@/lib/conteudo/etapas";
import { avisoDoPedidoDeArte, podeConferir } from "@/lib/conteudo/producao";
import { lerVista, montarItens, type Vista } from "@/lib/conteudo/quadro";
import type { ContentCard, Client, Priority } from "@/lib/types";
import { todaySP } from "@/lib/utils";
import { Calendar, Instagram, UserPlus, X, Zap, Check, Plus, ChevronDown, Eye, CheckCircle, ShieldCheck, Layers, Copy, Archive, Captions } from "lucide-react";
import { useState, useMemo, useRef, useEffect } from "react";
import { useRole } from "@/lib/context/RoleContext";
// AppStateContext removed — all state from Zustand stores
import { useNav } from "@/lib/context/NavContext";
// SocialAuthModal removed — using global session auth only
import Link from "next/link";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import { useTeamMembers } from "@/lib/hooks/useTeamMembers";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import { useClientsStore } from "@/stores/useClientsStore";
import { useContentStore } from "@/stores/useContentStore";
import { useOperationalStore } from "@/stores/useOperationalStore";
import NovoConteudoModal from "@/components/social/NovoConteudoModal";
import LoteDeCardsModal from "@/components/social/LoteDeCardsModal";
import OnboardingTab from "@/components/social/OnboardingTab";
import AcessosTab from "@/components/social/AcessosTab";

// ── Confetti ──────────────────────────────────────────────────────────────────

function Confetti() {
  const items = useMemo(() =>
    Array.from({ length: 40 }, (_, i) => ({
      left: `${(i * 2.5) % 100}%`,
      top: `-${(i * 0.5) % 20}%`,
      color: ["var(--primary)", "var(--primary)", "var(--primary)", "var(--primary)", "var(--primary)", "var(--primary)"][i % 6],
      delay: `${(i * 0.05) % 2}s`,
      duration: `${1 + (i * 0.05) % 2}s`,
      rotate: `${(i * 9) % 360}deg`,
    })),
  []);

  return (
    <div className="fixed inset-0 pointer-events-none z-[100] overflow-hidden">
      {items.map((item, i) => (
        <div
          key={i}
          className="absolute w-2 h-2 rounded-sm animate-bounce opacity-80"
          style={{
            left: item.left,
            top: item.top,
            backgroundColor: item.color,
            animationDelay: item.delay,
            animationDuration: item.duration,
            transform: `rotate(${item.rotate})`,
          }}
        />
      ))}
    </div>
  );
}

// ── Onboarding Complete Modal ─────────────────────────────────────────────────

interface OnboardingCompleteModalProps {
  client: Client;
  onMoveActive: () => void;
  /** Move para ativo e abre o Planejamento já no cliente (Radar + calendário estratégico). */
  onMoveActiveAndPlan: () => void;
  onClose: () => void;
}

function OnboardingCompleteModal({ client, onMoveActive, onMoveActiveAndPlan, onClose }: OnboardingCompleteModalProps) {
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-overlay backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-md bg-card border border-border rounded-2xl shadow-2xl p-6 animate-fade-in">
        <div className="text-center mb-5">
          <CheckCircle size={32} className="mx-auto mb-3 text-primary" />
          <h3 className="text-lg font-semibold text-foreground mb-2">Onboarding Concluído!</h3>
          <p className="text-sm text-muted-foreground">
            Deseja mover <span className="text-foreground font-semibold">{client.name}</span> para Ativo e já abrir o planejamento de conteúdo dele?
          </p>
        </div>
        <div className="space-y-2">
          <button
            onClick={onMoveActiveAndPlan}
            className="w-full px-4 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity"
          >
            Mover para Ativo e planejar
          </button>
          <button
            onClick={onMoveActive}
            className="w-full px-4 py-2.5 rounded-xl border border-border text-foreground text-sm font-medium hover:bg-muted transition-colors"
          >
            Apenas mover para Ativo
          </button>
          <button
            onClick={onClose}
            className="w-full px-4 py-2.5 rounded-xl text-muted-foreground text-sm font-medium hover:text-foreground transition-colors"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Quick Task Bar ────────────────────────────────────────────────────────────

interface QuickTaskBarProps {
  clients: Client[];
}

function QuickTaskBar({ clients }: QuickTaskBarProps) {
  const [title, setTitle] = useState("");
  const [clientId, setClientId] = useState("");
  const [format, setFormat] = useState("Post");
  const [column, setColumn] = useState<Etapa>("pauta");
  const [priority, setPriority] = useState<Priority>("medium");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [success, setSuccess] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const addContentCard = useContentStore((s) => s.addContentCard);
  const transicaoDesign = useContentStore((s) => s.transicaoDesign);
  const { currentUser, role } = useRole();

  const [criando, setCriando] = useState(false);
  const envio = useRef<EnvioDaBarra>({ formulario: novoFormulario(), assunto: null });
  const canCreate = title.trim() && clientId && dueDate && dueTime && !criando;

  const handleCreate = async () => {
    if (!canCreate) return;
    const client = clients.find((c) => c.id === clientId);
    setCriando(true);
    envio.current = envioDaBarra(envio.current, clientId, title);
    try {
      // "Com o designer" não é um status solto: o card nasce na Pauta e o pedido de arte abre junto
      // (a mesma transição do quadro). As outras etapas nascem direto.
      const pedeArte = column === "com_designer";
      const criado = await addContentCard({
        title: title.trim(),
        clientId,
        clientName: client?.name ?? "",
        socialMedia: socialDoCard(client, currentUser),
        status: pedeArte ? statusDaEtapa("pauta") : statusDaEtapa(column),
        priority,
        format,
        dueDate,
        dueTime,
      }, { criadoPor: currentUser, chave: chaveDoEnvio(envio.current.formulario) });
      envio.current = { formulario: novoFormulario(), assunto: null }; // o próximo card desta barra é outro envio
      if (criado.jaExistia) return; // o store avisou; os campos ficam para a pessoa ajustar
      if (pedeArte && criado?.id) {
        await transicaoDesign(criado.id, { tipo: "pedir_arte" }).then((r) => {
          // Pedido sem dono (24/10/2026, 2.12): avisa em vez de deixar o "Criado!" dizer que foi tudo bem.
          if (r.semDesigner) toast.warning(avisoDoPedidoDeArte({ titulo: title.trim(), cliente: client?.name, semDesigner: true }).texto, { duration: 10_000 });
        }).catch((err: unknown) => {
          toast.error(`O card foi criado, mas não foi pro designer${err instanceof Error ? `: ${err.message}` : ""}. Use "Pedir arte" no card.`);
        });
      }
    } catch (err) {
      // "Criado!" só depois do servidor confirmar; em falha os campos ficam preenchidos.
      toast.error(`Não consegui criar o card${err instanceof Error && err.message ? `: ${err.message}` : ""}.`);
      return;
    } finally {
      setCriando(false);
    }
    setTitle("");
    setClientId("");
    setFormat("Post");
    setPriority("medium");
    setColumn("pauta");
    setDueDate("");
    setDueTime("");
    setSuccess(true);
    setTimeout(() => { setSuccess(false); inputRef.current?.focus(); }, 1200);
  };

  return (
    <div className={`flex items-center gap-2 px-4 py-3 rounded-xl border transition-all flex-wrap ${
      success ? "border-primary/40 bg-primary/5" : "border-border bg-card"
    }`}>
      <Zap size={14} className="text-primary shrink-0" />
      <input
        ref={inputRef}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && handleCreate()}
        placeholder="Criar tarefa rápida..."
        className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground min-w-[120px]"
      />
      <select
        value={clientId}
        onChange={(e) => setClientId(e.target.value)}
        className="bg-muted border border-border rounded-lg px-2 py-1.5 text-xs text-foreground outline-none cursor-pointer max-w-[130px]"
      >
        <option value="">Cliente *</option>
        {clients.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
      <select
        value={format}
        onChange={(e) => setFormat(e.target.value)}
        className="bg-muted border border-border rounded-lg px-2 py-1.5 text-xs text-foreground outline-none cursor-pointer"
      >
        {["Post", "Reels", "Story", "Carrossel", "BTS", "Destaque"].map((f) => (
          <option key={f} value={f}>{f}</option>
        ))}
      </select>
      <input
        type="date"
        value={dueDate}
        onChange={(e) => setDueDate(e.target.value)}
        className={`bg-muted border rounded-lg px-2 py-1.5 text-xs text-foreground outline-none cursor-pointer ${!dueDate ? "border-destructive/40" : "border-border"}`}
        title="Data do post *"
      />
      <input
        type="time"
        value={dueTime}
        onChange={(e) => setDueTime(e.target.value)}
        className={`bg-muted border rounded-lg px-2 py-1.5 text-xs text-foreground outline-none cursor-pointer w-[90px] ${!dueTime ? "border-destructive/40" : "border-border"}`}
        title="Horário do post *"
      />
      <select
        value={priority}
        onChange={(e) => setPriority(e.target.value as Priority)}
        className="bg-muted border border-border rounded-lg px-2 py-1.5 text-xs text-foreground outline-none cursor-pointer"
      >
        <option value="low">Baixa</option>
        <option value="medium">Média</option>
        <option value="high">Alta</option>
        <option value="critical">Urgente</option>
      </select>
      <select
        value={column}
        onChange={(e) => setColumn(e.target.value as Etapa)}
        aria-label="Etapa em que o card nasce"
        className="bg-muted border border-border rounded-lg px-2 py-1.5 text-xs text-foreground outline-none cursor-pointer"
      >
        {/* Só onde um card pode nascer: daí em diante é arrastar (4.7). */}
        {ETAPAS.filter((col) => col.id === "pauta" || col.id === "com_designer").map((col) => (
          <option key={col.id} value={col.id}>{col.rotulo}</option>
        ))}
      </select>
      <button
        onClick={handleCreate}
        disabled={!canCreate}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
      >
        {success ? <Check size={13} /> : <Plus size={13} />}
        {success ? "Criado!" : "Criar"}
      </button>
    </div>
  );
}

// ── Add Social Media member modal ─────────────────────────────────────────────

function AddMemberModal({ onAdd, onClose }: { onAdd: (name: string, password: string) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-overlay backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-sm bg-card border border-border rounded-lg shadow-2xl p-6 animate-fade-in">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-semibold text-foreground text-sm flex items-center gap-2">
            <UserPlus size={15} className="text-primary" /> Novo Social Media
          </h3>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground"><X size={16} /></button>
        </div>
        <div className="space-y-3 mb-4">
          <div>
            <label className="text-xs text-muted-foreground block mb-1 uppercase tracking-wider">Nome</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nome completo"
              className="w-full bg-muted border border-border rounded-lg px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-primary"
            />
          </div>
          <div>
            <label className="text-xs text-muted-foreground block mb-1 uppercase tracking-wider">Senha de Acesso</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••"
              className="w-full bg-muted border border-border rounded-lg px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-primary"
              onKeyDown={(e) => e.key === "Enter" && name.trim() && password.trim() && (onAdd(name.trim(), password.trim()), onClose())}
            />
          </div>
        </div>
        {(!name.trim() || !password.trim()) && (
          <p className="text-xs text-lone-warning mb-3">
            {!name.trim() && !password.trim() ? "Preencha o nome e a senha." : !name.trim() ? "Nome obrigatório." : "Senha obrigatória."}
          </p>
        )}
        <div className="flex gap-2">
          <button onClick={onClose} className="btn-ghost text-xs flex-1">Cancelar</button>
          <button
            onClick={() => { if (name.trim() && password.trim()) { onAdd(name.trim(), password.trim()); onClose(); }}}
            disabled={!name.trim() || !password.trim()}
            className="btn-primary text-xs flex-1 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Adicionar
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

// "programar" (23/12/2026): a fila do Programador e o post avulso (imagem, carrossel ou vídeo). Designer não vê.
const VALID_SOCIAL_TABS = ["semana", "kanban", "aprovacao", "programar", "resultados", "onboarding", "acessos"] as const;
type SocialTab = typeof VALID_SOCIAL_TABS[number];

export default function SocialPage() {
  // Leva 5a: a Carteira saiu (a lista de clientes é uma só, em /clients?resp=mine) e Métricas +
  // Entregas viraram "Resultados", contados no Instagram real. O Social abre no board.
  const [abaEscolhida, setActiveTab] = useState<SocialTab | null>(null);
  const [adminWorkspace, setAdminWorkspaceRaw] = useState("Todos");
  const setAdminWorkspace = (value: string) => {
    setAdminWorkspaceRaw(value);
    authedFetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: "social_workspace", value }),
    }).catch(() => { /* silent — preference failure is non-critical */ });
  };
  const { card: selectedCard, setCard: setSelectedCard, abrirPeloLink, fechar: fecharCard } = useCardAberto();
  const [nonDeliveryCard, setNonDeliveryCard] = useState<ContentCard | null>(null);
  const [cardToDelete, setCardToDelete] = useState<ContentCard | null>(null);
  const [nonDeliveryReason, setNonDeliveryReason] = useState("");
  const [showAddMember, setShowAddMember] = useState(false);
  // Quadro de produção (Leva 5b): a vista e o cliente em foco (vindo de ?client=).
  const [vista, setVista] = useState<Vista>("meus");
  const [clienteDoLink, setClienteDoLink] = useState<string | null>(null);
  const [onboardingCompleteClient, setOnboardingCompleteClient] = useState<Client | null>(null);
  const [newCardDate, setNewCardDate] = useState<string | null>(null);
  // Cliente já escolhido quando o "novo conteúdo" vem do "+" da coluna dele (visão unificada).
  const [newCardClient, setNewCardClient] = useState<Client | null>(null);
  /** "+" do mapa da semana → post solto da aba Programar já com cliente e dia (a chave reabre o formulário). */
  const [programarCom, setProgramarCom] = useState<{ clientId: string; data: string; chave: number } | null>(null);
  const [verifyingCard, setVerifyingCard] = useState<ContentCard | null>(null);
  const [verifyChecks, setVerifyChecks] = useState({ postLive: false, copyCorrect: false });
  const [showBatchCreate, setShowBatchCreate] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [showLegendas, setShowLegendas] = useState(false);
  const [criacaoRapida, setCriacaoRapida] = useState(false);

  const { role, currentUser, hydrated } = useRole();
  // Abre na Semana: o que fazer agora e o que está faltando. O designer vem aqui pelo quadro.
  const activeTab: SocialTab = abaEscolhida ?? (role === "designer" ? "kanban" : "semana");

  // ── Zustand stores (migrado de AppStateContext) ───────────────────────────
  const clients = useClientsStore((s) => s.clients);
  const updateClientStatus = useClientsStore((s) => s.updateClientStatus);
  const initClients = useClientsStore((s) => s.init);
  const subClients = useClientsStore((s) => s.subscribeRealtime);

  const contentCards = useContentStore((s) => s.contentCards);
  const contentApprovals = useContentStore((s) => s.contentApprovals);
  const contentLoadError = useContentStore((s) => s.loadError);
  const contentCarregado = useContentStore((s) => s.initialized);
  const clientesCarregados = useClientsStore((s) => s.initialized);
  const updateContentCard = useContentStore((s) => s.updateContentCard);
  const deleteContentCard = useContentStore((s) => s.deleteContentCard);
  const approveContent = useContentStore((s) => s.approveContent);
  const rejectContent = useContentStore((s) => s.rejectContent);
  const initContent = useContentStore((s) => s.init);
  const refreshContent = useContentStore((s) => s.refresh);
  // Card que o ?card= já tentou abrir. O efeito depende de contentCards e roda de novo a cada poll;
  // sem essa trava, a busca no servidor dispararia repetidamente pro mesmo id.
  const cardBuscadoRef = useRef<string | null>(null);
  const subContent = useContentStore((s) => s.subscribeRealtime);

  const [acessosSujos, setAcessosSujos] = useState(false);
  const errosDaCarga = useOperationalStore((s) => s.erros);
  const clientAccess = useOperationalStore((s) => s.clientAccess);
  const updateClientAccess = useOperationalStore((s) => s.updateClientAccess);
  const initOps = useOperationalStore((s) => s.init);
  const subOps = useOperationalStore((s) => s.subscribeRealtime);


  // ── Store init on mount ────────────────────────────────────────────────────
  const isAdmin = role === "admin" || role === "manager";

  useEffect(() => {
    initClients();
    initContent();
    initOps();
    const u1 = subClients();
    const u2 = subContent();
    const u3 = subOps();
    return () => { u1(); u2(); u3(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Polling leve do board ──────────────────────────────────────────────────
  // Realtime está OFF no servidor (RAM), então o board não atualiza sozinho. Em vez de
  // ressuscitar o WebSocket, refetch silencioso a cada 45s — só com a aba visível — e
  // assim que a aba volta ao foco. Mantém artes/cards novos aparecendo sem F5, com custo
  // baixo no VPS (1 GET, sem flicker).
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") refreshContent(); };
    const interval = setInterval(tick, 20000); // ~20s: status/imagem de outra pessoa aparecem "sozinhos" mais rápido
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick); // refetch ao voltar pra janela
    return () => { clearInterval(interval); document.removeEventListener("visibilitychange", tick); window.removeEventListener("focus", tick); };
  }, [refreshContent]);

  // ── NavContext: secondary sidebar tab navigation ──────────────
  const { pendingTab, setPendingTab, setCurrentTab, secondaryOpen } = useNav();
  // Links antigos: "relatorios" era a aba da fila de aprovação; chat/calendário saíram; a Carteira
  // virou a lista única de /clients (Leva 5a) e Métricas/Entregas viraram Resultados.
  const ABAS_ANTIGAS: Record<string, SocialTab> = {
    relatorios: "aprovacao", calendar: "kanban", chat: "kanban", carteira: "kanban",
    metricas: "resultados", entregas: "resultados",
  };

  useEffect(() => {
    if (!pendingTab) return;
    // Vista do quadro pedida pelo nome (⌘K, link antigo): cai no quadro de produção nessa vista.
    const v = pendingTab === "kanban" ? null : lerVista(pendingTab);
    if (v) { setVista(v); setActiveTab("kanban"); setPendingTab(""); return; }
    const alvo = ABAS_ANTIGAS[pendingTab] ?? pendingTab;
    // Só consome (e apaga) o pedido que é DESTA tela: apagar o de outra página fazia a busca ⌘K
    // abrir a tela certa na aba errada.
    if ((VALID_SOCIAL_TABS as readonly string[]).includes(alvo)) {
      setActiveTab(alvo as SocialTab);
      setPendingTab("");
    }
  }, [pendingTab]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setCurrentTab(activeTab);
  }, [activeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  // Carrega workspace preferido do usuário (persiste entre sessões).
  // Quem é social abre no PRÓPRIO quadro quando ainda não escolheu: com o padrão "Todos" ele passaria
  // a ver os cards de todo mundo de cara, que é o oposto do que o Roberto pediu.
  // Espera a hidratação: antes dela o contexto devolve o perfil padrão (Roberto/admin), e decidir
  // com esse valor daria o quadro errado justamente pra quem não é admin.
  const prefCarregadaRef = useRef(false);
  useEffect(() => {
    if (!hydrated || prefCarregadaRef.current) return;
    prefCarregadaRef.current = true;
    authedFetch("/api/preferences?keys=social_workspace")
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        if (data?.social_workspace && typeof data.social_workspace === "string") {
          setAdminWorkspaceRaw(data.social_workspace);
        } else if (role === "social" && currentUser) {
          setAdminWorkspaceRaw(currentUser);
        }
      })
      .catch(() => { if (role === "social" && currentUser) setAdminWorkspaceRaw(currentUser); });
  }, [hydrated, role, currentUser]);

  // Atalho de URL: ?action=new-content abre direto o modal "Novo Conteúdo"
  // Disparado pelo dropdown do header global e pelo command palette (GlobalSearch).
  // Após abrir, limpa o param da URL pra não reabrir em refresh.
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (searchParams.get("action") === "new-content") {
      setNewCardDate(todaySP());
      router.replace(pathname, { scroll: false });
    }
    // Atalho ?arquivadas=1 (vindo do aviso "Demanda arquivada"): abre a lista de Arquivadas —
    // é lá que se desarquiva. Mandar pro cadastro do cliente era beco sem saída.
    if (searchParams.get("arquivadas")) {
      setShowArchived(true);
      router.replace(pathname, { scroll: false });
    }
    // Atalho ?card=<id> (vindo da notificação "Arte entregue" e do bloco "Artes prontas" da Home).
    // O board carrega só cards ATIVOS. 2.632 avisos no banco apontam pra card que depois foi
    // arquivado — e o código antigo, não achando na lista, não fazia NADA: nem abria, nem avisava,
    // nem limpava o ?card= da URL. Era o "clico na notificação e não abre a arte".
    const cardId = searchParams.get("card");
    if (!cardId) cardBuscadoRef.current = null; // o mesmo aviso, clicado de novo, reabre o card
    else if (cardId !== cardBuscadoRef.current && contentCards.length) {
      // Só marca quando o quadro já carregou: marcado no primeiro render, o link aberto do zero não abria nada.
      cardBuscadoRef.current = cardId;
      const card = contentCards.find((c) => c.id === cardId);
      if (card) {
        abrirPeloLink(card);
        router.replace(pathname, { scroll: false });
      } else {
        (async () => {
          try {
            const r = await authedFetch(`/api/data/content/card?id=${encodeURIComponent(cardId)}`);
            const txt = await r.text();
            if (!r.ok) {
              toast.error(r.status === 404 ? "Essa arte não existe mais — o card foi excluído." : "Não consegui abrir a arte.");
              return;
            }
            const { card: achado, archived } = JSON.parse(txt) as { card: ContentCard; archived: boolean };
            abrirPeloLink(achado);
            if (archived) toast.info("Esse card está arquivado. Ele abre aqui, mas não aparece no quadro.");
          } catch {
            toast.error("Não consegui abrir a arte.");
          } finally {
            router.replace(pathname, { scroll: false });
          }
        })();
      }
    }
    // Atalho ?client=<id> (vindo da ficha do cliente e do Início): o quadro abre filtrado nesse cliente.
    const clientId = searchParams.get("client");
    if (clientId) {
      const cl = clients.find((c) => c.id === clientId);
      if (cl) {
        setClienteDoLink(cl.id);
        setActiveTab("kanban");
        router.replace(pathname, { scroll: false });
      }
    }
    // ?vista=meus|cliente|designer (e os nomes antigos: kanban, unificada…).
    const v = lerVista(searchParams.get("vista"));
    if (v) { setVista(v); setActiveTab("kanban"); router.replace(pathname, { scroll: false }); }
  }, [searchParams, router, pathname, contentCards, clients, abrirPeloLink]);

  // Auth: use global session (no secondary login needed)
  const isDesigner = role === "designer";
  // Roberto (10/09/2026): "assim como também deve ser no social midia para que quando um deles
  // precise de ajuda o outro possa ajudar." O social ficava trancado no próprio quadro — não dava
  // nem pra ver onde o colega estava afogado. Agora escolhe; o padrão continua sendo o dele.
  const canSelectWorkspace = isAdmin || isDesigner || role === "social";
  // O designer vê o quadro do social; o que ele pode mover a regra da produção decide (só a arte).
  const isReadOnly = isDesigner;

  const team = useTeamMembers();
  const socialMemberNames = team.social.map((m) => m.name);
  const workspaceOptions = socialMemberNames;

  const activeWorkspace = canSelectWorkspace ? adminWorkspace : currentUser;

  // O quadro do social é de quem CONTRATOU social — em "Todos" também (só-tráfego não tem pauta aqui).
  const filteredClients = clientesDoQuadro(clients, activeWorkspace);

  const filteredCards = contentCards.filter((c) => {
    if (c.archivedAt) return false;
    if (activeWorkspace !== "Todos" && !mesmaPessoa(c.socialMedia, activeWorkspace)) return false;
    return true;
  });

  // As filas do dia saem dos cards do quadro aberto; a falta de post olha os cards do TIME (card criado
  // por quem cobriu também conta).
  const pedidos = useContentStore((s) => s.designRequests);
  const hoje = todaySP();
  const agora = Date.now();
  const filas = filasDoDia(montarItens(filteredCards, pedidos, clients), hoje, agora);

  const onboardingClients = filteredClients.filter((c) => c.status === "onboarding");

  return (
    <div className="flex flex-col flex-1 overflow-auto">
      <Header title="Social Media" subtitle="Produção, aprovação e resultados de conteúdo" />

      {/* Confetti overlay */}
      {onboardingCompleteClient && <Confetti />}

      {/* Onboarding Complete Modal */}
      {onboardingCompleteClient && (
        <OnboardingCompleteModal
          client={onboardingCompleteClient}
          onMoveActiveAndPlan={() => {
            updateClientStatus(onboardingCompleteClient.id, "good", currentUser);
            const id = onboardingCompleteClient.id;
            setOnboardingCompleteClient(null);
            router.push(`/planejamento?cliente=${id}`);
          }}
          onMoveActive={() => {
            updateClientStatus(onboardingCompleteClient.id, "good", currentUser);
            setOnboardingCompleteClient(null);
          }}
          onClose={() => setOnboardingCompleteClient(null)}
        />
      )}

      {/* Modals */}
      {selectedCard && <ContentCardModal key={selectedCard.id} card={selectedCard} onClose={fecharCard} />}

      {/* Delete card confirmation */}
      {cardToDelete && (
        <DeleteConfirmModal
          title="Arquivar este card?"
          message="O card sai do quadro, mas nada se perde: briefing, comentários e artes ficam guardados em Arquivadas."
          itemLabel={`${cardToDelete.title} — ${cardToDelete.clientName}`}
          confirmLabel="Arquivar card"
          onConfirm={() => deleteContentCard(cardToDelete.id)}
          onClose={() => setCardToDelete(null)}
        />
      )}
      {/* Non-delivery report modal */}
      {nonDeliveryCard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-overlay backdrop-blur-sm" onClick={() => { setNonDeliveryCard(null); setNonDeliveryReason(""); }}>
          <div className="bg-card border border-border rounded-2xl w-full max-w-md mx-4 shadow-2xl animate-fade-in" onClick={(e) => e.stopPropagation()}>
            <div className="p-5 border-b border-border">
              <h3 className="font-semibold text-foreground text-sm">Reportar Não Entrega</h3>
              <p className="text-xs text-primary mt-0.5">{nonDeliveryCard.title} — {nonDeliveryCard.clientName}</p>
            </div>
            <div className="p-5 space-y-3">
              <p className="text-xs text-muted-foreground">Informe o motivo pelo qual este conteúdo não foi entregue no prazo:</p>
              <textarea
                value={nonDeliveryReason}
                onChange={(e) => setNonDeliveryReason(e.target.value)}
                rows={3}
                placeholder="Ex: Cliente não enviou as fotos, aguardando aprovação do briefing..."
                className="w-full bg-muted rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-1 focus:ring-primary resize-none"
              />
            </div>
            <div className="p-5 border-t border-border flex gap-2">
              <button onClick={() => { setNonDeliveryCard(null); setNonDeliveryReason(""); }} className="btn-ghost flex-1 text-sm">Cancelar</button>
              <button
                onClick={async () => {
                  if (!nonDeliveryReason.trim()) return;
                  try {
                    await updateContentCard(nonDeliveryCard.id, {
                      nonDeliveryReason: nonDeliveryReason.trim(),
                      nonDeliveryReportedBy: currentUser,
                      nonDeliveryReportedAt: new Date().toISOString(),
                    });
                  } catch {
                    return; // modal fica aberto com o motivo; o store já avisou
                  }
                  setNonDeliveryCard(null);
                  setNonDeliveryReason("");
                }}
                disabled={!nonDeliveryReason.trim()}
                className="btn-primary flex-1 text-sm disabled:opacity-50"
              >
                Reportar
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ── PUBLISH VERIFICATION MODAL ── */}
      {verifyingCard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-overlay backdrop-blur-sm" onClick={() => setVerifyingCard(null)}>
          <div className="bg-card border border-border rounded-2xl w-full max-w-md mx-4 shadow-2xl animate-fade-in" onClick={(e) => e.stopPropagation()}>
            <div className="p-5 border-b border-border">
              <div className="flex items-center gap-2">
                <ShieldCheck size={18} className="text-primary" />
                <h3 className="font-semibold text-foreground text-sm">Verificação de Publicação</h3>
              </div>
              <p className="text-xs text-primary mt-1">{verifyingCard.title} — {verifyingCard.clientName}</p>
              {verifyingCard.dueDate && <p className="text-[10px] text-muted-foreground mt-0.5">Agendado: {verifyingCard.dueDate} {verifyingCard.dueTime ?? ""}</p>}
            </div>
            <div className="p-5 space-y-3">
              <p className="text-xs text-muted-foreground">Confirme que o post foi publicado corretamente:</p>
              {[
                { key: "postLive" as const, label: "Post no Ar", desc: "Verificar se o post aparece no feed/stories da plataforma" },
                { key: "copyCorrect" as const, label: "Copy Correta", desc: "Verificar texto, hashtags, menções e legenda" },
              ].map((item) => (
                <button
                  key={item.key}
                  onClick={() => setVerifyChecks((prev) => ({ ...prev, [item.key]: !prev[item.key] }))}
                  className={`w-full flex items-start gap-3 p-3 rounded-lg border text-left transition-all ${
                    verifyChecks[item.key]
                      ? "border-primary/30 bg-primary/5"
                      : "border-border bg-muted/30 hover:border-primary/15"
                  }`}
                >
                  <div className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 mt-0.5 transition-all ${
                    verifyChecks[item.key]
                      ? "bg-primary text-primary-foreground"
                      : "border border-border bg-transparent"
                  }`}>
                    {verifyChecks[item.key] && <Check size={12} />}
                  </div>
                  <div>
                    <p className={`text-xs font-semibold ${verifyChecks[item.key] ? "text-primary" : "text-foreground"}`}>{item.label}</p>
                    <p className="text-[10px] text-muted-foreground mt-0.5">{item.desc}</p>
                  </div>
                </button>
              ))}
            </div>
            <div className="p-5 border-t border-border flex gap-2">
              <button onClick={() => setVerifyingCard(null)} className="btn-ghost flex-1 text-sm">Cancelar</button>
              <button
                onClick={async () => {
                  if (!verifyChecks.postLive || !verifyChecks.copyCorrect) return;
                  const now = new Date().toISOString();
                  try {
                  await updateContentCard(verifyingCard.id, {
                    // publishVerifyChecks NÃO é coluna do banco — mandá-lo quebrava o update inteiro
                    // (coluna inexistente) → o card não saía da "Verificação de Publicação". Removido.
                    // Hora e nome são do servidor (4.4).
                    status: statusDaEtapa("no_ar"),
                  });
                  } catch {
                    return;
                  }
                  setVerifyingCard(null);
                }}
                disabled={!verifyChecks.postLive || !verifyChecks.copyCorrect}
                className="btn-primary flex-1 text-sm disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                <ShieldCheck size={14} />
                Confirmar e Publicar
              </button>
            </div>
          </div>
        </div>
      )}
      {/* AddMemberModal removed — team managed via CEO area */}
      {newCardDate !== null && (
        <NovoConteudoModal
          defaultDate={newCardDate}
          defaultClient={newCardClient ?? undefined}
          quadro={activeWorkspace}
          onClose={() => { setNewCardDate(null); setNewCardClient(null); }}
        />
      )}
      {showBatchCreate && (
        <LoteDeCardsModal
          clients={filteredClients}
          onClose={() => setShowBatchCreate(false)}
        />
      )}
      {showLegendas && <LegendasEmLote clientes={filteredClients} onClose={() => setShowLegendas(false)} />}
      {showArchived && (
        <ArchivedDemandsModal
          workspace={activeWorkspace}
          onClose={() => setShowArchived(false)}
        />
      )}

      <div className="p-6 space-y-5 animate-fade-in">

        {/* O bloco "Datas e feriados deste mês" saiu (Leva 5a): repetia o calendário principal.
            Datas, feriados e posts moram na Agenda (Meu Trabalho › Agenda, filtro Conteúdo). */}
        {/* Workspace header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {canSelectWorkspace ? (
            <div className="flex items-center gap-3">
              <span className="text-xs text-muted-foreground uppercase tracking-wider">
                {isDesigner ? "Visualizando quadro de:" : role === "social" ? "Quadro de:" : "Quadro de:"}
              </span>
              <div className="relative">
                <select
                  value={adminWorkspace}
                  onChange={(e) => setAdminWorkspace(e.target.value)}
                  className="bg-card border border-border rounded-lg px-4 py-2 text-sm text-foreground outline-none focus:border-primary appearance-none cursor-pointer pr-8"
                >
                  <option value="Todos">Visão Geral</option>
                  {workspaceOptions.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
                <ChevronDown size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
              </div>
              {role === "social" && activeWorkspace !== currentUser && (
                <span className="text-[11px] text-lone-warning bg-lone-warning-bg border border-lone-warning-border px-2.5 py-1 rounded">
                  {activeWorkspace === "Todos"
                    ? "Visão geral — cards de todo mundo"
                    : `Quadro de ${activeWorkspace} — o que você criar ou mexer aqui fica nesse quadro`}
                </span>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-xs bg-primary/[0.08] text-primary px-3 py-1.5 rounded border border-primary/[0.12] font-medium">
                Logado como: {currentUser}
              </span>
            </div>
          )}

          {/* CTA: criar novo conteúdo (escondido pra designer em modo leitura) */}
          {!isReadOnly && (
            <div className="flex items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" className="gap-1.5">Mais ações <ChevronDown size={14} aria-hidden /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuItem className="cursor-pointer gap-2" onSelect={() => { setActiveTab("kanban"); setCriacaoRapida(true); }}><Zap size={14} aria-hidden /> Criação rápida</DropdownMenuItem>
                  <DropdownMenuItem className="cursor-pointer gap-2" onSelect={() => setShowBatchCreate(true)}><Layers size={14} aria-hidden /> Criar em lote</DropdownMenuItem>
                  <DropdownMenuItem className="cursor-pointer gap-2" onSelect={() => setShowLegendas(true)}><Captions size={14} aria-hidden /> Legendas da semana (IA)</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild className="cursor-pointer gap-2"><Link href="/my-work?view=agenda&tipo=conteudo"><Calendar size={14} aria-hidden /> Calendário do mês</Link></DropdownMenuItem>
                  <DropdownMenuItem className="cursor-pointer gap-2" onSelect={() => setShowArchived(true)}><Archive size={14} aria-hidden /> Arquivadas</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button onClick={() => setNewCardDate(todaySP())} className="gap-1.5"><Plus size={14} aria-hidden /> Novo conteúdo</Button>
            </div>
          )}
        </div>

        {/* Tabs */}
        {/* Designer no quadro do social: vê tudo, mexe só na arte (a regra da produção decide). */}
        {isDesigner && activeWorkspace !== "Todos" && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-card border border-border text-xs text-muted-foreground mb-2">
            <Eye size={12} className="text-muted-foreground shrink-0" />
            Quadro de <span className="text-foreground font-medium">{activeWorkspace}</span>
            <span className="text-muted-foreground ml-auto">Você move só a arte — o resto é do social</span>
          </div>
        )}

        {/* Abas: uma navegação por tela. Com o painel lateral aberto (computador), as abas moram lá
            com os mesmos nomes e a mesma ordem; no celular, ou com o painel fechado, aparecem aqui. */}
        <div className={`flex gap-1 border-b border-border overflow-x-auto overflow-y-hidden ${secondaryOpen ? "lg:hidden" : ""}`}>
          {VALID_SOCIAL_TABS.filter((tab) => tab !== "programar" || !isDesigner).map((tab) => {
            const LABELS: Record<typeof tab, string> = {
              semana: "Semana", kanban: "Produção", aprovacao: "Inbox de Aprovação", programar: "Programar",
              resultados: "Resultados",
              onboarding: "Onboarding", acessos: "Acessos & Senhas",
            };
            // Live badge counts per tab
            const pendingKanban = filteredCards.filter((c) => !statusNaEtapa(c.status, ...ETAPAS_FINAIS)).length;
            const approvalCount = filteredCards.filter((c) => statusNaEtapa(c.status, "com_cliente")).length; // alinhado com a fila da aba
            const badgeMap: Partial<Record<typeof tab, number>> = {
              kanban:     pendingKanban,
              onboarding: onboardingClients.length,
              aprovacao: approvalCount,
            };
            const badge = badgeMap[tab];
            const isApprovalTab = tab === "aprovacao" && approvalCount > 0;
            return (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium transition-colors border-b-2 -mb-px whitespace-nowrap ${
                  activeTab === tab ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {LABELS[tab]}
                {badge !== undefined && badge > 0 && (
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-md font-semibold tabular-nums ${
                    isApprovalTab
                      ? "bg-primary/20 text-primary"
                      : "bg-muted text-muted-foreground"
                  }`}>
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* ── SEMANA (dez/2026): o que fazer agora e o que está faltando ───────── */}
        {activeTab === "semana" && (contentLoadError && !contentCarregado ? <ErroCargaCards /> : !contentCarregado || !clientesCarregados ? (
          <div className="space-y-5"><Skeleton className="h-64 rounded-xl" /><Skeleton className="h-96 rounded-xl" /></div>
        ) : (
          <div className="space-y-5 animate-fade-in">
            <PainelProgramador clientes={filteredClients.map((c) => ({ id: c.id, nome: c.nomeFantasia || c.name }))}
              onAbrirCard={(id) => { const c = contentCards.find((x) => x.id === id); if (c) setSelectedCard(c); else toast.error("Card não encontrado nesta tela. Recarregue a página."); }}
              onAbrirProgramar={isDesigner ? undefined : () => setActiveTab("programar")} />
            <FilaDoDia filas={filas} agoraMs={agora} onAbrir={setSelectedCard}
              onConfirmar={(card) => { setVerifyingCard(card); setVerifyChecks({ postLive: false, copyCorrect: false }); }} />
            <BandejaPendencias rotulo="Pendências do dia">
              <DailyClosePanel cards={filteredCards} clientes={filteredClients.map((c) => ({ id: c.id, name: c.nomeFantasia || c.name }))} carregado={!contentLoadError} />
              <CsAgentInbox cards={filteredCards} onOpen={setSelectedCard} />
            </BandejaPendencias>
            <MapaDaSemana clientes={filteredClients} cards={contentCards} hoje={hoje} podeCriar={!isReadOnly} mostrarSocial={activeWorkspace === "Todos"}
              onAbrir={setSelectedCard} onCliente={(id) => { setClienteDoLink(id); setVista("meus"); setActiveTab("kanban"); }} />
          </div>
        ))}

        {/* ── KANBAN TAB ────────────────────────────────────────────────────── */}
        {activeTab === "kanban" && (
          <div className="animate-fade-in">
            {criacaoRapida && (
              <div className="mb-4 flex items-center gap-2">
                <div className="min-w-0 flex-1"><QuickTaskBar clients={filteredClients} /></div>
                <button type="button" onClick={() => setCriacaoRapida(false)} aria-label="Fechar a criação rápida" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"><X size={15} /></button>
              </div>
            )}
            <KanbanErrorBoundary context="Quadro de produção (Social)">
              <QuadroProducao
                pessoa={activeWorkspace}
                modo="social"
                vista={vista}
                onVista={setVista}
                onAbrirCard={setSelectedCard}
                clientes={filteredClients}
                clienteInicial={clienteDoLink}
                onNovoCard={(clientId) => {
                  const cl = clients.find((c) => c.id === clientId) ?? null;
                  setNewCardClient(cl);
                  setNewCardDate(todaySP());
                }}
              />
            </KanbanErrorBoundary>
          </div>
        )}

        {/* ── ONBOARDING TAB ────────────────────────────────────────────────── */}
        {activeTab === "onboarding" && (
          <OnboardingTab clients={onboardingClients} onCompleto={setOnboardingCompleteClient} />
        )}

        {/* ── ACESSOS TAB ──────────────────────────────────────────────────── */}
        {/* Com acesso digitado e não salvo, trocar de aba só esconde: voltar encontra tudo lá. */}
        {(activeTab === "acessos" || acessosSujos) && (
          <div hidden={activeTab !== "acessos"}>
          <AcessosTab
            onSujo={setAcessosSujos}
            // Inclui clientes em onboarding: é justamente na entrada que se coletam as
            // credenciais, e a AccessTab é a ÚNICA tela que vê/edita acesso de cliente.
            // Excluir onboarding aqui deixava esses clientes
            // invisíveis pro social atribuído, mesmo com login/senha já cadastrados.
            clients={filteredClients}
            clientAccess={clientAccess}
            onSave={(clientId, access) => updateClientAccess(clientId, access, currentUser)}
            isAdmin={isAdmin}
            erroCarga={errosDaCarga.acessos}
          />
          </div>
        )}

        {/* ── RESULTADOS (Leva 5a) ─────────────────────────────────────────────
            Substitui Métricas e Entregas Mensais: conta posts reais do Instagram, no prazo ×
            atrasado contra o card que casou, e o mix de formatos — por cliente e por pessoa. */}
        {activeTab === "resultados" && <ResultadosTab workspace={activeWorkspace} />}

        {/* ── PROGRAMAR (23/12/2026): a fila do Programador e o post avulso ──── */}
        {activeTab === "programar" && !isDesigner && (
          <div className="space-y-2 pt-3">
          {/* A mesma grade do Início, para fazer a semana: arrastar, + do dia e Programar no card pronto. */}
          <MapaDaSemana modo="programar" clientes={filteredClients} cards={contentCards} hoje={hoje} podeCriar={!isReadOnly} mostrarSocial={activeWorkspace === "Todos"}
            onAbrir={setSelectedCard} onCliente={(id) => { setClienteDoLink(id); setVista("meus"); setActiveTab("kanban"); }}
            onNovoCard={(clientId, data) => { setNewCardClient(filteredClients.find((c) => c.id === clientId) ?? null); setNewCardDate(data); }}
            onProgramarSolto={(clientId, data) => setProgramarCom({ clientId, data, chave: Date.now() })} />
          <AbaProgramar
            abrirCom={programarCom}
            cards={contentCards.filter((c) => !c.archivedAt && !statusNaEtapa(c.status, "no_ar")).map((c) => ({ id: c.id, titulo: c.title || "Card sem título", clientId: c.clientId }))}
            onAbrirCard={(id) => { const c = contentCards.find((x) => x.id === id); if (c) setSelectedCard(c); else toast.error("Card não encontrado nesta tela. Recarregue a página."); }}
          />
          </div>
        )}

        {/* ── INBOX DE APROVAÇÃO ─────────────────────────────────────────── */}
        {activeTab === "aprovacao" && (
          contentLoadError ? <ErroCargaCards /> : (
            <ApprovalQueueTab
              contentCards={filteredCards}
              currentUser={currentUser}
              contentApprovals={contentApprovals}
              approveContent={approveContent}
              rejectContent={rejectContent}
              onAbrir={setSelectedCard}
            />
          )
        )}

      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════
// INBOX DE APROVAÇÃO (fila do cliente)
// ══════════════════════════════════════════════════════════════

function ApprovalQueueTab({
  contentCards: cards,
  currentUser,
  contentApprovals,
  approveContent: doApprove,
  rejectContent: doReject,
  onAbrir,
}: {
  onAbrir: (card: ContentCard) => void;
  contentCards: ContentCard[];
  currentUser: string;
  contentApprovals: import("@/lib/types").ContentApproval[];
  approveContent: (cardId: string, reviewer: string, semArteMotivo?: string) => Promise<boolean | "sem_arte">;
  rejectContent: (cardId: string, reviewer: string, reason: string) => Promise<boolean>;
}) {
  const { role } = useRole();
  const [rejectCardId, setRejectCardId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  // Um clique por card: a tela espera o servidor (4.4) e diz o que está fazendo.
  const [fazendo, setFazendo] = useState<{ id: string; oque: "aprovar" | "recusar" } | null>(null);
  const [semArte, setSemArte] = useState<ContentCard | null>(null);
  const aprovar = async (card: ContentCard) => {
    if (fazendo) return;
    setFazendo({ id: card.id, oque: "aprovar" });
    const r = await doApprove(card.id, currentUser);
    setFazendo(null);
    if (r === "sem_arte") setSemArte(card);
  };
  const recusar = async (card: ContentCard) => {
    const m = rejectReason.trim();
    if (!m || fazendo) return;
    setFazendo({ id: card.id, oque: "recusar" });
    const ok = await doReject(card.id, currentUser, m);
    setFazendo(null);
    // Só limpa o motivo depois do sim do servidor (24/10/2026, 2.5) — na falha ele continua aqui.
    if (ok) { setRejectCardId(null); setRejectReason(""); }
  };

  // Approval queue
  const approvalCards = cards.filter((c) => statusNaEtapa(c.status, "com_cliente"));

  return (
    <div className="animate-fade-in space-y-6">

      {/* Approval Queue */}
      {approvalCards.length > 0 && (
        <div className="bg-card border border-border rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <Check size={15} className="text-primary" />
            <h3 className="font-semibold text-sm">Aprovações Pendentes</h3>
            <span className="text-xs bg-primary/15 text-primary px-2 py-0.5 rounded-full">{approvalCards.length}</span>
          </div>
          <div className="space-y-2">
            {approvalCards.map((card) => {
              const approval = avaliacaoDaRodada(card, contentApprovals);
              const arte = arteEmAvaliacao(card);
              return (
                <div key={card.id} className="flex flex-wrap items-center gap-3 bg-muted/50 border border-border rounded-lg px-4 py-3">
                  <button type="button" onClick={() => onAbrir(card)} aria-label={`Abrir ${card.title}`} className="flex flex-1 basis-48 min-w-0 items-center gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-[10px] text-muted-foreground">
                      {arte ? <SignedImage src={arte} alt="" className="h-full w-full object-contain" /> : card.designerDeliveredAt ? "Ver no card" : "Sem arte"}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-foreground">{card.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{card.clientName} · {card.format}</span>
                    </span>
                  </button>
                  {approval?.status === "approved" ? (
                    <span className="text-xs text-primary font-medium">Aprovado</span>
                  ) : approval?.status === "rejected" ? (
                    <span className="text-xs text-destructive font-medium">Recusado: {approval.reason}</span>
                  ) : rejectCardId === card.id ? (
                    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                      <input
                        aria-label={`Motivo da recusa de ${card.title}`}
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Motivo da recusa..."
                        className="bg-muted rounded-lg px-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground outline-none min-w-0 flex-1 basis-40"
                        autoFocus
                      />
                      <button
                        onClick={() => void recusar(card)}
                        disabled={!rejectReason.trim() || fazendo?.id === card.id}
                        className="text-xs bg-destructive/20 text-destructive px-3 py-1.5 rounded-lg hover:bg-destructive/30 transition-colors disabled:opacity-50"
                      >
                        {fazendo?.id === card.id ? "Enviando…" : "Confirmar"}
                      </button>
                      <button aria-label="Cancelar a recusa" onClick={() => { setRejectCardId(null); setRejectReason(""); }} className="text-xs text-muted-foreground hover:text-foreground">
                        <X size={14} />
                      </button>
                    </div>
                  ) : podeConferir(role) && (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => void aprovar(card)}
                        disabled={fazendo?.id === card.id}
                        className="text-xs bg-primary/15 text-primary px-3 py-1.5 rounded-lg hover:bg-primary/30 transition-colors font-medium disabled:opacity-50"
                      >
                        {fazendo?.id === card.id ? "Aprovando…" : "Aprovar"}
                      </button>
                      <button
                        onClick={() => setRejectCardId(card.id)}
                        className="text-xs bg-destructive/10 text-destructive px-3 py-1.5 rounded-lg hover:bg-destructive/20 transition-colors font-medium"
                      >
                        Recusar
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {semArte && (
        <MotivoModal tipo="sem_arte" tituloCard={semArte.title} onClose={() => setSemArte(null)}
          onConfirmar={async (motivo) => (await doApprove(semArte.id, currentUser, motivo)) === true} />
      )}

      {approvalCards.length === 0 && (
        <EmptyState icon={<Check size={20} />} title="Nada aguardando o cliente" subtitle={`Cards em ${infoEtapa("com_cliente").rotulo} aparecem aqui pra aprovar ou recusar.`} />
      )}
    </div>
  );
}
