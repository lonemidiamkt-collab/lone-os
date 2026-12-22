// lib/conteudo/programador-avisos.ts — quem fica sabendo do que acontece na fila do Programador (22/12/2026).
//
// Falha nunca fica calada: sininho sempre (social do cliente + gestão quando é grave) e, no que pede ação, mensagem
// no grupo interno marcando o social. Cada aviso é registrado no ops_log com uma chave própria: a mesma coisa não
// é avisada duas vezes. Aviso que falha não derruba a rodada.

import { supabaseAdmin } from "@/lib/supabase/server";
import { isoParaSaoPaulo, type Destino } from "./programador";

export type Evento = "falhou" | "segurado" | "reconfirmar" | "atrasado" | "pausa_token" | "pausa_cliente" | "fila_parada" | "sugerido";

const NOME: Record<Destino, string> = { instagram: "Instagram", facebook: "Facebook" };

export interface DadosDoAviso {
  cliente: string;
  destino?: Destino | null;
  publicarEm?: string | null;
  detalhe?: string | null;
  social?: string | null;
}

/** Texto do aviso. Puro: testado em tests/programador-avisos.test.ts. */
export function textoDoAviso(evento: Evento, d: DadosDoAviso): { title: string; body: string; grave: boolean; whatsapp: boolean } {
  const onde = d.destino ? ` no ${NOME[d.destino]}` : "";
  const quando = d.publicarEm ? (() => { const q = isoParaSaoPaulo(d.publicarEm); return ` de ${q.data.split("-").reverse().slice(0, 2).join("/")} às ${q.hora}`; })() : "";
  const detalhe = d.detalhe ? ` ${d.detalhe}` : "";
  switch (evento) {
    case "falhou":
      return { title: `Post não saiu: ${d.cliente}`, body: `O post${quando}${onde} falhou.${detalhe} Abra o card para reprogramar.`, grave: true, whatsapp: true };
    case "segurado":
      return { title: `Post segurado: ${d.cliente}`, body: `O post${quando}${onde} está segurado e não vai sair sozinho.${detalhe}`, grave: false, whatsapp: true };
    case "reconfirmar":
      return { title: `Reconfirmar post: ${d.cliente}`, body: `A arte ou a legenda do post${quando} mudou depois de programar. Ele só sai depois de confirmado de novo no card.`, grave: false, whatsapp: true };
    case "atrasado":
      return { title: `Post saiu atrasado: ${d.cliente}`, body: `O post${quando}${onde} saiu com atraso.${detalhe}`, grave: false, whatsapp: false };
    case "pausa_token":
      return { title: "Programador pausado: acesso da Meta caiu", body: `Nenhum post sai até alguém reconectar a Meta e retomar.${detalhe}`, grave: true, whatsapp: true };
    case "sugerido":
      return { title: `Post pré-programado: ${d.cliente}`, body: `O cliente aprovou e o post ficou sugerido para${quando || " a data do card"}. Confira no card e confirme: sem confirmar, não sai.`, grave: false, whatsapp: false };
    case "fila_parada":
      return { title: "Programador parado: a fila não está rodando", body: `Há posts para sair e a fila do Programador não roda há alguns minutos. Confira o worker no servidor.${detalhe}`, grave: true, whatsapp: true };
    case "pausa_cliente":
      return { title: `Programador pausado: ${d.cliente}`, body: `Três falhas seguidas nos posts deste cliente. Os posts dele ficam parados até alguém retomar.${detalhe}`, grave: true, whatsapp: true };
  }
}

async function admins(): Promise<string[]> {
  const { data, error } = await supabaseAdmin.from("team_members").select("name").eq("role", "admin").eq("is_active", true).is("deleted_at", null);
  if (error) console.error("[programador] avisos, gestão:", error.message);
  return (data ?? []).map((m) => m.name as string).filter(Boolean);
}

/**
 * Avisa uma vez por `chave`. Devolve false se já tinha avisado (ou se o registro falhou: melhor um aviso a menos
 * do que avisar em laço).
 */
export async function avisar(evento: Evento, chave: string, base: { clientId?: string | null; cardId?: string | null; destino?: Destino | null; publicarEm?: string | null; detalhe?: string | null }): Promise<boolean> {
  try {
    let cliente = "todos os clientes";
    let social: string | null = null;
    if (base.clientId) {
      const { data } = await supabaseAdmin.from("clients").select("name, nome_fantasia, assigned_social").eq("id", base.clientId).maybeSingle();
      cliente = ((data?.nome_fantasia as string) || (data?.name as string)) ?? "cliente";
      social = (data?.assigned_social as string | null) ?? null;
    }
    const t = textoDoAviso(evento, { cliente, destino: base.destino, publicarEm: base.publicarEm, detalhe: base.detalhe, social });

    // A chave no ops_log é o que impede o mesmo aviso de sair duas vezes.
    const { error: eChave } = await supabaseAdmin.from("ops_log").insert({
      operation_id: `aviso:${chave}`,
      action: `publicacao:aviso_${evento}`,
      actor: "Programador (Lone OS)",
      card_id: base.cardId ?? null,
      before: null,
      after: { title: t.title, body: t.body },
    });
    if (eChave) {
      if (eChave.code !== "23505") console.error("[programador] avisos, registro:", eChave.message);
      return false;
    }

    const para = new Set<string>(social ? [social] : []);
    if (t.grave || !social) for (const a of await admins()) para.add(a);
    if (para.size) {
      const { error } = await supabaseAdmin.from("notifications").insert(
        [...para].map((quem) => ({ type: "content", title: t.title, body: t.body, client_id: base.clientId ?? null, target_user: quem, read: false })),
      );
      if (error) console.error("[programador] avisos, sininho:", error.message);
    }

    const jid = process.env.CS_INTERNAL_GROUP_JID;
    if (t.whatsapp && jid) {
      const { mencionar } = await import("@/lib/cs/mencao");
      const { csSendGroupText } = await import("@/lib/cs/notify");
      const m = await mencionar(social);
      const texto = `*${t.title}*\n${t.body}${m.trecho ? `\n${m.notifica ? "@" : ""}${m.trecho}` : ""}`;
      const r = await csSendGroupText(jid, texto, undefined, { origem: "programador", destino: "interno", prioridade: t.grave ? "urgente" : "info", clientId: base.clientId ?? null, idem: `programador:${chave}` }, m.jids);
      if (!r.ok) console.error("[programador] avisos, WhatsApp:", r.error);
    }
    return true;
  } catch (e) {
    console.error("[programador] aviso falhou:", e instanceof Error ? e.message : e);
    return false;
  }
}
