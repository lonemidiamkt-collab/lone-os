export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// POST /api/admin/importar-fichas — importa as fichas de legenda (leitura dos perfis do Instagram, 22/12/2026) para o
// cadastro: nova versão do briefing, regras novas (sem duplicar) e legendas de exemplo. A regra do que entra e do que
// precisa de decisão é lib/cs/importar-ficha.ts.
//
// Body: { itens: [{ clientId, ficha, decisoes? }], aplicar?: boolean }
//  · sem `aplicar` (padrão): só devolve o plano de cada cliente — nada é gravado;
//  · `aplicar: true`: grava. Cada cliente aplicado fica no ops_log com a marca do plano, então repetir a mesma
//    chamada não duplica nada (devolve "já aplicado").
// Só a gestão (ou o servidor, com o segredo das rotinas). Os dados dos clientes vêm no corpo — nunca do repositório.

import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireCronOrRole, isCronRequest } from "@/lib/api/cron-guard";
import { GESTAO } from "@/lib/api/require-role";
import { getServerUser } from "@/lib/supabase/auth-server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { planejarImportacao, type FichaDoMaterial, type DecisoesDaImportacao, type PlanoDeImportacao } from "@/lib/cs/importar-ficha";
import { conteudoDaNovaVersao } from "@/app/api/clients/[id]/briefing/_versao";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ITENS = 60;

interface Item { clientId: string; ficha: FichaDoMaterial; decisoes?: DecisoesDaImportacao }

type Resultado = { clientId: string; cliente: string; plano: PlanoDeImportacao; aplicado?: "sim" | "ja-aplicado" | "nao"; erro?: string };

export async function POST(req: NextRequest) {
  const negado = await requireCronOrRole(req, GESTAO); if (negado) return negado;
  const quem = isCronRequest(req) ? "servidor (importação de fichas)" : ((await getServerUser(req))?.email ?? "gestão");

  // `aguardarOk`: ids de clientes de saída que ainda não têm desligamento aberto no sistema.
  const body = (await req.json().catch(() => null)) as { itens?: Item[]; aplicar?: boolean; aguardarOk?: string[] } | null;
  const aguardarOk = new Set((Array.isArray(body?.aguardarOk) ? body!.aguardarOk : []).map(String));
  const itens = Array.isArray(body?.itens) ? body!.itens : [];
  if (!itens.length) return NextResponse.json({ error: "Mande itens: [{ clientId, ficha }]." }, { status: 400 });
  if (itens.length > MAX_ITENS) return NextResponse.json({ error: `No máximo ${MAX_ITENS} clientes por chamada.` }, { status: 400 });
  if (itens.some((i) => !UUID.test(String(i?.clientId)) || !i?.ficha?.cliente)) return NextResponse.json({ error: "Cada item precisa de clientId (uuid) e ficha.cliente." }, { status: 400 });
  const aplicar = body?.aplicar === true;

  const resultados: Resultado[] = [];
  for (const item of itens) {
    const [{ data: atual, error: eAtual }, { data: regras, error: eRegras }, { data: cli }, { data: saidas, error: eSaida }] = await Promise.all([
      supabaseAdmin.from("client_briefings").select("*").eq("client_id", item.clientId).eq("is_current", true).maybeSingle(),
      supabaseAdmin.from("cs_client_rules").select("texto").eq("client_id", item.clientId).eq("ativo", true),
      supabaseAdmin.from("clients").select("name, active").eq("id", item.clientId).maybeSingle(),
      // Desligamento em andamento (lib/clients/offboarding): entre pedir e encerrar, o cliente está de saída.
      supabaseAdmin.from("client_offboardings").select("encerra_em, estado").eq("client_id", item.clientId).not("estado", "in", "(concluido,cancelada)"),
    ]);
    const vazioPlano = planejarImportacao({ cliente: item.ficha.cliente }, null, [], {});
    if (eAtual || eRegras || eSaida) { resultados.push({ clientId: item.clientId, cliente: item.ficha.cliente, plano: vazioPlano, erro: `Não consegui ler o cadastro (${(eAtual ?? eRegras ?? eSaida)!.message}).` }); continue; }
    if (!cli) { resultados.push({ clientId: item.clientId, cliente: item.ficha.cliente, plano: vazioPlano, erro: "Cliente não encontrado." }); continue; }
    if (cli.active === false) { resultados.push({ clientId: item.clientId, cliente: item.ficha.cliente, plano: vazioPlano, erro: "Cliente arquivado: não importar." }); continue; }

    const saida = (saidas?.[0]?.encerra_em as string | undefined) ?? (aguardarOk.has(item.clientId) ? "a confirmar" : null);
    const plano = planejarImportacao(item.ficha, (atual ?? null) as Record<string, unknown> | null, (regras ?? []).map((r) => r.texto as string), { ...(item.decisoes ?? {}), saida });
    const r: Resultado = { clientId: item.clientId, cliente: cli.name as string, plano, aplicado: "nao" };
    if (!aplicar || plano.bloqueio) { resultados.push(r); continue; }

    // A marca do plano: o mesmo plano aplicado duas vezes não grava duas vezes.
    const marca = createHash("sha256").update(JSON.stringify({ b: plano.briefing, r: plano.regrasNovas, m: plano.modelos })).digest("hex").slice(0, 16);
    const { error: eLog } = await supabaseAdmin.from("ops_log").insert({
      operation_id: `importar-ficha:${item.clientId}:${marca}`, action: "fichas:importar", actor: quem,
      before: { version: (atual?.version as number) ?? null }, after: { divergencias: plano.divergencias.map((d) => d.campo), regras: plano.regrasNovas.length, modelos: plano.modelos.length },
    });
    if (eLog?.code === "23505") { r.aplicado = "ja-aplicado"; resultados.push(r); continue; }
    if (eLog) { r.erro = `Não consegui registrar a importação (${eLog.message}). Nada foi gravado.`; resultados.push(r); continue; }

    try {
      // 1. Nova versão do briefing (herda tudo o que a importação não mexe). Se a gravação falhar, a anterior volta.
      if (!plano.semMudanca) {
        const { data: ult } = await supabaseAdmin.from("client_briefings").select("version").eq("client_id", item.clientId).order("version", { ascending: false }).limit(1).maybeSingle();
        const anteriorId = (atual?.id as string) ?? null;
        if (anteriorId) await supabaseAdmin.from("client_briefings").update({ is_current: false }).eq("id", anteriorId);
        const { error: eIns } = await supabaseAdmin.from("client_briefings").insert({
          ...conteudoDaNovaVersao((atual ?? null) as Record<string, unknown> | null, plano.briefing),
          client_id: item.clientId, version: ((ult?.version as number) ?? 0) + 1, is_current: true,
        });
        if (eIns) {
          if (anteriorId) await supabaseAdmin.from("client_briefings").update({ is_current: true }).eq("id", anteriorId);
          throw new Error(`briefing: ${eIns.message}`);
        }
      }
      // 2. Regras novas — do guia do social, valem já (não são palpite aprendido de conversa).
      if (plano.regrasNovas.length) {
        const agora = new Date().toISOString();
        const { error: eR } = await supabaseAdmin.from("cs_client_rules").insert(plano.regrasNovas.map((x) => ({
          client_id: item.clientId, texto: x.texto, escopo: x.escopo, origem: "manual", ativo: true, estado: "ativa",
          author: "Guia de legendas (22/12/2026)", confirmada_por: quem, confirmada_em: agora,
        })));
        if (eR) throw new Error(`regras: ${eR.message}`);
      }
      // 3. Legendas de exemplo (o índice único por texto impede repetir; a repetida é pulada).
      for (const m of plano.modelos) {
        const { error: eM } = await supabaseAdmin.from("client_legendas_modelo").insert({
          client_id: item.clientId, tipo: m.tipo, texto: m.texto, origem: m.origem, aprovado: m.aprovado,
          aprovado_por: m.aprovado ? "Guia de legendas (22/12/2026)" : null, aprovado_em: m.aprovado ? new Date().toISOString() : null,
          publicado_em: m.publicado_em ?? null, formato: m.formato ?? null, curtidas: m.curtidas ?? null, criado_por: quem,
        });
        if (eM && eM.code !== "23505") throw new Error(`modelos: ${eM.message}`);
      }
      r.aplicado = "sim";
    } catch (e) {
      // Gravou só parte: libera a marca para poder repetir depois de corrigir.
      await supabaseAdmin.from("ops_log").delete().eq("operation_id", `importar-ficha:${item.clientId}:${marca}`);
      r.erro = `Parou no meio (${e instanceof Error ? e.message : "erro"}). Repita depois de corrigir: o que já entrou não duplica.`;
    }
    resultados.push(r);
  }

  const resumo = {
    clientes: resultados.length,
    aplicados: resultados.filter((r) => r.aplicado === "sim").length,
    jaAplicados: resultados.filter((r) => r.aplicado === "ja-aplicado").length,
    bloqueados: resultados.filter((r) => r.plano.bloqueio).length,
    comErro: resultados.filter((r) => r.erro).length,
    divergenciasParaDecidir: resultados.reduce((n, r) => n + r.plano.divergencias.length, 0),
  };
  return NextResponse.json({ aplicar, resumo, resultados });
}
