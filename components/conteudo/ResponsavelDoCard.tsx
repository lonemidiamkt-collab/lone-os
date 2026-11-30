"use client";

// O social responsável pelo card. A gestão troca ali mesmo (Onda 3, 3.2); os outros só leem.

import { useState } from "react";
import { User } from "lucide-react";
import { toast } from "sonner";
import { moverCards } from "@/lib/conteudo/oferecer-mover";
import { useTeamMembers } from "@/lib/hooks/useTeamMembers";
import { opcoesDePessoa } from "@/lib/equipe/pessoa";
import { useRole } from "@/lib/context/RoleContext";
import { useContentStore } from "@/stores/useContentStore";
import type { ContentCard } from "@/lib/types";

export default function ResponsavelDoCard({ card }: { card: Pick<ContentCard, "id" | "socialMedia"> }) {
  const { role } = useRole();
  const team = useTeamMembers();
  const [gravando, setGravando] = useState(false);
  // Card arquivado (aberto por link) não está no store: o que acabou de ser gravado vale sobre a prop antiga.
  const [gravado, setGravado] = useState<{ id: string; nome: string } | null>(null);
  const atual = useContentStore((s) => s.contentCards.find((c) => c.id === card.id)?.socialMedia) ?? (gravado?.id === card.id ? gravado.nome : card.socialMedia) ?? "";
  const gestao = role === "admin" || role === "manager";

  const trocar = async (para: string) => {
    if (!para || para === atual || gravando) return;
    setGravando(true);
    const r = await moverCards({ cardId: card.id, de: atual, para });
    setGravando(false);
    if (r.erro) toast.error(`Não troquei o responsável: ${r.erro}`);
    else if (!r.aviso) { setGravado({ id: card.id, nome: para }); toast.success(r.movidos ? `Card passou para ${para}.` : `O card já estava com ${para}.`); }
  };

  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <User size={12} className="shrink-0" aria-hidden="true" />
      {gestao ? (
        <select aria-label="Social responsável" value={atual} disabled={gravando} onChange={(e) => void trocar(e.target.value)}
          className="min-w-0 max-w-full rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground outline-none focus:border-primary disabled:opacity-60">
          {!atual && <option value="">Sem responsável</option>}
          {opcoesDePessoa(atual, team.social).map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
        </select>
      ) : <span>{atual || "Sem responsável"}</span>}
    </div>
  );
}
