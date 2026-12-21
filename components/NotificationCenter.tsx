"use client";

import { useState } from "react";
import Link from "next/link";
import { Bell, X, CheckCheck, AlertTriangle, Activity, FileText, Settings, Clock, Megaphone, ChevronRight } from "lucide-react";
import { useNotificationsStore } from "@/stores/useNotificationsStore";
import { useOperationalStore } from "@/stores/useOperationalStore";
import { markNoticesSeen, useSeenNotices } from "@/components/noticeSeen";

const TYPE_CONFIG: Record<string, { icon: typeof Bell; color: string; bg: string }> = {
  sla:     { icon: AlertTriangle, color: "text-lone-danger", bg: "bg-lone-danger/10" },
  status:  { icon: Activity,      color: "text-brand", bg: "bg-brand/10" },
  content: { icon: FileText,      color: "text-brand", bg: "bg-brand/10" },
  checkin: { icon: Clock,         color: "text-brand", bg: "bg-brand/10" },
  system:  { icon: Settings,      color: "text-muted-foreground",  bg: "bg-foreground/[0.03]" },
};

function timeAgo(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return "agora";
  if (diff < 3600) return `${Math.floor(diff / 60)}min`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

export default function NotificationCenter() {
  const notifications = useNotificationsStore((s) => s.notifications);
  const markNotificationRead = useNotificationsStore((s) => s.markRead);
  const markAllNotificationsRead = useNotificationsStore((s) => s.markAllRead);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | "unread" | "notices">("all");
  const notices = useOperationalStore((s) => s.notices);
  const seenNotices = useSeenNotices();

  const unreadCount = notifications.filter((n) => !n.read).length;
  const unseenNotices = notices.filter((n) => !seenNotices.has(n.id));
  const badgeCount = unreadCount + unseenNotices.length;
  const filtered = filter === "unread" ? notifications.filter((n) => !n.read) : notifications;

  // Abrir a aba de avisos conta como "visto"
  const openNotices = () => {
    setFilter("notices");
    markNoticesSeen(notices.map((n) => n.id));
  };

  return (
    <>
      {/* Bell trigger */}
      <button
        onClick={() => {
          // Só há avisos novos? Abre direto na aba de avisos.
          if (!open && unreadCount === 0 && unseenNotices.length > 0) openNotices();
          setOpen(!open);
        }}
        className="relative w-9 h-9 rounded-xl bg-card border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-all"
        title="Notificações e avisos"
        aria-label={badgeCount > 0 ? `Notificações: ${badgeCount} novas` : "Notificações"}
      >
        <Bell size={17} strokeWidth={1.8} />
        {badgeCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-primary text-[9px] font-bold text-primary-foreground flex items-center justify-center ring-2 ring-background">
            {badgeCount > 99 ? "99+" : badgeCount}
          </span>
        )}
      </button>

      {/* Drawer */}
      {open && (
        <>
          <div className="fixed inset-0 z-[150] bg-black/50" onClick={() => setOpen(false)} />
          <div
            className="fixed top-0 right-0 bottom-0 z-[151] w-[380px] max-w-[90vw] flex flex-col animate-slide-in-right bg-popover border-l border-border shadow-[-24px_0_48px_-24px_rgba(12,21,41,0.45)]"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-border">
              <div className="flex items-center gap-2.5">
                <Bell size={15} className="text-muted-foreground" />
                <h2 className="text-sm font-semibold text-foreground">Notificações</h2>
                {unreadCount > 0 && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-brand/15 text-brand font-semibold tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                {unreadCount > 0 && (
                  <button onClick={markAllNotificationsRead}
                    className="flex items-center gap-1 text-[10px] px-2 py-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-all"
                    title="Marcar todas como lidas">
                    <CheckCheck size={12} /> Lidas
                  </button>
                )}
                <button onClick={() => setOpen(false)}
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-foreground/[0.04] transition-all">
                  <X size={14} />
                </button>
              </div>
            </div>

            {/* Filter tabs */}
            <div className="flex gap-1 px-5 py-2.5 border-b border-border">
              {(["all", "unread", "notices"] as const).map((f) => (
                <button key={f} onClick={() => (f === "notices" ? openNotices() : setFilter(f))}
                  className={`text-[11px] px-3 py-1.5 rounded-lg font-medium transition-all ${
                    filter === f
                      ? "bg-accent text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}>
                  {f === "all" ? "Todas" : f === "unread" ? `Não lidas (${unreadCount})` : `Avisos${unseenNotices.length > 0 ? ` (${unseenNotices.length})` : ""}`}
                </button>
              ))}
            </div>

            {/* List */}
            <div className="flex-1 overflow-y-auto">
              {filter === "notices" ? (
                notices.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-full text-center px-6">
                    <Megaphone size={20} strokeWidth={1.4} className="text-muted-foreground mb-3" />
                    <p className="text-xs text-muted-foreground">Nenhum aviso da empresa.</p>
                  </div>
                ) : (
                  <div className="py-1">
                    {notices.slice(0, 30).map((n) => (
                      <div key={n.id} className="px-5 py-3 border-b border-border/50">
                        <div className="flex items-center gap-2">
                          <p className="text-[12px] font-medium text-foreground leading-tight truncate">{n.title}</p>
                          {n.urgent && <span className="text-[10px] font-medium text-lone-danger bg-lone-danger/10 px-1.5 py-0.5 rounded shrink-0">Urgente</span>}
                        </div>
                        {n.body && <p className="text-[11px] text-muted-foreground leading-snug line-clamp-2 mt-0.5">{n.body}</p>}
                        <p className="text-[10px] text-muted-foreground mt-1">por {n.createdBy}</p>
                      </div>
                    ))}
                    <Link href="/" onClick={() => setOpen(false)} className="flex items-center justify-center gap-1 text-[11px] text-brand hover:underline py-3">
                      Ver avisos no dashboard <ChevronRight size={11} />
                    </Link>
                  </div>
                )
              ) : filtered.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-center px-6">
                  <div className="w-12 h-12 rounded-2xl bg-foreground/[0.03] flex items-center justify-center mb-3">
                    <Bell size={20} strokeWidth={1.2} className="text-muted-foreground" />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {filter === "unread" ? "Nenhuma notificação não lida" : "Nenhuma notificação"}
                  </p>
                  <p className="text-[10px] text-muted-foreground mt-0.5">Tudo sob controle.</p>
                </div>
              ) : (
                <div className="py-1">
                  {filtered.slice(0, 50).map((notif) => {
                    const config = TYPE_CONFIG[notif.type] ?? TYPE_CONFIG.system;
                    const Icon = config.icon;
                    return (
                      <button
                        key={notif.id}
                        onClick={() => { if (!notif.read) markNotificationRead(notif.id); }}
                        className={`w-full text-left px-5 py-3 transition-all hover:bg-accent/60 ${
                          !notif.read ? "bg-brand/[0.05]" : ""
                        }`}
                      >
                        <div className="flex gap-3">
                          <div className={`w-7 h-7 rounded-lg ${config.bg} flex items-center justify-center shrink-0 mt-0.5`}>
                            <Icon size={13} className={config.color} />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-0.5">
                              <p className={`text-[12px] font-medium leading-tight truncate ${!notif.read ? "text-foreground" : "text-muted-foreground"}`}>
                                {notif.title}
                              </p>
                              {!notif.read && (
                                <span className="w-1.5 h-1.5 rounded-full bg-brand shrink-0" />
                              )}
                            </div>
                            <p className="text-[11px] text-muted-foreground leading-snug line-clamp-2">{notif.body}</p>
                            <p className="text-[10px] text-muted-foreground mt-1 tabular-nums">{timeAgo(notif.createdAt)}</p>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer */}
            {filter !== "notices" && notifications.length > 0 && (
              <div className="px-5 py-3 border-t border-border">
                <p className="text-[10px] text-muted-foreground text-center">
                  {notifications.length} notificação(ões) no total
                </p>
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}
