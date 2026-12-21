"use client";

/**
 * Conteúdo da página /dev/tokens — componente client.
 * Separado para que page.tsx possa ser um Server Component
 * e fazer o guard de autenticação server-side.
 */

import {
  KPICard,
  SectionDivider,
  TeamMemberRow,
  AlertBanner,
  PillBadge,
} from "@/components/lone-ui";
import {
  DashboardHeader,
  CriticalAlertBanner,
  QuickActions,
  TeamSection,
  WeeklyAttention,
  ClientStatusList,
} from "@/components/dashboard-v2";
import { Plus, FileText, Inbox, AlertTriangle, Clock, CheckCircle, Star } from "lucide-react";
import React from "react";

// hex = valor no tema escuro (principal). O swatch usa a CSS var, então acompanha o tema ativo.
const COLORS = [
  { label: "lone-bg-primary",  hex: "#14213D", group: "Fundos",    css: "var(--lone-bg-primary)" },
  { label: "lone-bg-card",     hex: "#1B2B50", group: "Fundos",    css: "var(--lone-bg-card)" },
  { label: "lone-bg-elevated", hex: "#21335C", group: "Fundos",    css: "var(--lone-bg-elevated)" },
  { label: "lone-border",      hex: "rgba(238,241,247,0.10)", group: "Bordas",    css: "var(--lone-border-default)" },
  { label: "lone-border-strong", hex: "rgba(238,241,247,0.20)", group: "Bordas",  css: "var(--lone-border-strong)" },
  { label: "lone-text-primary",   hex: "#EEF1F7",  group: "Texto", css: "var(--lone-text-primary)" },
  { label: "lone-text-secondary", hex: "#C5CCDB",  group: "Texto", css: "var(--lone-text-secondary)" },
  { label: "lone-text-tertiary",  hex: "#97A3BC",  group: "Texto", css: "var(--lone-text-tertiary)" },
  { label: "lone-text-disabled",  hex: "#6E7B98",  group: "Texto", css: "var(--lone-text-disabled)" },
  { label: "lone-brand",         hex: "#F4EDE0",              group: "Marca", css: "var(--lone-brand-primary)" },
  { label: "lone-brand-soft",    hex: "#9DB7FF",              group: "Marca", css: "var(--lone-brand-soft)" },
  { label: "lone-brand-bg-soft", hex: "rgba(157,183,255,0.14)", group: "Marca", css: "var(--lone-brand-bg-soft)" },
  { label: "lone-danger",  hex: "#F2817C", group: "Semântico", css: "var(--lone-danger)" },
  { label: "lone-warning", hex: "#F0B55A", group: "Semântico", css: "var(--lone-warning)" },
  { label: "lone-success", hex: "#6FD3A0", group: "Semântico", css: "var(--lone-success)" },
  { label: "lone-info",    hex: "#9DB7FF", group: "Semântico", css: "var(--lone-info)" },
];

const TYPE_SCALE = [
  { token: "lone-hero",    size: "28px", weight: "500", sample: "Hero — Título de painel" },
  { token: "lone-h1",      size: "22px", weight: "500", sample: "H1 — Cabeçalho principal" },
  { token: "lone-h2",      size: "15px", weight: "500", sample: "H2 — Seção ou card title" },
  { token: "lone-body",    size: "13px", weight: "400", sample: "Body — Texto de conteúdo padrão" },
  { token: "lone-caption", size: "11px", weight: "400", sample: "Caption — Label secundário" },
  { token: "lone-eyebrow", size: "10px", weight: "500", sample: "EYEBROW — UPPERCASE LABEL" },
];

const groups = [...new Set(COLORS.map((c) => c.group))];

export default function TokensContent() {
  return (
    <div className="min-h-screen p-8 font-inter bg-lone-bg-primary text-lone-text-primary">
      <div className="max-w-5xl mx-auto space-y-14">

        <div>
          <p className="text-lone-eyebrow text-lone-text-tertiary mb-2 tracking-[1.5px]">LONE OS</p>
          <h1 className="text-lone-hero font-medium text-lone-text-primary">Design System v2</h1>
          <p className="text-lone-body text-lone-text-secondary mt-2">
            Tokens de cor, tipografia e componentes — Onda UI-1 / Fase 0
          </p>
        </div>

        <section>
          <SectionDivider label="Paleta de Cores" badge={`${COLORS.length} tokens`} className="mb-5" />
          {groups.map((group) => (
            <div key={group} className="mb-6">
              <p className="text-lone-eyebrow text-lone-text-disabled mb-3 tracking-[1.5px]">{group}</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {COLORS.filter((c) => c.group === group).map((color) => (
                  <div key={color.label} className="rounded-lg overflow-hidden border border-lone-border">
                    <div className="h-10 w-full" style={{ background: color.css }} />
                    <div className="px-2 py-1.5 bg-lone-bg-card">
                      <p className="text-[10px] font-medium text-lone-text-primary">{color.label}</p>
                      <p className="text-[9px] font-jetbrains text-lone-text-tertiary">{color.hex}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>

        <section>
          <SectionDivider label="Tipografia — Inter" className="mb-5" />
          <div className="rounded-xl border border-lone-border bg-lone-bg-card divide-y divide-lone-border">
            {TYPE_SCALE.map((t) => (
              <div key={t.token} className="flex items-baseline gap-4 px-4 py-3">
                <span className="w-28 shrink-0 font-jetbrains text-[10px] text-lone-text-tertiary">{t.token}</span>
                <span className="shrink-0 text-[10px] text-lone-text-disabled">{t.size} / {t.weight}</span>
                <span className={`font-inter text-${t.token} text-lone-text-primary`}>{t.sample}</span>
              </div>
            ))}
          </div>
          <div className="mt-4 rounded-xl border border-lone-border bg-lone-bg-card px-4 py-4 space-y-2">
            <p className="text-lone-eyebrow text-lone-text-disabled tracking-[1.5px] mb-3">JETBRAINS MONO — dados técnicos</p>
            {[
              { label: "ID / token",        value: "act_1207177640402171" },
              { label: "Timestamp",         value: "2026-05-19 · 00:42:15 UTC" },
              { label: "Número financeiro", value: "R$ 47.823,00" },
              { label: "Versão / hash",     value: "v1 · commit 5fba76b" },
            ].map((item) => (
              <div key={item.label} className="flex items-center gap-4">
                <span className="w-40 shrink-0 font-inter text-[10px] text-lone-text-tertiary">{item.label}</span>
                <span className="font-jetbrains text-[13px] text-lone-text-secondary">{item.value}</span>
              </div>
            ))}
          </div>
        </section>

        <section>
          <SectionDivider label="KPICard" badge="8 variações" className="mb-5" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <KPICard label="Ativos"    value={34}   caption="clientes em operação" tone="default" accent />
            <KPICard label="Em risco"  value={3}    caption="precisam atenção"     tone="danger"  accent />
            <KPICard label="Alerta"    value={7}    caption="sem post esta semana" tone="warning" accent />
            <KPICard label="Entregues" value={142}  caption="posts publicados"     tone="success" accent />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
            <KPICard label="Info"       value="R$ 12.4k" caption="investido no mês" tone="info" />
            <KPICard label="Sem accent" value={8}        caption="sem barra lateral" tone="default" />
            <KPICard label="Clicável"   value={5}        caption="clique para ver"   tone="info"
                     onClick={() => alert("KPICard clicado")} />
            <KPICard label="Sem caption" value="100%" tone="success" accent />
          </div>
        </section>

        <section>
          <SectionDivider label="SectionDivider" className="mb-5" />
          <div className="space-y-4 bg-lone-bg-card rounded-xl border border-lone-border p-5">
            <SectionDivider label="Foco do dia" />
            <SectionDivider label="Equipe" badge="6 membros" />
            <SectionDivider label="Relatórios pendentes" badge="3" />
            <SectionDivider label="Seção sem badge" />
          </div>
        </section>

        <section>
          <SectionDivider label="TeamMemberRow" badge="4 variações" className="mb-5" />
          <div className="bg-lone-bg-card rounded-xl border border-lone-border px-4">
            <TeamMemberRow name="Carlos Augusto" role="Social Media" initials="CA"
              metric={{ label: "posts", value: "14", tone: "default" }} />
            <TeamMemberRow name="Pedro Henrique" role="Social Media" initials="PH"
              metric={{ label: "posts", value: "6",  tone: "warning" }} />
            <TeamMemberRow name="Ana Lima"       role="Tráfego Pago" initials="AL"
              metric={{ label: "clientes", value: "11", tone: "default" }} />
            <TeamMemberRow name="Rafael Designer" role="Designer" initials="RD"
              metric={{ label: "pendentes", value: "3", tone: "danger" }} last />
          </div>
        </section>

        <section>
          <SectionDivider label="AlertBanner" badge="4 tones" className="mb-5" />
          <div className="space-y-3">
            <AlertBanner tone="danger"
              title="3 clientes em risco crítico"
              description="Calabria Decorações, Iron Fox e Elace glass sem interação há mais de 7 dias."
              icon={<AlertTriangle size={14} className="text-lone-danger" />}
              action={{ label: "Ver clientes", onClick: () => {} }} />
            <AlertBanner tone="warning"
              title="7 clientes sem post esta semana"
              description="Posts agendados estão atrasados. Verifique o calendário editorial."
              icon={<Clock size={14} className="text-lone-warning" />}
              action={{ label: "Ver calendário", onClick: () => {} }} />
            <AlertBanner tone="success"
              title="Backup do dia confirmado"
              description="loneos_20260519_0300.dump.gz · 3.7MB · PostgreSQL"
              icon={<CheckCircle size={14} className="text-lone-success" />} />
            <AlertBanner tone="info"
              title="Novo cliente em onboarding"
              description="Atlas inc acabou de ser cadastrado. Complete o briefing para a equipe."
              icon={<span className="text-lone-info text-[14px]">ℹ</span>}
              action={{ label: "Ver onboarding", onClick: () => {} }} />
          </div>
        </section>

        <section>
          <SectionDivider label="PillBadge" badge="6 tones × 2 sizes" className="mb-5" />
          <div className="bg-lone-bg-card rounded-xl border border-lone-border p-5 space-y-4">
            <div>
              <p className="text-lone-eyebrow text-lone-text-disabled tracking-[1.5px] mb-3">SIZE SM</p>
              <div className="flex flex-wrap gap-2">
                <PillBadge tone="default">Default</PillBadge>
                <PillBadge tone="brand">Brand</PillBadge>
                <PillBadge tone="danger">Em risco</PillBadge>
                <PillBadge tone="warning">Atenção</PillBadge>
                <PillBadge tone="success">Ativo</PillBadge>
                <PillBadge tone="info">Onboarding</PillBadge>
              </div>
            </div>
            <div>
              <p className="text-lone-eyebrow text-lone-text-disabled tracking-[1.5px] mb-3">SIZE MD</p>
              <div className="flex flex-wrap gap-2">
                <PillBadge tone="default" size="md">Default</PillBadge>
                <PillBadge tone="brand"   size="md">Lone Growth</PillBadge>
                <PillBadge tone="danger"  size="md">Crítico</PillBadge>
                <PillBadge tone="warning" size="md">7+ dias sem post</PillBadge>
                <PillBadge tone="success" size="md">Bons resultados</PillBadge>
                <PillBadge tone="info"    size="md">Social Media</PillBadge>
              </div>
            </div>
            <div>
              <p className="text-lone-eyebrow text-lone-text-disabled tracking-[1.5px] mb-3">COM ÍCONE</p>
              <div className="flex flex-wrap gap-2">
                <PillBadge tone="success" icon={<span>●</span>}>Online</PillBadge>
                <PillBadge tone="danger"  icon={<span>▲</span>}>Urgente</PillBadge>
                <PillBadge tone="brand"   icon={<Star size={10} />} size="md">Premium</PillBadge>
              </div>
            </div>
          </div>
        </section>

        {/* ── Dashboard Components (Onda UI-1 Fase 1.2) ─────────────────── */}
        <section>
          <SectionDivider label="Dashboard Components" badge="Onda UI-1 Fase 1.2" className="mb-6" />

          {/* DashboardHeader */}
          <div className="mb-8">
            <p className="text-lone-eyebrow text-lone-text-disabled tracking-[1.5px] mb-3">DASHBOARDHEADER</p>
            <div className="rounded-xl border border-lone-border bg-lone-bg-card p-5 space-y-4">
              <DashboardHeader
                title="Dashboard"
                subtitle="Visão 360° da operação"
                eyebrow="LONE OS"
                userName="Roberto Lino"
                dateLabel="Seg, 19 mai 2026"
              />
              <div className="border-t border-lone-border pt-4">
                <DashboardHeader
                  title="Dashboard"
                  subtitle="Painel de Roberto"
                />
              </div>
            </div>
          </div>

          {/* CriticalAlertBanner */}
          <div className="mb-8">
            <p className="text-lone-eyebrow text-lone-text-disabled tracking-[1.5px] mb-3">CRITICALALERTBANNER</p>
            <div className="space-y-3">
              <CriticalAlertBanner
                alerts={[
                  { type: "clients_at_risk",    count: 3, href: "/clients?filter=at_risk" },
                  { type: "stuck_cards",         count: 5, href: "/social" },
                  { type: "urgent_tasks",        count: 2, href: "/calendar" },
                  { type: "expiring_contracts",  count: 1, href: "/clients" },
                ]}
              />
              <CriticalAlertBanner
                alerts={[
                  { type: "pending_approval", count: 4, href: "/social" },
                ]}
              />
              <div className="rounded-xl border border-lone-border bg-lone-bg-card p-3">
                <p className="text-lone-caption font-inter text-lone-text-disabled text-center">
                  Quando count = 0 em todos: componente não renderiza (null)
                </p>
              </div>
            </div>
          </div>

          {/* QuickActions */}
          <div className="mb-8">
            <p className="text-lone-eyebrow text-lone-text-disabled tracking-[1.5px] mb-3">QUICKACTIONS</p>
            <div className="rounded-xl border border-lone-border bg-lone-bg-card p-5 space-y-4">
              <QuickActions
                actions={[
                  { id: "task",   label: "Nova Tarefa",  href: "/calendar",  variant: "primary",    icon: <Plus size={12} /> },
                  { id: "card",   label: "Novo Card",    href: "/social",    variant: "secondary",  icon: <FileText size={12} /> },
                  { id: "work",   label: "Meu Trabalho", href: "/my-work",   variant: "secondary",  icon: <Inbox size={12} /> },
                ]}
              />
              <QuickActions
                label=""
                actions={[
                  { id: "a", label: "Sem label", href: "#", variant: "secondary" },
                  { id: "b", label: "Primário",  href: "#", variant: "primary" },
                ]}
              />
            </div>
          </div>

          {/* TeamSection */}
          <div className="mb-8">
            <p className="text-lone-eyebrow text-lone-text-disabled tracking-[1.5px] mb-3">TEAMSECTION</p>
            <TeamSection
              socialTeam={[
                { name: "Carlos Melo",    clientCount: 11, published: 14, inPipeline: 6 },
                { name: "Mariana Costa",  clientCount: 8,  published: 9,  inPipeline: 4 },
              ]}
              trafficTeam={[
                { name: "Ana Lima",   clientCount: 9,  supportDone: 9,  supportTotal: 9 },
                { name: "Pedro Alves", clientCount: 10, supportDone: 6, supportTotal: 10 },
              ]}
            />
          </div>

          {/* WeeklyAttention */}
          <div className="mb-8">
            <p className="text-lone-eyebrow text-lone-text-disabled tracking-[1.5px] mb-3">WEEKLYATTENTION</p>
            <WeeklyAttention
              clients={[
                { id: "1", name: "Calabria Decorações", industry: "Decoração",   reason: "both" },
                { id: "2", name: "Iron Fox",             industry: "Pet Shop",    reason: "no_kanban_7d" },
                { id: "3", name: "Araruama Tintas",      industry: "Tintas",      reason: "no_posts" },
                { id: "4", name: "Elace Glass",          industry: "Vidraçaria",  reason: "both" },
              ]}
            />
          </div>

          {/* ClientStatusList */}
          <div className="mb-8">
            <p className="text-lone-eyebrow text-lone-text-disabled tracking-[1.5px] mb-3">CLIENTSTATUSLIST</p>
            <ClientStatusListPreview />
          </div>
        </section>

        <div className="border-t border-lone-border pt-6 text-center">
          <p className="text-lone-caption text-lone-text-disabled">
            Lone OS Design System v2 · Onda UI-1 Fase 1.2 · 2026-05-19
          </p>
        </div>

      </div>
    </div>
  );
}

function ClientStatusListPreview() {
  const [filter, setFilter] = React.useState<import("@/components/dashboard-v2").StatusFilterValue>("all");

  const ALL_CLIENTS: import("@/components/dashboard-v2").ClientRowData[] = [
    { id: "1", name: "Madeirão Móveis",      status: "good",       postsThisMonth: 11, postsGoal: 12, assignedTraffic: "Ana Lima",   assignedSocial: "Carlos Melo" },
    { id: "2", name: "Calabria Decorações",  status: "average",    postsThisMonth: 4,  postsGoal: 12, assignedTraffic: "Pedro Alves", assignedSocial: "Mariana Costa" },
    { id: "3", name: "Iron Fox",             status: "at_risk",    postsThisMonth: 0,  postsGoal: 8,  assignedTraffic: "Ana Lima",   assignedSocial: "Carlos Melo" },
    { id: "4", name: "Atlas Inc",            status: "onboarding", postsThisMonth: 0,  postsGoal: 12, assignedTraffic: "Pedro Alves", assignedSocial: "Mariana Costa" },
    { id: "5", name: "Dinheo Cell",          status: "good",       postsThisMonth: 14, postsGoal: 12, assignedTraffic: "Ana Lima",   assignedSocial: "Carlos Melo" },
  ];

  const filtered = filter === "all" ? ALL_CLIENTS : ALL_CLIENTS.filter((c) => c.status === filter);

  return (
    <ClientStatusList
      clients={filtered}
      totalCount={ALL_CLIENTS.length}
      statusFilter={filter}
      onFilterChange={setFilter}
    />
  );
}
