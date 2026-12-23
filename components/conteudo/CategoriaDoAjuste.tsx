"use client";

// components/conteudo/CategoriaDoAjuste.tsx — a categoria de um ajuste no histórico da arte, e a correção dela.
// A da IA aparece marcada como "IA" e pode ser corrigida com um clique; a correção vale como da pessoa e a IA
// não mexe mais (PATCH /api/conteudo/ajustes/[id]). Erro ao salvar mantém a escolha na tela, com o aviso.

import { useState } from "react";
import { toast } from "sonner";
import { CATEGORIAS_AJUSTE, CAUSAS_AJUSTE, rotuloCategoria, rotuloCausa, type CategoriaAjuste, type CausaAjuste } from "@/lib/conteudo/ajustes";

export interface AjusteNoHistorico { id: string; categorias: string[] | null; causa: string | null; classificadoPor: "pessoa" | "ia" | null }

export default function CategoriaDoAjuste({ ajuste, podeCorrigir }: { ajuste: AjusteNoHistorico; podeCorrigir: boolean }) {
  const [atual, setAtual] = useState(ajuste);
  const [editando, setEditando] = useState(false);
  const [cats, setCats] = useState<CategoriaAjuste[]>((ajuste.categorias ?? []) as CategoriaAjuste[]);
  const [causa, setCausa] = useState<CausaAjuste | null>((ajuste.causa as CausaAjuste) ?? null);
  const [salvando, setSalvando] = useState(false);

  const salvar = async () => {
    if (!cats.length || salvando) return;
    setSalvando(true);
    try {
      const r = await fetch(`/api/conteudo/ajustes/${atual.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ categorias: cats, causa }),
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) { toast.error(j.error ?? "Não consegui salvar a categoria."); return; }
      const anterior = atual;
      setAtual({ ...atual, categorias: cats, causa: causa ?? "indefinida", classificadoPor: "pessoa" });
      setEditando(false);
      toast.success("Categoria corrigida.", {
        action: { label: "Desfazer", onClick: () => void fetch(`/api/conteudo/ajustes/${atual.id}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ categorias: anterior.categorias, causa: anterior.causa }),
        }).then((rr) => { if (rr.ok) { setAtual(anterior); setCats((anterior.categorias ?? []) as CategoriaAjuste[]); } else toast.error("Não consegui desfazer."); }) },
      });
    } catch {
      toast.error("Sem conexão — a categoria não foi salva.");
    } finally { setSalvando(false); }
  };

  if (editando) {
    return (
      <span className="block mt-1 space-y-1">
        <span className="flex flex-wrap gap-1" role="group" aria-label="Tipo de ajuste">
          {CATEGORIAS_AJUSTE.map((c) => (
            <button key={c.id} type="button" aria-pressed={cats.includes(c.id)} onClick={() => setCats((a) => a.includes(c.id) ? a.filter((x) => x !== c.id) : [...a, c.id].slice(-3))}
              className={`px-2 h-6 rounded-full text-[10px] border ${cats.includes(c.id) ? "bg-primary/10 text-primary border-primary/40" : "border-border text-muted-foreground hover:bg-muted"}`}>
              {c.rotulo}
            </button>
          ))}
        </span>
        <span className="flex flex-wrap gap-1" role="group" aria-label="Por que aconteceu">
          {CAUSAS_AJUSTE.map((c) => (
            <button key={c.id} type="button" aria-pressed={causa === c.id} onClick={() => setCausa(c.id)}
              className={`px-2 h-6 rounded-full text-[10px] border ${causa === c.id ? "bg-foreground/10 text-foreground border-foreground/30" : "border-border text-muted-foreground hover:bg-muted"}`}>
              {c.rotulo}
            </button>
          ))}
        </span>
        <span className="flex gap-1.5">
          <button type="button" onClick={() => void salvar()} disabled={!cats.length || salvando} className="h-6 px-2 rounded-md bg-primary text-primary-foreground text-[10px] font-medium disabled:opacity-40">{salvando ? "Salvando…" : "Salvar"}</button>
          <button type="button" onClick={() => setEditando(false)} disabled={salvando} className="h-6 px-2 rounded-md text-[10px] text-muted-foreground hover:bg-muted">Cancelar</button>
        </span>
      </span>
    );
  }

  const temCategoria = !!atual.categorias?.length;
  return (
    <span className="flex flex-wrap items-center gap-1 mt-0.5">
      {temCategoria
        ? atual.categorias!.map((c) => <span key={c} className="px-1.5 rounded bg-muted text-[10px] text-muted-foreground">{rotuloCategoria(c)}</span>)
        : <span className="text-[10px] text-muted-foreground italic">sem categoria ainda</span>}
      {atual.causa && atual.causa !== "indefinida" && <span className="text-[10px] text-muted-foreground">· {rotuloCausa(atual.causa)}</span>}
      {atual.classificadoPor === "ia" && <span className="text-[10px] text-muted-foreground" title="Classificado pela IA — corrija se estiver errado">· IA</span>}
      {podeCorrigir && (
        <button type="button" onClick={() => setEditando(true)} className="text-[10px] text-primary hover:underline">{temCategoria ? "corrigir" : "classificar"}</button>
      )}
    </span>
  );
}
