"use client";

import { mesmaPessoa } from "@/lib/equipe/pessoa";
import { usePathname } from "next/navigation";
import Link from "next/link";
import {
  LogOut, Settings, Search, PanelLeftClose, PanelLeft,
} from "lucide-react";
import { cn, todaySP } from "@/lib/utils";
import { useRole } from "@/lib/context/RoleContext";
import { FotoPessoa } from "@/components/ui/FotoPessoa";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { ABRIR_BUSCA } from "@/components/TopActions";
import { useClientsStore } from "@/stores/useClientsStore";
import { useContentStore } from "@/stores/useContentStore";
import { useOperationalStore } from "@/stores/useOperationalStore";
import { useTrafficStore } from "@/stores/useTrafficStore";
import { ehDoQuadro } from "@/lib/design/dono";
import { ETAPAS_FINAIS, statusNaEtapa } from "@/lib/conteudo/etapas";
import { emOperacao } from "@/lib/clients/operacao";
import { emRisco } from "@/lib/saude/carteira";
import { useNav } from "@/lib/context/NavContext";
import { menuDoPapel, casarRota, type ChaveBadge, type GrupoMenu, type ItemMenu } from "@/lib/navegacao/menu";
import { useIrPara } from "@/components/navegacao/useIrPara";
import LeitorDaBusca from "@/components/navegacao/LeitorDaBusca";
import { useState, useMemo } from "react";
import { motion } from "framer-motion";

// O menu (áreas, telas, abas e papéis) mora em lib/navegacao/menu.ts. Aqui só o desenho: uma coluna
// com as áreas como título e as telas embaixo (dez/2026 — antes, rail + painel secundário).

export default function Sidebar() {
  const pathname = usePathname() || "/";
  const irPara = useIrPara();
  const { role, currentUser, currentProfile, roleLabel, logout } = useRole();
  const clients = useClientsStore((s) => s.clients);
  const contentCards = useContentStore((s) => s.contentCards);
  const designRequests = useContentStore((s) => s.designRequests);
  const onboarding = useOperationalStore((s) => s.onboarding);
  const rotinaTrafego = useTrafficStore((s) => s.trafficRoutineChecks);
  const { sidebarExpanded: expanded, setSidebarExpanded: setExpanded, mobileOpen, setMobileOpen } = useNav();

  const [busca, setBusca] = useState("");
  const grupos = useMemo(() => menuDoPapel(role), [role]);
  const ativo = useMemo(() => casarRota(grupos, pathname, busca), [grupos, pathname, busca]);
  const grupoAtivoId = ativo?.grupo.id ?? null;
  const [hoverNav, setHoverNav] = useState<string | null>(null);

  // ── Contadores ────────────────────────────────────────────────
  // Social vê os números do PRÓPRIO quadro (é onde a tela dele abre); o resto vê a agência.
  const soDoSocial = role === "social";
  const cardsSocial = soDoSocial ? contentCards.filter((c) => mesmaPessoa(c.socialMedia, currentUser)) : contentCards;
  const hoje = todaySP();
  const carteiraTrafego = clients.filter((c) => emOperacao(c) && (role !== "traffic" || mesmaPessoa(c.assignedTraffic, currentUser)));
  const rotinaFeitaHoje = rotinaTrafego.filter(
    (c) => c.date === hoje && c.type === "support" && (role !== "traffic" || c.completedBy === currentUser),
  ).length;
  // Designer vê a fila do próprio quadro (mesma regra de dono do /design), não a da agência inteira.
  const designQueued = designRequests.filter(
    (r) => r.status === "queued" && (role !== "designer" || ehDoQuadro(r, clients, currentUser)),
  ).length;

  const badges: Record<ChaveBadge, number> = {
    // "Em Risco" = risco de churn pela saúde (lib/saude/carteira.ts) — o mesmo número da tela Saúde da
    // carteira e do filtro de Clientes. Antes contava o resultado do ANÚNCIO (clients.status), outra pergunta.
    atRisk: clients.filter((c) => c.active !== false && emRisco(c)).length,
    socialPending: cardsSocial.filter((c) => !statusNaEtapa(c.status, ...ETAPAS_FINAIS)).length,
    // Card já aprovado pelo cliente continua "Com o cliente" até alguém agendar — não é pendência.
    socialApproval: cardsSocial.filter(
      (c) => statusNaEtapa(c.status, "revisao") || (statusNaEtapa(c.status, "com_cliente") && !c.clientApprovedAt),
    ).length,
    socialOnboarding: Object.values(onboarding).reduce((sum, items) => sum + items.filter((it) => !it.completed).length, 0),
    designQueued,
    trafficRotina: Math.max(0, carteiraTrafego.length - rotinaFeitaHoje),
  };

  // ── Cliques ───────────────────────────────────────────────────
  function clicarItem(item: ItemMenu) {
    irPara(item);
    setMobileOpen(false);
  }

  // Recolhido (só ícones): o ícone da área leva à primeira tela dela; o tooltip lista o que tem dentro.
  function clicarAreaRecolhida(g: GrupoMenu) {
    irPara(g.itens[0]);
    setMobileOpen(false);
  }

  // Na gaveta do celular o menu aparece sempre aberto, com os nomes.
  const comNomes = expanded || mobileOpen;

  function badgeDoItem(item: ItemMenu): number {
    let n = item.badge ? badges[item.badge] : 0;
    // A tela carrega os contadores das abas dela (ex.: Social = produção + aprovação), sem somar repetido.
    if (!n) for (const s of item.secoes ?? []) for (const sub of s.itens) if (sub.badge) n = Math.max(n, badges[sub.badge]);
    return n;
  }

  // ── Uma linha do menu (tela) ──────────────────────────────────
  function renderItem(item: ItemMenu) {
    const isActive = ativo?.item.id === item.id;
    const Icon = item.icone;
    const badge = badgeDoItem(item);
    return (
      <button
        key={item.id}
        onClick={() => clicarItem(item)}
        onMouseEnter={() => setHoverNav(item.id)}
        aria-current={isActive ? "page" : undefined}
        className={cn(
          "relative w-full flex items-center gap-2.5 h-8 px-2.5 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring group",
          isActive ? "text-foreground" : "text-muted-foreground hover:text-foreground",
        )}
      >
        {hoverNav === item.id && !isActive && (
          <motion.span layoutId="nav-hover" className="absolute inset-0 rounded-lg bg-accent"
            transition={{ type: "spring", bounce: 0, duration: 0.25 }} />
        )}
        {isActive && (
          <motion.span layoutId="nav-ativo" className="absolute inset-0 rounded-lg bg-lone-brand-bg-soft ring-1 ring-inset ring-primary/35"
            transition={{ type: "spring", bounce: 0.12, duration: 0.4 }}>
            <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-lone-brand-soft" />
          </motion.span>
        )}
        <Icon size={15} strokeWidth={isActive ? 2.2 : 1.8}
          className={cn("relative shrink-0", isActive ? "text-lone-brand-soft" : "text-muted-foreground group-hover:text-foreground")} />
        <span className="relative flex-1 truncate text-[13px] font-medium leading-none">{item.rotulo}</span>
        {badge > 0 && (
          <span className={cn(
            "relative shrink-0 min-w-[20px] rounded-md px-1.5 py-0.5 text-center text-[10px] font-semibold tabular-nums",
            isActive ? "bg-primary text-primary-foreground" : "bg-muted text-foreground/80",
          )}>
            {badge}
          </span>
        )}
      </button>
    );
  }

  // ── Área recolhida (só ícone) ─────────────────────────────────
  function renderAreaRecolhida(g: GrupoMenu) {
    const naArea = grupoAtivoId === g.id;
    const Icon = g.icone;
    const dica = g.itens.length > 1 ? `${g.rotulo}: ${g.itens.map((i) => i.rotulo).join(" · ")}` : g.rotulo;
    return (
      <button
        key={g.id}
        onClick={() => clicarAreaRecolhida(g)}
        onMouseEnter={() => setHoverNav(g.id)}
        title={dica}
        aria-current={naArea ? "page" : undefined}
        className={cn(
          "relative shrink-0 w-10 h-10 rounded-xl flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring group",
          g.id === "sistema" && "mt-auto",
          naArea ? "text-sidebar-accent-foreground" : "text-muted-foreground hover:text-foreground",
        )}
      >
        {hoverNav === g.id && !naArea && (
          <motion.span layoutId="nav-hover" className="absolute inset-0 rounded-xl bg-accent"
            transition={{ type: "spring", bounce: 0, duration: 0.3 }} />
        )}
        {naArea && (
          <motion.span layoutId="nav-ativo" className="absolute inset-0 rounded-xl bg-lone-brand-bg-soft ring-1 ring-inset ring-primary/40"
            transition={{ type: "spring", bounce: 0.15, duration: 0.45 }}>
            <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-lone-brand-soft" />
          </motion.span>
        )}
        <Icon size={17} strokeWidth={naArea ? 2.2 : 1.7}
          className={cn("relative shrink-0", naArea && "text-lone-brand-soft")} />
      </button>
    );
  }

  // ── Render ────────────────────────────────────────────────────
  // MENU ÚNICO (dez/2026): antes eram três navegações ao mesmo tempo — rail de ícones, painel
  // secundário com as subtelas e as abas da página. Agora é uma coluna só: a área vira título e as
  // telas dela ficam listadas embaixo. As abas de cada tela moram na própria tela (a barra de abas
  // que ela já tinha), e não mais no menu.
  return (
    <>
      <LeitorDaBusca onChange={setBusca} />

      {mobileOpen && (
        <div
          className="lg:hidden fixed inset-0 z-40 bg-overlay backdrop-blur-sm"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside className={cn(
        "tema-escuro fixed left-0 top-0 bottom-0 z-50 flex flex-col py-4 bg-sidebar text-sidebar-foreground border-r border-sidebar-border transition-all duration-[400ms]",
        "ease-[cubic-bezier(0.16,1,0.3,1)]",
        comNomes ? "w-[232px] px-3" : "w-[72px] items-center",
        mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
      )}>
        {/* Topo: logo + recolher */}
        <div className={cn("flex shrink-0 items-center", comNomes ? "justify-between px-1" : "flex-col gap-2")}>
          <Link href="/" aria-label="Lone Mídia — início"
            className="group flex items-center gap-2.5 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-sidebar-accent ring-1 ring-sidebar-border transition-all duration-300 group-hover:ring-primary/50 group-hover:-rotate-6">
              <img src="/brand/logo-mark-on-dark.png" alt="" width={192} height={239} className="h-auto w-[16px]" />
            </span>
            {comNomes && <span className="text-sm font-semibold tracking-tight text-foreground">Lone OS</span>}
          </Link>
          <button
            onClick={() => setExpanded(!expanded)}
            className="hidden lg:flex w-8 h-8 rounded-lg items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-all"
            title={expanded ? "Recolher menu" : "Mostrar os nomes"}
            aria-label={expanded ? "Recolher menu" : "Mostrar os nomes"}
          >
            {expanded ? <PanelLeftClose size={14} /> : <PanelLeft size={14} />}
          </button>
        </div>

        <nav aria-label="Menu principal" onMouseLeave={() => setHoverNav(null)} className={cn(
          "mt-4 flex flex-1 min-h-0 flex-col overflow-y-auto overscroll-contain no-scrollbar pb-2",
          comNomes ? "w-full gap-3.5" : "items-center gap-1",
        )}>
          {comNomes
            ? grupos.map((g) => (
                <div key={g.id} className={cn("flex flex-col gap-0.5", g.id === "sistema" && "mt-auto")}>
                  {/* Área com uma tela só (Início) não repete o nome como título. */}
                  {g.itens.length > 1 && (
                    <p className="px-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground/80">
                      {g.rotulo}
                    </p>
                  )}
                  {g.itens.map(renderItem)}
                </div>
              ))
            : grupos.map(renderAreaRecolhida)}
        </nav>

        {/* Pessoa logada (computador); no celular, os controles da conta. */}
        <div className={cn("shrink-0 border-t border-sidebar-border pt-3", comNomes ? "w-full" : "flex flex-col items-center")}>
          <div className="lg:hidden flex items-center gap-1 pb-2">
            <button
              onClick={() => { setMobileOpen(false); window.dispatchEvent(new Event(ABRIR_BUSCA)); }}
              className="w-9 h-9 rounded-xl flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-all"
              title="Buscar" aria-label="Buscar"
            >
              <Search size={15} />
            </button>
            <ThemeToggle variant="icon" />
            <button
              onClick={() => { irPara({ href: "/settings" }); setMobileOpen(false); }}
              className="w-9 h-9 rounded-xl flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-all"
              title="Configurações" aria-label="Configurações"
            >
              <Settings size={15} />
            </button>
            <button
              onClick={logout}
              className="w-9 h-9 rounded-xl flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-lone-danger-bg transition-all"
              title="Sair" aria-label="Sair"
            >
              <LogOut size={15} />
            </button>
          </div>
          {comNomes ? (
            <div className="flex items-center gap-2.5 px-1.5">
              <FotoPessoa perfil={currentProfile} size={30} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12px] font-semibold leading-none text-foreground">{currentProfile.name}</p>
                <p className="mt-1 text-[10px] uppercase tracking-wide text-muted-foreground">{roleLabel}</p>
              </div>
            </div>
          ) : (
            <FotoPessoa perfil={currentProfile} size={32} />
          )}
        </div>
      </aside>
    </>
  );
}
