// lib/clients/mudancas-acesso.ts — o que mudou no formulário de acessos do cliente (Onda 2, 2.5).
// null = a pessoa apagou o campo (antes virava `undefined`, o servidor ignorava e a tela dizia "Salvo!").

import type { ClientAccess } from "@/lib/types";

export type CampoDeAcesso = Exclude<keyof ClientAccess, "clientId" | "updatedBy" | "updatedAt">;
export type MudancasDeAcesso = Partial<Record<CampoDeAcesso, string | null>>;

export function mudancasDeAcesso(antes: Record<string, string>, agora: Record<string, string>): MudancasDeAcesso {
  const r: Record<string, string | null> = {};
  for (const [campo, valor] of Object.entries(agora)) {
    const novo = valor.trim();
    if (novo !== (antes[campo] ?? "").trim()) r[campo] = novo || null;
  }
  return r as MudancasDeAcesso;
}
