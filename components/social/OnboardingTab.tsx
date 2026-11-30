"use client";

// components/social/OnboardingTab.tsx — etapas do cliente em onboarding. Saiu de app/social/page.tsx (Onda 2, 2.11):
// a comemoração saía ANTES de gravar e, se as etapas não tivessem carregado, "todas prontas" valia para lista vazia.

import { useRef, useState } from "react";
import { CheckCircle } from "lucide-react";
import ErroDaCarga from "@/components/social/ErroDaCarga";
import { useRole } from "@/lib/context/RoleContext";
import { useOperationalStore } from "@/stores/useOperationalStore";
import type { Client } from "@/lib/types";

export default function OnboardingTab({ clients, onCompleto }: { clients: Client[]; onCompleto: (c: Client) => void }) {
  const onboarding = useOperationalStore((s) => s.onboarding);
  const erro = useOperationalStore((s) => s.erros.onboarding);
  const toggle = useOperationalStore((s) => s.toggleOnboardingItem);
  const { currentUser } = useRole();
  // Trava por etapa: marcar várias em seguida grava todas.
  const emCurso = useRef(new Map<string, string>()); // etapa → cliente
  const [, atualizar] = useState(0);

  const alternar = async (client: Client, itemId: string) => {
    if (emCurso.current.has(itemId)) return;
    emCurso.current.set(itemId, client.id); atualizar((n) => n + 1);
    let gravou = false;
    try { gravou = await toggle(client.id, itemId, currentUser); } // em falha o store volta o item e avisa
    finally { emCurso.current.delete(itemId); atualizar((n) => n + 1); }
    // Só comemora quando não há etapa deste cliente esperando resposta: a marca na tela vem antes da gravação.
    if (!gravou || [...emCurso.current.values()].includes(client.id)) return;
    const items = useOperationalStore.getState().onboarding[client.id] ?? [];
    if (items.length > 0 && items.every((i) => i.completed) && client.status === "onboarding") onCompleto(client);
  };

  return (
    <div className="animate-fade-in space-y-4">
      <ErroDaCarga oQue="as etapas do onboarding" motivo={erro} />
      {clients.length === 0 && (
        <p className="text-muted-foreground text-sm">Nenhum cliente em onboarding neste workspace.</p>
      )}
      {clients.map((client) => {
        const items = onboarding[client.id] ?? [];
        const done = items.filter((i) => i.completed).length;
        // Sem nenhuma etapa lida por falha não é 0%: o aviso de cima diz o que houve.
        const naoLeu = !!erro && items.length === 0;
        const pct = items.length > 0 ? Math.round((done / items.length) * 100) : 0;
        return (
          <div key={client.id} className="card">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-9 h-9 rounded-xl bg-primary/15 flex items-center justify-center text-sm font-semibold text-primary">
                {client.name[0]}
              </div>
              <div className="flex-1">
                <p className="font-semibold text-foreground">{client.name}</p>
                <p className="text-xs text-muted-foreground">Social: {client.assignedSocial}</p>
              </div>
              <div className="text-right">
                <span className="text-lg font-semibold text-primary">{naoLeu ? "—" : `${pct}%`}</span>
                <p className="text-xs text-muted-foreground">{naoLeu ? "não carregou" : `${done}/${items.length} etapas`}</p>
              </div>
            </div>
            <div className="h-2 bg-border rounded-full overflow-hidden mb-4">
              <div className="h-full bg-primary rounded-full transition-all duration-500" style={{ width: `${pct}%` }} />
            </div>

            {pct === 100 && (
              <div className="mb-4 p-3 bg-card border border-primary/20 rounded-lg text-center">
                <p className="text-sm font-semibold text-primary inline-flex items-center gap-1.5"><CheckCircle size={14} /> Onboarding concluído!</p>
                <p className="text-xs text-primary/70 mt-0.5">Todas as etapas foram finalizadas.</p>
              </div>
            )}

            <div className="space-y-2">
              {items.map((item) => (
                <label key={item.id} className="flex items-start gap-3 cursor-pointer group">
                  <input
                    type="checkbox"
                    checked={item.completed}
                    disabled={emCurso.current.has(item.id)}
                    onChange={() => void alternar(client, item.id)}
                    className="w-4 h-4 rounded accent-primary mt-0.5 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <span className={`text-sm transition-colors ${item.completed ? "text-muted-foreground line-through" : "text-foreground group-hover:text-foreground"}`}>
                      {item.label}
                    </span>
                    {item.completed && item.completedBy && (
                      <div className="flex items-center gap-2 mt-1.5">
                        <div className="w-5 h-5 rounded-full bg-primary/15 flex items-center justify-center shrink-0">
                          <span className="text-[8px] font-semibold text-primary">
                            {item.completedBy.split(" ").map((w: string) => w[0]).join("").slice(0, 2)}
                          </span>
                        </div>
                        <span className="text-[11px] text-muted-foreground">{item.completedBy}</span>
                        {item.completedAt && <span className="text-[10px] text-muted-foreground">· {item.completedAt}</span>}
                      </div>
                    )}
                  </div>
                </label>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
