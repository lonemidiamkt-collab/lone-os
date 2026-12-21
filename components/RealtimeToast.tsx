"use client";

import { useEffect, useRef } from "react";
import { supabase } from "@/lib/supabase/client";
import { useNotificationsStore } from "@/stores/useNotificationsStore";
import type { AppNotification, NotificationType } from "@/lib/types";

/**
 * Fonte de notificações do servidor (SLA estourado, automações etc.).
 *
 * Antes este componente desenhava seus próprios toasts, duplicando o NotificationToast.
 * Agora ele só busca as notificações novas no banco (a cada 15s, mesma consulta de antes)
 * e as coloca no store de notificações. Quem mostra o toast é o NotificationToast — um
 * único sistema visual — e o sino passa a contar essas notificações também.
 */
export default function RealtimeToast() {
  const lastCheckRef = useRef<string>(new Date().toISOString());

  useEffect(() => {
    const interval = setInterval(async () => {
      const { data } = await supabase
        .from("notifications")
        .select("id, type, title, body, client_id, created_at")
        .eq("read", false)
        .gt("created_at", lastCheckRef.current)
        .order("created_at", { ascending: false })
        .limit(3);

      if (!data || data.length === 0) return;
      lastCheckRef.current = new Date().toISOString();

      const incoming: AppNotification[] = data.map((n) => ({
        id: n.id as string,
        type: n.type as NotificationType,
        title: n.title as string,
        body: (n.body as string) ?? "",
        clientId: (n.client_id as string) ?? undefined,
        read: false,
        createdAt: n.created_at as string,
      }));

      useNotificationsStore.setState((s) => {
        let list = s.notifications;
        for (const notif of incoming) {
          if (list.some((x) => x.id === notif.id)) continue;
          // Mesmo evento já criado localmente (id temporário otimista): troca pelo id real
          const tempIdx = list.findIndex(
            (x) => x.id.startsWith("temp-notif-") && x.type === notif.type && x.title === notif.title && x.body === notif.body
          );
          if (tempIdx >= 0) {
            list = list.map((x, i) => (i === tempIdx ? { ...x, id: notif.id } : x));
          } else {
            list = [notif, ...list];
          }
        }
        return { notifications: list };
      });
    }, 15000);

    return () => clearInterval(interval);
  }, []);

  return null;
}
