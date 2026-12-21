"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useOperationalStore } from "@/stores/useOperationalStore";
import { X, Bell, Calendar, Clock, Megaphone, AlertTriangle } from "lucide-react";
import type { Notice } from "@/lib/types";
import { useRole } from "@/lib/context/RoleContext";
import { getSeenNotices, markNoticesSeen } from "@/components/noticeSeen";

const CATEGORY_CONFIG: Record<string, { icon: typeof Bell; color: string; bg: string; label: string }> = {
  general:  { icon: Megaphone,      color: "text-brand", bg: "bg-brand/10", label: "Aviso" },
  meeting:  { icon: Calendar,       color: "text-brand",  bg: "bg-brand/10",  label: "Reunião" },
  deadline: { icon: AlertTriangle,  color: "text-lone-warning", bg: "bg-lone-warning/10", label: "Prazo" },
  reminder: { icon: Clock,          color: "text-brand", bg: "bg-brand/10", label: "Lembrete" },
};

// Plays a notification sound using Web Audio API (no external file needed)
function playNotificationSound() {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();

    // First tone — higher pitch
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(880, ctx.currentTime);
    osc1.frequency.setValueAtTime(1100, ctx.currentTime + 0.1);
    gain1.gain.setValueAtTime(0.15, ctx.currentTime);
    gain1.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(ctx.currentTime);
    osc1.stop(ctx.currentTime + 0.3);

    // Second tone — pleasant resolution
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(1320, ctx.currentTime + 0.15);
    gain2.gain.setValueAtTime(0.12, ctx.currentTime + 0.15);
    gain2.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.5);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(ctx.currentTime + 0.15);
    osc2.stop(ctx.currentTime + 0.5);

    // Cleanup
    setTimeout(() => ctx.close(), 600);
  } catch {
    // Audio not available — silently fail
  }
}

interface PopupNotice {
  notice: Notice;
  dismissing: boolean;
}

// Lembretes agendados já disparados (por id) — não repetem ao recarregar a página.
const REMINDERS_KEY = "lone-os-notice-reminders-fired";
const URGENT_MAX_AGE_MS = 3 * 86_400_000; // aviso urgente antigo (3+ dias) não vira popup

function getFiredReminders(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(REMINDERS_KEY) || "[]") as string[]); } catch { return new Set(); }
}
function markReminderFired(id: string) {
  try {
    const s = getFiredReminders(); s.add(id);
    localStorage.setItem(REMINDERS_KEY, JSON.stringify(Array.from(s).slice(-200)));
  } catch { /* ignora */ }
}

/**
 * Popup flutuante de avisos da empresa. Regra:
 *  - aviso URGENTE ainda não visto pelo usuário → aparece UMA vez (marca "visto" em localStorage);
 *    não aparece para quem criou o aviso nem para avisos com mais de 3 dias;
 *  - aviso com horário agendado → lembrete 5 min antes (uma vez por aviso).
 * O aviso continua morando na lista "Avisos da Empresa" do dashboard e no sino.
 */
export default function ScheduledNoticePopup() {
  const notices = useOperationalStore((s) => s.notices);
  const opsReady = useOperationalStore((s) => s.initialized);
  const { currentUser } = useRole();
  const [popups, setPopups] = useState<PopupNotice[]>([]);
  const triggeredRef = useRef<Set<string>>(new Set());

  const show = useCallback((notice: Notice) => {
    setPopups((prev) => prev.some((p) => p.notice.id === notice.id) ? prev : [{ notice, dismissing: false }, ...prev].slice(0, 3));
  }, []);

  // Lembretes de avisos agendados — checa a cada 30s
  useEffect(() => {
    if (!opsReady) return;
    const checkScheduled = () => {
      const now = Date.now();
      const MINUTES_BEFORE = 5;
      const fired = getFiredReminders();
      notices.forEach((notice) => {
        if (!notice.scheduledAt || fired.has(notice.id) || triggeredRef.current.has("r:" + notice.id)) return;
        const diffMinutes = (new Date(notice.scheduledAt).getTime() - now) / 60000;
        if (diffMinutes <= MINUTES_BEFORE && diffMinutes >= -1) {
          triggeredRef.current.add("r:" + notice.id);
          markReminderFired(notice.id);
          markNoticesSeen([notice.id]);
          playNotificationSound();
          show(notice);
        }
      });
    };
    checkScheduled();
    const interval = setInterval(checkScheduled, 30000);
    return () => clearInterval(interval);
  }, [notices, opsReady, show]);

  // Aviso urgente não visto → popup uma única vez
  useEffect(() => {
    if (!opsReady) return;
    const seen = getSeenNotices();
    const fresh = notices.filter((n) => {
      if (!n.urgent || seen.has(n.id) || triggeredRef.current.has(n.id)) return false;
      if (n.createdBy && n.createdBy === currentUser) return false;
      if (n.scheduledAt && new Date(n.scheduledAt).getTime() > Date.now()) return false; // vira lembrete na hora
      const t = new Date(n.createdAt).getTime();
      if (!isNaN(t) && Date.now() - t > URGENT_MAX_AGE_MS) return false;
      return true;
    });
    if (fresh.length === 0) return;
    fresh.forEach((n) => triggeredRef.current.add(n.id));
    markNoticesSeen(fresh.map((n) => n.id));
    playNotificationSound();
    fresh.slice(0, 2).forEach(show);
  }, [notices, opsReady, currentUser, show]);

  // Auto-dismiss after 10 seconds
  useEffect(() => {
    if (popups.length === 0) return;

    const timer = setTimeout(() => {
      setPopups((prev) => {
        if (prev.length === 0) return prev;
        const oldest = prev[prev.length - 1];
        if (oldest.dismissing) {
          return prev.slice(0, -1);
        }
        return prev.map((p, i) =>
          i === prev.length - 1 ? { ...p, dismissing: true } : p
        );
      });
    }, 10000);

    return () => clearTimeout(timer);
  }, [popups]);

  // Remove after animation
  useEffect(() => {
    const dismissing = popups.filter((p) => p.dismissing);
    if (dismissing.length === 0) return;
    const timer = setTimeout(() => {
      setPopups((prev) => prev.filter((p) => !p.dismissing));
    }, 300);
    return () => clearTimeout(timer);
  }, [popups]);

  const dismiss = useCallback((id: string) => {
    setPopups((prev) =>
      prev.map((p) => (p.notice.id === id ? { ...p, dismissing: true } : p))
    );
    setTimeout(() => {
      setPopups((prev) => prev.filter((p) => p.notice.id !== id));
    }, 300);
  }, []);

  if (popups.length === 0) return null;

  return (
    <div className="fixed top-20 right-4 z-[110] flex flex-col gap-2 pointer-events-none w-[calc(100vw-2rem)]" style={{ maxWidth: 380 }}>
      {popups.map((popup) => {
        const config = CATEGORY_CONFIG[popup.notice.category ?? "general"] ?? CATEGORY_CONFIG.general;
        const Icon = config.icon;
        const scheduledTime = popup.notice.scheduledAt
          ? new Date(popup.notice.scheduledAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
          : null;

        return (
          <div
            key={popup.notice.id}
            className={`pointer-events-auto flex items-start gap-3 p-4 rounded-xl bg-popover border border-border border-l-2 shadow-[0_16px_40px_-16px_rgba(12,21,41,0.5)] transition-all duration-300 ${
              popup.notice.urgent ? "border-l-lone-danger" : "border-l-brand"
            } ${
              popup.dismissing
                ? "opacity-0 translate-x-8 scale-95"
                : "opacity-100 translate-x-0 scale-100 animate-slide-in-right"
            }`}
          >
            {/* Pulsing icon */}
            <div className={`w-10 h-10 rounded-xl ${config.bg} flex items-center justify-center shrink-0 relative`}>
              <Icon size={18} className={config.color} />
              {popup.notice.urgent && <div className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-lone-danger ring-2 ring-popover" />}
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-0.5">
                <span className={`text-[11px] font-semibold ${config.color}`}>
                  {config.label}
                </span>
                {popup.notice.urgent && (
                  <span className="text-[10px] font-medium text-lone-danger bg-lone-danger/10 px-1.5 py-0.5 rounded">Urgente</span>
                )}
                {scheduledTime && (
                  <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                    {scheduledTime}
                  </span>
                )}
              </div>
              <p className="text-sm font-semibold text-foreground leading-tight">
                {popup.notice.title}
              </p>
              {popup.notice.body && (
                <p className="text-xs text-muted-foreground mt-1 leading-snug line-clamp-2">
                  {popup.notice.body}
                </p>
              )}
              <p className="text-[11px] text-muted-foreground/70 mt-1.5">
                por {popup.notice.createdBy}
              </p>
            </div>

            <button
              onClick={() => dismiss(popup.notice.id)}
              className="text-muted-foreground hover:text-foreground transition-colors p-1 shrink-0"
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

// Export the sound function so other components can use it
export { playNotificationSound };
