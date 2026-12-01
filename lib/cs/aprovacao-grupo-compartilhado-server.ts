// lib/cs/aprovacao-grupo-compartilhado-server.ts — as LEITURAS que dizem de qual card/cliente é uma
// mensagem num grupo de mais de um cliente. A regra (pura) está em ./aprovacao-grupo-compartilhado.ts.
// Nunca lança: leitura que falha vira "não sei", e "não sei" não aprova nada.

import { supabaseAdmin } from "@/lib/supabase/server";
import { clienteDaMensagem, idsDeCardNoTexto, type CardDaMensagem, type PorOndeSoube } from "./aprovacao-grupo-compartilhado";

/**
 * O card da arte que a mensagem cita (resposta à arte mandada pelo "Enviar pro cliente").
 *  · pelo id da mensagem citada, gravado em card_envios_cliente.resultado[].msgId (envios a partir
 *    de 01/12/2026);
 *  · sem ele (envio antigo), pelo texto citado = a legenda que foi com a primeira arte, desde que
 *    essa legenda, neste grupo, seja de UM card só em todo o histórico (sem janela de tempo de
 *    propósito: legenda repetida em outro card, mesmo antigo, vira "não sei", nunca o card errado).
 */
export async function cardDaArteCitada(groupJid: string, quotedMsgId?: string | null, quotedText?: string | null): Promise<CardDaMensagem | null> {
  try {
    if (quotedMsgId) {
      const { data, error } = await supabaseAdmin.from("card_envios_cliente").select("card_id, client_id")
        // String JSON de propósito: com array, o supabase-js monta literal de array do Postgres ({…}), não jsonb.
        .eq("grupo_jid", groupJid).contains("resultado", JSON.stringify([{ msgId: quotedMsgId }])).limit(5);
      if (!error) {
        const cards = new Map((data ?? []).map((r) => [r.card_id as string, (r.client_id as string) ?? null]));
        if (cards.size === 1) {
          const [id, clientId] = [...cards.entries()][0];
          if (clientId) return { id, clientId };
        }
        if (cards.size > 1) return null;
      }
    }
    const legenda = (quotedText ?? "").trim();
    if (!legenda) return null;
    const { data, error } = await supabaseAdmin.from("card_envios_cliente").select("card_id, client_id")
      .eq("grupo_jid", groupJid).eq("texto", legenda).limit(50);
    if (error) return null;
    const cards = new Map((data ?? []).map((r) => [r.card_id as string, (r.client_id as string) ?? null]));
    if (cards.size !== 1) return null; // a mesma legenda em dois cards → não dá para saber
    const [id, clientId] = [...cards.entries()][0];
    return clientId ? { id, clientId } : null;
  } catch {
    return null;
  }
}

/** De quem é cada card cujo id foi escrito na mensagem. */
export async function cardsPorId(ids: readonly string[]): Promise<CardDaMensagem[]> {
  if (!ids.length) return [];
  try {
    const { data, error } = await supabaseAdmin.from("content_cards").select("id, client_id").in("id", ids.slice(0, 20));
    if (error) return [];
    return (data ?? []).filter((r) => r.client_id).map((r) => ({ id: r.id as string, clientId: r.client_id as string }));
  } catch {
    return [];
  }
}

/**
 * Num grupo de MAIS DE UM cliente: de qual cliente (e de qual card, se a mensagem aponta) é esta
 * mensagem. `cliente` null = não dá para saber com segurança → não aprovar nada e avisar a equipe.
 * Grupo de um cliente só: é ele, sem consultar nada.
 */
export async function clienteDaAprovacaoNoGrupo<C extends { id?: unknown }>(p: {
  groupJid: string;
  clientes: readonly C[];
  nomeDe: (c: C) => string;
  texto: string;
  quotedMsgId?: string | null;
  quotedText?: string | null;
}): Promise<{ cliente: C | null; cardId: string | null; por: PorOndeSoube | null }> {
  if (p.clientes.length <= 1) return { cliente: p.clientes[0] ?? null, cardId: null, por: null };
  const [arteCitada, cardsNoTexto] = await Promise.all([
    p.quotedMsgId || p.quotedText ? cardDaArteCitada(p.groupJid, p.quotedMsgId, p.quotedText) : Promise.resolve(null),
    cardsPorId(idsDeCardNoTexto(p.texto)),
  ]);
  const qual = clienteDaMensagem({
    clientes: p.clientes.map((k) => ({ id: String(k.id), nome: p.nomeDe(k) })),
    arteCitada, cardsNoTexto, texto: p.texto, textoCitado: p.quotedText,
  });
  if (qual.tipo !== "cliente") return { cliente: null, cardId: null, por: null };
  const cliente = p.clientes.find((k) => String(k.id) === qual.clienteId) ?? null;
  return cliente ? { cliente, cardId: qual.cardId, por: qual.por } : { cliente: null, cardId: null, por: null };
}
