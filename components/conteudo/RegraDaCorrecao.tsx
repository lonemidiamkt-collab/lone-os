"use client";

// Depois que o social salva uma legenda que veio da IA e foi corrigida, o que ele mudou vira SUGESTÃO de
// regra para o cliente, aqui mesmo no card (app/api/conteudo/legenda-correcao). Nada é gravado sem
// "Guardar como regra"; guardar oferece "Desfazer"; falha da IA aparece como falha.

import { useState } from "react";
import { Lightbulb, Loader } from "lucide-react";
import { chamar } from "@/lib/api/chamar";

export interface SugestaoDeRegra { texto: string; porque: string }

export type EstadoCorrecao =
  | { fase: "lendo" }
  | { fase: "erro"; erro: string }
  | { fase: "pronto"; sugestoes: SugestaoDeRegra[] };

export default function RegraDaCorrecao({ cardId, estado, onFechar }: { cardId: string; estado: EstadoCorrecao; onFechar: () => void }) {
  const [guardadas, setGuardadas] = useState<Record<string, string>>({}); // texto → id da regra
  const [ignoradas, setIgnoradas] = useState<Set<string>>(new Set());
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  if (estado.fase === "lendo") {
    return <p className="text-[11px] text-muted-foreground flex items-center gap-1.5" role="status"><Loader size={11} className="animate-spin" aria-hidden /> Vendo se a sua correção vira regra para o cliente…</p>;
  }
  if (estado.fase === "erro") {
    return <p className="text-[11px] text-muted-foreground" role="status">{estado.erro} <button type="button" onClick={onFechar} className="underline">Fechar</button></p>;
  }
  const visiveis = estado.sugestoes.filter((s) => !ignoradas.has(s.texto));
  if (!visiveis.length) return null;

  async function guardar(s: SugestaoDeRegra) {
    setOcupado(s.texto); setErro(null);
    const r = await chamar<{ regraId?: string }>("/api/conteudo/legenda-correcao", { cardId, texto: s.texto, porque: s.porque }, { method: "PUT" });
    setOcupado(null);
    if (!r.ok || !r.data?.regraId) { setErro(`Não guardei: ${r.erro ?? "sem resposta"}.`); return; }
    setGuardadas((g) => ({ ...g, [s.texto]: r.data!.regraId! }));
  }
  async function desfazer(s: SugestaoDeRegra) {
    const id = guardadas[s.texto]; if (!id) return;
    setOcupado(s.texto); setErro(null);
    const r = await chamar("/api/conteudo/legenda-correcao", { regraId: id }, { method: "DELETE" });
    setOcupado(null);
    if (!r.ok) { setErro(`Não consegui desfazer: ${r.erro ?? "sem resposta"}.`); return; }
    setGuardadas((g) => { const n = { ...g }; delete n[s.texto]; return n; });
  }

  return (
    <div className="rounded-lg border border-border bg-muted/40 p-3 space-y-2" aria-label="Sugestão de regra a partir da correção">
      <p className="text-[11px] font-medium text-foreground flex items-center gap-1.5"><Lightbulb size={12} aria-hidden /> Sua correção pode virar regra deste cliente</p>
      {visiveis.map((s) => {
        const guardada = !!guardadas[s.texto];
        return (
          <div key={s.texto} className="space-y-1">
            <p className="text-xs text-foreground">“{s.texto}”</p>
            {s.porque && <p className="text-[10px] text-muted-foreground">{s.porque}</p>}
            <div className="flex flex-wrap gap-2">
              {guardada ? (
                <>
                  <span className="text-[11px] text-primary">Guardada — a IA já usa na próxima legenda.</span>
                  <button type="button" disabled={ocupado === s.texto} onClick={() => void desfazer(s)} className="text-[11px] px-2 py-0.5 rounded-md border border-border bg-card hover:border-primary">Desfazer</button>
                </>
              ) : (
                <>
                  <button type="button" disabled={ocupado === s.texto} onClick={() => void guardar(s)} className="text-[11px] px-2.5 py-1 rounded-md bg-primary text-primary-foreground font-medium hover:opacity-90 disabled:opacity-50">
                    {ocupado === s.texto ? "Guardando…" : "Guardar como regra"}
                  </button>
                  <button type="button" onClick={() => setIgnoradas((x) => new Set(x).add(s.texto))} className="text-[11px] px-2.5 py-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted">Ignorar</button>
                </>
              )}
            </div>
          </div>
        );
      })}
      {erro && <p className="text-[11px] text-destructive" role="alert">{erro}</p>}
    </div>
  );
}
