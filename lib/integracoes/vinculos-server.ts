// lib/integracoes/vinculos-server.ts — GRAVAR, DESFAZER E RECUSAR uma integração de cliente (18/12/2026). Só servidor.
//
// A ligação MANUAL (o botão "ligar" de uma sugestão) passa pelas rotas que já gravam cada campo — /api/clients/update
// (Meta), /api/clients/[id]/google, /api/clients/group-mapping, /api/meta/instagram/discover — com as checagens de
// dono e os efeitos de cada uma. Daqui saem só:
//   · a ligação AUTOMÁTICA da descoberta, que só preenche campo VAZIO (`.is(coluna, null)`): se alguém ligou na mão
//     entre a leitura e a gravação, nada é sobrescrito;
//   · o registro (integracao_vinculos) de toda ligação automática e de toda sugestão confirmada;
//   · o "desfazer", que volta a ficha para vazio SÓ se ela ainda está com o que foi ligado — e marca o par como
//     recusado, para a descoberta de amanhã não ligar de novo;
//   · o "não é deste cliente" de uma sugestão.

import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { registrarHistorico } from "@/lib/clients/historico";
import type { Casamento, TipoDescobrivel } from "./casamento";

/** As colunas da ficha de cada tipo: a chave e o que mais se grava/limpa junto. */
export const COLUNAS_DO_TIPO: Record<TipoDescobrivel, { chave: string; nome: string | null; outras: string[] }> = {
  meta: { chave: "meta_ad_account_id", nome: "meta_ad_account_name", outras: [] },
  instagram: { chave: "ig_business_account_id", nome: "ig_username_cache", outras: ["fb_page_id"] },
  google_ads: { chave: "google_ads_customer_id", nome: "google_ads_nome", outras: ["google_ads_login_id"] },
  perfil: { chave: "google_perfil_local", nome: "google_perfil_nome", outras: [] },
  analytics: { chave: "google_analytics_propriedade", nome: "google_analytics_nome", outras: [] },
  whatsapp: { chave: "whatsapp_group_jid", nome: "whatsapp_group_name", outras: [] },
};

export const ROTULO_TIPO: Record<TipoDescobrivel, string> = {
  meta: "Meta Ads", instagram: "Instagram", google_ads: "Google Ads", perfil: "Perfil da Empresa", analytics: "Google Analytics", whatsapp: "grupo do WhatsApp",
};

// ── A migração existe? (o deploy não aplica migração — o mesmo cuidado de lib/google/colunas.ts) ──
let sabido: { tem: boolean; em: number } | null = null;
/** false só quando a tabela não existe. Outra falha LANÇA: "não consegui conferir" não é "não existe". */
export async function temTabelasIntegracao(): Promise<boolean> {
  if (sabido && (sabido.tem || Date.now() - sabido.em < 5 * 60_000)) return sabido.tem;
  const { error } = await supabaseAdmin.from("integracao_sugestoes").select("client_id").limit(1);
  if (error && !/does not exist|schema cache|PGRST205|42P01/i.test(`${error.code} ${error.message}`)) {
    throw new Error(`Não consegui conferir as tabelas de integração: ${error.message}`);
  }
  sabido = { tem: !error, em: Date.now() };
  return sabido.tem;
}

function camposDe(tipo: TipoDescobrivel, chave: string | null, nome: string | null, extra?: Record<string, string | null>): Record<string, string | null> {
  const cols = COLUNAS_DO_TIPO[tipo];
  const out: Record<string, string | null> = { [cols.chave]: chave };
  if (cols.nome) out[cols.nome] = chave ? (tipo === "instagram" ? extra?.username ?? null : nome?.slice(0, 200) ?? null) : null;
  if (tipo === "instagram") out.fb_page_id = chave ? extra?.pageId ?? null : null;
  if (tipo === "google_ads") out.google_ads_login_id = chave ? extra?.loginId ?? null : null;
  return out;
}

/** Efeitos de mudar a conta de anúncio ou o Instagram: espelho do alerta de verba e cache do portal. Nunca lança. */
async function depoisDeMudar(tipo: TipoDescobrivel, clientId: string, chave: string, nome: string | null, ligou: boolean): Promise<string | null> {
  try {
    if (tipo === "meta") {
      if (ligou) {
        const { espelharConta } = await import("@/lib/clients/conta-meta-server");
        const e = await espelharConta(clientId, chave, nome);
        if (e) return `a conta entrou na ficha mas não no alerta de verba (${e})`;
      } else {
        const { error } = await supabaseAdmin.from("ad_accounts").delete().eq("client_id", clientId).eq("meta_account_id", chave);
        if (error) return `a conta saiu da ficha mas não do alerta de verba (${error.message})`;
      }
      const { esquecerSnapshots } = await import("@/lib/portal/snapshotCache");
      await esquecerSnapshots(clientId);
    }
    if (tipo === "instagram") {
      const { esquecerIgSnapshots } = await import("@/lib/meta/igSnapshot");
      await esquecerIgSnapshots(clientId);
    }
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export type DesfechoLigacao = { ok: true; logId: string | null; aviso?: string } | { ok: false; ocupado?: boolean; erro: string };

/**
 * A descoberta liga sozinha. Só grava se o campo AINDA está vazio; registra quem/quando/origem e põe no histórico do
 * cliente. Nunca lança.
 */
export async function ligarSozinho(m: Casamento, nomeCliente: string, quem: string): Promise<DesfechoLigacao> {
  const cols = COLUNAS_DO_TIPO[m.tipo];
  try {
    let q = supabaseAdmin.from("clients").update(camposDe(m.tipo, m.chave, m.nome, m.extra)).eq("id", m.clientId).is(cols.chave, null);
    // Instagram: quem tem só o @ público não é tocado aqui (é sugestão — a pessoa decide trocar).
    if (m.tipo === "instagram") q = q.is("ig_public_username", null);
    const { data, error } = await q.select("id");
    if (error) return { ok: false, erro: error.code === "23505" ? "o banco recusou: a conta já é de outro cliente" : error.message };
    if (!data?.length) return { ok: false, ocupado: true, erro: "o cliente ganhou um vínculo deste tipo enquanto a descoberta rodava" };

    const aviso = await depoisDeMudar(m.tipo, m.clientId, m.chave, m.nome, true);
    const { data: log, error: eLog } = await supabaseAdmin.from("integracao_vinculos").insert({
      client_id: m.clientId, tipo: m.tipo, chave: m.chave, nome: m.nome, origem: "automatica",
      pontos: m.pontos, motivo: m.motivo, antes: {}, feito_por: quem,
    }).select("id").single();
    // Sem o registro não há "desfazer" na tela: a ligação fica (está certa pela regra), mas o erro aparece.
    const avisos = [aviso, eLog ? `registro não gravado (${eLog.message}) — desfaça pela ficha se precisar` : null].filter(Boolean).join("; ");
    await registrarHistorico({
      clientId: m.clientId, tipo: "manual", ator: "sistema",
      descricao: `${ROTULO_TIPO[m.tipo]} ligado sozinho pela descoberta: "${m.nome}" (${m.motivo}). Dá para desfazer em Sistema › Integrações › Por cliente.`,
    });
    console.info(`[descoberta] ${nomeCliente}: ${m.tipo} → ${m.nome} (${m.motivo}, ${m.pontos})`);
    return { ok: true, logId: (log?.id as string | undefined) ?? null, ...(avisos ? { aviso: avisos } : {}) };
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.message : String(e) };
  }
}

/** Marca o par como "não é deste cliente": não volta como sugestão nem como ligação automática. */
export async function recusar(clientId: string, tipo: TipoDescobrivel, chave: string, nome: string | null, quem: string): Promise<string | null> {
  const agora = new Date().toISOString();
  const { error } = await supabaseAdmin.from("integracao_sugestoes").upsert({
    client_id: clientId, tipo, chave, nome, estado: "recusada", recusada_por: quem, recusada_em: agora, atualizado_em: agora,
  }, { onConflict: "client_id,tipo,chave" });
  return error ? error.message : null;
}

/** Volta atrás numa recusa (a pessoa clicou "não é" por engano). */
export async function desfazerRecusa(clientId: string, tipo: TipoDescobrivel, chave: string): Promise<string | null> {
  const { error } = await supabaseAdmin.from("integracao_sugestoes")
    .update({ estado: "aberta", recusada_por: null, recusada_em: null, atualizado_em: new Date().toISOString() })
    .eq("client_id", clientId).eq("tipo", tipo).eq("chave", chave).eq("estado", "recusada");
  return error ? error.message : null;
}

/**
 * Desfaz uma ligação registrada (automática ou sugestão confirmada). A ficha só volta para vazio se ainda está com o
 * que foi ligado — se alguém já trocou, nada é mexido e a frase diz isso.
 */
export async function desfazer(logId: string, quem: string): Promise<{ ok: true; aviso?: string } | { ok: false; status: number; erro: string }> {
  const { data: log, error } = await supabaseAdmin.from("integracao_vinculos")
    .select("id, client_id, tipo, chave, nome, desfeito_em").eq("id", logId).maybeSingle();
  if (error) return { ok: false, status: 500, erro: `Não consegui ler o registro: ${error.message}` };
  if (!log) return { ok: false, status: 404, erro: "Registro não encontrado — recarregue a tela." };
  if (log.desfeito_em) return { ok: true, aviso: "já estava desfeito" };
  const tipo = log.tipo as TipoDescobrivel;
  const cols = COLUNAS_DO_TIPO[tipo];

  const { data: c, error: eC } = await supabaseAdmin.from("clients").select(`id, ${cols.chave}`).eq("id", log.client_id).maybeSingle();
  if (eC) return { ok: false, status: 500, erro: `Não consegui ler o cliente: ${eC.message}` };
  const atual = (c as Record<string, string | null> | null)?.[cols.chave] ?? null;
  if (atual && atual !== log.chave) {
    return { ok: false, status: 409, erro: `A ficha já foi trocada depois (agora está ${atual}). Nada foi desfeito — mude pela ficha do cliente.` };
  }
  if (atual) {
    const { data: feito, error: eU } = await supabaseAdmin.from("clients").update(camposDe(tipo, null, null))
      .eq("id", log.client_id).eq(cols.chave, log.chave).select("id");
    if (eU) return { ok: false, status: 500, erro: `Não consegui tirar da ficha: ${eU.message}. Nada foi desfeito.` };
    if (!feito?.length) return { ok: false, status: 409, erro: "A ficha mudou enquanto eu desfazia. Recarregue e confira." };
  }
  const aviso = atual ? await depoisDeMudar(tipo, log.client_id, log.chave, null, false) : null;
  const agora = new Date().toISOString();
  const { error: eL } = await supabaseAdmin.from("integracao_vinculos").update({ desfeito_em: agora, desfeito_por: quem }).eq("id", logId);
  const eR = await recusar(log.client_id, tipo, log.chave, log.nome, quem);
  await registrarHistorico({
    clientId: log.client_id, tipo: "manual", ator: quem,
    descricao: `${ROTULO_TIPO[tipo]} "${log.nome ?? log.chave}" desfeito — a descoberta não liga de novo este par.`,
  });
  const avisos = [aviso, eL ? `registro não marcado (${eL.message})` : null, eR ? `a recusa não foi gravada (${eR}) — a descoberta pode sugerir de novo` : null].filter(Boolean).join("; ");
  return { ok: true, ...(avisos ? { aviso: avisos } : {}) };
}

/**
 * A pessoa clicou "ligar" numa sugestão e a rota do campo gravou. Aqui: confere que a ficha está mesmo com a chave,
 * registra (origem=sugestao) e fecha as sugestões abertas daquele tipo para o cliente.
 */
export async function registrarConfirmacao(
  p: { clientId: string; tipo: TipoDescobrivel; chave: string; nome: string | null; pontos?: number | null; motivo?: string | null },
  quem: string,
): Promise<{ ok: true; logId: string } | { ok: false; status: number; erro: string }> {
  const cols = COLUNAS_DO_TIPO[p.tipo];
  const { data: c, error } = await supabaseAdmin.from("clients").select(`id, ${cols.chave}`).eq("id", p.clientId).maybeSingle();
  if (error) return { ok: false, status: 500, erro: `Não consegui conferir a ficha: ${error.message}` };
  if (!c) return { ok: false, status: 404, erro: "Cliente não encontrado." };
  if ((c as unknown as Record<string, string | null>)[cols.chave] !== p.chave) {
    return { ok: false, status: 409, erro: "A ficha não está com este vínculo — a gravação não aconteceu. Tente ligar de novo." };
  }
  const { data: log, error: eL } = await supabaseAdmin.from("integracao_vinculos").insert({
    client_id: p.clientId, tipo: p.tipo, chave: p.chave, nome: p.nome, origem: "sugestao",
    pontos: p.pontos ?? null, motivo: p.motivo ?? null, antes: {}, feito_por: quem,
  }).select("id").single();
  if (eL) return { ok: false, status: 500, erro: `Ligado na ficha, mas o registro não foi gravado (${eL.message}).` };
  await supabaseAdmin.from("integracao_sugestoes").delete().eq("client_id", p.clientId).eq("tipo", p.tipo).eq("estado", "aberta");
  return { ok: true, logId: log.id as string };
}
