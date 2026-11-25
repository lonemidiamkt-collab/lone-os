// lib/conteudo/edicao-card-server.ts — grava a edição do card conferindo a base (Onda 2, 2.1). Server-only.

import { supabaseAdmin } from "@/lib/supabase/server";
import { colunasDaBase, conflitosDaEdicao, fraseDoConflito, type CampoEmConflito } from "@/lib/conteudo/edicao-card";

export type ResultadoGravacao =
  | { ok: true }
  | { ok: false; status: 404 | 409 | 500; erro: string; conflitos?: CampoEmConflito[] };

type Linha = Record<string, unknown>;

async function lerBase(id: string, colunas: string[]): Promise<{ linha: Linha | null; erro: string | null }> {
  const { data, error } = await supabaseAdmin.from("content_cards").select([...colunas, "updated_at"].join(", ")).eq("id", id).maybeSingle();
  return { linha: (data as unknown as Linha | null) ?? null, erro: error?.message ?? null };
}

function recusaPorConflito(conflitos: CampoEmConflito[]): ResultadoGravacao {
  return { ok: false, status: 409, erro: fraseDoConflito(conflitos), conflitos };
}

const SUMIU: ResultadoGravacao = { ok: false, status: 404, erro: "Este card não existe mais — alguém pode ter apagado. Copie o que escreveu antes de fechar." };

/** Confere a base antes de mexer em qualquer coisa (a troca de etapa vem antes da gravação dos campos). */
export async function conferirBase(id: string, row: Linha, base: unknown): Promise<ResultadoGravacao> {
  const colunas = colunasDaBase(base);
  if (!colunas.length) return { ok: true };
  const { linha, erro } = await lerBase(id, colunas);
  if (erro) return { ok: false, status: 500, erro };
  if (!linha) return SUMIU;
  const conflitos = conflitosDaEdicao(base, row, linha);
  return conflitos.length ? recusaPorConflito(conflitos) : { ok: true };
}

/**
 * Grava os campos. Com base: compara o que está no banco e só grava se a linha ainda for a que foi
 * lida (`updated_at`); se alguém gravou no meio, lê de novo e confere de novo. Sem base (mover,
 * arquivar, anexar), grava direto. Nos dois, 0 linhas não é sucesso.
 */
export async function gravarEdicao(id: string, row: Linha, base: unknown): Promise<ResultadoGravacao> {
  const colunas = colunasDaBase(base);
  if (!colunas.length) {
    const { data, error } = await supabaseAdmin.from("content_cards").update(row).eq("id", id).select("id");
    if (error) return { ok: false, status: 500, erro: error.message };
    return data?.length ? { ok: true } : SUMIU;
  }
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    const { linha, erro } = await lerBase(id, colunas);
    if (erro) return { ok: false, status: 500, erro };
    if (!linha) return SUMIU;
    const conflitos = conflitosDaEdicao(base, row, linha);
    if (conflitos.length) return recusaPorConflito(conflitos);
    const gravar = supabaseAdmin.from("content_cards").update({ ...row, updated_at: new Date().toISOString() }).eq("id", id);
    const lido = linha.updated_at as string | null | undefined;
    const { data, error } = await (lido ? gravar.eq("updated_at", lido) : gravar.is("updated_at", null)).select("id");
    if (error) return { ok: false, status: 500, erro: error.message };
    if (data?.length) return { ok: true };
  }
  return { ok: false, status: 409, erro: "Este card está sendo mexido por outras pessoas agora. O que você escreveu continua aqui — tente salvar de novo." };
}
