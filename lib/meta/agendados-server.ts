// lib/meta/agendados-server.ts — lê na Meta os posts programados de cada cliente e confere se saíram.
// SÓ LEITURA na Meta: nada aqui publica, edita ou apaga. Regras em lib/conteudo/agendados.ts.
//
// Vazio não é "sem programação": a Meta já devolveu lista vazia com post programado no Business Suite (relatos
// no fórum dela). Por isso cada leitura fica gravada, e o mapa só cobra falta de cliente que ela já mostrou ler.

import { supabaseAdmin } from "@/lib/supabase/server";
import { GRAPH_URL } from "@/lib/meta/config";
import { getMetaToken } from "@/lib/traffic/sync-core";
import { ESCOPO_PROGRAMADOS } from "@/lib/meta/troca-token";
import {
  HORAS_CONFERINDO, MINUTOS_PARA_CONFERIR, conferir, lerProgramado, textoDoAviso, type EstadoAgendado, type PostProgramado,
} from "@/lib/conteudo/agendados";

type Bruto = Record<string, unknown>;
interface Cliente { id: string; nome: string; social: string | null; igId: string | null; pageId: string | null }
interface Pagina { id: string; token: string }

export interface ResultadoCliente { clientId: string; cliente: string; social: string | null; programados: number | null; ate: string | null; erro: string | null }
export interface ResultadoLeitura { ok: boolean; erro?: string; ensaio: boolean; lidos: number; comProgramacao: number; programados: number; avisos: number; falhas: number; clientes: ResultadoCliente[] }

class ErroMeta extends Error { constructor(msg: string, readonly codigo?: number) { super(msg); } }
/** Token morto ou limite de uso: insistir nos outros clientes só piora. */
const PARA_TUDO = new Set([4, 17, 32, 190, 613, 80001, 80002]);

async function pagina(url: string): Promise<{ data: Bruto[]; proxima: string | null; corpo: Bruto }> {
  let j: Bruto & { data?: Bruto[]; paging?: { next?: string }; error?: { message?: string; code?: number } };
  try {
    j = await (await fetch(url, { signal: AbortSignal.timeout(20_000) })).json();
  } catch {
    throw new ErroMeta("a Meta não respondeu"); // a URL leva o token: nunca entra na mensagem
  }
  if (j?.error) throw new ErroMeta(j.error.message ?? "recusado pela Meta", j.error.code);
  return { data: j.data ?? [], proxima: j.paging?.next ?? null, corpo: j };
}

async function todas(url: string, maximo: number): Promise<Bruto[]> {
  const out: Bruto[] = [];
  let proxima: string | null = url;
  for (let i = 0; proxima; i++) {
    if (i >= maximo) throw new ErroMeta("lista maior que o limite de leitura"); // incompleta não pode virar "saiu da lista"
    const p = await pagina(proxima);
    out.push(...p.data);
    proxima = p.data.length ? p.proxima : null;
  }
  return out;
}

const u = (caminho: string, params: Record<string, string>, token: string) =>
  `${GRAPH_URL}/${caminho}?${new URLSearchParams({ ...params, access_token: token })}`;

/** Página (com o token dela) de cada cliente. Primeiro as que o usuário administra; depois as dos Business Managers. */
async function paginasDosClientes(clientes: Cliente[], token: string): Promise<{ de: Map<string, Pagina>; falhou: string | null }> {
  const porIg = new Map<string, Pagina>(), porId = new Map<string, Pagina>();
  const campos = { fields: "id,access_token,instagram_business_account{id}", limit: "100" };
  const somar = (ps: Bruto[]) => {
    for (const p of ps) {
      if (typeof p.id !== "string" || typeof p.access_token !== "string") continue;
      const pg = { id: p.id, token: p.access_token };
      porId.set(pg.id, pg);
      const ig = (p.instagram_business_account as { id?: string } | undefined)?.id;
      if (ig) porIg.set(ig, pg);
    }
  };
  const achar = (c: Cliente) => (c.igId ? porIg.get(c.igId) : undefined) ?? (c.pageId ? porId.get(c.pageId) : undefined);
  somar(await todas(u("me/accounts", campos, token), 10));
  let falhou: string | null = null;
  if (clientes.some((c) => !achar(c))) {
    try {
      for (const b of await todas(u("me/businesses", { fields: "id", limit: "100" }, token), 3)) {
        for (const lado of ["owned_pages", "client_pages"]) {
          try { somar(await todas(u(`${b.id}/${lado}`, campos, token), 5)); } catch (e) { falhou = e instanceof Error ? e.message : String(e); }
        }
      }
    } catch (e) { falhou = e instanceof Error ? e.message : String(e); }
  }
  return { de: new Map(clientes.flatMap((c) => { const p = achar(c); return p ? [[c.id, p] as const] : []; })), falhou };
}

async function programadosDaPagina(p: Pagina): Promise<PostProgramado[]> {
  const linhas = await todas(u(`${p.id}/scheduled_posts`, { fields: "id,message,scheduled_publish_time,full_picture", limit: "100" }, p.token), 5);
  return linhas.flatMap((l) => lerProgramado(l) ?? []);
}

async function carregarClientes(soCliente?: string | null): Promise<Cliente[]> {
  let q = supabaseAdmin.from("clients").select("id, name, nome_fantasia, assigned_social, ig_business_account_id, fb_page_id")
    .in("status", ["good", "average", "onboarding", "at_risk"]).is("draft_status", null).or("active.is.null,active.eq.true")
    .or("ig_business_account_id.not.is.null,fb_page_id.not.is.null").order("name");
  if (soCliente) q = q.eq("id", soCliente);
  const { data, error } = await q;
  if (error) throw new Error(`não consegui ler os clientes: ${error.message}`);
  return (data ?? []).map((c) => ({
    id: c.id as string, nome: ((c.nome_fantasia as string) || (c.name as string)), social: (c.assigned_social as string)?.trim() || null,
    igId: (c.ig_business_account_id as string) || null, pageId: (c.fb_page_id as string) || null,
  }));
}

/** Grava a leitura de um cliente. Lança se o banco recusar. */
async function guardar(c: Cliente, posts: PostProgramado[], agora: Date): Promise<void> {
  const em = agora.toISOString();
  const antes = await supabaseAdmin.from("social_meta_leitura").select("programados").eq("client_id", c.id).maybeSingle();
  if (antes.error) throw new Error(antes.error.message);
  // Post ainda na lista depois da hora não volta a "programado": repetiria o aviso a cada rodada.
  const futuros = posts.filter((p) => p.quando > em);
  if (futuros.length) {
    const { error } = await supabaseAdmin.from("social_agendados").upsert(futuros.map((p) => ({
      post_id: p.id, client_id: c.id, agendado_para: p.quando, legenda: p.legenda, thumb: p.thumb, estado: "programado", ig_media_id: null, visto_em: em, conferido_em: null,
    })), { onConflict: "post_id" });
    if (error) throw new Error(error.message);
  }
  // Sumiu da lista antes da hora = cancelado. Lista que esvaziou de uma vez espera a segunda leitura igual.
  if (posts.length || antes.data?.programados === 0) {
    const { error } = await supabaseAdmin.from("social_agendados").update({ estado: "retirado", conferido_em: em })
      .eq("client_id", c.id).eq("estado", "programado").gt("agendado_para", em).lt("visto_em", em);
    if (error) throw new Error(error.message);
  }
  const { error } = await supabaseAdmin.from("social_meta_leitura")
    .upsert({ client_id: c.id, tentou_em: em, lido_em: em, programados: posts.length, erro: null }, { onConflict: "client_id" });
  if (error) throw new Error(error.message);
}

const horaSP = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

/** Passou da hora: saiu no Instagram? e no Facebook? Avisa uma vez quem cuida do cliente e a administração. */
async function conferirCliente(c: Cliente, p: Pagina, vencidos: { id: string; quando: string; estado: EstadoAgendado }[], admins: string[], agora: Date): Promise<number> {
  const desde = String(Math.floor(Math.min(...vencidos.map((v) => Date.parse(v.quando))) / 1000) - 3600);
  const [ig, fb, donos] = await Promise.all([
    pagina(u(`${c.igId}/media`, { fields: "id,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count", limit: "50" }, p.token)),
    pagina(u(`${p.id}/published_posts`, { fields: "id,created_time", since: desde, limit: "100" }, p.token)),
    supabaseAdmin.from("social_agendados").select("ig_media_id").eq("client_id", c.id).not("ig_media_id", "is", null).gte("agendado_para", new Date(Number(desde) * 1000).toISOString()),
  ]);
  if (donos.error) throw new Error(donos.error.message);
  const iso = (s: unknown) => { const t = Date.parse(String(s)); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
  const midias = ig.data.flatMap((m) => { const quando = iso(m.timestamp); return quando ? [{ id: String(m.id), quando, m }] : []; });
  const noFace = fb.data.flatMap((m) => { const quando = iso(m.created_time); return quando ? [{ id: String(m.id), quando }] : []; });

  let avisos = 0;
  for (const r of conferir(vencidos, midias, noFace, (donos.data ?? []).map((d) => d.ig_media_id as string))) {
    const v = vencidos.find((x) => x.id === r.id)!;
    if (r.estado === v.estado) continue;
    const achado = r.igMediaId ? midias.find((x) => x.id === r.igMediaId) : null;
    if (achado) {
      const { m } = achado;
      // Aparece no mapa na hora, sem esperar a leitura das 3h e das 12h.
      const { error } = await supabaseAdmin.from("client_ig_posts").upsert({
        media_id: achado.id, client_id: c.id, posted_at: achado.quando, tipo: m.media_product_type === "REELS" ? "REELS" : (m.media_type as string) ?? null,
        permalink: m.permalink ?? null, thumb: m.thumbnail_url ?? m.media_url ?? null, curtidas: m.like_count ?? 0, comentarios: m.comments_count ?? 0,
        atualizado_em: agora.toISOString(),
      }, { onConflict: "media_id", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    } else if (v.estado === "programado") {
      const t = textoDoAviso(r.estado as "so_facebook" | "nao_publicado", c.nome, horaSP(v.quando), c.social);
      const para = [...new Set([...(c.social ? [c.social] : []), ...admins])];
      const { error } = await supabaseAdmin.from("notifications").insert(para.map((quem) => ({ type: "content", ...t, client_id: c.id, target_user: quem, read: false })));
      if (error) throw new Error(`aviso: ${error.message}`); // o estado não muda: a próxima rodada tenta de novo
      avisos++;
    }
    const { error } = await supabaseAdmin.from("social_agendados")
      .update({ estado: r.estado, ig_media_id: r.igMediaId, conferido_em: agora.toISOString() }).eq("post_id", r.id);
    if (error) throw new Error(error.message);
  }
  return avisos;
}

/** true só quando a Meta diz que a permissão não foi concedida; erro de rede ou resposta estranha = false. */
async function permissaoNegada(token: string): Promise<boolean> {
  try {
    const { data } = await pagina(u("me/permissions", {}, token));
    if (!data.length) return false;
    return !data.some((p) => p.permission === ESCOPO_PROGRAMADOS && p.status === "granted");
  } catch {
    return false;
  }
}

let rodando = false;

/** Uma rodada. `ensaio` lê a Meta e conta, sem gravar nem avisar ninguém. */
export async function lerAgendados(opts: { ensaio?: boolean; soCliente?: string | null } = {}): Promise<ResultadoLeitura> {
  const ensaio = !!opts.ensaio;
  const vazio: ResultadoLeitura = { ok: false, ensaio, lidos: 0, comProgramacao: 0, programados: 0, avisos: 0, falhas: 0, clientes: [] };
  if (rodando) return { ...vazio, erro: "Já existe uma leitura em andamento. Tente em um minuto." };
  rodando = true;
  try {
    const token = await getMetaToken();
    if (!token) return { ...vazio, erro: "A conexão com a Meta expirou. Reconecte em Integrações." };
    // Sem pages_manage_posts a Meta devolve lista VAZIA, sem erro (medido em 22/12/2026 numa Página que
    // posta seg/qua/sex). Ler assim gravaria "0 programados" para todo cliente e o mapa cobraria falta de quem
    // programou. Então é falha da rodada, dita como falha. Se nem der para conferir a permissão, segue.
    if (await permissaoNegada(token)) {
      return { ...vazio, erro: `Falta liberar a leitura dos programados (${ESCOPO_PROGRAMADOS}): Conexão Meta › Liberar leitura dos programados.` };
    }
    if (!ensaio) {
      const t = await supabaseAdmin.from("social_agendados").select("post_id").limit(1);
      if (t.error) return { ...vazio, erro: "Falta aplicar a atualização do banco (social_agendados)." };
    }
    const agora = new Date();
    const clientes = await carregarClientes(opts.soCliente);
    const { de: paginas, falhou } = await paginasDosClientes(clientes, token);
    const { data: time, error: eTime } = await supabaseAdmin.from("team_members").select("name").eq("role", "admin").eq("is_active", true).is("deleted_at", null);
    if (eTime) console.error("[social-agendados] time:", eTime.message);
    const admins = (time ?? []).map((m) => m.name as string);

    const resultados: ResultadoCliente[] = [];
    const problemas: string[] = [];
    let avisos = 0, parar: string | null = null;
    const fila = [...clientes];
    const trabalhar = async () => {
      for (let c = fila.shift(); c; c = fila.shift()) {
        const r: ResultadoCliente = { clientId: c.id, cliente: c.nome, social: c.social, programados: null, ate: null, erro: null };
        resultados.push(r);
        const p = paginas.get(c.id);
        try {
          if (parar) throw new ErroMeta(parar);
          if (!p) throw new ErroMeta(falhou ? `página não encontrada (${falhou})` : "página do Facebook não encontrada no acesso da Lone");
          const posts = await programadosDaPagina(p);
          r.programados = posts.length;
          r.ate = posts.map((x) => x.quando).sort().at(-1) ?? null;
          if (!ensaio) await guardar(c, posts, agora);
        } catch (e) {
          r.erro = e instanceof Error ? e.message : String(e);
          if (e instanceof ErroMeta && e.codigo && PARA_TUDO.has(e.codigo)) parar = r.erro;
          if (!ensaio) {
            const { error } = await supabaseAdmin.from("social_meta_leitura").upsert({ client_id: c.id, tentou_em: agora.toISOString(), erro: r.erro.slice(0, 300) }, { onConflict: "client_id" });
            if (error) problemas.push(`${c.nome}: ${error.message}`);
          }
          continue;
        }
        if (ensaio || !p || !c.igId) continue;
        try {
          const { data, error } = await supabaseAdmin.from("social_agendados").select("post_id, agendado_para, estado").eq("client_id", c.id)
            .in("estado", ["programado", "so_facebook", "nao_publicado"])
            .gte("agendado_para", new Date(+agora - HORAS_CONFERINDO * 3600_000).toISOString())
            .lte("agendado_para", new Date(+agora - MINUTOS_PARA_CONFERIR * 60_000).toISOString());
          if (error) throw new Error(error.message);
          const vencidos = (data ?? []).map((l) => ({ id: l.post_id as string, quando: new Date(l.agendado_para as string).toISOString(), estado: l.estado as EstadoAgendado }));
          if (vencidos.length) avisos += await conferirCliente(c, p, vencidos, admins, agora);
        } catch (e) {
          problemas.push(`${c.nome}: não consegui conferir o que saiu (${e instanceof Error ? e.message : e})`);
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, trabalhar));

    const lidos = resultados.filter((r) => !r.erro);
    // Um cliente sem acesso é assunto dele; nenhum cliente lido, ou conferência que falhou, é a rotina quebrada.
    const erro = parar ?? (clientes.length && !lidos.length ? `nenhum cliente lido (${resultados[0]?.erro})` : problemas[0]);
    return {
      ok: !erro, ...(erro ? { erro } : {}), ensaio, lidos: lidos.length,
      comProgramacao: lidos.filter((r) => r.programados).length,
      programados: lidos.reduce((n, r) => n + (r.programados ?? 0), 0),
      avisos, falhas: resultados.length - lidos.length,
      clientes: resultados.sort((a, b) => a.cliente.localeCompare(b.cliente, "pt-BR")),
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[social-agendados]", msg);
    return { ...vazio, erro: msg };
  } finally {
    rodando = false;
  }
}
