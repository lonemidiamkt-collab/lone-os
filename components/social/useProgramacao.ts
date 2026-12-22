"use client";

// O que saiu no Instagram e até quando cada cliente está programado, para o mapa da semana e o Início.

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import { ddmm } from "@/lib/conteudo/lacunas";
import type { DadosDaProgramacao, ItemProgramacao } from "@/lib/conteudo/programacao";

export function useProgramacao(de: string, ate: string) {
  const [dados, setDados] = useState<DadosDaProgramacao | null>(null);
  const [erro, setErro] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const pedido = useRef(0);

  const carregar = useCallback(async () => {
    const meu = ++pedido.current;
    try {
      const r = await authedFetch(`/api/conteudo/programacao?de=${de}&ate=${ate}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = (await r.json()) as DadosDaProgramacao;
      if (meu === pedido.current) { setDados(j); setErro(false); }
    } catch {
      if (meu === pedido.current) setErro(true);
    }
  }, [de, ate]);
  useEffect(() => { void carregar(); }, [carregar]);

  const salvar = useCallback(async (itens: ItemProgramacao[], desfazendo = false): Promise<boolean> => {
    setSalvando(true);
    try {
      const r = await authedFetch("/api/conteudo/programacao", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ itens }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Não consegui salvar a programação.");
      await carregar();
      const n = `${itens.length} cliente${itens.length > 1 ? "s" : ""}`;
      const ateQuando = itens[0].ate;
      if (desfazendo) toast.success("Programação de antes restaurada.");
      else toast.success(ateQuando ? `Programado até ${ddmm(ateQuando)}: ${n}.` : `Informação retirada: ${n}.`, {
        action: { label: "Desfazer", onClick: () => void salvar(j.anteriores as ItemProgramacao[], true) },
      });
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não consegui salvar a programação.");
      return false;
    } finally {
      setSalvando(false);
    }
  }, [carregar]);

  return { dados, erro, recarregar: carregar, salvar, salvando };
}
