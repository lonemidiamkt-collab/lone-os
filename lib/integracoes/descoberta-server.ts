// lib/integracoes/descoberta-server.ts — A DESCOBERTA: lista o que a Lone acessa, casa com os clientes e liga (ou
// sugere). Só servidor. Chamada pela rotina diária (POST /api/system/integracoes-descoberta), pelo botão "Procurar
// agora" da tela Integrações › Por cliente e pelo google-sync (lib/google/sincronizar.ts → detectarVinculos).
//
// Regra (lib/integracoes/casamento.ts): liga sozinho só o casamento forte, único dos dois lados, com o recurso livre e
// o par nunca recusado. O resto vira sugestão. Tudo que liga fica em integracao_vinculos, com "desfazer".
//
// Falha nunca vira vazio (docs/ERRO_RECUPERAVEL.md): fonte que não leu fica de fora — e as sugestões daquele tipo
// NÃO são apagadas (a de ontem continua valendo). O resultado diz, por tipo, o que leu e o que falhou.
//
// `seco: true` = ensaio: lê tudo, decide tudo, não grava nada. Sem a migração 20261218120000, a descoberta só roda
// seca (ligar sem registro tiraria o "desfazer").

import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import {
  chaveRecusa, decidir, TIPOS_DESCOBRIVEIS, porQueSugestao,
  type Casamento, type ClienteCasavel, type Recurso, type TipoDescobrivel,
} from "./casamento";
import { lerGoogle, lerMeta, lerWhatsapp, type Fonte } from "./descoberta-fontes";
import { ligarSozinho, temTabelasIntegracao } from "./vinculos-server";
import { completarPares, type Completar } from "./pares";
import { registrarHistorico } from "@/lib/clients/historico";

export const STATUS_ATIVOS = ["good", "average", "onboarding", "at_risk"] as const;
export const CHAVE_ULTIMA = "integracoes_descoberta_ultima";

export interface ResumoTipo { lidos: number | null; erro?: string; ligados: number; sugestoes: number }

export interface ResultadoDescoberta {
  ok: boolean;
  seco: boolean;
  em: string;
  quem: string;
  /** false = falta a migração: rodou seco à força. */
  comRegistro: boolean;
  porTipo: Partial<Record<TipoDescobrivel, ResumoTipo>>;
  ligados: { clientId: string; cliente: string; tipo: TipoDescobrivel; chave: string; nome: string; pontos: number; motivo: string; logId?: string | null; erro?: string; aviso?: string }[];
  /** No ensaio, todas; na rodada de verdade, as primeiras 200 (a tela lê do banco). */
  sugestoes: (Casamento & { cliente: string; porque: string })[];
  erros: string[];
  /** Par Instagram ↔ Página completado (lib/integracoes/pares.ts): o lado que faltava, desfazível pelo ops_log. */
  pares: (Completar & { cliente: string; erro?: string })[];
  /** O que só a Lone resolve (reconectar o Google com a permissão do Analytics…): aparece, mas não é falha da rodada. */
  pendencias: string[];
}

export interface LinhaCliente {
  id: string; name: string | null; nome_fantasia: string | null; razao_social: string | null;
  phone: string | null; contact_phone: string | null; company_phone: string | null;
  instagram_user: string | null; ig_username_cache: string | null; ig_public_username: string | null;
  status: string | null; draft_status: string | null; active: boolean | null;
  meta_ad_account_id: string | null; ig_business_account_id: string | null; fb_page_id?: string | null;
  google_ads_customer_id: string | null; google_perfil_local: string | null; google_analytics_propriedade?: string | null;
  whatsapp_group_jid: string | null;
}

export const ehAtivo = (c: Pick<LinhaCliente, "status" | "draft_status" | "active">) =>
  (STATUS_ATIVOS as readonly string[]).includes(c.status ?? "") && !c.draft_status && c.active !== false;

export const nomeDoCliente = (c: Pick<LinhaCliente, "nome_fantasia" | "name" | "id">) => c.nome_fantasia || c.name || c.id;

/** Linha do banco → o que o casamento enxerga. Pura (exportada para o ensaio e os testes). */
export function paraCasar(c: LinhaCliente): ClienteCasavel {
  const meta = c.meta_ad_account_id ? (c.meta_ad_account_id.startsWith("act_") ? c.meta_ad_account_id : `act_${c.meta_ad_account_id}`) : null;
  return {
    id: c.id,
    nomes: [c.nome_fantasia, c.name, c.razao_social],
    telefones: [c.phone, c.contact_phone, c.company_phone],
    arrobas: [c.instagram_user, c.ig_username_cache, c.ig_public_username],
    ligado: {
      meta, instagram: c.ig_business_account_id, google_ads: c.google_ads_customer_id, perfil: c.google_perfil_local,
      analytics: c.google_analytics_propriedade ?? null, whatsapp: c.whatsapp_group_jid,
    },
    // Só o @ público: a conta completa é melhor, mas trocar é decisão da pessoa.
    apenasSugerir: !c.ig_business_account_id && c.ig_public_username ? ["instagram"] : [],
    ativo: ehAtivo(c),
  };
}

/** Os recursos de cada tipo, lidos agora. Tipo que falhou vem com o erro. */
export async function lerFontes(tipos: ReadonlySet<TipoDescobrivel>): Promise<Partial<Record<TipoDescobrivel, Fonte>>> {
  const out: Partial<Record<TipoDescobrivel, Fonte>> = {};
  const tarefas: Promise<void>[] = [];
  if (tipos.has("meta") || tipos.has("instagram")) {
    tarefas.push(lerMeta().then((r) => { if (tipos.has("meta")) out.meta = r.meta; if (tipos.has("instagram")) out.instagram = r.instagram; }));
  }
  if (tipos.has("google_ads") || tipos.has("perfil") || tipos.has("analytics")) tarefas.push(lerGoogle(tipos).then((r) => { Object.assign(out, r); }));
  if (tipos.has("whatsapp")) tarefas.push(lerWhatsapp().then((r) => { out.whatsapp = r; }));
  await Promise.all(tarefas.map((t) => t.catch((e) => { console.error("[descoberta] fonte:", e); })));
  return out;
}

async function lerClientes(): Promise<LinhaCliente[]> {
  const { temColunasAnalytics } = await import("@/lib/google/colunas");
  const ga = await temColunasAnalytics();
  const { data, error } = await supabaseAdmin.from("clients").select(
    "id, name, nome_fantasia, razao_social, phone, contact_phone, company_phone, instagram_user, ig_username_cache, ig_public_username, " +
    "status, draft_status, active, meta_ad_account_id, ig_business_account_id, fb_page_id, google_ads_customer_id, google_perfil_local, whatsapp_group_jid" +
    (ga ? ", google_analytics_propriedade" : ""));
  if (error) throw new Error(`clientes: ${error.message}`);
  return (data ?? []) as unknown as LinhaCliente[];
}

/** Contas Meta que já estão na carteira de tráfego (ad_accounts) de alguém: não são livres, mesmo fora da ficha. */
async function contasNoEspelho(): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin.from("ad_accounts").select("meta_account_id");
  if (error) throw new Error(`carteira de tráfego: ${error.message}`);
  return new Set((data ?? []).map((r) => String(r.meta_account_id ?? "")).filter(Boolean).map((x) => (x.startsWith("act_") ? x : `act_${x}`)));
}

async function lerRecusas(): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin.from("integracao_sugestoes").select("client_id, chave").eq("estado", "recusada");
  if (error) throw new Error(`recusas: ${error.message}`);
  return new Set((data ?? []).map((r) => chaveRecusa(r.client_id as string, r.chave as string)));
}

const TIPO_GOOGLE: Partial<Record<TipoDescobrivel, string>> = { google_ads: "ads", perfil: "perfil", analytics: "analytics" };

/** Refaz as sugestões ABERTAS de um tipo que foi lido com sucesso (as recusadas ficam). */
async function gravarSugestoes(tipo: TipoDescobrivel, sugestoes: Casamento[]): Promise<string | null> {
  const { error } = await supabaseAdmin.from("integracao_sugestoes").delete().eq("tipo", tipo).eq("estado", "aberta");
  if (error) return error.message;
  const linhas = sugestoes.map((s) => ({
    client_id: s.clientId, tipo, chave: s.chave, nome: s.nome, pontos: s.pontos,
    motivo: s.donoAnterior ? `${s.motivo} · já esteve em ${s.donoAnterior}` : s.motivo, extra: s.extra ?? {}, estado: "aberta",
  }));
  for (let i = 0; i < linhas.length; i += 500) {
    // ignoreDuplicates: par já recusado (mesma chave primária) continua recusado.
    const { error: e } = await supabaseAdmin.from("integracao_sugestoes").upsert(linhas.slice(i, i + 500), { onConflict: "client_id,tipo,chave", ignoreDuplicates: true });
    if (e) return e.message;
  }
  // A ficha (aba Admin › Google) e as telas de Tráfego › Google leem google_sugestoes: mesma lista, mesmo formato.
  const g = TIPO_GOOGLE[tipo];
  if (g) {
    const { error: e1 } = await supabaseAdmin.from("google_sugestoes").delete().eq("tipo", g);
    if (e1) return `google_sugestoes: ${e1.message}`;
    if (sugestoes.length) {
      const { error: e2 } = await supabaseAdmin.from("google_sugestoes").insert(sugestoes.map((s) => ({
        client_id: s.clientId, tipo: g, chave: s.chave, nome: s.nome, login_id: s.extra?.loginId ?? null, motivo: s.motivo,
      })));
      if (e2) return `google_sugestoes: ${e2.message}`;
    }
  }
  return null;
}

/**
 * Grava o lado que faltava do par. Só se o campo ainda está vazio e a outra metade é a mesma lida agora (ninguém mexeu
 * entre a leitura e a gravação). Registra no ops_log com antes/depois — desfazer = voltar o campo para vazio. Nunca lança.
 */
async function gravarPar(p: Completar, c: LinhaCliente, quem: string): Promise<string | null | "mudou"> {
  try {
    const campos: Record<string, string> = { [p.campo]: p.valor };
    if (p.campo === "ig_business_account_id" && p.arroba && !c.ig_username_cache) campos.ig_username_cache = p.arroba;
    let q = supabaseAdmin.from("clients").update(campos).eq("id", p.clientId).is(p.campo, null);
    q = p.campo === "fb_page_id" ? q.eq("ig_business_account_id", c.ig_business_account_id!) : q.eq("fb_page_id", c.fb_page_id!);
    const { data, error } = await q.select("id");
    if (error) return error.message;
    if (!data?.length) return "mudou"; // a ficha mudou durante a rodada: amanhã a descoberta olha de novo
    const { error: eLog } = await supabaseAdmin.from("ops_log").insert({
      operation_id: `integracao-par:${p.clientId}:${p.campo}:${p.valor}`, action: "cliente:integracao_meta", actor: quem,
      before: { [p.campo]: null }, after: { ...campos, motivo: p.motivo },
    });
    await registrarHistorico({
      clientId: p.clientId, tipo: "manual", ator: "sistema",
      descricao: `${p.campo === "fb_page_id" ? "Página do Facebook" : "Instagram"} completado pela descoberta: ${p.motivo}.`,
    });
    if (eLog) console.error("[descoberta] par gravado sem registro no ops_log:", eLog.message);
    if (p.campo === "ig_business_account_id") {
      try { const { esquecerIgSnapshots } = await import("@/lib/meta/igSnapshot"); await esquecerIgSnapshots(p.clientId); } catch { /* cache do portal: refaz sozinho */ }
    }
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export async function descobrir(o: { tipos?: readonly TipoDescobrivel[]; seco?: boolean; quem: string }): Promise<ResultadoDescoberta> {
  const tipos = new Set(o.tipos?.length ? o.tipos : TIPOS_DESCOBRIVEIS);
  const em = new Date().toISOString();
  const out: ResultadoDescoberta = { ok: false, seco: !!o.seco, em, quem: o.quem, comRegistro: false, porTipo: {}, ligados: [], sugestoes: [], pares: [], erros: [], pendencias: [] };

  try { out.comRegistro = await temTabelasIntegracao(); }
  catch (e) { out.erros.push(e instanceof Error ? e.message : String(e)); return out; }
  if (!out.comRegistro && !out.seco) {
    out.seco = true;
    out.erros.push("Falta aplicar a migração 20261218120000_integracoes_cliente.sql: rodei só o ensaio (nada foi ligado).");
  }

  let linhas: LinhaCliente[]; let espelho: Set<string>; let recusas: Set<string>;
  try {
    [linhas, espelho, recusas] = await Promise.all([lerClientes(), contasNoEspelho(), out.comRegistro ? lerRecusas() : Promise.resolve(new Set<string>())]);
  } catch (e) {
    // Sem saber quem já tem o quê, nada é decidido: "não consegui ler" não pode virar "está livre".
    out.erros.push(`Não li os clientes: ${e instanceof Error ? e.message : String(e)}`);
    return out;
  }
  const clientes = linhas.map(paraCasar);
  const nome = new Map(linhas.map((c) => [c.id, nomeDoCliente(c)]));
  const nomeDe = (id: string) => nome.get(id) ?? id;

  const fontes = await lerFontes(tipos);
  for (const tipo of tipos) {
    const f = fontes[tipo];
    if (!f || !f.ok) {
      const erro = f && !f.ok ? f.erro : "fonte não respondeu";
      out.porTipo[tipo] = { lidos: null, erro, ligados: 0, sugestoes: 0 };
      (f && !f.ok && f.pendencia ? out.pendencias : out.erros).push(`${tipo}: ${erro}`);
      continue;
    }
    // Meta: conta que já está na carteira de tráfego de alguém não é livre.
    const recursos: Recurso[] = tipo === "meta" ? f.recursos.filter((r) => !espelho.has(r.chave)) : f.recursos;
    const { automaticos, sugestoes } = decidir({ tipo, clientes, recursos, recusas, nomeDe });
    const resumo: ResumoTipo = { lidos: f.recursos.length, ligados: 0, sugestoes: sugestoes.length };
    out.porTipo[tipo] = resumo;

    const totalPorCliente = new Map<string, number>();
    for (const s of sugestoes) totalPorCliente.set(s.clientId, (totalPorCliente.get(s.clientId) ?? 0) + 1);
    out.sugestoes.push(...sugestoes.map((s) => ({ ...s, cliente: nomeDe(s.clientId), porque: porQueSugestao(s, totalPorCliente.get(s.clientId) ?? 1) })));

    // Instagram: antes de ligar contas novas, completa o lado que falta de quem já tem uma metade.
    let fila = automaticos;
    if (tipo === "instagram") {
      const pares = completarPares(linhas.map((c) => ({
        id: c.id, ativo: ehAtivo(c), ig: c.ig_business_account_id, pagina: c.fb_page_id ?? null, arrobaPublica: c.ig_public_username,
      })), f.recursos);
      for (const p of pares) {
        const r = out.seco ? null : await gravarPar(p, linhas.find((c) => c.id === p.clientId)!, o.quem);
        if (r === "mudou") continue;
        const erro = r;
        out.pares.push({ ...p, cliente: nomeDe(p.clientId), ...(erro ? { erro } : {}) });
        if (erro) out.erros.push(`${nomeDe(p.clientId)} (par Instagram/Página): ${erro}`);
      }
      // A decisão foi tomada com a ficha de antes: não liga a outro cliente o IG que o par acabou de dar, nem mexe em quem ganhou o IG agora.
      const dados = new Set(pares.filter((p) => p.campo === "ig_business_account_id").flatMap((p) => [p.valor, p.clientId]));
      fila = automaticos.filter((m) => !dados.has(m.chave) && !dados.has(m.clientId));
    }

    for (const m of fila) {
      const base = { clientId: m.clientId, cliente: nomeDe(m.clientId), tipo, chave: m.chave, nome: m.nome, pontos: m.pontos, motivo: m.motivo };
      if (out.seco) { out.ligados.push(base); resumo.ligados++; continue; }
      const r = await ligarSozinho(m, nomeDe(m.clientId), o.quem);
      if (r.ok) { out.ligados.push({ ...base, logId: r.logId, ...(r.aviso ? { aviso: r.aviso } : {}) }); resumo.ligados++; }
      else if (!r.ocupado) { out.ligados.push({ ...base, erro: r.erro }); out.erros.push(`${nomeDe(m.clientId)} (${tipo}): ${r.erro}`); }
    }
    if (!out.seco) {
      const e = await gravarSugestoes(tipo, sugestoes);
      if (e) out.erros.push(`sugestões de ${tipo}: ${e}`);
    }
  }

  out.ok = out.erros.length === 0;
  if (!out.seco) {
    out.sugestoes = out.sugestoes.slice(0, 200);
    // O resumo da última rodada (a tela mostra "procurado às…" e o que falhou). Sem segredo: só contagens e frases.
    const resumo = { em, quem: o.quem, ok: out.ok, porTipo: out.porTipo, ligados: out.ligados.length, pares: out.pares.filter((p) => !p.erro).length, erros: out.erros.slice(0, 20), pendencias: out.pendencias };
    const { error } = await supabaseAdmin.from("agency_settings").upsert({ key: CHAVE_ULTIMA, value: JSON.stringify(resumo) }, { onConflict: "key" });
    if (error) console.error("[descoberta] resumo da rodada não gravado:", error.message);
  }
  return out;
}
