export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-guard";
import { montarBoletim, legendaComMencoes, type ItemFila, type NomesDaEquipe } from "@/lib/avisos-time/boletim";
import { normalizarNumero } from "@/lib/cs/mencao";
import { resultadoDosEnvios, type FalhaEnvio } from "@/lib/automacoes/envios";

// POST /api/system/boletim-time — o boletim em PDF dos grupos da equipe e de artes (12/12/2026).
//
// Junta o que ficou na fila (lib/avisos-time/porta.ts) desde o último boletim: primeiro o que pede
// decisão, com o código para responder "ok a1b2", depois os avisos. Um PDF por grupo por horário,
// e só quando há algo na fila — boletim vazio não sai.
//
// Ensaio: ?dry=1 devolve o texto exato de cada boletim, sem mandar nem marcar nada.
// Falha no envio: os itens continuam na fila e vão no próximo horário; a rotina responde ok:false
// para a Central de Automações mostrar.

const LIMITE = 300;

export async function POST(req: NextRequest) {
  const denied = requireCron(req); if (denied) return denied;
  const dry = req.nextUrl.searchParams.get("dry") !== null;
  const { supabaseAdmin } = await import("@/lib/supabase/server");

  const { data, error } = await supabaseAdmin.from("avisos_time_fila")
    .select("id, created_at, grupo_jid, prioridade, titulo, texto, codigo, mencionados")
    .is("enviado_em", null).order("created_at", { ascending: true }).limit(LIMITE);
  // Leitura que falha não é "fila vazia".
  if (error) return NextResponse.json({ ok: false, erro: `Não li a fila: ${error.message}` }, { status: 500 });
  const lida = (data ?? []) as (ItemFila & { grupo_jid: string })[];
  if (!lida.length) return NextResponse.json({ ok: true, grupos: 0, itens: 0 });

  // Decisão que o time já resolveu antes do boletim (pelo painel, ou "ok a1b2" de quem viu antes)
  // não entra: o PDF pediria uma decisão que não existe mais. Sai da fila marcada como resolvida.
  const resolvidas = await codigosJaResolvidos(lida.filter((i) => i.prioridade === "decisao" && i.codigo).map((i) => i.codigo as string));
  const fila = lida.filter((i) => !(i.codigo && resolvidas.has(i.codigo)));
  const tiradas = lida.filter((i) => i.codigo && resolvidas.has(i.codigo)).map((i) => i.id);
  if (tiradas.length && !dry) {
    await supabaseAdmin.from("avisos_time_fila").update({ enviado_em: new Date().toISOString(), boletim: "resolvida antes do boletim" }).in("id", tiradas);
  }
  if (!fila.length) return NextResponse.json({ ok: true, grupos: 0, itens: 0, resolvidasAntes: tiradas.length });

  const porGrupo = new Map<string, (ItemFila & { grupo_jid: string })[]>();
  for (const i of fila) porGrupo.set(i.grupo_jid, [...(porGrupo.get(i.grupo_jid) ?? []), i]);

  const agora = new Date();
  const nomes = await nomesDaEquipe();
  const falhas: FalhaEnvio[] = [];
  const saida: { grupo: string; titulo: string; decisoes: number; avisos: number; texto?: string; enviado: boolean }[] = [];
  const { enviarAviso } = await import("@/lib/cs/enviar-aviso");

  for (const [jid, itens] of porGrupo) {
    const b = montarBoletim(itens, agora, nomes);
    if (dry) { saida.push({ grupo: jid, titulo: b.titulo, decisoes: b.decisoes, avisos: b.avisos, texto: b.texto, enviado: false }); continue; }

    // Sem `prioridade` no meta: o boletim em si nunca volta para a fila.
    const r = await enviarAviso(jid, b.texto, {
      titulo: b.titulo, arquivo: "Boletim do time", resumo: legendaComMencoes(b.resumo, b.mencionados), mencionados: b.mencionados, forcar: "pdf",
    }, { origem: "boletim-time", destino: "interno" });

    if (!r.ok) {
      falhas.push({ alvo: jid, erro: r.error ?? "envio falhou" });
      saida.push({ grupo: jid, titulo: b.titulo, decisoes: b.decisoes, avisos: b.avisos, enviado: false });
      continue;
    }
    const { error: e2 } = await supabaseAdmin.from("avisos_time_fila")
      .update({ enviado_em: new Date().toISOString(), boletim: `${b.titulo} (${r.formato})` })
      .in("id", itens.map((i) => i.id));
    // Saiu mas não marcou: o próximo boletim repetiria. Aparece como falha para alguém olhar.
    if (e2) falhas.push({ alvo: jid, erro: `boletim saiu, mas a fila não foi marcada: ${e2.message}` });
    saida.push({ grupo: jid, titulo: b.titulo, decisoes: b.decisoes, avisos: b.avisos, enviado: true });
  }

  const res = { ...resultadoDosEnvios(falhas), dry, grupos: porGrupo.size, itens: fila.length, resolvidasAntes: tiradas.length, boletins: saida };
  return NextResponse.json(res, { status: res.ok ? 200 : 500 });
}

/** Códigos (de pedido de cliente ou de regra proposta) que não estão mais esperando decisão.
 *  Leitura que falha devolve vazio: na dúvida o item vai no boletim (decisão repetida > decisão sumida). */
async function codigosJaResolvidos(codigos: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (!codigos.length) return out;
  const { supabaseAdmin } = await import("@/lib/supabase/server");
  const [dem, reg] = await Promise.all([
    supabaseAdmin.from("cs_demandas").select("codigo, status").in("codigo", codigos),
    supabaseAdmin.from("cs_client_rules").select("codigo, estado").in("codigo", codigos),
  ]);
  // Código tem 4 hex: o mesmo código pode existir numa demanda antiga já resolvida. Só conta como
  // resolvido quando NENHUMA linha com ele ainda espera decisão.
  const abertos = new Set<string>();
  for (const d of dem.data ?? []) (d.status === "pendente" ? abertos : out).add(String(d.codigo));
  for (const r of reg.data ?? []) (r.estado === "proposta" ? abertos : out).add(String(r.codigo));
  for (const c of abertos) out.delete(c);
  return out;
}

/** Número → primeiro nome, para o PDF trocar "@5522…" pelo nome (lib/cs/mencao.ts). Falha = mapa vazio:
 *  o PDF escreve "equipe" no lugar do número, e a menção de verdade segue na legenda. */
async function nomesDaEquipe(): Promise<NomesDaEquipe> {
  const { supabaseAdmin } = await import("@/lib/supabase/server");
  const { data } = await supabaseAdmin.from("team_members").select("name, whatsapp_phone").not("whatsapp_phone", "is", null);
  const out: NomesDaEquipe = new Map();
  for (const m of data ?? []) {
    const n = normalizarNumero(m.whatsapp_phone as string);
    const nome = String(m.name ?? "").trim().split(/\s+/)[0];
    if (n && nome) out.set(n, nome);
  }
  return out;
}
