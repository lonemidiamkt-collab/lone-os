"use client";

import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import {
  LayoutDashboard, TrendingUp, Instagram, Palette, Users, Lock,
  MessageCircle, Calendar, LogOut, Sun, Moon,
  ClipboardCheck, BarChart2, Wallet, Megaphone, Brain, FileText,
  ChevronLeft, Activity, Layers, AlertTriangle, Settings, Info,
  Users2, Globe, Target, Inbox, ShieldCheck, ShieldAlert, Package, Zap, PanelLeftClose, PanelLeft, Thermometer,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useRole } from "@/lib/context/RoleContext";
import MedievalAvatar, { getUserAvatar } from "@/components/MedievalAvatars";
import { Logo } from "@/components/ui/Logo";
import { useTheme } from "@/lib/context/ThemeContext";
import { useClientsStore } from "@/stores/useClientsStore";
import { useContentStore } from "@/stores/useContentStore";
import { useOperationalStore } from "@/stores/useOperationalStore";
import { useTrafficStore } from "@/stores/useTrafficStore";
import { useNav } from "@/lib/context/NavContext";
import { useState, useEffect, useMemo } from "react";

// ─── Primary nav config ────────────────────────────────────────
type NavGroup = "operacao" | "clientes" | "gestao" | "rodape";

interface PrimaryItem {
  href: string;
  icon: LucideIcon;
  label: string;
  roles: string[];
  group: NavGroup;
  hasSecondary?: boolean;
}

const ALL_ROLES = ["admin","manager","traffic","social","designer"];

const PRIMARY_NAV: PrimaryItem[] = [
  // Operação
  { href: "/",              icon: LayoutDashboard, label: "Dashboard",       group: "operacao", roles: ALL_ROLES },
  { href: "/my-work",       icon: Inbox,           label: "Meu Trabalho",    group: "operacao", roles: ALL_ROLES },
  { href: "/social",        icon: Instagram,       label: "Social",          group: "operacao", roles: ["admin","manager","social","designer"], hasSecondary: true },
  { href: "/design",        icon: Palette,         label: "Designer",        group: "operacao", roles: ["admin","manager","designer","social"], hasSecondary: true },
  { href: "/traffic",       icon: TrendingUp,      label: "Tráfego",         group: "operacao", roles: ["admin","manager","traffic"],           hasSecondary: true },
  { href: "/calendar",      icon: Calendar,        label: "Calendário",      group: "operacao", roles: ALL_ROLES },
  { href: "/communications",icon: MessageCircle,   label: "Comunicação",     group: "operacao", roles: ALL_ROLES },
  // Clientes
  { href: "/clients",       icon: Users,           label: "Clientes",        group: "clientes", roles: ["admin","manager"],                     hasSecondary: true },
  { href: "/contratos",     icon: FileText,        label: "Contratos",       group: "clientes", roles: ["admin","manager"] },
  { href: "/churn",         icon: Thermometer,     label: "Termômetro",      group: "clientes", roles: ["admin","manager"] },
  { href: "/defesa",        icon: ShieldAlert,     label: "Defesa Ativa",    group: "clientes", roles: ["admin","manager","traffic"] },
  // Gestão
  { href: "/broadcasts",    icon: Megaphone,       label: "Comunicados",     group: "gestao",   roles: ["admin","manager"] },
  { href: "/automations",   icon: Zap,             label: "Automações",      group: "gestao",   roles: ["admin","manager"] },
  { href: "/goals",         icon: Target,          label: "Metas & OKRs",    group: "gestao",   roles: ["admin","manager"] },
  { href: "/ceo",           icon: Lock,            label: "Área CEO",        group: "gestao",   roles: ["admin"] },
  // Rodapé
  { href: "/sobre",         icon: Info,            label: "Sobre o Sistema", group: "rodape",   roles: ALL_ROLES },
];

const NAV_GROUPS: { key: Exclude<NavGroup, "rodape">; title: string }[] = [
  { key: "operacao", title: "Operação" },
  { key: "clientes", title: "Clientes" },
  { key: "gestao",   title: "Gestão" },
];

// ─── Secondary nav config ──────────────────────────────────────
interface SecondaryItem {
  label: string;
  icon: LucideIcon;
  tab?: string;      // in-page tab (for pages with tab navigation)
  href?: string;     // direct route (overrides primary href)
  badgeKey?: string; // key in the badges map
}

interface SecondarySection {
  title?: string;
  items: SecondaryItem[];
}

const SECONDARY_NAV: Record<string, { title: string; sections: SecondarySection[] }> = {
  "/traffic": {
    title: "Tráfego Pago",
    sections: [
      {
        items: [
          { label: "Rotina Diária",    icon: ClipboardCheck, tab: "rotina",      badgeKey: "trafficPending" },
          { label: "Status Clientes",  icon: Users2,         tab: "status" },
          { label: "Kanban Tarefas",   icon: Layers,         tab: "kanban",      badgeKey: "trafficTasks" },
        ],
      },
      {
        title: "Verba",
        items: [
          { label: "Controle de Investimento", icon: Wallet,      tab: "investimento" },
          { label: "Anúncios Meta",            icon: Megaphone,   tab: "anuncios",   badgeKey: "activeCampaigns" },
          { label: "Saldos & Alertas",         icon: Activity,    href: "/traffic/budgets" },
        ],
      },
      {
        title: "Relatórios",
        items: [
          { label: "Relatórios Mensais",  icon: BarChart2,     tab: "relatorios" },
          { label: "Análise AI",          icon: Brain,         tab: "report" },
          { label: "Grupos dos Clientes", icon: MessageCircle, href: "/settings/grupos" },
        ],
      },
    ],
  },
  "/social": {
    title: "Social Media",
    sections: [
      {
        items: [
          { label: "Clientes",           icon: Users2,        tab: "carteira",   badgeKey: "socialClients" },
          { label: "Board de Produção",  icon: Layers,        tab: "kanban",     badgeKey: "socialPending" },
          { label: "Calendário Editorial",icon: Calendar,     tab: "calendar" },
          { label: "Inbox de Aprovação", icon: Inbox,         tab: "relatorios", badgeKey: "socialApproval" },
        ],
      },
      {
        title: "Análise",
        items: [
          { label: "Métricas",           icon: BarChart2,     tab: "metricas" },
          { label: "Entregas Mensais",   icon: Activity,      tab: "entregas" },
          { label: "Relatórios",         icon: FileText,      tab: "relatorios" },
        ],
      },
      {
        title: "Arquivos",
        items: [
          { label: "Onboarding",         icon: ClipboardCheck,tab: "onboarding", badgeKey: "socialOnboarding" },
          { label: "Acessos & Senhas",   icon: ShieldCheck,   tab: "acessos" },
          { label: "Chat Interno",       icon: MessageCircle, tab: "chat" },
        ],
      },
    ],
  },
  "/design": {
    title: "Designer",
    sections: [
      {
        items: [
          { label: "Quadro de Tarefas", icon: Layers,        tab: "requests", badgeKey: "designQueued" },
          { label: "Meus Clientes",    icon: Users,          tab: "clientes" },
          { label: "Minhas Tarefas",   icon: ClipboardCheck, tab: "kanbans" },
          { label: "Performance",      icon: Activity,       tab: "performance" },
        ],
      },
    ],
  },
  "/clients": {
    title: "Clientes",
    sections: [
      {
        items: [
          { label: "Todos os Clientes", icon: Users,         href: "/clients" },
          { label: "Em Risco",          icon: AlertTriangle, href: "/clients?filter=at_risk", badgeKey: "atRisk" },
          { label: "Objetivos",         icon: Target,        href: "/clients?filter=goals" },
        ],
      },
    ],
  },
};

// ─── Component ─────────────────────────────────────────────────

export default function Sidebar() {
  const pathname = usePathname();
  const router   = useRouter();
  const { role, currentProfile, roleLabel, logout } = useRole();
  const { theme, toggleTheme } = useTheme();
  const clients = useClientsStore((s) => s.clients);
  const contentCards = useContentStore((s) => s.contentCards);
  const designRequests = useContentStore((s) => s.designRequests);
  const tasks = useOperationalStore((s) => s.tasks);
  const onboarding = useOperationalStore((s) => s.onboarding);
  const trafficRoutineChecks = useTrafficStore((s) => s.trafficRoutineChecks);
  const { secondaryOpen, setSecondaryOpen, setPendingTab, currentTab, mobileOpen, setMobileOpen, sidebarCollapsed, setSidebarCollapsed } = useNav();

  const visibleItems = useMemo(
    () => PRIMARY_NAV.filter((item) => item.roles.includes(role)),
    [role]
  );

  // Which primary item matches the current route
  const matchedHref = useMemo(
    () =>
      visibleItems.find((item) =>
        item.href === "/" ? pathname === "/" : pathname.startsWith(item.href)
      )?.href ?? null,
    [pathname, visibleItems]
  );

  // Track which section is "active" in the secondary sidebar
  const [activePrimary, setActivePrimary] = useState<string | null>(null);

  // Auto-open/close secondary based on current route
  useEffect(() => {
    if (matchedHref && SECONDARY_NAV[matchedHref]) {
      setActivePrimary(matchedHref);
      setSecondaryOpen(true);
    } else {
      setActivePrimary(matchedHref);
      setSecondaryOpen(false);
    }
  }, [matchedHref]); // eslint-disable-line react-hooks/exhaustive-deps

  const secondaryConfig = activePrimary ? SECONDARY_NAV[activePrimary] : null;

  // Menu principal: expandido (ícone + nome) por padrão; recolhido só se o usuário preferir.
  // Quando o módulo tem painel secundário aberto (/social, /traffic, /design, /clients), o menu
  // principal recolhe sozinho para ícones: um painel de navegação largo de cada vez.
  const secondaryVisible = !!(secondaryOpen && secondaryConfig);
  const expanded = !secondaryVisible && (!sidebarCollapsed || mobileOpen);

  function toggleCollapsed() {
    if (secondaryVisible) {
      // Pedir o menu completo numa página com painel: fecha o painel e expande.
      setSecondaryOpen(false);
      setSidebarCollapsed(false);
    } else {
      setSidebarCollapsed(!sidebarCollapsed);
    }
  }

  const footerItems = visibleItems.filter((i) => i.group === "rodape");
  const groupedItems = NAV_GROUPS
    .map((g) => ({ ...g, items: visibleItems.filter((i) => i.group === g.key) }))
    .filter((g) => g.items.length > 0);

  // ── Badge values ──────────────────────────────────────────────
  const today          = new Date().toISOString().slice(0, 10);
  const activeClients  = clients.filter((c) => c.status !== "onboarding");
  const todayChecks    = trafficRoutineChecks.filter((c) => c.date === today);
  const trafficPending = activeClients.filter(
    (c) => !todayChecks.some((ch) => ch.clientId === c.id && ch.type === "support")
  ).length;
  const trafficTasks   = tasks.filter((t) => t.role === "traffic" && t.status !== "done").length;
  const atRisk         = clients.filter((c) => c.status === "at_risk").length;

  // Social badges
  const socialClients     = clients.filter((c) => c.assignedSocial).length;
  const socialPending     = contentCards.filter(
    (c) => !["scheduled", "published"].includes(c.status)
  ).length;
  const socialApproval    = contentCards.filter(
    (c) => c.status === "approval" || c.status === "client_approval"
  ).length;
  const socialOnboarding  = Object.values(onboarding).reduce(
    (sum, items) => sum + items.filter((it) => !it.completed).length, 0
  );

  // Design badges
  const designQueued = designRequests.filter((r) => r.status === "queued").length;

  const badges: Record<string, number> = {
    trafficPending,
    trafficTasks,
    atRisk,
    socialClients,
    socialPending,
    socialApproval,
    socialOnboarding,
    designQueued,
  };

  // ── Interaction handlers ──────────────────────────────────────
  function handlePrimaryClick(item: PrimaryItem) {
    if (item.hasSecondary && SECONDARY_NAV[item.href]) {
      if (activePrimary === item.href) {
        // Em sub-rota (ex: /traffic/budgets): navega pra rota base
        // Na rota base exata: apenas toggle do secondary
        if (pathname !== item.href) {
          router.push(item.href);
        } else {
          setSecondaryOpen(!secondaryOpen);
        }
      } else {
        setActivePrimary(item.href);
        setSecondaryOpen(true);
        if (!pathname.startsWith(item.href)) {
          router.push(item.href);
        }
      }
    } else {
      setActivePrimary(item.href);
      setSecondaryOpen(false);
      router.push(item.href);
    }
    setMobileOpen(false);
  }

  function handleSecondaryItemClick(item: SecondaryItem) {
    const targetHref = item.href ?? activePrimary ?? "/";
    const targetPath = targetHref.split("?")[0];
    if (item.tab) {
      setPendingTab(item.tab);
      // Usa match exato: /traffic/budgets !== /traffic → navega
      // startsWith causava freeze ao ficar em sub-rotas como /traffic/budgets
      if (pathname !== targetPath) {
        router.push(targetHref);
      }
    } else {
      router.push(targetHref);
    }
    setMobileOpen(false);
  }

  function renderPrimaryItem(item: PrimaryItem) {
    const isPage    = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
    const isSection = activePrimary === item.href && secondaryOpen;
    const Icon      = item.icon;
    return (
      <button
        key={item.href}
        onClick={() => handlePrimaryClick(item)}
        title={expanded ? undefined : item.label}
        aria-label={expanded ? undefined : item.label}
        aria-current={isPage ? "page" : undefined}
        className={cn(
          "relative shrink-0 rounded-lg flex items-center transition-colors duration-150 group",
          expanded ? "w-full gap-3 px-3 h-9" : "w-10 h-9 justify-center",
          isPage
            ? "text-foreground bg-foreground/[0.12]"
            : isSection
            ? "text-foreground bg-foreground/[0.06]"
            : "text-muted-foreground hover:text-foreground hover:bg-foreground/[0.06]"
        )}
      >
        <Icon size={17} strokeWidth={isPage ? 2.1 : 1.7} className="shrink-0" />
        {expanded && (
          <span className={cn("text-[13px] truncate", isPage ? "font-semibold text-foreground" : "font-medium text-muted-foreground group-hover:text-foreground")}>
            {item.label}
          </span>
        )}

        {/* Página ativa: filete de realce na borda esquerda */}
        {isPage && (
          <span className={cn("absolute top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-full bg-brand", expanded ? "-left-3" : "-left-4")} />
        )}

        {/* Pedidos de design na fila */}
        {item.href === "/design" && designQueued > 0 && !isPage && (
          expanded ? (
            <span className="ml-auto text-[10px] font-semibold rounded-md px-1.5 py-0.5 min-w-[20px] text-center tabular-nums bg-brand/20 text-brand">
              {designQueued}
            </span>
          ) : (
            <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-brand ring-2 ring-sidebar" />
          )
        )}
      </button>
    );
  }

  // ── Render ────────────────────────────────────────────────────
  return (
    <>
      {/* ═══════════════════════════════════════════════════════════
          PRIMARY SIDEBAR — 72 px, pitch-black, icons only
      ═══════════════════════════════════════════════════════════ */}
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="lg:hidden fixed inset-0 z-[104] bg-black/60 backdrop-blur-[2px]"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        aria-label="Menu principal"
        className={cn(
        "on-navy fixed left-0 top-0 bottom-0 z-[110] flex flex-col py-4 bg-sidebar border-r border-sidebar-border transition-[width,transform] duration-[400ms]",
        "ease-[cubic-bezier(0.16,1,0.3,1)]",
        expanded ? "w-[224px] px-3" : "w-[72px] px-0 items-center",
        mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
      )}>
        {/* Logo + recolher/expandir */}
        <div className={cn("flex shrink-0", expanded ? "items-center justify-between pl-1" : "flex-col items-center gap-1")}>
          <Link href="/" className="group flex items-center gap-2.5 min-w-0" title="Lone OS">
            <div className="w-9 h-9 flex items-center justify-center shrink-0 group-hover:scale-[1.05] transition-transform duration-300">
              <Logo className="w-8 h-8" priority white />
            </div>
            {expanded && (
              <span className="leading-none min-w-0">
                <span className="block text-[13px] font-semibold tracking-tight text-foreground">Lone OS</span>
                <span className="block text-[11px] text-muted-foreground mt-1">Lone Mídia</span>
              </span>
            )}
          </Link>
          <button
            onClick={toggleCollapsed}
            className="hidden lg:flex w-8 h-8 rounded-lg items-center justify-center text-muted-foreground hover:text-foreground hover:bg-foreground/[0.06] transition-colors shrink-0"
            title={expanded ? "Recolher menu" : "Expandir menu"}
            aria-label={expanded ? "Recolher menu" : "Expandir menu"}
          >
            {expanded ? <PanelLeftClose size={15} /> : <PanelLeft size={15} />}
          </button>
        </div>

        {/* Navegação agrupada */}
        <nav className={cn("flex flex-col flex-1 min-h-0 w-full overflow-y-auto no-scrollbar mt-4", !expanded && "items-center")}>
          {groupedItems.map((group, gi) => (
            <div key={group.key} className={cn("flex flex-col gap-0.5 w-full", !expanded && "items-center")}>
              {expanded ? (
                <p className={cn("px-3 pb-1.5 text-[11px] font-medium text-muted-foreground/80", gi > 0 ? "pt-4" : "pt-0")}>
                  {group.title}
                </p>
              ) : (
                gi > 0 && <span className="block w-6 h-px bg-foreground/[0.10] my-2" aria-hidden="true" />
              )}
              {group.items.map((item) => renderPrimaryItem(item))}
            </div>
          ))}
        </nav>

        {/* Rodapé: Sobre, Configurações, tema, sair */}
        <div className={cn("shrink-0 pt-3 mt-2 border-t border-sidebar-border w-full flex flex-col gap-0.5", !expanded && "items-center")}>
          {footerItems.map((item) => renderPrimaryItem(item))}
          {renderPrimaryItem({ href: "/settings", icon: Settings, label: "Configurações", roles: ALL_ROLES, group: "rodape" })}

          <div className={cn("flex items-center gap-0.5 mt-1.5", expanded ? "px-1" : "flex-col")}>
            {/* Recolhido: o avatar fica só no Header (menu do perfil), para caber a navegação inteira */}
            {expanded && (
              <MedievalAvatar type={getUserAvatar(currentProfile.id)} size={30} className="shrink-0" />
            )}
            {expanded && (
              <div className="flex-1 min-w-0 ml-1.5">
                <p className="text-xs font-semibold text-foreground truncate leading-none">{currentProfile.name}</p>
                <p className="text-[11px] text-muted-foreground mt-1 leading-none truncate">{roleLabel}</p>
              </div>
            )}
            <button
              onClick={toggleTheme}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-foreground/[0.06] transition-colors shrink-0"
              title={theme === "dark" ? "Modo claro" : "Modo escuro"}
              aria-label={theme === "dark" ? "Mudar para modo claro" : "Mudar para modo escuro"}
            >
              {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <button
              onClick={logout}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-lone-danger hover:bg-lone-danger/5 transition-colors shrink-0"
              title="Sair"
              aria-label="Sair"
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>

      {/* ═══════════════════════════════════════════════════════════
          SECONDARY SIDEBAR — 240 px, graphite, contextual nav
      ═══════════════════════════════════════════════════════════ */}
      <aside
        className={cn(
          "on-navy fixed left-[72px] top-0 bottom-0 z-[105] w-[240px] bg-sidebar border-r border-sidebar-border flex flex-col",
          "transition-all duration-[400ms] ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform",
          secondaryOpen && secondaryConfig
            ? "translate-x-0 opacity-100"
            : "-translate-x-full opacity-0 pointer-events-none",
          !mobileOpen && "max-lg:-translate-x-full max-lg:opacity-0 max-lg:pointer-events-none"
        )}
      >

        {secondaryConfig && (
          <>
            {/* Secondary header */}
            <div className="flex items-center justify-between px-4 pt-6 pb-4">
              <span className="text-sm font-semibold text-foreground tracking-tight">
                {secondaryConfig.title}
              </span>
              <button
                onClick={() => setSecondaryOpen(false)}
                className="w-6 h-6 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-foreground/5 transition-all"
                title="Fechar painel"
              >
                <ChevronLeft size={13} />
              </button>
            </div>

            {/* Separator */}
            <div className="h-px bg-foreground/[0.08] mx-4 mb-3" />

            {/* Sections */}
            <nav className="flex-1 overflow-y-auto px-2 pb-4 space-y-0.5">
              {secondaryConfig.sections.map((section, si) => (
                <div key={si} className={si > 0 ? "pt-4" : ""}>
                  {section.title && (
                    <p className="text-[10px] font-semibold text-muted-foreground/80 uppercase tracking-[0.1em] px-2.5 pb-2">
                      {section.title}
                    </p>
                  )}
                  {section.items.map((item, ii) => {
                    const Icon    = item.icon;
                    const badge   = item.badgeKey ? (badges[item.badgeKey] ?? 0) : 0;
                    const itemPath = item.href?.split("?")[0];
                    const isActive = item.tab
                      ? currentTab === item.tab
                      : itemPath
                      ? pathname === itemPath
                      : false;

                    return (
                      <button
                        key={ii}
                        onClick={() => handleSecondaryItemClick(item)}
                        className={cn(
                          "relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-all duration-150 ease-out group",
                          isActive
                            ? "bg-foreground/[0.10] text-foreground"
                            : "text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05]"
                        )}
                      >
                        {/* Active left accent */}
                        {isActive && (
                          <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-4 rounded-full bg-brand" />
                        )}

                        <Icon
                          size={14}
                          strokeWidth={1.8}
                          className={cn(
                            "shrink-0 transition-colors",
                            isActive ? "text-brand" : "text-muted-foreground group-hover:text-foreground"
                          )}
                        />

                        <span className={cn("text-[13px] flex-1 leading-none truncate", isActive ? "font-semibold" : "font-medium")}>
                          {item.label}
                        </span>

                        {badge > 0 && (
                          <span
                            className={cn(
                              "text-[10px] font-semibold rounded-md px-1.5 py-0.5 min-w-[20px] text-center tabular-nums shrink-0",
                              isActive
                                ? "bg-brand/20 text-brand"
                                : "bg-foreground/[0.08] text-muted-foreground"
                            )}
                          >
                            {badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>

            {/* Footer — user info */}
            <div className="px-3 py-3 border-t border-sidebar-border">
              <div className="flex items-center gap-2.5 px-2 py-2 rounded-lg hover:bg-foreground/[0.03] transition-colors cursor-default">
                <MedievalAvatar type={getUserAvatar(currentProfile.id)} size={28} />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-foreground truncate leading-none">{currentProfile.name}</p>
                  <p className="text-[10px] text-muted-foreground mt-1 leading-none">{roleLabel}</p>
                </div>
              </div>
            </div>
          </>
        )}

      </aside>
    </>
  );
}
