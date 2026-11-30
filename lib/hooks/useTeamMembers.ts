"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: string; // admin | manager | traffic | social | designer
  initials: string;
  unavailable_until?: string | null;
}

// Uma leitura para a página inteira, refeita quando envelhece. Antes o cache valia até recarregar a página
// (pessoa nova não aparecia) e o erro virava lista vazia sem aviso (25/11/2026, Onda 1.2).
const VALIDADE_MS = 60_000;
interface Estado { members: TeamMember[]; carregadoEm: number; erro: string | null; loading: boolean }
let estado: Estado = { members: [], carregadoEm: 0, erro: null, loading: true };
let emVoo: Promise<void> | null = null;
const ouvintes = new Set<() => void>();

function mudar(novo: Partial<Estado>) {
  estado = { ...estado, ...novo };
  ouvintes.forEach((f) => f());
}

function carregar(): Promise<void> {
  if (emVoo) return emVoo;
  emVoo = (async () => {
    try {
      const { data, error } = await supabase
        .from("team_members")
        .select("id, name, email, role, initials, unavailable_until")
        .eq("is_active", true)
        .order("name");
      if (error) throw new Error(error.message);
      mudar({ members: (data ?? []) as TeamMember[], carregadoEm: Date.now(), erro: null, loading: false });
    } catch (e) {
      // A lista que já estava na tela continua; o erro é dito por quem usa (`erro` + `recarregar`).
      mudar({ erro: e instanceof Error ? e.message : "falha de conexão", loading: false });
    } finally {
      emVoo = null;
    }
  })();
  return emVoo;
}

/** Depois de criar, renomear ou desativar alguém: a próxima tela lê de novo. */
export function esquecerEquipe() { estado = { ...estado, carregadoEm: 0 }; }

/** Contas dos testes automáticos não recebem cliente nem demanda (a mesma regra de lib/design/atribuir-server.ts). */
const ehContaDeTeste = (m: TeamMember) => /^qa-/i.test(m.email ?? "");

export function useTeamMembers() {
  const [, redesenhar] = useState(0);

  useEffect(() => {
    const f = () => redesenhar((n) => n + 1);
    ouvintes.add(f);
    f(); // pode ter carregado entre o primeiro desenho e este efeito
    if (Date.now() - estado.carregadoEm > VALIDADE_MS) void carregar();
    return () => { ouvintes.delete(f); };
  }, []);

  const recarregar = useCallback(async () => { mudar({ loading: true, erro: null }); await carregar(); }, []);

  const { members, loading, erro } = estado;
  return useMemo(() => {
    const byRole = (role: string) => members.filter((m) => m.role === role && !ehContaDeTeste(m));
    return {
      members,
      loading,
      /** A equipe não carregou: lista vazia aqui NÃO quer dizer "não há ninguém". */
      erro,
      recarregar,
      traffic: byRole("traffic"),
      social: byRole("social"),
      designer: byRole("designer"),
      manager: byRole("manager"),
      admin: byRole("admin"),
      /** Get members for a specific assignment field */
      forField: (field: "assignedTraffic" | "assignedSocial" | "assignedDesigner"): TeamMember[] => {
        if (field === "assignedTraffic") return [...byRole("traffic"), ...byRole("manager")];
        if (field === "assignedSocial") return byRole("social");
        if (field === "assignedDesigner") return byRole("designer");
        return members;
      },
    };
  }, [members, loading, erro, recarregar]);
}
