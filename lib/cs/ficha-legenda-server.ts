// lib/cs/ficha-legenda-server.ts — lê do banco a ficha de legenda do cliente (lib/cs/ficha-legenda.ts),
// as legendas de exemplo APROVADAS e o que a conferência precisa (contato, palavras proibidas,
// telefones dos outros clientes, aberturas recentes). Server-only.
//
// Tolera a migration 20261222230000_contexto_cliente.sql ainda não aplicada: sem as colunas novas,
// cai na ficha fixa do código (lib/cs/guia-legendas.ts), como era antes.

import { supabaseAdmin } from "@/lib/supabase/server";
import { acharFichaFixa } from "@/lib/cs/guia-legendas";
import { lerCamposFicha, type FichaLegenda } from "@/lib/cs/ficha-legenda";
import { primeiraLinha, telefonesDoTexto } from "@/lib/conteudo/conferir-legenda";

export interface ContextoLegenda {
  ficha: FichaLegenda | null;
  /** Textos das legendas de exemplo aprovadas, mais recentes primeiro. */
  modelos: string[];
}

const tabelaAusente = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "42703" || /does not exist|schema cache/i.test(e.message ?? ""));

const lista = (a: unknown): string[] => (Array.isArray(a) ? (a as unknown[]).map((x) => String(x ?? "").trim()).filter(Boolean) : []);

export async function carregarContextoLegenda(clientId: string, nomeCliente: string): Promise<ContextoLegenda> {
  const [{ data: b, error: eB }, { data: cad }, modelosLidos] = await Promise.all([
    // select("*"): as colunas novas podem não existir ainda — nada aqui depende delas existirem.
    supabaseAdmin.from("client_briefings").select("*").eq("client_id", clientId).eq("is_current", true).maybeSingle(),
    supabaseAdmin.from("clients").select("endereco, phone").eq("id", clientId).maybeSingle(),
    supabaseAdmin.from("client_legendas_modelo").select("texto, aprovado_em, created_at")
      .eq("client_id", clientId).eq("ativo", true).eq("aprovado", true)
      .order("aprovado_em", { ascending: false, nullsFirst: false }).limit(4),
  ]);
  if (eB) console.error("[ficha-legenda] briefing:", eB.message);
  if (modelosLidos.error && !tabelaAusente(modelosLidos.error)) console.error("[ficha-legenda] modelos:", modelosLidos.error.message);
  const modelos = (modelosLidos.data ?? []).map((m) => String(m.texto ?? "")).filter(Boolean);

  const br = (b ?? {}) as Record<string, unknown>;
  const campos = lerCamposFicha(br.ficha_legenda);
  const fixa = acharFichaFixa(nomeCliente);
  const contatoCadastro = [String(cad?.endereco ?? "").trim(), cad?.phone ? `Tel: ${cad.phone}` : ""].filter(Boolean).join(" · ");
  const temFichaNoCadastro = !!(campos.voz || campos.abre || campos.estrutura?.length || campos.fecho);

  if (!temFichaNoCadastro && !fixa && !b) return { ficha: null, modelos };

  const ficha: FichaLegenda = {
    nome: nomeCliente,
    origem: temFichaNoCadastro ? "cadastro" : "guia-fixo",
    voz: campos.voz ?? fixa?.voz ?? null,
    abre: campos.abre ?? null,
    estrutura: campos.estrutura ?? [],
    // O fecho da ficha manda; depois o contato do briefing; depois a ficha fixa; por último o cadastro.
    contato: campos.fecho || (br.contato as string) || fixa?.contato || contatoCadastro || null,
    pessoaVerbal: (br.pessoa_verbal as string) ?? null,
    usaEmoji: (br.usa_emoji as boolean | null) ?? null,
    hashtags: lista(br.hashtags_padrao),
    palavrasProibidas: lista(br.palavras_proibidas),
    observacoes: temFichaNoCadastro ? null : [fixa?.condicoes, fixa?.observar].filter(Boolean).join(" ") || null,
    pendencias: lista(br.pendencias),
  };
  return { ficha, modelos };
}

/** Telefones de todos os OUTROS clientes ativos — pega número trocado entre clientes e unidades. */
export async function telefonesDosOutros(clientId: string): Promise<Array<{ cliente: string; telefones: string[] }>> {
  const [{ data: clientes }, { data: briefings }] = await Promise.all([
    supabaseAdmin.from("clients").select("id, name, nome_fantasia, phone, company_phone, contact_phone").eq("active", true),
    supabaseAdmin.from("client_briefings").select("client_id, contato").eq("is_current", true),
  ]);
  const contatoPorCliente = new Map((briefings ?? []).map((r) => [r.client_id as string, (r.contato as string) ?? ""]));
  const meus = new Set(telefonesDoTexto([
    contatoPorCliente.get(clientId),
    ...((clientes ?? []).filter((c) => c.id === clientId).flatMap((c) => [c.phone, c.company_phone, c.contact_phone])),
  ].filter(Boolean).join(" ")));
  return (clientes ?? [])
    .filter((c) => c.id !== clientId)
    .map((c) => ({
      cliente: (c.nome_fantasia as string) || (c.name as string),
      // Só o que é PÚBLICO do cliente (briefing e telefone da empresa). O contact_phone é do dono,
      // e um mesmo dono com duas lojas não pode virar "telefone de outro cliente".
      telefones: telefonesDoTexto([contatoPorCliente.get(c.id as string), c.company_phone, c.phone].filter(Boolean).join(" "))
        .filter((t) => !meus.has(t)),
    }))
    .filter((o) => o.telefones.length);
}

/** Primeiras linhas das últimas legendas publicadas ou programadas do cliente. */
export async function aberturasRecentes(clientId: string, excetoCardId?: string, quantas = 5): Promise<string[]> {
  let q = supabaseAdmin.from("content_cards").select("id, caption")
    .eq("client_id", clientId).not("caption", "is", null).neq("caption", "")
    .order("due_date", { ascending: false, nullsFirst: false }).limit(quantas + 1);
  if (excetoCardId) q = q.neq("id", excetoCardId);
  const { data } = await q;
  return (data ?? []).map((c) => primeiraLinha(String(c.caption ?? ""))).filter(Boolean).slice(0, quantas);
}
