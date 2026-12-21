"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronRight, KeyRound } from "lucide-react";
import { getMetaHealth, type MetaHealthData } from "@/lib/actions/metaHealth";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import { useRole } from "@/lib/context/RoleContext";
import { MetaHealthDetailsModal, META_STATUS_CONFIG, fmtMetaDate } from "@/components/MetaHealthCard";

// O Header é montado em cada página: guarda o resultado por 5 min para não consultar a cada troca de rota.
const TTL_MS = 5 * 60_000;
let cache: { at: number; data: MetaHealthData | null; critical: boolean } | null = null;
let inflight: Promise<{ data: MetaHealthData | null; critical: boolean }> | null = null;

async function loadMetaStatus() {
  if (cache && Date.now() - cache.at < TTL_MS) return cache;
  if (!inflight) {
    inflight = Promise.all([
      getMetaHealth().catch(() => null),
      authedFetch("/api/system/meta-token-status")
        .then((r) => (r.ok ? r.json() : { critical: false }))
        .then((d) => d?.critical === true)
        .catch(() => false),
    ]).then(([data, critical]) => {
      cache = { at: Date.now(), data, critical };
      inflight = null;
      return cache;
    });
  }
  return inflight;
}

/**
 * Indicador compacto da integração Meta no Header (antes era um card no topo do dashboard).
 * Ponto colorido + "Meta"; clique abre um resumo (token, último sync), o atalho para
 * Integrações e os detalhes completos. Só admin/gerente — mesmo público do card antigo.
 */
export default function MetaStatusIndicator() {
  const { role } = useRole();
  const canSee = role === "admin" || role === "manager";
  const [data, setData] = useState<MetaHealthData | null>(cache?.data ?? null);
  const [critical, setCritical] = useState(cache?.critical ?? false);
  const [open, setOpen] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!canSee) return;
    let alive = true;
    loadMetaStatus().then((r) => { if (alive) { setData(r.data); setCritical(r.critical); } });
    return () => { alive = false; };
  }, [canSee]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  if (!canSee || !data) return null;

  const status = critical ? "red" : data.status;
  const cfg = META_STATUS_CONFIG[status];
  const days = data.token_status.days_until_expiry;
  const daysLabel = days === null ? "sem data" : days < 0 ? "expirado" : `${days}d restantes`;

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="h-9 rounded-xl bg-card border border-border flex items-center gap-1.5 px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent transition-all"
        title={`Meta API — ${cfg.label}`}
        aria-label={`Integração Meta: ${cfg.label}`}
        aria-expanded={open}
      >
        <span className="relative flex w-2 h-2">
          {status !== "green" && <span className="absolute inset-0 rounded-full animate-ping opacity-60" style={{ background: cfg.dot }} />}
          <span className="relative w-2 h-2 rounded-full" style={{ background: cfg.dot }} />
        </span>
        <span className="hidden sm:inline">Meta</span>
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-72 bg-popover border border-border rounded-xl shadow-[0_12px_32px_-12px_rgba(12,21,41,0.35)] z-[200] p-4 animate-fade-in">
          <div className="flex items-center gap-2 mb-3">
            <span className="w-2 h-2 rounded-full shrink-0" style={{ background: cfg.dot }} />
            <p className="text-sm font-semibold text-foreground">Meta API</p>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-md ml-auto" style={{ color: cfg.dot, background: cfg.bg }}>
              {cfg.label}
            </span>
          </div>

          {critical && (
            <div className="flex items-start gap-2 rounded-lg bg-lone-danger/10 border border-lone-danger/30 px-3 py-2 mb-3">
              <KeyRound size={13} className="text-lone-danger shrink-0 mt-0.5" />
              <p className="text-[11px] text-foreground leading-snug">
                Token Meta Ads expirando. As sincronizações de saldo e relatórios de tráfego vão parar.
              </p>
            </div>
          )}

          <dl className="space-y-1.5 text-xs">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Token</dt>
              <dd style={{ color: data.token_status.valid ? "var(--lone-success)" : "var(--lone-danger)" }}>{daysLabel}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Último sync</dt>
              <dd className="text-foreground tabular-nums">{fmtMetaDate(data.last_successful_sync)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Sincronizações em 24h</dt>
              <dd className="text-foreground tabular-nums">{data.snapshots_last_24h.total}</dd>
            </div>
          </dl>

          <div className="flex items-center justify-between mt-4 pt-3 border-t border-border">
            <button
              onClick={() => { setShowDetails(true); setOpen(false); }}
              className="text-[11px] text-muted-foreground hover:text-foreground transition-colors"
            >
              Ver detalhes
            </button>
            <Link
              href="/integrations"
              onClick={() => setOpen(false)}
              className={`flex items-center gap-1 text-[11px] font-medium transition-colors ${critical || !data.token_status.valid ? "text-lone-danger" : "text-brand"} hover:underline`}
            >
              {critical || !data.token_status.valid ? "Renovar token" : "Integrações"} <ChevronRight size={12} />
            </Link>
          </div>
        </div>
      )}

      {showDetails && <MetaHealthDetailsModal data={data} onClose={() => setShowDetails(false)} />}
    </div>
  );
}
