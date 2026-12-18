export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

import { NextRequest, NextResponse } from "next/server";
import { requireRole, GESTAO } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { TIPOS_DESCOBRIVEIS, porQueSugestao, type TipoDescobrivel } from "@/lib/integracoes/casamento";
import { montarLinha, type DadosCliente, type SugestaoCelula } from "@/lib/integracoes/por-cliente";
import { CHAVE_ULTIMA, ehAtivo, nomeDoCliente, type LinhaCliente } from "@/lib/integracoes/descoberta-server";
import { desfazer, desfazerRecusa, recusar, registrarConfirmacao, temTabelasIntegracao } from "@/lib/integracoes/vinculos-server";

// /api/integracoes/clientes — Sistema › Integrações › Por cliente (18/12/2026). docs: lib/integracoes/por-cliente.ts
//   GET  → uma linha por cliente ativo, uma célula por tipo (ligado / sugestão / falta / com erro), as sugestões da
//          descoberta, o que foi ligado sozinho (com o id do registro para desfazer) e a última procura.
//   POST { acao: "confirmar", clientId, tipo, chave, nome, pontos?, motivo? } → depois que a rota do campo gravou
//   POST { acao: "recusar", clientId, tipo, chave, nome } → "não é deste cliente" (não volta)
//   POST { acao: "desfazer_recusa", clientId, tipo, chave }
//   POST { acao: "desfazer", logId } → tira da ficha o que foi ligado (só se a ficha ainda está com ele)
// A ligação em si passa pelas rotas que já gravam cada campo (a tela chama /api/clients/update, /api/clients/[id]/google,
// /api/clients/group-mapping e /api/meta/instagram/discover). "Procurar agora" chama /api/system/integracoes-descoberta.
// Gestão (admin e gestor).

const ERRO_CONTA_META: Record<number, string> = {
  2: "conta desativada na Meta",
  3: "conta com pagamento pendente na Meta",
  7: "conta em análise de risco na Meta",
  8: "conta com pagamento pendente na Meta",
  9: "conta em período de carência (pagamento)",
  100: "conta sendo encerrada",
  101: "conta encerrada",
};

/** "Parcial — …" é aviso (parte leu); o resto é erro de verdade. */
const erroGoogle = (e: string | null | undefined) => (e && !/^Parcial/.test(e) ? e : null);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  const gate = await requireRole(req, GESTAO);
  if (gate instanceof NextResponse) return gate;
  const avisos: string[] = [];

  const { temColunasAnalytics } = await import("@/lib/google/colunas");
  const ga = await temColunasAnalytics();
  const { data: cls, error } = await supabaseAdmin.from("clients").select(
    "id, name, nome_fantasia, status, draft_status, active, meta_ad_account_id, meta_ad_account_name, ig_business_account_id, ig_username_cache, ig_public_username, " +
    "google_ads_customer_id, google_ads_nome, google_perfil_local, google_perfil_nome, whatsapp_group_jid, whatsapp_group_name" +
    (ga ? ", google_analytics_propriedade, google_analytics_nome" : ""));
  if (error) return NextResponse.json({ error: `Não consegui ler os clientes (${error.message}). Recarregue em alguns segundos.` }, { status: 503 });
  type Linha = LinhaCliente & Record<string, string | null>;
  const ativos = ((cls ?? []) as unknown as Linha[]).filter(ehAtivo)
    .sort((a, b) => nomeDoCliente(a).localeCompare(nomeDoCliente(b), "pt-BR"));
  const ids = ativos.map((c) => c.id);

  let comRegistro = false;
  try { comRegistro = await temTabelasIntegracao(); } catch (e) { avisos.push(e instanceof Error ? e.message : String(e)); }

  const [contas, sinc, crm, sug, logs, ultima] = await Promise.all([
    supabaseAdmin.from("ad_accounts").select("client_id, meta_account_id, account_status, sync_error, last_error_message").in("client_id", ids),
    supabaseAdmin.from("google_sincronia").select("client_id, ads_erro, perfil_erro, analytics_erro").in("client_id", ids),
    supabaseAdmin.from("crm_conexoes").select("client_id, provedor, ativa, ultimo_erro").in("client_id", ids),
    comRegistro ? supabaseAdmin.from("integracao_sugestoes").select("client_id, tipo, chave, nome, pontos, motivo, extra").eq("estado", "aberta").in("client_id", ids) : Promise.resolve({ data: [], error: null }),
    comRegistro ? supabaseAdmin.from("integracao_vinculos").select("id, client_id, tipo, chave, origem, feito_em, feito_por").is("desfeito_em", null).in("client_id", ids).order("feito_em", { ascending: false }) : Promise.resolve({ data: [], error: null }),
    supabaseAdmin.from("agency_settings").select("value").eq("key", CHAVE_ULTIMA).maybeSingle(),
  ]);
  const naoConferido: Partial<Record<string, string>> = {};
  if (contas.error) naoConferido.meta = `não li a carteira de tráfego (${contas.error.message})`;
  if (sinc.error) avisos.push(`Não li a última leitura do Google (${sinc.error.message}): erros do Google podem não aparecer.`);
  // CRM: tabela ausente (migração não aplicada) = ninguém tem CRM; outra falha = "não consegui conferir".
  const crmSemTabela = !!crm.error && /does not exist|schema cache|PGRST205|42P01/i.test(`${crm.error.code} ${crm.error.message}`);
  if (crm.error && !crmSemTabela) { naoConferido.ancora = `não li as conexões de CRM (${crm.error.message})`; naoConferido.site = naoConferido.ancora; }
  if (sug.error) avisos.push(`Não li as sugestões (${sug.error.message}).`);
  if (logs.error) avisos.push(`Não li o registro das ligações automáticas (${logs.error.message}): o "desfazer" não aparece agora.`);

  // Grupos do WhatsApp: grupo salvo que não está mais na instância = a Lone saiu (ou foi removida) do grupo.
  const { listGroups } = await import("@/lib/whatsapp/evolution");
  const grupos = await listGroups();
  const jids = grupos.ok ? new Set((grupos.data ?? []).map((g) => g.id)) : null;
  if (!grupos.ok) avisos.push(`Não consegui listar os grupos do WhatsApp agora (${grupos.error}): não dá para saber se algum grupo sumiu.`);

  // Âncora: quem já se cadastrou lá e ainda não tem conexão (só leitura — a conexão nasce na ficha).
  const semCrm = new Set(ids);
  for (const c of (crm.data ?? []) as { client_id: string }[]) semCrm.delete(c.client_id);
  const cadastrados = new Set<string>();
  let ancoraConferido = false;
  try {
    const { ancoraLigada, lerEstadosNoAncora } = await import("@/lib/integracoes/ancora-server");
    if (ancoraLigada() && semCrm.size) {
      const r = await lerEstadosNoAncora([...semCrm]);
      if (r.ok) { ancoraConferido = true; for (const e of r.data) if (e.estado === "cadastrou") cadastrados.add(e.ref_externa); }
      else avisos.push(`Não consegui perguntar ao Âncora quem já se cadastrou (${r.mensagem}).`);
    }
  } catch (e) { avisos.push(`Âncora: ${e instanceof Error ? e.message : String(e)}`); }

  const porCliente = <T extends { client_id: string }>(rows: T[] | null | undefined) => {
    const m = new Map<string, T[]>();
    for (const r of rows ?? []) m.set(r.client_id, [...(m.get(r.client_id) ?? []), r]);
    return m;
  };
  const mContas = porCliente(contas.data as { client_id: string; meta_account_id: string; account_status: number | null; sync_error: string | null; last_error_message: string | null }[]);
  const mSinc = porCliente(sinc.data as { client_id: string; ads_erro: string | null; perfil_erro: string | null; analytics_erro: string | null }[]);
  const mCrm = porCliente(crm.data as { client_id: string; provedor: string; ativa: boolean; ultimo_erro: string | null }[]);
  const mSug = porCliente(sug.data as { client_id: string; tipo: TipoDescobrivel; chave: string; nome: string | null; pontos: number | null; motivo: string | null; extra: Record<string, string | null> | null }[]);
  const mLog = porCliente(logs.data as { id: string; client_id: string; tipo: TipoDescobrivel; chave: string; origem: string; feito_em: string; feito_por: string }[]);

  const linhas = ativos.map((c) => {
    const conta = (mContas.get(c.id) ?? []).find((x) => x.meta_account_id === c.meta_ad_account_id || x.meta_account_id === `act_${c.meta_ad_account_id}`);
    const erroMeta = conta ? (ERRO_CONTA_META[conta.account_status ?? 1] ?? conta.sync_error ?? conta.last_error_message ?? null) : null;
    const s = (mSinc.get(c.id) ?? [])[0];
    const k = (mCrm.get(c.id) ?? [])[0];
    const sugestoes: Partial<Record<TipoDescobrivel, SugestaoCelula[]>> = {};
    const doCliente = mSug.get(c.id) ?? [];
    for (const x of doCliente.sort((a, b) => (b.pontos ?? 0) - (a.pontos ?? 0))) {
      const mesmas = doCliente.filter((y) => y.tipo === x.tipo).length;
      (sugestoes[x.tipo] ??= []).push({
        chave: x.chave, nome: x.nome ?? x.chave, pontos: x.pontos ?? 0, motivo: x.motivo ?? "",
        porque: porQueSugestao({ pontos: x.pontos ?? 0, donoAnterior: /já esteve em/.test(x.motivo ?? "") ? "ex-cliente" : undefined }, mesmas),
        ...(x.extra ? { extra: x.extra } : {}),
      });
    }
    // O "desfazer" vale para o registro mais recente de cada tipo que ainda bate com a ficha.
    const automaticos: DadosCliente["automaticos"] = {};
    const colChave: Record<TipoDescobrivel, string | null> = {
      meta: c.meta_ad_account_id, instagram: c.ig_business_account_id, google_ads: c.google_ads_customer_id,
      perfil: c.google_perfil_local, analytics: (c.google_analytics_propriedade as string | null) ?? null, whatsapp: c.whatsapp_group_jid,
    };
    for (const l of mLog.get(c.id) ?? []) {
      if (automaticos[l.tipo] || colChave[l.tipo] !== l.chave) continue;
      automaticos[l.tipo] = { logId: l.id, em: l.feito_em };
    }
    const d: DadosCliente = {
      id: c.id, nome: nomeDoCliente(c),
      meta: { conta: c.meta_ad_account_id, nomeConta: c.meta_ad_account_name, erro: erroMeta },
      instagram: { igId: c.ig_business_account_id, arroba: c.ig_username_cache, publico: c.ig_public_username },
      googleAds: { conta: c.google_ads_customer_id, nome: c.google_ads_nome, erro: erroGoogle(s?.ads_erro) },
      perfil: { local: c.google_perfil_local, nome: c.google_perfil_nome, erro: erroGoogle(s?.perfil_erro) },
      analytics: { propriedade: (c.google_analytics_propriedade as string | null) ?? null, nome: (c.google_analytics_nome as string | null) ?? null, erro: erroGoogle(s?.analytics_erro) },
      whatsapp: { jid: c.whatsapp_group_jid, nome: c.whatsapp_group_name, sumiu: !!(jids && c.whatsapp_group_jid && !jids.has(c.whatsapp_group_jid)) },
      crm: naoConferido.ancora ? undefined : k ? { provedor: k.provedor, ativa: k.ativa, erro: k.ultimo_erro } : null,
      ancoraCadastrou: ancoraConferido ? cadastrados.has(c.id) : null,
      sugestoes, automaticos,
      naoConferido: naoConferido as DadosCliente["naoConferido"],
    };
    return montarLinha(d);
  });

  let ultimaProcura: unknown = null;
  try { ultimaProcura = ultima.data?.value ? JSON.parse(String(ultima.data.value)) : null; } catch { /* resumo ilegível = sem resumo */ }

  return NextResponse.json({
    linhas, ultimaProcura, comRegistro, avisos,
    podeLigar: { whatsapp: gate.user.isAdmin, instagram: gate.user.isAdmin },
    conferidoEm: new Date().toISOString(),
  });
}

export async function POST(req: NextRequest) {
  const gate = await requireRole(req, GESTAO);
  if (gate instanceof NextResponse) return gate;
  const quem = gate.user.email ?? "alguém da gestão";
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const acao = String(b?.acao ?? "");
  try {
    if (!(await temTabelasIntegracao())) {
      return NextResponse.json({ error: "Falta aplicar a migração 20261218120000_integracoes_cliente.sql: sem ela não há registro nem desfazer." }, { status: 503 });
    }
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não consegui conferir o banco." }, { status: 503 });
  }

  if (acao === "desfazer") {
    const logId = String(b?.logId ?? "");
    if (!UUID.test(logId)) return NextResponse.json({ error: "Registro inválido." }, { status: 400 });
    const r = await desfazer(logId, quem);
    return r.ok ? NextResponse.json({ ok: true, ...(r.aviso ? { aviso: r.aviso } : {}) }) : NextResponse.json({ error: r.erro }, { status: r.status });
  }

  const clientId = String(b?.clientId ?? "");
  const tipo = String(b?.tipo ?? "") as TipoDescobrivel;
  const chave = String(b?.chave ?? "").trim();
  if (!UUID.test(clientId)) return NextResponse.json({ error: "Cliente inválido." }, { status: 400 });
  if (!TIPOS_DESCOBRIVEIS.includes(tipo)) return NextResponse.json({ error: "Tipo de integração inválido." }, { status: 400 });
  if (!chave || chave.length > 200) return NextResponse.json({ error: "Recurso inválido." }, { status: 400 });
  const nome = typeof b?.nome === "string" ? b.nome.slice(0, 200) : null;

  if (acao === "confirmar") {
    const pontos = typeof b?.pontos === "number" ? Math.round(b.pontos) : null;
    const motivo = typeof b?.motivo === "string" ? b.motivo.slice(0, 200) : null;
    const r = await registrarConfirmacao({ clientId, tipo, chave, nome, pontos, motivo }, quem);
    return r.ok ? NextResponse.json({ ok: true, logId: r.logId }) : NextResponse.json({ error: r.erro }, { status: r.status });
  }
  if (acao === "recusar") {
    const e = await recusar(clientId, tipo, chave, nome, quem);
    return e ? NextResponse.json({ error: `Não consegui gravar: ${e}` }, { status: 500 }) : NextResponse.json({ ok: true });
  }
  if (acao === "desfazer_recusa") {
    const e = await desfazerRecusa(clientId, tipo, chave);
    return e ? NextResponse.json({ error: `Não consegui gravar: ${e}` }, { status: 500 }) : NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "ação desconhecida" }, { status: 400 });
}
