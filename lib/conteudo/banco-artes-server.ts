// lib/conteudo/banco-artes-server.ts — o BANCO DE ARTES APROVADAS de cada cliente (client_art_bank).
//
// Pedido do Roberto (22/12/2026): "toda arte que os meninos fizerem e for aprovada, o sistema guardar no
// histórico daquele cliente", para a IA de imagem e o time terem contexto sem separar na pressa.
//
// As artes já ficam no Storage desde julho, presas aos cards. O banco guarda a referência de cada arte
// FINAL no momento em que o card é aprovado ou publicado, com tema, formato, legenda e datas — e não
// depende do card (card apagado apaga card_attachments por cascata; o arquivo e esta linha ficam).
//
// Qual é a arte final: a mesma regra do envio, da prévia e da publicação (lerArtesDaEntrega).
// Quem chama: a rotina /api/system/banco-artes (de hora em hora; ?desde=… para o histórico).
// Tolera a migration 20261222230000_contexto_cliente.sql ainda não aplicada (devolve semTabela).

import { supabaseAdmin } from "@/lib/supabase/server";
import { lerArtesDaEntrega } from "@/lib/conteudo/artes-da-entrega-server";

export interface ResultadoBanco {
  ok: boolean;
  semTabela?: boolean;
  ensaio: boolean;
  desde: string;
  cards: number;
  /** Artes que entrariam/entraram agora. */
  novas: number;
  /** Artes que já estavam e tiveram legenda/publicação atualizadas. */
  atualizadas: number;
  /** Cards aprovados sem arte final com imagem (link do Drive, só referência…). */
  semArte: number;
  erro?: string;
}

const tabelaAusente = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache/i.test(e.message ?? ""));

const ehImagem = (u: string) => /^https?:\/\//.test(u) && /\.(png|jpe?g|webp|gif|heic)(\?|$)/i.test(u);

interface CardAprovado {
  id: string; client_id: string; title: string | null; format: string | null;
  pilar: string | null; objetivo: string | null; caption: string | null;
  client_approved_at: string | null; status: string | null; publish_verified_at: string | null;
  ig_permalink: string | null; image_url: string | null; updated_at: string;
}

/**
 * Registra as artes finais dos cards aprovados ou publicados mexidos desde `desde`.
 * `historico` = a passada única sobre os cards de antes da rotina (origem "historico").
 */
export async function varrerBancoDeArtes(opts: { desde?: string; ensaio?: boolean; historico?: boolean; limite?: number } = {}): Promise<ResultadoBanco> {
  const ensaio = !!opts.ensaio;
  // Padrão: 3 dias para trás — a rotina roda de hora em hora, a folga cobre servidor parado num fim de semana.
  const desde = opts.desde ?? new Date(Date.now() - 3 * 24 * 3600_000).toISOString();
  const limite = Math.min(Math.max(opts.limite ?? 400, 1), 2000);
  const base: ResultadoBanco = { ok: false, ensaio, desde, cards: 0, novas: 0, atualizadas: 0, semArte: 0 };

  // A tabela existe? (a leitura de cards não diria)
  const sonda = await supabaseAdmin.from("client_art_bank").select("id").limit(1);
  if (sonda.error) return tabelaAusente(sonda.error) ? { ...base, semTabela: true, erro: "A tabela do banco de artes ainda não existe (migration não aplicada)." } : { ...base, erro: sonda.error.message };

  const { data, error } = await supabaseAdmin.from("content_cards")
    .select("id, client_id, title, format, pilar, objetivo, caption, client_approved_at, status, publish_verified_at, ig_permalink, image_url, updated_at")
    .or("client_approved_at.not.is.null,status.in.(scheduled,published)")
    .gte("updated_at", desde)
    .order("updated_at", { ascending: true })
    .limit(limite);
  if (error) return { ...base, erro: `Não consegui ler os cards (${error.message}).` };
  const cards = (data ?? []) as CardAprovado[];
  if (!cards.length) return { ...base, ok: true };

  const lidas = await lerArtesDaEntrega(cards.map((c) => ({ id: c.id, image_url: c.image_url })));
  if (!lidas.ok) return { ...base, cards: cards.length, erro: lidas.erro };

  // Em lotes: `in.(…)` longo estoura o header do PostgREST (ver artes-da-entrega-server.ts).
  const jaTem: Array<Record<string, unknown>> = [];
  const ids = cards.map((c) => c.id);
  for (let i = 0; i < ids.length; i += 60) {
    const { data: lote, error: eJa } = await supabaseAdmin.from("client_art_bank")
      .select("id, card_id, url, legenda, publicado_em, ig_permalink").in("card_id", ids.slice(i, i + 60));
    if (eJa) return { ...base, cards: cards.length, erro: `Não consegui ler o banco (${eJa.message}).` };
    jaTem.push(...((lote ?? []) as Array<Record<string, unknown>>));
  }
  const existente = new Map(jaTem.map((r) => [`${r.card_id}|${r.url}`, r]));

  const novas: Record<string, unknown>[] = [];
  const atualizar: Array<{ id: string; campos: Record<string, unknown> }> = [];
  let semArte = 0;
  for (const c of cards) {
    const artes = (lidas.porCard.get(c.id)?.artes ?? []).filter((a) => ehImagem(a.url));
    if (!artes.length) { semArte++; continue; }
    const publicado = c.status === "published" || !!c.publish_verified_at;
    artes.forEach((a, i) => {
      const chave = `${c.id}|${a.url}`;
      const ja = existente.get(chave);
      const legenda = c.caption?.trim() || null;
      if (ja) {
        const campos: Record<string, unknown> = {};
        if (legenda && legenda !== ja.legenda) campos.legenda = legenda;
        if (c.publish_verified_at && !ja.publicado_em) campos.publicado_em = c.publish_verified_at;
        if (c.ig_permalink && !ja.ig_permalink) campos.ig_permalink = c.ig_permalink;
        if (Object.keys(campos).length) atualizar.push({ id: ja.id as string, campos: { ...campos, updated_at: new Date().toISOString() } });
        return;
      }
      novas.push({
        client_id: c.client_id, card_id: c.id, attachment_id: a.id, n: i + 1, url: a.url, path: a.path,
        formato: c.format, tema: c.title, pilar: c.pilar, objetivo: c.objetivo, legenda,
        origem: opts.historico ? "historico" : publicado ? "publicacao" : "aprovacao",
        aprovado_em: c.client_approved_at, publicado_em: c.publish_verified_at, ig_permalink: c.ig_permalink,
      });
    });
  }

  if (!ensaio) {
    for (let i = 0; i < novas.length; i += 200) {
      // ignoreDuplicates: duas rotinas ao mesmo tempo não duplicam nem derrubam uma à outra.
      const { error: eIns } = await supabaseAdmin.from("client_art_bank").upsert(novas.slice(i, i + 200), { onConflict: "card_id,url", ignoreDuplicates: true });
      if (eIns) return { ...base, cards: cards.length, semArte, erro: `Não consegui gravar no banco de artes (${eIns.message}).` };
    }
    for (const u of atualizar) {
      const { error: eUp } = await supabaseAdmin.from("client_art_bank").update(u.campos).eq("id", u.id);
      if (eUp) console.error("[banco-artes] atualizar:", eUp.message);
    }
  }
  return { ...base, ok: true, cards: cards.length, novas: novas.length, atualizadas: atualizar.length, semArte };
}

export interface ArteDoBanco {
  id: string; cardId: string; url: string; n: number; formato: string | null; tema: string | null;
  pilar: string | null; legenda: string | null; origem: string; aprovadoEm: string | null; publicadoEm: string | null; igPermalink: string | null;
}

/** As artes do banco de um cliente, mais recentes primeiro. */
export async function lerBancoDoCliente(clientId: string, limite = 60): Promise<{ ok: true; artes: ArteDoBanco[]; total: number } | { ok: false; semTabela?: boolean; erro: string }> {
  const { data, error, count } = await supabaseAdmin.from("client_art_bank")
    .select("id, card_id, url, n, formato, tema, pilar, legenda, origem, aprovado_em, publicado_em, ig_permalink", { count: "exact" })
    .eq("client_id", clientId)
    .order("aprovado_em", { ascending: false, nullsFirst: false })
    .order("n", { ascending: true })
    .limit(Math.min(Math.max(limite, 1), 300));
  if (error) return tabelaAusente(error) ? { ok: false, semTabela: true, erro: "O banco de artes ainda não foi ligado." } : { ok: false, erro: error.message };
  return {
    ok: true, total: count ?? (data ?? []).length,
    artes: (data ?? []).map((r) => ({
      id: r.id as string, cardId: r.card_id as string, url: r.url as string, n: r.n as number,
      formato: (r.formato as string) ?? null, tema: (r.tema as string) ?? null, pilar: (r.pilar as string) ?? null,
      legenda: (r.legenda as string) ?? null, origem: r.origem as string,
      aprovadoEm: (r.aprovado_em as string) ?? null, publicadoEm: (r.publicado_em as string) ?? null, igPermalink: (r.ig_permalink as string) ?? null,
    })),
  };
}
