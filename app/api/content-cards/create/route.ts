export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { exigirPapelDoCard } from "@/lib/api/papel-do-card";
import { statusDaEtapa, statusNaEtapa } from "@/lib/conteudo/etapas";
import { igualarTexto } from "@/lib/conteudo/edicao-card";
import { prefixoDoLote } from "@/lib/conteudo/chave-envio";
import { snakeToContentCard } from "@/lib/supabase/queries";
import { executarTransicao } from "@/lib/conteudo/producao-server";

// IDEMPOTÊNCIA (25/11/2026, Onda 2, 2.3). Cada formulário manda a própria chave, reservada ANTES de gravar: dois
// pedidos juntos viram um card. Repetir devolve o card; repetir com algo corrigido ATUALIZA esse card (a pessoa está
// tentando de novo o mesmo formulário). Memória do processo (1 container); reiniciou, a conferência no banco segura.
const JANELA_DA_CHAVE_MS = 30 * 60_000;
const JANELA_IGUAL_MS = 2 * 60_000;
type Campos = ReturnType<typeof camposDoCorpo>;
type Criado = { id: string } | { erro: string };
interface Reserva { em: number; criado: Promise<Criado>; id?: string; campos: Campos; status: string; pedeArte: boolean }
const porChave = new Map<string, Reserva>();
function limparChaves() {
  const agora = Date.now();
  for (const [k, v] of porChave) if (agora - v.em > JANELA_DA_CHAVE_MS) porChave.delete(k);
}

// "Existe igual?" e gravar andam juntos, um por vez por cliente + título: duas abas não passam pela conferência ao mesmo tempo.
const fila = new Map<string, Promise<unknown>>();
function umPorVez<T>(chave: string, f: () => Promise<T>): Promise<T> {
  const vez = (fila.get(chave) ?? Promise.resolve()).then(f, f);
  fila.set(chave, vez);
  void vez.catch(() => {}).finally(() => { if (fila.get(chave) === vez) fila.delete(chave); });
  return vez;
}

/** Os campos que o formulário escreve no card. */
function camposDoCorpo(body: Record<string, unknown>, titulo: string) {
  return {
    title: titulo,
    client_id: body.clientId,
    client_name: body.clientName ?? "",
    social_media: body.socialMedia ?? null,
    priority: body.priority ?? "medium",
    format: body.format ?? null,
    platform: body.platform ?? null,
    due_date: body.dueDate ?? null,
    due_time: body.dueTime ?? null,
    briefing: body.briefing ?? null,
    caption: body.caption ?? null,
    requested_by_traffic: body.requestedByTraffic ?? null,
  };
}

/** O card ainda está no quadro? (Arquivado ou apagado: a chave antiga não vale, cria outro.) */
async function noQuadro(id: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from("content_cards").select("id, archived_at").eq("id", id).maybeSingle();
  if (error) throw new Error(`não consegui conferir se o card já existia (${error.message})`);
  return !!data && !data.archived_at;
}

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * O MESMO card acabou de nascer? Só se cliente, título, data, hora e formato batem. Antes bastavam cliente + título
 * em 2 min: "Promoção" de segunda e "Promoção" de quarta viravam um card só, com a tela dizendo "Criado!" nos dois.
 */
async function igualRecente(body: Record<string, unknown>, titulo: string, fora: ReadonlySet<string>): Promise<string | null> {
  const desde = new Date(Date.now() - JANELA_IGUAL_MS).toISOString();
  const { data, error } = await supabaseAdmin.from("content_cards").select("id, due_date, due_time, format")
    .eq("client_id", body.clientId as string).eq("title", titulo).is("archived_at", null).gte("created_at", desde)
    .order("created_at", { ascending: false }).limit(20);
  if (error) throw new Error(`não consegui conferir se o card já existia (${error.message})`);
  const igual = (data ?? []).find((c) => !fora.has(c.id as string) && texto(c.due_date)?.slice(0, 10) === texto(body.dueDate)?.slice(0, 10)
    && texto(c.due_time)?.slice(0, 5) === texto(body.dueTime)?.slice(0, 5) && texto(c.format) === texto(body.format));
  return (igual?.id as string) ?? null;
}

/** Cards das outras linhas do mesmo lote: duas linhas iguais são dois cards de propósito. */
function doMesmoLote(chave: string | null, usuario: string): Set<string> {
  const prefixo = chave ? prefixoDoLote(chave.slice(usuario.length + 1)) : null;
  if (!prefixo) return new Set();
  return new Set([...porChave].filter(([k, v]) => k.startsWith(`${usuario}|${prefixo}`) && v.id).map(([, v]) => v.id!));
}

async function lerCard(id: string) {
  const { data } = await supabaseAdmin.from("content_cards").select("*").eq("id", id).maybeSingle();
  return data ? snakeToContentCard(data) : null; // sem a linha, a tela busca de novo sozinha
}

/** Como comparar o que o formulário mandou com o que está no banco (o banco devolve "10:00:00" e data com hora). */
const comparavel = (campo: string, v: unknown) => campo === "due_time" ? (texto(v)?.slice(0, 5) ?? "") : campo === "due_date" ? (texto(v)?.slice(0, 10) ?? "") : igualarTexto(v);
const recusa = (titulo: unknown, motivo: string) =>
  NextResponse.json({ error: `"${titulo}" já tinha sido criado e ${motivo}. Abra-o no quadro para corrigir` }, { status: 409 });

/**
 * O formulário tentou de novo: igual, devolve o card; corrigido, grava a correção no card que ele já criou.
 * Só o que ESTA pessoa mudou entre as tentativas, e só se ninguém mexeu nesse campo no meio. Cliente nunca muda por
 * aqui: o card levaria briefing e arte de um cliente para o outro.
 */
async function repetir(id: string, reserva: Reserva, body: Record<string, unknown>, novo: { campos: Campos; status: string; pedeArte: boolean }, quem: string) {
  const { campos, status, pedeArte } = novo;
  const corrigidos = Object.fromEntries(Object.entries(campos).filter(([k, v]) => reserva.campos[k as keyof Campos] !== v));
  const pedirArte = pedeArte && !reserva.pedeArte;
  if (!Object.keys(corrigidos).length && status === reserva.status && !pedirArte) return NextResponse.json({ id, dedupe: true, motivo: "mesmo_envio", card: await lerCard(id) });
  const { data: linha, error: erroLer } = await supabaseAdmin.from("content_cards").select("*").eq("id", id).maybeSingle();
  if (erroLer || !linha) return NextResponse.json({ error: `o card já existia e não consegui conferir (${erroLer?.message ?? "sumiu"})` }, { status: 500 });
  if ("client_id" in corrigidos) return recusa(linha.title, `é de ${linha.client_name || "outro cliente"}`);
  const mexido = Object.keys(corrigidos).some((k) => {
    const agora = comparavel(k, linha[k]);
    return agora !== comparavel(k, reserva.campos[k as keyof Campos]) && agora !== comparavel(k, campos[k as keyof Campos]);
  });
  const mudaEtapa = status !== reserva.status;
  if (mexido || (mudaEtapa && linha.status !== reserva.status)) return recusa(linha.title, "outra pessoa já mexeu nele");
  const agora = new Date().toISOString();
  const gravar = supabaseAdmin.from("content_cards").update({
    ...corrigidos, updated_at: agora,
    ...(mudaEtapa ? { status, status_changed_at: agora, column_entered_at: { [status]: agora } } : {}),
  }).eq("id", id).is("archived_at", null);
  const { data, error } = await (linha.updated_at ? gravar.eq("updated_at", linha.updated_at) : gravar.is("updated_at", null)).select("*");
  if (error) return NextResponse.json({ error: `o card já existia e não consegui gravar a correção (${error.message})` }, { status: 500 });
  if (!data?.length) return recusa(linha.title, "outra pessoa está mexendo nele");
  Object.assign(reserva, { campos, status });
  if (pedirArte) {
    const r = await executarTransicao(id, { tipo: "pedir_arte" }, { quem });
    if (!r.ok) return NextResponse.json({ error: `o card foi corrigido, mas o pedido de arte não abriu (${r.erro})` }, { status: 500 });
    reserva.pedeArte = true;
  }
  await avisarSocial(body, id, "✏️ Card corrigido pra você");
  return NextResponse.json({ id, dedupe: true, motivo: "atualizado", card: snakeToContentCard(data[0]) });
}

/** ALERTA ao social responsável (sino + notificação). Quem criou o próprio card não é avisado dele. */
async function avisarSocial(body: Record<string, unknown>, cardId: string, titulo: string, email?: string | null) {
  let criador = typeof body.createdBy === "string" ? body.createdBy : "";
  if (body.socialMedia && !criador && email) {
    const { data: tm } = await supabaseAdmin.from("team_members").select("name").eq("email", email.toLowerCase()).maybeSingle();
    criador = (tm?.name as string) ?? "";
  }
  if (!body.socialMedia || body.socialMedia === criador) return;
  const quando = body.dueDate ? ` (${String(body.dueDate).slice(8, 10)}/${String(body.dueDate).slice(5, 7)})` : "";
  await supabaseAdmin.from("notifications").insert({
    type: "content",
    title: titulo,
    body: `${body.title}${body.clientName ? ` — ${body.clientName}` : ""}${quando}`,
    client_id: body.clientId,
    // COM O CARD: o social clica no aviso e cai NO card que acabaram de abrir pra ele, não no cadastro do cliente.
    card_id: cardId,
    target_user: body.socialMedia,
  }).then(() => {}, () => {});
}

/**
 * POST /api/content-cards/create
 *
 * Cria um content_card via service_role (bypassa RLS).
 * Aceita LocalSession — não exige Supabase auth real.
 */
export async function POST(req: NextRequest) {
  const gate = await exigirPapelDoCard(req);
  if (gate instanceof NextResponse) return gate;
  const { user } = gate;

  const body = await req.json().catch(() => null);
  if (!body || !body.clientId || !body.title) {
    return NextResponse.json({ error: "clientId e title são obrigatórios" }, { status: 400 });
  }

  let soltarChave: (c: Criado) => void = () => {};
  try {
    const titulo = String(body.title).trim();
    const pedeArte = typeof body.status === "string" && statusNaEtapa(body.status, "com_designer");
    // Card nasce na Pauta ou já pedindo arte. Nascer Agendado pulava a arte, a conferência e o cliente (Onda 4, 4.7).
    if (typeof body.status === "string" && !pedeArte && !statusNaEtapa(body.status, "pauta")) {
      return NextResponse.json({ error: "O card nasce na Pauta ou com o designer. Crie na Pauta e mova no quadro." }, { status: 400 });
    }
    const statusInicial = pedeArte || typeof body.status !== "string" ? statusDaEtapa("pauta") : body.status;
    const chave = typeof body.idempotencyKey === "string" && body.idempotencyKey ? `${user.id}|${body.idempotencyKey}` : null;
    const campos = camposDoCorpo(body, titulo);
    const quem = typeof body.createdBy === "string" && body.createdBy ? body.createdBy : (user.email ?? "equipe");
    if (chave) {
      limparChaves();
      for (let visto = porChave.get(chave); visto; visto = porChave.get(chave)) {
        const antes = await visto.criado;
        if ("id" in antes && await noQuadro(antes.id)) return await repetir(antes.id, visto, body, { campos, status: statusInicial, pedeArte }, quem);
        if (porChave.get(chave) === visto) porChave.delete(chave); // falhou ou foi arquivado: cria de novo
      }
      const reserva: Reserva = { em: Date.now(), campos, status: statusInicial, pedeArte: false, criado: new Promise<Criado>((ok) => {
        soltarChave = (c) => { if (reserva.id) return; if ("erro" in c) { if (porChave.get(chave) === reserva) porChave.delete(chave); } else reserva.id = c.id; ok(c); };
      }) };
      porChave.set(chave, reserva);
    }
    const { existente, data, error } = await umPorVez(`${body.clientId}|${titulo.toLowerCase()}`, async () => {
      const existente = await igualRecente(body, titulo, doMesmoLote(chave, user.id));
      if (existente) return { existente, data: null, error: null };
      const r = await supabaseAdmin.from("content_cards").insert({
        ...campos,
        // "Com o designer" não nasce solto: o card nasce na Pauta e o pedido de arte abre junto (abaixo).
        status: statusInicial,
        status_changed_at: new Date().toISOString(),
        column_entered_at: { [statusInicial]: new Date().toISOString() },
      }).select("id").single();
      // Dentro da vez: a próxima linha do lote já sabe que este card é de outra linha.
      if (r.data) soltarChave({ id: r.data.id as string });
      return { existente: null, data: r.data, error: r.error };
    });
    if (existente) {
      // O card é de outro envio: a chave não fica com ele (corrigir aqui não pode reescrever o card alheio).
      soltarChave({ erro: "igual" });
      return NextResponse.json({ id: existente, dedupe: true, motivo: "igual", card: await lerCard(existente) });
    }

    if (error || !data) {
      console.error("[content-cards/create]", error);
      soltarChave({ erro: error?.message ?? "sem id" });
      return NextResponse.json({ error: error?.message ?? "o banco não devolveu o card criado" }, { status: 500 });
    }

    // Pediu o card já "Com o designer": a transição de design abre o pedido (lib/conteudo/producao-server.ts).
    if (pedeArte) {
      const r = await executarTransicao(data.id as string, { tipo: "pedir_arte" }, { quem });
      if (!r.ok) console.error("[content-cards/create] card criado, pedido de arte não abriu:", r.erro);
      else if (chave) { const reserva = porChave.get(chave); if (reserva) reserva.pedeArte = true; }
    }

    await avisarSocial(body, data.id as string, "🖼️ Novo card de conteúdo pra você", user.email);

    return NextResponse.json({ id: data.id });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro desconhecido";
    console.error("[content-cards/create] unhandled:", err);
    soltarChave({ erro: msg }); // sem isto a nova tentativa esperaria para sempre (depois do card criado, não faz nada)
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
