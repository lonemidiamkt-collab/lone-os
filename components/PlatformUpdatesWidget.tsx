"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles, X, ArrowRight, ChevronDown, Wrench, AlertTriangle, TrendingUp } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useRole } from "@/lib/context/RoleContext";
import { authedFetch } from "@/lib/supabase/authed-fetch";

interface Update {
  id: string;
  title: string;
  description: string;
  category: string;
  icon: string | null;
  created_at: string;
  read: boolean;
}

// O banco guarda um emoji em platform_updates.icon; na interface usamos só ícone neutro por categoria.
const CATEGORY_ICON: Record<string, { icon: LucideIcon; label: string }> = {
  feature:     { icon: Sparkles,      label: "Novidade" },
  improvement: { icon: TrendingUp,    label: "Melhoria" },
  fix:         { icon: Wrench,        label: "Correção" },
  breaking:    { icon: AlertTriangle, label: "Mudança importante" },
};

/**
 * Novidades do Lone OS — uma linha compacta no dashboard ("5 novidades · título e mais 4").
 * "Ver" expande a lista; "Marcar como lido" grava a leitura (mesma API de antes) e some.
 */
export default function PlatformUpdatesWidget() {
  const { currentProfile } = useRole();
  const userEmail = (currentProfile?.email || "").toLowerCase();
  const [updates, setUpdates] = useState<Update[]>([]);
  const [loading, setLoading] = useState(true);
  const [dismissed, setDismissed] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!userEmail) return;
    // GET usa session do Authorization header pra derivar user_email
    authedFetch("/api/platform-updates")
      .then((r) => r.json())
      .then((data) => { setUpdates(data.updates ?? []); })
      .finally(() => setLoading(false));
  }, [userEmail]);

  const unread = updates.filter((u) => !u.read);

  const markAllRead = async () => {
    if (unread.length === 0) return;
    await authedFetch("/api/platform-updates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "mark_read",
        update_ids: unread.map((u) => u.id),
      }),
    });
    setUpdates((prev) => prev.map((u) => ({ ...u, read: true })));
    setDismissed(true);
  };

  if (loading || dismissed || unread.length === 0) return null;

  const first = unread[0];
  const rest = unread.length - 1;

  return (
    <div className="rounded-xl border border-border bg-card animate-fade-in">
      <div className="flex items-center gap-3 px-3.5 py-2.5 min-h-[44px]">
        <Sparkles size={15} className="text-brand shrink-0" aria-hidden="true" />
        <p className="flex-1 min-w-0 text-[13px] text-muted-foreground truncate">
          <span className="font-medium text-foreground">
            {unread.length} {unread.length === 1 ? "novidade" : "novidades"} no Lone OS
          </span>
          <span className="hidden sm:inline">
            {" · "}{first.title}{rest > 0 ? ` e mais ${rest}` : ""}
          </span>
        </p>
        <button
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-1 text-xs font-medium text-brand hover:text-foreground transition-colors shrink-0"
          aria-expanded={expanded}
        >
          {expanded ? "Ocultar" : "Ver"}
          <ChevronDown size={13} className={`transition-transform ${expanded ? "rotate-180" : ""}`} />
        </button>
        <button
          onClick={markAllRead}
          className="hidden sm:inline text-xs text-muted-foreground hover:text-foreground transition-colors shrink-0"
        >
          Marcar como lido
        </button>
        <button
          onClick={markAllRead}
          className="sm:hidden w-7 h-7 -mr-1 rounded-lg hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors shrink-0"
          title="Marcar como lido"
          aria-label="Marcar como lido"
        >
          <X size={14} />
        </button>
      </div>

      {expanded && (
        <div className="border-t border-border px-3.5 py-2">
          <ul className="divide-y divide-border/60 max-h-72 overflow-y-auto">
            {unread.map((u) => {
              const cat = CATEGORY_ICON[u.category] ?? CATEGORY_ICON.feature;
              const Icon = cat.icon;
              return (
                <li key={u.id} className="flex items-start gap-3 py-2.5">
                  <Icon size={14} className="text-muted-foreground shrink-0 mt-0.5" aria-label={cat.label} />
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-medium text-foreground">{u.title}</p>
                    <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed line-clamp-2">{u.description}</p>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex justify-end pt-2">
            <Link
              href="/sobre#changelog"
              className="flex items-center gap-1 text-xs text-brand hover:underline font-medium"
            >
              Ver histórico completo <ArrowRight size={12} />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
