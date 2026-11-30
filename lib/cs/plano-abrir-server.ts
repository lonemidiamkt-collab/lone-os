// lib/cs/plano-abrir-server.ts — o plano do calendário vira card, UMA vez por data (Onda 2, 2.4). Server-only.
//
// "Criar no board" clicado de novo (resposta que se perdeu, tela reaberta, tentar os que faltaram) criava o mês
// inteiro outra vez, e o card que falhava só sumia da conta. A identidade é cliente + data dentro do plano:
//   1. o que este plano já abriu (content_calendar_jobs.result.cardsPorData), mesmo que o card tenha mudado de dia;
//   2. senão, um card de plano (tem pilar) deste cliente nessa data: mesmo título, é ele (a anotação se perdeu);
//      título diferente, é outro plano — não cria por cima nem finge que criou: volta em `ocupadas` e a pessoa escolhe.
// Card arquivado não conta: a pessoa tirou do quadro e pode querer outro.

import { supabaseAdmin } from "@/lib/supabase/server";
import { criarCardDemandaDetalhado } from "@/lib/cs/card";
import { pecaParaTexto, type PecaFinal } from "@/lib/cs/motor";
import type { DecisaoDeConteudo } from "@/lib/cs/pipeline";
import type { ResultadoDoPlano } from "@/lib/cs/plano-abrir";

export interface PlanoParaAbrir {
  clientId: string; clienteNome: string; jobId?: string | null;
  decisoes: DecisaoDeConteudo[]; pecas: PecaFinal[];
  /** A pessoa viu que o dia já tem outro card e quer este também. */
  mesmoOcupado?: boolean;
}

/** O card de uma decisão do plano (a mesma regra no painel e no WhatsApp). */
export async function criarCardDaDecisao(p: { clientId: string; clienteNome: string; pecas: PecaFinal[] }, d: DecisaoDeConteudo) {
  const peca = p.pecas.find((x) => x.data === d.data);
  const briefing = peca
    ? `${pecaParaTexto(peca)}\n\n_${d.formato} · pilar: ${d.pilar} · objetivo: ${d.objetivo} · por que agora: ${d.porQueAgora}_`
    : `${d.tema}\n\nÂngulo: ${d.angulo}\n\n_${d.formato} · pilar: ${d.pilar} · objetivo: ${d.objetivo}_`;
  return criarCardDemandaDetalhado({
    clientId: p.clientId, clienteNome: p.clienteNome, titulo: peca?.titulo || d.tema, urgencia: "media",
    briefing, tipo: "arte_nova", dueDate: d.data,
    decisao: { pilar: d.pilar, objetivo: d.objetivo, posicao_funil: d.posicaoFunil, angulo: d.angulo, dor_alvo: d.dorAlvo, por_que_agora: d.porQueAgora },
  });
}

// Um cliente por vez: dois cliques juntos liam "não existe" e criavam os dois. Memória basta (1 container).
const fila = new Map<string, Promise<unknown>>();

export function abrirPlano(p: PlanoParaAbrir): Promise<ResultadoDoPlano> {
  const vez = (fila.get(p.clientId) ?? Promise.resolve()).then(() => abrir(p), () => abrir(p));
  fila.set(p.clientId, vez);
  void vez.catch(() => {}).finally(() => { if (fila.get(p.clientId) === vez) fila.delete(p.clientId); });
  return vez;
}

/** Cards no quadro que já são deste plano/data. Leitura que falha LANÇA: sem saber, não se cria nada. */
async function jaAbertos(p: PlanoParaAbrir): Promise<{ doJob: Map<string, string>; porData: Map<string, { id: string; titulo: string }[]> }> {
  let mapa: Record<string, string> = {};
  if (p.jobId) {
    const { data, error } = await supabaseAdmin.from("content_calendar_jobs").select("result").eq("id", p.jobId).eq("client_id", p.clientId).maybeSingle();
    if (error) throw new Error(error.message);
    mapa = ((data?.result as { cardsPorData?: Record<string, string> } | null)?.cardsPorData) ?? {};
  }
  const vivos = new Set<string>();
  if (Object.keys(mapa).length) {
    const { data, error } = await supabaseAdmin.from("content_cards").select("id").in("id", Object.values(mapa)).is("archived_at", null);
    if (error) throw new Error(error.message);
    for (const c of data ?? []) vivos.add(c.id as string);
  }
  const datas = [...new Set(p.decisoes.map((d) => d.data))];
  const { data: cards, error } = await supabaseAdmin.from("content_cards").select("id, title, due_date, pilar")
    .eq("client_id", p.clientId).in("due_date", datas).is("archived_at", null);
  if (error) throw new Error(error.message);
  const porData = new Map<string, { id: string; titulo: string }[]>();
  for (const c of cards ?? []) {
    // Já é de outra data deste plano (foi arrastado para cá): não ocupa o lugar do card deste dia.
    if (!c.pilar || vivos.has(c.id as string)) continue;
    const dia = String(c.due_date).slice(0, 10);
    porData.set(dia, [...(porData.get(dia) ?? []), { id: c.id as string, titulo: String(c.title ?? "") }]);
  }
  return { doJob: new Map(Object.entries(mapa).filter(([, id]) => vivos.has(id))), porData };
}

/** O card guarda o título cortado em 80 e, no modo piloto, com "[TESTE] " na frente. */
const mesmoTitulo = (noCard: string, doPlano: string) => {
  const limpo = (t: string) => t.replace(/^\[TESTE\] /, "").slice(0, 80).trim().toLowerCase();
  return limpo(noCard) === limpo(doPlano);
};

async function abrir(p: PlanoParaAbrir): Promise<ResultadoDoPlano> {
  const { doJob, porData } = await jaAbertos(p);
  const r: ResultadoDoPlano = { criados: [], jaExistiam: [], falharam: [], ocupadas: [] };
  const vezes = new Map<string, number>();
  const abertos: Record<string, string> = Object.fromEntries(doJob);
  for (const d of p.decisoes) {
    const n = (vezes.get(d.data) ?? 0) + 1;
    vezes.set(d.data, n);
    const chave = n === 1 ? d.data : `${d.data}#${n}`; // duas peças no mesmo dia são duas
    const item = { data: d.data, titulo: p.pecas.find((x) => x.data === d.data)?.titulo || d.tema };
    const noDia = porData.get(d.data) ?? [];
    const igual = noDia.findIndex((c) => mesmoTitulo(c.titulo, item.titulo));
    const existente = doJob.get(chave) ?? (igual >= 0 ? noDia.splice(igual, 1)[0].id : undefined);
    if (existente) { r.jaExistiam.push({ ...item, cardId: existente }); abertos[chave] = existente; continue; }
    if (noDia.length && !p.mesmoOcupado) { r.ocupadas.push({ ...item, cardId: noDia[0].id, tituloAtual: noDia[0].titulo }); continue; }
    try {
      const c = await criarCardDaDecisao(p, d);
      if (c.id) { r.criados.push({ ...item, cardId: c.id }); abertos[chave] = c.id; }
      else r.falharam.push({ ...item, motivo: c.erro ?? "o banco não devolveu o card" });
    } catch (e) {
      r.falharam.push({ ...item, motivo: e instanceof Error ? e.message : "erro inesperado" });
    }
  }
  if (p.jobId) await anotar(p.jobId, p.clientId, abertos);
  return r;
}

/** Guarda no plano quais cards são dele. Se falhar, a data segura a próxima tentativa; só registra. */
async function anotar(jobId: string, clientId: string, cardsPorData: Record<string, string>) {
  const { data, error } = await supabaseAdmin.from("content_calendar_jobs").select("result").eq("id", jobId).eq("client_id", clientId).maybeSingle();
  if (error || !data) { console.error("[plano] não li o plano para anotar os cards:", error?.message ?? "sumiu"); return; }
  const antes = (data.result as Record<string, unknown> | null) ?? {};
  const { error: e2 } = await supabaseAdmin.from("content_calendar_jobs")
    .update({ result: { ...antes, cardsPorData: { ...(antes.cardsPorData as object ?? {}), ...cardsPorData } } }).eq("id", jobId);
  if (e2) console.error("[plano] não anotei os cards do plano:", e2.message);
}
