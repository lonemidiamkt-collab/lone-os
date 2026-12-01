// lib/fichaViva/link.ts — o link da Ficha Viva pode abrir? (auditoria de segurança, 01/12/2026)
//
// Até aqui a página e as três rotas públicas (access, growth, submit) olhavam só "ficha ligada e não
// revogada". O cliente que saiu (arquivado / inativo / com data de churn) continuava abrindo a ficha,
// vendo o próprio faturamento e gravando por cima — o link nunca morria sozinho.
//
// Agora vale a MESMA regra do link do portal (lib/portal/token.ts → linkLiberado): desligado, revogado,
// ex-cliente e pausado não abrem. Muda só a chave liga/desliga e a revogação, que na ficha têm colunas
// próprias (ficha_viva_enabled, ficha_viva_token_revoked_at).

import { linkLiberado } from "@/lib/portal/token";

/** Colunas que a regra precisa — toda leitura do link da ficha inclui estas. */
export const COLUNAS_ACESSO_FICHA = "ficha_viva_enabled, ficha_viva_token_revoked_at, active, churned_at, paused_at, paused_until";

export interface LinhaDeAcessoFicha {
  ficha_viva_enabled?: boolean | null;
  ficha_viva_token_revoked_at?: string | null;
  active?: boolean | null;
  churned_at?: string | null;
  paused_at?: string | null;
  paused_until?: string | null;
}

/** O link da Ficha Viva pode abrir? Mesma regra do portal, com as colunas da ficha. */
export function fichaLiberada(c: LinhaDeAcessoFicha | null | undefined, agora: Date = new Date()): boolean {
  if (!c) return false;
  return linkLiberado({
    public_report_enabled: c.ficha_viva_enabled,
    public_report_token_revoked_at: c.ficha_viva_token_revoked_at,
    active: c.active,
    churned_at: c.churned_at,
    paused_at: c.paused_at,
    paused_until: c.paused_until,
  }, agora);
}
