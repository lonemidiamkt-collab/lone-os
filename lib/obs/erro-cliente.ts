// lib/obs/erro-cliente.ts — o que a caixa-preta do navegador (/api/system/erro-cliente) aceita
// (auditoria de segurança, 01/12/2026).
//
// A rota é pública (a tela do portal e do cadastro também manda erro, sem login) e gravava qualquer
// corpo, de qualquer tamanho, sem limite de frequência, em trilha_navegador. Agora:
//   • corpo de até MAX_BYTES (acima disso, 413, sem ler o resto);
//   • só os campos conhecidos (msg, stack, url, acao), cada um cortado no tamanho que a rota já usava;
//   • `acao` só da lista que o app manda; outra vira "outra";
//   • a URL da tela e a mensagem passam pela mesma limpeza do Sentry (o caminho do portal leva o token
//     do cliente: /portal/<token>).
// O limite por IP / por pessoa fica na rota (lib/portal/limite.ts).

import { limparUrl } from "@/lib/obs/sentry-limpeza";

export const MAX_BYTES = 16 * 1024;

/** O que o app manda hoje (components/ErroCliente.tsx, ErrorBoundary, KanbanErrorBoundary, lib/obs/trilha.ts). */
export const ACOES_CONHECIDAS = new Set(["trilha", "window.error", "unhandledrejection", "sessao", "error-boundary"]);

export interface CorpoErroCliente {
  msg: string;
  stack: string | null;
  url: string;
  acao: string | null;
}

const texto = (v: unknown, max: number): string | null =>
  typeof v === "string" ? v.slice(0, max) : typeof v === "number" || typeof v === "boolean" ? String(v).slice(0, max) : null;

/** Lê o corpo já parseado. `null` = inválido (sem msg ou não é objeto). */
export function corpoErroCliente(bruto: unknown): CorpoErroCliente | null {
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return null;
  const b = bruto as Record<string, unknown>;
  const msg = texto(b.msg, 600);
  if (!msg || !msg.trim()) return null;
  const acaoBruta = texto(b.acao, 40);
  return {
    msg: limparUrl(msg),
    stack: b.stack == null ? null : limparUrl(texto(b.stack, 1500) ?? ""),
    url: limparUrl(texto(b.url, 120) ?? ""),
    acao: acaoBruta == null ? null : ACOES_CONHECIDAS.has(acaoBruta) ? acaoBruta : "outra",
  };
}
