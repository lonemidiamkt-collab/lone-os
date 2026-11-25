"use client";

// components/conteudo/ComentariosDoCard.tsx — a conversa do card (estilo Trello): campo em cima, marcar
// quem precisa ver (designer e social) e a lista. Saiu do modal do card para servir também ao card do
// designer, onde fica recolhida em "Contexto do post".

import { useEffect, useRef, useState } from "react";
import { AtSign, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useContentStore } from "@/stores/useContentStore";
import { useNotificationsStore } from "@/stores/useNotificationsStore";
import { useRole } from "@/lib/context/RoleContext";
import { useTeamMembers } from "@/lib/hooks/useTeamMembers";
import { novoFormulario } from "@/lib/conteudo/chave-envio";
import { cn } from "@/lib/utils";
import type { ContentCard } from "@/lib/types";

// O que foi digitado e não enviado, por card: fechar o card (ESC, clique fora) e voltar não apaga (Onda 2, 2.7).
const rascunhos = new Map<string, { texto: string; marcados: string[]; envio: string }>();

function timeAgo(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return "agora";
  if (diff < 3600) return `${Math.floor(diff / 60)}min`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

export default function ComentariosDoCard({ card, className }: {
  card: Pick<ContentCard, "id" | "title" | "clientId" | "clientName" | "comments">;
  className?: string;
}) {
  const addCardComment = useContentStore((s) => s.addCardComment);
  const pushNotification = useNotificationsStore((s) => s.push);
  const { role, currentUser } = useRole();
  const team = useTeamMembers();
  // Comentários REATIVOS: lê do store (não da prop estática) — o comentário recém-escrito aparece na hora.
  const vivos = useContentStore((s) => s.contentCards.find((c) => c.id === card.id)?.comments);
  const comments = vivos ?? card.comments ?? [];
  // Quem pode ser marcado num comentário: designers e socials (quem mexe na arte).
  const marcaveis = [...team.designer, ...team.social].filter((m) => m.name && m.name !== currentUser);
  const [marcados, setMarcados] = useState<string[]>(() => rascunhos.get(card.id)?.marcados ?? []);
  const [texto, setTexto] = useState(() => rascunhos.get(card.id)?.texto ?? "");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const fimRef = useRef<HTMLDivElement>(null);

  const guardar = (t: string, m: string[]) => {
    setTexto(t); setMarcados(m);
    if (t.trim() || m.length) rascunhos.set(card.id, { texto: t, marcados: m, envio: rascunhos.get(card.id)?.envio ?? novoFormulario() }); else rascunhos.delete(card.id);
  };

  // Trocou de card com a conversa montada (modo foco): cada card com o seu rascunho.
  const cardVisto = useRef(card.id);
  useEffect(() => {
    if (cardVisto.current === card.id) return;
    cardVisto.current = card.id;
    setTexto(rascunhos.get(card.id)?.texto ?? ""); setMarcados(rascunhos.get(card.id)?.marcados ?? []); setErro(null);
  }, [card.id]);

  const alternar = (nome: string) => guardar(texto, marcados.includes(nome) ? marcados.filter((x) => x !== nome) : [...marcados, nome]);

  // Salva, DEPOIS limpa e avisa quem foi marcado: antes o campo esvaziava e o aviso saía mesmo com a gravação falhando.
  const enviar = async () => {
    const corpo = texto.trim();
    if (!corpo || enviando) return;
    setEnviando(true); setErro(null);
    // Prefixa o comentário com @PrimeiroNome de quem foi marcado (fica visível na conversa).
    const prefixo = marcados.length ? marcados.map((m) => `@${m.split(" ")[0]}`).join(" ") + " " : "";
    const falha = await addCardComment(card.id, currentUser, role, prefixo + corpo, `${card.id}|${rascunhos.get(card.id)?.envio ?? novoFormulario()}|${prefixo}${corpo}`);
    setEnviando(false);
    if (falha) { setErro(`Não enviei o comentário: ${falha} O texto continua aqui.`); return; }
    // Com o card: quem foi marcado abre o comentário, não a ficha do cliente.
    marcados.forEach((nome) => {
      pushNotification("content", `${nome}, você foi marcado`, `${currentUser} te marcou em "${card.title}" (${card.clientName}): "${corpo.slice(0, 80)}${corpo.length > 80 ? "..." : ""}"`, card.clientId, card.id);
    });
    rascunhos.delete(card.id);
    if (cardVisto.current === card.id) { setTexto(""); setMarcados([]); }
    setTimeout(() => fimRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
  };

  return (
    <div className={cn("flex flex-col min-h-0", className)}>
      <div className="pb-3 border-b border-border shrink-0">
        <div className="flex gap-2">
          <input
            type="text"
            value={texto}
            readOnly={enviando}
            onChange={(e) => guardar(e.target.value, marcados)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) void enviar(); }}
            placeholder="Escreva um comentário..."
            aria-label="Escreva um comentário"
            className="flex-1 bg-muted border border-border rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-primary"
          />
          <Button variant="ghost" size="sm" onClick={() => void enviar()} disabled={!texto.trim() || enviando} className="shrink-0 px-3" aria-label="Enviar comentário">
            <Send size={14} />
          </Button>
        </div>
        {erro && <p role="alert" className="mt-2 text-xs text-destructive">{erro}</p>}
        {marcaveis.length > 0 && (
          <div className="flex items-center gap-1 flex-wrap mt-2">
            <span className="text-[10px] text-muted-foreground flex items-center gap-0.5"><AtSign size={10} aria-hidden="true" /> Marcar:</span>
            {marcaveis.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => alternar(m.name)}
                title={`Marcar ${m.name} (${m.role})`}
                aria-pressed={marcados.includes(m.name)}
                className={cn(
                  "text-[10px] px-1.5 py-0.5 rounded-full border transition-colors",
                  marcados.includes(m.name) ? "bg-primary/20 text-primary border-primary/30" : "bg-muted text-muted-foreground border-border hover:text-foreground",
                )}
              >
                {m.name.split(" ")[0]}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-auto pt-4 space-y-3">
        {comments.length === 0 ? (
          <p className="text-xs text-muted-foreground leading-relaxed">
            Inicie a discussão sobre este conteúdo. Comentários ficam vinculados ao card e aparecem na timeline do cliente.
          </p>
        ) : (
          comments.map((cmt) => (
            <div key={cmt.id} className="flex gap-2.5">
              <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center shrink-0 mt-0.5">
                <span className="text-[10px] font-semibold text-primary">
                  {cmt.author.split(" ").map((w) => w[0]).join("").slice(0, 2)}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-medium text-foreground">{cmt.author}</span>
                  <span className="text-[10px] text-muted-foreground">{timeAgo(cmt.createdAt)}</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1 leading-relaxed bg-muted/40 rounded-lg px-3 py-2 whitespace-pre-wrap">
                  {cmt.text.split(/(@[^\s@]+)/g).map((parte, i) =>
                    parte.startsWith("@") ? <span key={i} className="text-primary font-semibold">{parte}</span> : parte,
                  )}
                </p>
              </div>
            </div>
          ))
        )}
        <div ref={fimRef} />
      </div>
    </div>
  );
}
