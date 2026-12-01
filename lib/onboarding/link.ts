// lib/onboarding/link.ts — o que o link de cadastro (/onboarding/<token>) ainda pode fazer
// (auditoria de segurança, 01/12/2026).
//
// O link não expirava: depois de ENVIADO, quem tivesse a URL (encaminhada no WhatsApp, no histórico de
// um computador emprestado) continuava lendo CPF, endereço e documentos do responsável — e podia
// reescrever tudo pelo auto_save ou reenviar o cadastro por cima do que a equipe já conferiu.
//
// Regra agora:
//   • ABERTO (ainda não enviado): lê e grava como antes.
//   • ENVIADO: nenhuma escrita (auto_save, submit, remover documento, upload, consulta de CNPJ) e a
//     leitura devolve só o status ("já enviado"), sem dado pessoal. Para corrigir algo, a equipe gera
//     um link novo (Clientes → completar cadastro), que nasce pré-preenchido.
//   • EXPIRADO: passados PRAZO_POS_ENVIO_DIAS do envio, nem o status sai — o link vira "expirado".
//
// O prazo conta de `submitted_at`, que o envio já grava; não precisa de coluna nova. Link nunca
// enviado continua sem prazo (o cliente pode levar semanas para juntar os documentos, e o
// "completar cadastro" reaproveita o link aberto) — ver o relatório da auditoria.

/** Dias, depois do envio, em que o link ainda responde "já enviado". Depois disso, 410 (expirado). */
export const PRAZO_POS_ENVIO_DIAS = 30;

export const FRASE_JA_ENVIADO =
  "Este cadastro já foi enviado e está com a equipe da Lone Mídia. Para corrigir algo, fale com a equipe pelo WhatsApp — eles mandam um link novo.";
export const FRASE_EXPIRADO = "Este link de cadastro expirou. Se precisar mudar algum dado, peça um link novo à equipe da Lone Mídia.";

export interface LinhaDoLink {
  status?: string | null;
  submitted_at?: string | null;
}

export type EstadoDoLink = "aberto" | "enviado" | "expirado";

export function estadoDoLink(sub: LinhaDoLink, agora: Date = new Date()): EstadoDoLink {
  if (sub.status !== "submitted") return "aberto";
  const enviadoEm = sub.submitted_at ? Date.parse(sub.submitted_at) : NaN;
  // Enviado sem data (linha antiga): trata como enviado, sem prazo — melhor que abrir os dados.
  if (!Number.isFinite(enviadoEm)) return "enviado";
  return agora.getTime() - enviadoEm > PRAZO_POS_ENVIO_DIAS * 86_400_000 ? "expirado" : "enviado";
}

/** O link ainda aceita escrita? Só enquanto não foi enviado. */
export function linkAceitaEscrita(sub: LinhaDoLink | null | undefined): boolean {
  return !!sub && sub.status !== "submitted";
}

/** O que a leitura pública devolve de um cadastro já enviado: só o status, nada pessoal. */
export function respostaDeEnviado(sub: LinhaDoLink) {
  return { error: "already_submitted" as const, status: "submitted" as const, enviadoEm: sub.submitted_at ?? null };
}

/** Corpo + status HTTP da recusa de escrita num link enviado (ou expirado). */
export function recusaDeEscrita(sub: LinhaDoLink, agora: Date = new Date()): { corpo: Record<string, unknown>; status: number } {
  if (estadoDoLink(sub, agora) === "expirado") return { corpo: { error: FRASE_EXPIRADO, codigo: "expirado" }, status: 410 };
  return { corpo: { error: FRASE_JA_ENVIADO, codigo: "already_submitted" }, status: 409 };
}
