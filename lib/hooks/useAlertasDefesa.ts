"use client";

// Contagem dos alertas da Defesa Ativa ainda sem resposta, para o selo da aba do Tráfego. Era a faixa
// vermelha no topo da tela (DefesaAlertBanner); o aviso agora mora na aba onde se resolve.

import { useEffect, useState } from "react";
import { authedFetch } from "@/lib/supabase/authed-fetch";

export interface AlertasDefesa { total: number; criticos: number; erro: boolean }

export function useAlertasDefesa(): AlertasDefesa {
  const [estado, setEstado] = useState<AlertasDefesa>({ total: 0, criticos: 0, erro: false });
  useEffect(() => {
    let cancelado = false;
    const falhou = () => { if (!cancelado) setEstado((e) => ({ ...e, erro: true })); };
    async function carregar() {
      try {
        const r = await authedFetch("/api/defense/alerts?status=unack");
        if (!r.ok) return falhou();
        const { summary } = await r.json();
        if (!summary) return falhou();
        if (!cancelado) setEstado({ total: summary.unack_total, criticos: summary.unack_critical, erro: false });
      } catch { falhou(); }
    }
    void carregar();
    const t = setInterval(carregar, 60_000);
    return () => { cancelado = true; clearInterval(t); };
  }, []);
  return estado;
}
