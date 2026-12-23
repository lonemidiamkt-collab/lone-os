// lib/conteudo/programacao-server.ts — leitura e gravação do "programado até" (servidor).
// TOLERA A MIGRATION NÃO APLICADA (20261222150000_social_programacao.sql), no jeito de lib/processos/anexos.ts.

import { randomUUID } from "crypto";
import { supabaseAdmin } from "@/lib/supabase/server";
import { spDateStr } from "@/lib/utils";
import { somarDias } from "@/lib/conteudo/no-ar";
import type { AgendadoNoMapa, DadosDaProgramacao, ItemProgramacao, LeituraDaMeta, PostNoAr, Programacao } from "@/lib/conteudo/programacao";

const PAGINA = 1000;
const semTabela = (e: { code?: string; message: string }) => /does not exist|could not find|schema cache|42P01|PGRST205/i.test(`${e.code ?? ""} ${e.message}`);

interface Linha { client_id: string; ate: string | null; informado_por: string | null; informado_em: string | null }

async function lerPosts(de: string, ate: string): Promise<PostNoAr[]> {
  const posts: PostNoAr[] = [];
  for (let i = 0; ; i += PAGINA) {
    const { data, error } = await supabaseAdmin.from("client_ig_posts").select("media_id, client_id, posted_at, permalink, thumb")
      .gte("posted_at", `${de}T00:00:00-03:00`).lte("posted_at", `${ate}T23:59:59-03:00`)
      .order("posted_at").order("media_id").range(i, i + PAGINA - 1);
    if (error) throw new Error(`posts do Instagram: ${error.message}`);
    for (const p of data ?? []) {
      posts.push({ id: p.media_id as string, clientId: p.client_id as string, data: spDateStr(p.posted_at as string), thumb: (p.thumb as string) ?? null, permalink: (p.permalink as string) ?? null });
    }
    if ((data ?? []).length < PAGINA) return posts;
  }
}

/** Leitura da Meta mais velha que isto não responde mais pelo que está programado (a rotina roda a cada 30 min). */
const LEITURA_VALE_MS = 3 * 3600_000;
/** Por quanto tempo um programado visto prova que a Meta devolve a lista deste cliente: aí vazio é vazio mesmo. */
const PROVA_VALE_MS = 45 * 86400_000;

async function lerMeta(de: string, posts: PostNoAr[]): Promise<Pick<DadosDaProgramacao, "agendados" | "meta">> {
  const agora = Date.now();
  const leituras = await supabaseAdmin.from("social_meta_leitura").select("client_id, lido_em, programados, erro");
  if (leituras.error) {
    if (semTabela(leituras.error)) return { agendados: [], meta: null };
    throw new Error(`leitura da Meta: ${leituras.error.message}`);
  }
  const inicio = [`${de}T03:00:00Z`, new Date(agora - PROVA_VALE_MS).toISOString()].sort()[0];
  const linhas: Record<string, string | null>[] = [];
  for (let i = 0; ; i += PAGINA) {
    const { data, error } = await supabaseAdmin.from("social_agendados").select("post_id, client_id, agendado_para, legenda, thumb, estado, visto_em")
      .gte("agendado_para", inicio).order("agendado_para").order("post_id").range(i, i + PAGINA - 1);
    if (error) throw new Error(`programados da Meta: ${error.message}`);
    linhas.push(...(data ?? []));
    if ((data ?? []).length < PAGINA) break;
  }
  const provado = new Set(linhas.filter((l) => agora - Date.parse(l.visto_em!) < PROVA_VALE_MS).map((l) => l.client_id));
  const meta: Record<string, LeituraDaMeta> = {};
  for (const l of leituras.data ?? []) {
    const emDia = !!l.lido_em && agora - Date.parse(l.lido_em as string) < LEITURA_VALE_MS;
    meta[l.client_id as string] = {
      lidoEm: l.lido_em as string | null, programados: l.programados as number | null, erro: l.erro as string | null,
      confiavel: emDia && !l.erro && provado.has(l.client_id as string),
    };
  }
  const comPost = new Set(posts.map((p) => `${p.clientId}|${p.data}`));
  const agendados = linhas.flatMap((l): AgendadoNoMapa[] => {
    if (l.estado === "publicado" || l.estado === "retirado") return [];
    const quando = l.agendado_para!, data = spDateStr(quando);
    if (data < de) return [];
    // A hora passou e o Instagram já mostra post neste dia: é ele, só falta a rotina conferir.
    if (l.estado === "programado" && Date.parse(quando) <= agora && comPost.has(`${l.client_id}|${data}`)) return [];
    return [{
      id: l.post_id!, clientId: l.client_id!, data, legenda: l.legenda, thumb: l.thumb, estado: l.estado as AgendadoNoMapa["estado"],
      hora: new Date(quando).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }),
    }];
  });
  return { agendados, meta };
}

/** O que o Programador do Lone OS vai publicar: um item por card (Instagram e Facebook juntos), com o card já sabido. */
async function lerProgramador(de: string): Promise<AgendadoNoMapa[]> {
  const agora = Date.now();
  const { data, error } = await supabaseAdmin.from("publicacoes").select("id, card_id, client_id, estado, publicar_em, foto, operation_id")
    .gte("publicar_em", `${de}T03:00:00Z`).not("estado", "in", "(cancelado,no_ar)").order("publicar_em").limit(2000);
  if (error) {
    if (semTabela(error)) return [];
    throw new Error(`Programador: ${error.message}`);
  }
  const porCard = new Map<string, AgendadoNoMapa>();
  for (const l of data ?? []) {
    const quando = l.publicar_em as string;
    const passou = Date.parse(quando) <= agora;
    const naoSaiu = l.estado === "falhou" || (passou && ["segurado", "precisa_reconfirmar", "sugerido"].includes(l.estado as string));
    const foto = l.foto as { legenda?: string; artes?: { url?: string }[] } | null;
    // Post avulso (aba Programar) não tem card: agrupa pelo clique que criou os destinos.
    const cardId = (l.card_id as string | null) ?? null;
    const chave = cardId ?? `avulso:${String(l.operation_id ?? l.id).split(":")[0]}`;
    const antes = porCard.get(chave);
    if (antes) { if (naoSaiu) antes.estado = "nao_publicado"; continue; }
    porCard.set(chave, {
      id: `lone:${chave}`, clientId: l.client_id as string, cardId, data: spDateStr(quando),
      legenda: foto?.legenda ?? null, thumb: foto?.artes?.[0]?.url ?? null, estado: naoSaiu ? "nao_publicado" : "programado",
      hora: new Date(quando).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }),
    });
  }
  return [...porCard.values()];
}

/** Lança se não conseguir ler: "não sei" não pode virar "não tem post". */
export async function lerProgramacao(de: string, ate: string): Promise<DadosDaProgramacao> {
  const [posts, leituras, prog] = await Promise.all([
    lerPosts(de, ate),
    supabaseAdmin.from("client_ig_snapshots").select("client_id, generated_at").eq("period_kind", "30d"),
    supabaseAdmin.from("social_programacao").select("client_id, ate, informado_por, informado_em"),
  ]);
  if (leituras.error) throw new Error(`leitura do Instagram: ${leituras.error.message}`);
  if (prog.error && !semTabela(prog.error)) throw new Error(`programação: ${prog.error.message}`);

  const lidoAte: Record<string, string> = {};
  // O dia da própria leitura ainda não acabou quando ela rodou.
  for (const l of leituras.data ?? []) if (l.generated_at) lidoAte[l.client_id as string] = somarDias(spDateStr(l.generated_at as string), -1);
  const porCliente: Record<string, Programacao> = {};
  for (const l of (prog.data ?? []) as Linha[]) porCliente[l.client_id] = { ate: l.ate, por: l.informado_por, em: l.informado_em };
  const [daMeta, doLone] = await Promise.all([lerMeta(de, posts), lerProgramador(de)]);
  return { ativa: !prog.error, porCliente, posts, lidoAte, ...daMeta, agendados: [...doLone, ...daMeta.agendados] };
}

/** Grava todos ou nenhum e devolve como estava, para o Desfazer. */
export async function gravarProgramacao(itens: ItemProgramacao[], quem: string): Promise<{ anteriores: ItemProgramacao[] } | { erro: string; status: number }> {
  const ids = itens.map((i) => i.clientId);
  const antes = await supabaseAdmin.from("social_programacao").select("client_id, ate").in("client_id", ids);
  if (antes.error) {
    return semTabela(antes.error)
      ? { erro: "Falta aplicar a atualização do banco (social_programacao) para guardar esta data.", status: 503 }
      : { erro: "Não consegui ler a programação atual. Nada foi alterado.", status: 500 };
  }
  const tinha = new Map((antes.data ?? []).map((l) => [l.client_id as string, l.ate as string | null]));
  const anteriores = ids.map((clientId) => ({ clientId, ate: tinha.get(clientId) ?? null }));

  const em = new Date().toISOString();
  const { error } = await supabaseAdmin.from("social_programacao")
    .upsert(itens.map((i) => ({ client_id: i.clientId, ate: i.ate, informado_por: quem, informado_em: em })), { onConflict: "client_id" });
  if (error) return { erro: "Não consegui salvar a programação. Nada foi alterado.", status: 500 };

  const { error: eLog } = await supabaseAdmin.from("ops_log").insert({
    operation_id: `programacao-${randomUUID()}`, action: "social:programado_ate", actor: quem, before: { itens: anteriores }, after: { itens },
  });
  if (eLog) console.error("[programacao] gravou, mas o registro no histórico falhou:", eLog.message);
  return { anteriores };
}
