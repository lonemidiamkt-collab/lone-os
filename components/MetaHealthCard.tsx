"use client";

import { useEffect, useState } from "react";
import { getMetaHealth, type MetaHealthData } from "@/lib/actions/metaHealth";

const STATUS_CONFIG = {
  green:  { dot: "var(--lone-success)", label: "Integração OK",      bg: "var(--lone-success-bg)", border: "var(--lone-success-border)" },
  yellow: { dot: "var(--lone-warning)", label: "Atenção necessária", bg: "var(--lone-warning-bg)", border: "var(--lone-warning-border)" },
  red:    { dot: "var(--lone-danger)",  label: "Problema detectado", bg: "var(--lone-danger-bg)",  border: "var(--lone-danger-border)" },
};

function fmt(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
}

export default function MetaHealthCard() {
  const [data, setData] = useState<MetaHealthData | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getMetaHealth().then((d) => { setData(d); setLoading(false); });
  }, []);

  if (loading) {
    return (
      <div className="rounded-xl border border-border bg-card px-4 py-3 animate-pulse">
        <div className="h-3.5 w-32 rounded bg-muted mb-2" />
        <div className="h-3 w-20 rounded bg-muted" />
      </div>
    );
  }

  if (!data) return null;

  const cfg = STATUS_CONFIG[data.status];
  const days = data.token_status.days_until_expiry;
  const daysLabel = days === null ? "sem data" : days < 0 ? "expirado" : `${days}d restantes`;

  return (
    <>
      <div
        className="rounded-xl border bg-card px-4 py-3 cursor-pointer transition-colors hover:bg-accent/40 flex items-center gap-3 flex-wrap"
        style={{ borderColor: cfg.border }}
        onClick={() => setShowDetails(true)}
        role="button"
        aria-label="Ver detalhes da integração Meta"
      >
        <span className="inline-block w-2 h-2 rounded-full shrink-0" style={{ background: cfg.dot }} />
        <span className="text-sm font-medium text-foreground">Meta API</span>
        <span className="text-xs font-medium px-2 py-0.5 rounded-md" style={{ color: cfg.dot, background: cfg.bg }}>
          {cfg.label}
        </span>
        <p className="text-xs text-muted-foreground sm:ml-auto">
          Token: <span style={{ color: data.token_status.valid ? "var(--lone-success)" : "var(--lone-danger)" }}>{daysLabel}</span>
          {" · "}
          Último sync: <span className="text-foreground">{fmt(data.last_successful_sync)}</span>
        </p>
      </div>

      {showDetails && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/60"
          onClick={() => setShowDetails(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl p-6 bg-popover border border-border shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-semibold text-base text-foreground">Detalhes — Meta API</h2>
              <button onClick={() => setShowDetails(false)} className="text-xs px-3 py-1.5 rounded-lg bg-muted text-muted-foreground hover:text-foreground transition-colors">
                Fechar
              </button>
            </div>
            <pre className="text-xs overflow-auto rounded-lg p-4 bg-muted text-foreground font-mono border border-border" style={{ maxHeight: 360 }}>
              {JSON.stringify(data, null, 2)}
            </pre>
            <p className="text-xs mt-3 text-muted-foreground">Verificado em {fmt(data.checked_at)}</p>
          </div>
        </div>
      )}
    </>
  );
}
