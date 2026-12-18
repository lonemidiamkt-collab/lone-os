// lib/cs/ouvinte.ts — MODO OUVINTE do Loninho (decisão do dono, 18/12/2026).
//
// O Loninho LÊ a conversa de todo grupo de cliente ativo para ter contexto, mas só RESPONDE e AGE nos
// grupos da allowlist do piloto (CS_PILOT_GROUP_JIDS). Antes, grupo fora da lista caía em "fora da
// allowlist do piloto" e só o texto escrito chegava ao corpus, sem o cliente certo garantido (o trigger
// do banco pega o cliente mais antigo do grupo, mesmo inativo) e sem rastro de áudio e imagem.
//
// Aqui fica só a parte que decide e monta: qual cliente ATIVO é dono do grupo (mapa em cache curto, para
// não consultar o banco a cada mensagem) e o texto que vai para o corpus. Quem grava é o inbound, no
// mesmo `cs_message_corpus` de sempre (lido pelo histórico do grupo, linha do tempo, gaveta de mensagens,
// estilo de escrita e regras da semana — esses dois últimos alimentam a ficha do cliente).
// Nada aqui envia mensagem nem chama IA.

import { supabaseAdmin } from "@/lib/supabase/server";

export interface ClienteDoMapa {
  id: string;
  whatsapp_group_jid: string | null;
  active?: boolean | null;
  churned_at?: string | null;
  draft_status?: string | null;
  created_at?: string | null;
}

/** Mesma regra de ativo do resto do sistema (início, tráfego hoje): active != false, sem churn, sem rascunho. */
export function ehClienteAtivo(c: Pick<ClienteDoMapa, "active" | "churned_at" | "draft_status">): boolean {
  return c.active !== false && !c.churned_at && !c.draft_status;
}

/**
 * grupo → cliente ativo. Dois clientes ativos no mesmo grupo (grupo compartilhado): fica o mais antigo,
 * a mesma escolha do trigger corpus_resolve_client — o corpus guarda um cliente por linha, e quem lê
 * por grupo (estilo, regras da semana) alcança os dois. Puro.
 */
export function montarMapaGrupos(clientes: ClienteDoMapa[]): Map<string, string> {
  const ordenados = [...clientes]
    .filter((c) => c.whatsapp_group_jid && ehClienteAtivo(c))
    .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
  const mapa = new Map<string, string>();
  for (const c of ordenados) {
    const jid = c.whatsapp_group_jid!.trim();
    if (jid && !mapa.has(jid)) mapa.set(jid, c.id);
  }
  return mapa;
}

/**
 * O que o ouvinte guarda: o texto como veio; áudio e imagem só como marcador (nada é transcrito nem
 * descrito — custaria IA por mensagem). Imagem com legenda guarda a legenda depois do marcador.
 */
export function textoDoOuvinte(m: { text?: string | null; isAudio?: boolean; isImage?: boolean }): string {
  const t = (m.text ?? "").trim();
  if (m.isAudio && !t) return "[áudio]";
  if (m.isImage) return t ? `[imagem] ${t}` : "[imagem]";
  return t;
}

export const CACHE_OUVINTE_MS = 60_000;

let cache: { mapa: Map<string, string>; em: number } | null = null;
let carregando: Promise<Map<string, string> | null> | null = null;

async function lerMapa(): Promise<Map<string, string> | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("clients")
      .select("id, whatsapp_group_jid, active, churned_at, draft_status, created_at")
      .not("whatsapp_group_jid", "is", null);
    if (error) {
      console.warn("[CS/ouvinte] não li os grupos dos clientes:", error.message);
      return null;
    }
    return montarMapaGrupos((data ?? []) as ClienteDoMapa[]);
  } catch (e) {
    console.warn("[CS/ouvinte] não li os grupos dos clientes:", e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * id do cliente ativo dono do grupo, ou null. Cache de 60 s. Leitura que falha devolve null e NÃO entra
 * no cache: o grupo cai no comportamento de antes (ignorado), e a próxima mensagem tenta de novo.
 */
export async function clienteAtivoDoGrupo(groupJid: string, agora = Date.now()): Promise<string | null> {
  if (!cache || agora - cache.em > CACHE_OUVINTE_MS) {
    carregando ??= lerMapa().finally(() => { carregando = null; });
    const mapa = await carregando;
    if (!mapa) return null;
    cache = { mapa, em: agora };
  }
  return cache.mapa.get(groupJid) ?? null;
}

/** Só para teste. */
export function _zerarCacheOuvinte(): void {
  cache = null;
  carregando = null;
}
