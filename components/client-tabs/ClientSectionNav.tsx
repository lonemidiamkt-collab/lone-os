"use client";

// Navegação da ficha do cliente (/clients/[id]): poucas abas principais e, dentro delas,
// uma sub-navegação discreta (pílulas). As "folhas" (leaf) são as antigas abas — a URL
// continua usando ?tab=<folha>, então links antigos (ex.: ?tab=contratos, ?tab=onboarding)
// abrem a aba nova + sub-aba correspondente.

import type { ElementType } from "react";
import {
  LayoutDashboard, Contact, TrendingUp, Workflow, FileSignature, Globe, ListChecks,
} from "lucide-react";

export const CLIENT_LEAVES = [
  "overview", "dados", "briefing", "resultados", "analise-ia", "reports",
  "tasks", "content", "historico", "chat", "wallet", "contratos", "portal", "onboarding",
] as const;
export type ClientLeaf = (typeof CLIENT_LEAVES)[number];

export type ClientGroupId = "overview" | "onboarding" | "cadastro" | "resultados" | "operacao" | "contratos" | "portal";

export interface ClientSubItem { id: ClientLeaf; label: string; badge?: string | number | null; dot?: boolean }
export interface ClientGroup { id: ClientGroupId; label: string; icon: ElementType; items: ClientSubItem[]; badge?: string | null }

// Apelidos aceitos em ?tab= (nomes das abas novas e variações em português)
const ALIASES: Record<string, ClientLeaf> = {
  "visao-geral": "overview", cadastro: "dados", acessos: "dados", "dados-cadastrais": "dados",
  analise: "analise-ia", ia: "analise-ia", relatorios: "reports",
  operacao: "tasks", tarefas: "tasks", conteudo: "content", timeline: "historico",
  reunioes: "chat", "creative-wallet": "wallet",
};

export function resolveLeafParam(raw: string | null | undefined): ClientLeaf | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase();
  if ((CLIENT_LEAVES as readonly string[]).includes(key)) return key as ClientLeaf;
  return ALIASES[key] ?? null;
}

export function buildClientGroups(opts: {
  isAdmin: boolean;
  isOnboarding: boolean;
  obProgress: number | null;
  hasBriefing: boolean;
  timelineCount: number;
}): ClientGroup[] {
  const { isAdmin, isOnboarding, obProgress, hasBriefing, timelineCount } = opts;
  const groups: ClientGroup[] = [
    { id: "overview", label: "Visão geral", icon: LayoutDashboard, items: [{ id: "overview", label: "Visão geral" }] },
  ];
  // Onboarding vira aba principal só enquanto o cliente está em onboarding;
  // depois disso o checklist fica como registro dentro de Cadastro.
  if (isOnboarding) {
    groups.push({
      id: "onboarding", label: "Onboarding", icon: ListChecks,
      items: [{ id: "onboarding", label: "Onboarding" }],
      badge: obProgress !== null ? `${obProgress}%` : null,
    });
  }
  groups.push({
    id: "cadastro", label: "Cadastro", icon: Contact,
    items: [
      { id: "dados", label: "Dados e acessos" },
      { id: "briefing", label: "Briefing", dot: hasBriefing },
      ...(!isOnboarding ? [{ id: "onboarding" as ClientLeaf, label: "Onboarding" }] : []),
    ],
  });
  groups.push({
    id: "resultados", label: "Resultados", icon: TrendingUp,
    items: [
      { id: "resultados", label: "Indicadores" },
      { id: "analise-ia", label: "Análise de IA" },
      ...(isAdmin ? [{ id: "reports" as ClientLeaf, label: "Relatórios quinzenais" }] : []),
    ],
  });
  groups.push({
    id: "operacao", label: "Operação", icon: Workflow,
    items: [
      { id: "tasks", label: "Tarefas" },
      { id: "content", label: "Conteúdo" },
      { id: "historico", label: "Histórico", badge: timelineCount > 0 ? timelineCount : null },
      { id: "chat", label: "Chat e reuniões" },
      ...(isAdmin ? [{ id: "wallet" as ClientLeaf, label: "Creative Wallet" }] : []),
    ],
  });
  if (isAdmin) {
    groups.push({ id: "contratos", label: "Contratos", icon: FileSignature, items: [{ id: "contratos", label: "Contratos" }] });
    groups.push({ id: "portal", label: "Portal", icon: Globe, items: [{ id: "portal", label: "Portal" }] });
  }
  return groups;
}

export function groupOfLeaf(groups: ClientGroup[], leaf: ClientLeaf): ClientGroup | undefined {
  return groups.find((g) => g.items.some((i) => i.id === leaf));
}

interface NavProps {
  groups: ClientGroup[];
  activeLeaf: ClientLeaf;
  onSelectGroup: (g: ClientGroup) => void;
  onSelectLeaf: (leaf: ClientLeaf) => void;
}

export default function ClientSectionNav({ groups, activeLeaf, onSelectGroup, onSelectLeaf }: NavProps) {
  const activeGroup = groupOfLeaf(groups, activeLeaf) ?? groups[0];
  const showSub = activeGroup.items.length > 1;

  return (
    <div className="mb-5 space-y-3">
      {/* Abas principais */}
      <div role="tablist" aria-label="Seções do cliente"
        className="grid grid-cols-3 gap-1 rounded-xl bg-muted/50 p-1 sm:flex sm:gap-0.5 sm:rounded-none sm:bg-transparent sm:p-0 sm:border-b sm:border-border">
        {groups.map((g) => {
          const active = g.id === activeGroup.id;
          const Icon = g.icon;
          return (
            <button
              key={g.id}
              role="tab"
              aria-selected={active}
              onClick={() => onSelectGroup(g)}
              className={`flex items-center justify-center gap-1.5 whitespace-nowrap text-xs sm:text-sm font-medium transition-colors
                rounded-lg px-2 py-2 sm:rounded-none sm:px-4 sm:py-2.5 sm:border-b-2 sm:-mb-px
                ${active
                  ? "bg-card text-foreground shadow-sm sm:bg-transparent sm:shadow-none sm:border-brand sm:text-brand"
                  : "text-muted-foreground hover:text-foreground sm:border-transparent"}`}
            >
              <Icon size={14} className="hidden sm:block shrink-0" />
              {g.label}
              {g.badge && (
                <span className="text-[10px] tabular-nums bg-brand/15 text-brand px-1.5 py-0.5 rounded-full">{g.badge}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Sub-navegação da aba agrupada */}
      {showSub && (
        <div role="tablist" aria-label={`Seções de ${activeGroup.label}`} className="flex flex-wrap gap-1.5">
          {activeGroup.items.map((item) => {
            const active = item.id === activeLeaf;
            return (
              <button
                key={item.id}
                role="tab"
                aria-selected={active}
                onClick={() => onSelectLeaf(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "border-brand/40 bg-brand/10 text-brand"
                    : "border-border text-muted-foreground hover:text-foreground hover:bg-accent"
                }`}
              >
                {item.label}
                {item.dot && <span className="inline-block w-1.5 h-1.5 rounded-full bg-brand" aria-label="preenchido" />}
                {item.badge != null && (
                  <span className={`text-[10px] tabular-nums px-1.5 rounded-full ${active ? "bg-brand/20" : "bg-muted"}`}>{item.badge}</span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
