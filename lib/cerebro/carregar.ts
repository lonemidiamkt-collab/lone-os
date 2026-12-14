// lib/cerebro/carregar.ts — busca no banco o que a ficha do cliente precisa e chama montarFicha.
//
// Uma função só para todo agente: carregarFicha(clientId). As leituras correm juntas. Leitura que falha
// NÃO vira "cliente sem regra": entra em `avisos` ("não li as regras") para quem usa a ficha ver o buraco
// (regra do erro recuperável — falha aparece como falha). Só a leitura do próprio cliente derruba a
// chamada, porque sem ela não há ficha.

import { supabaseAdmin } from "@/lib/supabase/server";
import { fichaDoCliente } from "@/lib/cs/guia-legendas";
import { montarFicha, type DadosDoCliente, type FichaCliente } from "@/lib/cerebro/ficha";

const COLS_CLIENTE = "id, name, service_type, nicho, industry, endereco_cidade, endereco, phone, company_phone, instagram_user, perfil_conteudo";
const COLS_BRIEFING =
  "version, created_at, resumo_estrategico, posicionamento, contato, produtos, publico_alvo, dores, desejos, objecoes, diferenciais, ganchos, ctas, " +
  "tom_voz, pessoa_verbal, usa_emoji, usa_giria, palavras_proibidas, elementos_evitar, concorrentes_evitar_mencionar, produtos_destaque_atual, hashtags_padrao, paleta_cores, tipografia";

type Leitura<T> = { data: T | null; error: { message: string } | null };

export async function carregarFicha(clientId: string, agora = new Date()): Promise<FichaCliente> {
  const { data: cliente, error } = await supabaseAdmin.from("clients").select(COLS_CLIENTE).eq("id", clientId).maybeSingle();
  if (error) throw new Error(`Não li o cliente ${clientId}: ${error.message}`);
  if (!cliente) throw new Error(`Cliente ${clientId} não existe`);

  const hoje = agora.toISOString().slice(0, 10);
  const [briefing, regras, produtos, eventos, estiloVisual, estiloEscrita, reunioes, aprendizados] = await Promise.all([
    supabaseAdmin.from("client_briefings").select(COLS_BRIEFING).eq("client_id", clientId).eq("is_current", true).maybeSingle(),
    supabaseAdmin.from("cs_client_rules").select("texto, escopo, origem, expires_at, created_at, confirmada_em")
      .eq("client_id", clientId).eq("ativo", true).neq("estado", "descartada")
      .order("created_at", { ascending: false }).limit(80),
    supabaseAdmin.from("client_products").select("nome, marca, preco, updated_at")
      .eq("client_id", clientId).eq("ativo", true).order("updated_at", { ascending: false }).limit(15),
    supabaseAdmin.from("cs_client_events").select("titulo, descricao, event_date, status")
      .eq("client_id", clientId).gte("event_date", hoje).order("event_date", { ascending: true }).limit(10),
    supabaseAdmin.from("client_visual_style").select("resumo, created_at")
      .eq("client_id", clientId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabaseAdmin.from("agency_settings").select("value").eq("key", `cs_style:${clientId}`).maybeSingle(),
    supabaseAdmin.from("meetings").select("start_at, realizada_em, decisoes, proximos_passos, briefing, resumo")
      .eq("client_id", clientId).is("deleted_at", null).eq("estado", "realizada")
      .order("realizada_em", { ascending: false, nullsFirst: false }).limit(4),
    supabaseAdmin.from("creative_learnings").select("variavel, hipotese, veredito, created_at")
      .eq("client_id", clientId).order("created_at", { ascending: false }).limit(20),
  ]) as Leitura<unknown>[];

  const falhas: string[] = [];
  const ler = <T,>(r: Leitura<unknown>, nome: string): T | null => {
    if (r.error) { falhas.push(`não li ${nome}`); return null; }
    return r.data as T | null;
  };

  const dados: DadosDoCliente = {
    cliente: cliente as DadosDoCliente["cliente"],
    briefing: ler<DadosDoCliente["briefing"]>(briefing, "o briefing"),
    regras: ler<NonNullable<DadosDoCliente["regras"]>>(regras, "as regras") ?? [],
    produtos: ler<NonNullable<DadosDoCliente["produtos"]>>(produtos, "os produtos") ?? [],
    eventos: (ler<{ titulo: string; descricao: string | null; event_date: string; status: string | null }[]>(eventos, "as datas combinadas") ?? [])
      .filter((e) => e.status !== "passou" && e.status !== "cancelado"),
    estiloVisual: ler<DadosDoCliente["estiloVisual"]>(estiloVisual, "o estilo visual"),
    estiloEscrita: (ler<{ value: string | null }>(estiloEscrita, "o estilo de escrita")?.value ?? null),
    fichaFixa: fichaDoCliente(String((cliente as { name?: string }).name ?? "")),
    reunioes: (ler<{ start_at: string; realizada_em: string | null; decisoes: string | null; proximos_passos: string | null; briefing: string | null; resumo: string | null }[]>(reunioes, "as reuniões") ?? [])
      .map((m) => ({ quando: m.realizada_em ?? m.start_at, decisoes: m.decisoes, proximos_passos: m.proximos_passos, briefing: m.briefing, resumo: m.resumo })),
    aprendizados: ler<NonNullable<DadosDoCliente["aprendizados"]>>(aprendizados, "os aprendizados de criativo") ?? [],
  };

  const ficha = montarFicha(dados, agora);
  if (falhas.length) ficha.avisos.unshift(...falhas);
  return ficha;
}
