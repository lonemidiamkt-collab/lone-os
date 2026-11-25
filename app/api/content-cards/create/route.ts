export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getServerUser } from "@/lib/supabase/auth-server";
import { statusDaEtapa, statusNaEtapa } from "@/lib/conteudo/etapas";
import { executarTransicao } from "@/lib/conteudo/producao-server";

// IDEMPOTÊNCIA (25/11/2026, Onda 2, 2.3). Cada formulário manda a própria chave: repetir o MESMO envio
// (duplo clique, resposta que se perdeu no caminho) devolve o card que nasceu. A chave é reservada ANTES
// de gravar — dois pedidos juntos viram um card. Memória do processo basta (1 container).
const JANELA_DA_CHAVE_MS = 30 * 60_000;
const JANELA_SEM_CHAVE_MS = 2 * 60_000;
type Criado = { id: string } | { erro: string };
const porChave = new Map<string, { em: number; criado: Promise<Criado> }>();
function limparChaves() {
  const agora = Date.now();
  for (const [k, v] of porChave) if (agora - v.em > JANELA_DA_CHAVE_MS) porChave.delete(k);
}

/** O card ainda está no quadro? (Arquivado ou apagado: a chave antiga não vale, cria outro.) */
async function noQuadro(id: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from("content_cards").select("id, archived_at").eq("id", id).maybeSingle();
  if (error) throw new Error(`não consegui conferir se o card já existia (${error.message})`);
  return !!data && !data.archived_at;
}

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * Sem chave (tela antiga, outra integração): só é o MESMO card se data, hora e formato também batem.
 * Antes bastavam cliente + título em 2 min: "Promoção" de segunda e "Promoção" de quarta viravam um
 * card só, com a tela dizendo "Criado!" nos dois.
 */
async function igualRecente(body: Record<string, unknown>, titulo: string): Promise<string | null> {
  const desde = new Date(Date.now() - JANELA_SEM_CHAVE_MS).toISOString();
  const { data, error } = await supabaseAdmin.from("content_cards").select("id, due_date, due_time, format")
    .eq("client_id", body.clientId as string).eq("title", titulo).is("archived_at", null).gte("created_at", desde)
    .order("created_at", { ascending: false }).limit(20);
  if (error) throw new Error(`não consegui conferir se o card já existia (${error.message})`);
  const igual = (data ?? []).find((c) => texto(c.due_date)?.slice(0, 10) === texto(body.dueDate)?.slice(0, 10)
    && texto(c.due_time)?.slice(0, 5) === texto(body.dueTime)?.slice(0, 5) && texto(c.format) === texto(body.format));
  return (igual?.id as string) ?? null;
}

/**
 * POST /api/content-cards/create
 *
 * Cria um content_card via service_role (bypassa RLS).
 * Aceita LocalSession — não exige Supabase auth real.
 */
export async function POST(req: NextRequest) {
  const user = await getServerUser(req);
  if (!user) return NextResponse.json({ error: "Sessão inválida" }, { status: 401 });

  const body = await req.json().catch(() => null);
  if (!body || !body.clientId || !body.title) {
    return NextResponse.json({ error: "clientId e title são obrigatórios" }, { status: 400 });
  }

  let soltarChave: (c: Criado) => void = () => {};
  try {
    const titulo = String(body.title).trim();
    const pedeArte = typeof body.status === "string" && statusNaEtapa(body.status, "com_designer");
    const statusInicial = pedeArte || typeof body.status !== "string" ? statusDaEtapa("pauta") : body.status;
    const chave = typeof body.idempotencyKey === "string" && body.idempotencyKey ? `${user.id}|${body.idempotencyKey}` : null;
    if (chave) {
      limparChaves();
      const visto = porChave.get(chave);
      if (visto) {
        const antes = await visto.criado;
        if ("id" in antes && await noQuadro(antes.id)) return NextResponse.json({ id: antes.id, dedupe: true, motivo: "mesmo_envio" });
        if (porChave.get(chave) === visto) porChave.delete(chave); // falhou ou foi arquivado: cria de novo
      }
      // Outro pedido pode ter reservado enquanto este esperava.
      const outro = porChave.get(chave);
      if (outro) {
        const c = await outro.criado;
        if ("id" in c) return NextResponse.json({ id: c.id, dedupe: true, motivo: "mesmo_envio" });
      }
      porChave.set(chave, {
        em: Date.now(),
        criado: new Promise<Criado>((ok) => { soltarChave = (c) => { if ("erro" in c) porChave.delete(chave); ok(c); }; }),
      });
    } else {
      const existente = await igualRecente(body, titulo);
      if (existente) return NextResponse.json({ id: existente, dedupe: true, motivo: "igual" });
    }
    const { data, error } = await supabaseAdmin.from("content_cards").insert({
      title: titulo,
      client_id: body.clientId,
      client_name: body.clientName ?? "",
      social_media: body.socialMedia ?? null,
      // "Com o designer" não nasce solto: o card nasce na Pauta e o pedido de arte abre junto (abaixo).
      status: statusInicial,
      priority: body.priority ?? "medium",
      format: body.format ?? null,
      platform: body.platform ?? null,
      due_date: body.dueDate ?? null,
      due_time: body.dueTime ?? null,
      briefing: body.briefing ?? null,
      caption: body.caption ?? null,
      requested_by_traffic: body.requestedByTraffic ?? null,
      status_changed_at: new Date().toISOString(),
      column_entered_at: { [statusInicial]: new Date().toISOString() },
    }).select("id").single();

    if (error || !data) {
      console.error("[content-cards/create]", error);
      soltarChave({ erro: error?.message ?? "sem id" });
      return NextResponse.json({ error: error?.message ?? "o banco não devolveu o card criado" }, { status: 500 });
    }
    soltarChave({ id: data.id as string });

    // Pediu o card já "Com o designer": a transição de design abre o pedido (lib/conteudo/producao-server.ts).
    if (pedeArte) {
      const quem = typeof body.createdBy === "string" && body.createdBy ? body.createdBy : (user.email ?? "equipe");
      const r = await executarTransicao(data.id as string, { tipo: "pedir_arte" }, { quem });
      if (!r.ok) console.error("[content-cards/create] card criado, pedido de arte não abriu:", r.erro);
    }

    // ALERTA direcionado ao social responsável pelo card (bell + toast + notificação do SO).
    // Quem criou o próprio card não é avisado dele — o nome vem do corpo ou da sessão.
    let criador = typeof body.createdBy === "string" ? body.createdBy : "";
    if (body.socialMedia && !criador && user.email) {
      const { data: tm } = await supabaseAdmin.from("team_members").select("name").eq("email", user.email.toLowerCase()).maybeSingle();
      criador = (tm?.name as string) ?? "";
    }
    if (body.socialMedia && body.socialMedia !== criador) {
      const quando = body.dueDate ? ` (${String(body.dueDate).slice(8, 10)}/${String(body.dueDate).slice(5, 7)})` : "";
      await supabaseAdmin.from("notifications").insert({
        type: "content",
        title: "🖼️ Novo card de conteúdo pra você",
        body: `${body.title}${body.clientName ? ` — ${body.clientName}` : ""}${quando}`,
        client_id: body.clientId,
        // COM O CARD: o social clica no aviso e cai NO card que acabaram de abrir pra ele. Sem
        // isso caía no cadastro do cliente e ele tinha que garimpar no quadro. Aqui o id existe
        // (acabou de ser criado) — não dependia de resolver nada.
        card_id: data.id,
        target_user: body.socialMedia,
      }).then(() => {}, () => {});
    }

    return NextResponse.json({ id: data.id });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro desconhecido";
    console.error("[content-cards/create] unhandled:", err);
    soltarChave({ erro: msg }); // sem isto a nova tentativa esperaria para sempre (depois do sim, não faz nada)
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
