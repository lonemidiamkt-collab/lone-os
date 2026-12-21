"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useNotificationsStore } from "@/stores/useNotificationsStore";
import Link from "next/link";
import { X, Bell, AlertTriangle, FileText, Activity, Settings, Zap, ChevronRight } from "lucide-react";
import type { AppNotification } from "@/lib/types";

const TYPE_CONFIG: Record<string, { icon: typeof Bell; color: string; accent: string }> = {
  sla:     { icon: AlertTriangle, color: "text-lone-danger", accent: "border-l-lone-danger" },
  status:  { icon: Activity,      color: "text-brand",  accent: "border-l-brand" },
  content: { icon: FileText,      color: "text-brand",  accent: "border-l-brand" },
  checkin: { icon: Bell,          color: "text-brand",  accent: "border-l-brand" },
  system:  { icon: Settings,      color: "text-muted-foreground",   accent: "border-l-border" },
};

const CRITICAL_TYPES = new Set(["sla"]);

interface ToastItem {
  id: string;
  clientId?: string;
  title: string;
  body: string;
  type: string;
  count: number;
  dismissing: boolean;
  isCritical: boolean;
  timestamp: number;
}

// Play premium ping for critical notifications only
function playPremiumPing() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1320, ctx.currentTime + 0.06);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.2);
    osc.onended = () => ctx.close();
  } catch {}
}

/**
 * Sistema ÚNICO de toast do Lone OS (canto inferior direito).
 * Lê o store de notificações, que recebe tanto os eventos criados na própria tela quanto
 * os que vêm do servidor (ver RealtimeToast, que só alimenta o store). Normais somem em 4s;
 * críticos (SLA) ficam até o clique. Eventos iguais em sequência não se repetem.
 */
export default function NotificationToast() {
  const notifications = useNotificationsStore((s) => s.notifications);
  const markNotificationRead = useNotificationsStore((s) => s.markRead);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const seenRef = useRef<Set<string>>(new Set());
  // Mesmo evento pode chegar duas vezes (push local otimista + leitura do servidor com id real):
  // guarda a "assinatura" tipo|título|texto por 2 min para não empilhar toast duplicado.
  const recentKeysRef = useRef<Map<string, number>>(new Map());
  const initialLoadRef = useRef(true);

  // Mark existing notifications as seen on first render
  useEffect(() => {
    if (initialLoadRef.current) {
      notifications.forEach((n) => seenRef.current.add(n.id));
      initialLoadRef.current = false;
    }
  }, [notifications]);

  // Watch for new notifications — GROUP by type
  useEffect(() => {
    if (initialLoadRef.current) return;

    const now = Date.now();
    recentKeysRef.current.forEach((t, k) => { if (now - t > 120_000) recentKeysRef.current.delete(k); });
    const candidates = notifications.filter((n) => !n.read && !seenRef.current.has(n.id));
    if (candidates.length === 0) return;
    candidates.forEach((n) => seenRef.current.add(n.id));

    const newOnes = candidates.filter((n) => {
      const key = `${n.type}|${n.title}|${n.body}`;
      if (recentKeysRef.current.has(key)) return false;
      recentKeysRef.current.set(key, now);
      return true;
    });
    if (newOnes.length === 0) return;

    // Group by type — if multiple of same type arrive together, merge
    const grouped = new Map<string, AppNotification[]>();
    newOnes.forEach((n) => {
      const key = n.type;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)!.push(n);
    });

    const newToasts: ToastItem[] = [];
    grouped.forEach((items, type) => {
      const isCritical = CRITICAL_TYPES.has(type) || items.some((i) => i.title.includes("[Urgente]") || i.title.includes("[Auto]"));

      if (items.length === 1) {
        newToasts.push({
          id: items[0].id,
          clientId: items[0].clientId,
          title: items[0].title,
          body: items[0].body,
          type,
          count: 1,
          dismissing: false,
          isCritical,
          timestamp: Date.now(),
        });
      } else {
        // Grouped notification
        newToasts.push({
          id: `group-${type}-${Date.now()}`,
          title: `${items.length} novas notificações`,
          body: items.map((i) => i.title).slice(0, 3).join(" · ") + (items.length > 3 ? ` +${items.length - 3}` : ""),
          type,
          count: items.length,
          dismissing: false,
          isCritical,
          timestamp: Date.now(),
        });
      }
    });

    // Play sound only for critical
    if (newToasts.some((t) => t.isCritical)) {
      playPremiumPing();
    }

    setToasts((prev) => [...newToasts, ...prev].slice(0, 4));
  }, [notifications]);

  // Auto-dismiss: 4s for normal, critical stays until clicked
  useEffect(() => {
    if (toasts.length === 0) return;

    const timer = setInterval(() => {
      const now = Date.now();
      setToasts((prev) => {
        const updated = prev.map((t) => {
          if (t.dismissing) return t;
          const age = now - t.timestamp;
          // Auto-dismiss non-critical after 4s
          if (!t.isCritical && age > 4000) return { ...t, dismissing: true };
          return t;
        });
        return updated;
      });
    }, 500);

    return () => clearInterval(timer);
  }, [toasts.length]);

  // Remove dismissed toasts after animation
  useEffect(() => {
    const dismissing = toasts.filter((t) => t.dismissing);
    if (dismissing.length === 0) return;
    const timer = setTimeout(() => {
      setToasts((prev) => prev.filter((t) => !t.dismissing));
    }, 300);
    return () => clearTimeout(timer);
  }, [toasts]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.map((t) => t.id === id ? { ...t, dismissing: true } : t));
    // Mark as read if it's a real notification ID
    if (!id.startsWith("group-")) markNotificationRead(id);
  }, [markNotificationRead]);

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-6 right-6 z-[160] flex flex-col-reverse gap-2 pointer-events-none w-[calc(100vw-3rem)]" style={{ maxWidth: 360 }}>
      {toasts.map((toast, i) => {
        const config = TYPE_CONFIG[toast.type] ?? TYPE_CONFIG.system;
        const Icon = toast.count > 1 ? Zap : config.icon;

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-start gap-3 p-4 rounded-xl bg-popover border border-border border-l-2 shadow-[0_16px_40px_-16px_rgba(12,21,41,0.5)] ${toast.isCritical ? "border-l-lone-danger" : config.accent} transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
              toast.dismissing
                ? "opacity-0 translate-x-12 scale-95"
                : "opacity-100 translate-x-0 scale-100 animate-slide-up"
            }`}
            style={{ transitionDelay: `${i * 50}ms` }}
          >
            <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
              toast.isCritical ? "bg-lone-danger/10" : "bg-muted"
            }`}>
              <Icon size={14} className={toast.isCritical ? "text-lone-danger" : config.color} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[12px] font-semibold text-foreground leading-tight">
                {toast.title}
                {toast.count > 1 && (
                  <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground font-medium">
                    {toast.count}x
                  </span>
                )}
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug line-clamp-2">{toast.body}</p>
              {toast.clientId && (
                <Link
                  href={`/clients/${toast.clientId}`}
                  onClick={() => dismiss(toast.id)}
                  className="text-[11px] text-brand hover:underline mt-1.5 inline-flex items-center gap-1"
                >
                  Ver cliente <ChevronRight size={11} />
                </Link>
              )}
            </div>
            <button
              onClick={() => dismiss(toast.id)}
              className="text-muted-foreground hover:text-foreground transition-colors p-0.5 shrink-0"
            >
              <X size={12} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
