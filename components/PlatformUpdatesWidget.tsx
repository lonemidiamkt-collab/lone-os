"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles, X, ArrowRight, GitBranch } from "lucide-react";
import { useRole } from "@/lib/context/RoleContext";
import { toast } from "sonner";
import { chamar } from "@/lib/api/chamar";

interface Update {
  id: string;
  title: string;
  description: string;
  category: string;
  icon: string | null;
  created_at: string;
  read: boolean;
}

// Novidades não lidas na home. O "lido" mora no servidor (user_read_updates), que vale em
// qualquer aparelho; se gravar falhar, a novidade volta e a pessoa é avisada.
export default function PlatformUpdatesWidget() {
  const { currentProfile } = useRole();
  const userEmail = (currentProfile?.email || "").toLowerCase();
  const [updates, setUpdates] = useState<Update[]>([]);
  const [loading, setLoading] = useState(true);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!userEmail) return;
    chamar<{ updates?: Update[] }>("/api/platform-updates").then((r) => {
      // Falha ao carregar só esconde o aviso (é um extra da home), mas não finge "nada novo" no log.
      if (r.ok) setUpdates(r.data?.updates ?? []);
      else console.warn("[novidades] não carregou:", r.erro);
      setLoading(false);
    });
  }, [userEmail]);

  const unread = updates.filter((u) => !u.read);

  const markAllRead = async () => {
    if (unread.length === 0) return;
    const ids = unread.map((u) => u.id);
    setDismissed(true);
    const r = await chamar("/api/platform-updates", { action: "mark_read", update_ids: ids });
    if (!r.ok) {
      setDismissed(false);
      toast.error(`Não consegui marcar como lido: ${r.erro}`);
      return;
    }
    setUpdates((prev) => prev.map((u) => (ids.includes(u.id) ? { ...u, read: true } : u)));
  };

  if (loading || dismissed || unread.length === 0) return null;

  // Dez/2026: uma linha só. Antes era um bloco de ~350px no topo do Início, empurrando o que é para
  // fazer hoje para baixo da dobra.
  const ultima = unread[0];
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-card/60 px-3.5 py-2.5 animate-fade-in">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/15">
        <Sparkles size={14} className="text-primary" aria-hidden />
      </span>
      <p className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
        <span className="font-semibold text-foreground">
          {unread.length} {unread.length === 1 ? "novidade" : "novidades"} no Lone OS
        </span>
        <span aria-hidden> · </span>
        {ultima.title}
      </p>
      <Link
        href="/sobre#changelog"
        className="hidden shrink-0 items-center gap-1 text-[12px] font-medium text-primary hover:underline sm:inline-flex"
      >
        <GitBranch size={11} aria-hidden /> Ver todas <ArrowRight size={11} aria-hidden />
      </Link>
      <button
        onClick={markAllRead}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        title="Marcar tudo como lido"
        aria-label="Marcar tudo como lido"
      >
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}
