export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Trocar o social responsável dos cards (gestão) — Onda 3, 3.2.
//   GET  ?clientId&de=Nome              → { total } cards abertos desse cliente com essa pessoa
//   POST { clientId, de, para }         → move os abertos; { cardId, para } → um card
// Só grava o card que ainda está com quem foi lido: outra troca no meio não é desfeita.

import { NextRequest, NextResponse } from "next/server";
import { requireRole, GESTAO } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { cardAberto } from "@/lib/conteudo/dono-social";
import { chaveDaPessoa, mesmaPessoa, membroDaEquipe } from "@/lib/equipe/pessoa";

type Linha = { id: string; title: string | null; social_media: string | null; status: string | null; archived_at: string | null; client_id: string | null; client_name: string | null };
const COLUNAS = "id, title, social_media, status, archived_at, client_id, client_name";

async function abertos(clientId: string, de: string): Promise<Linha[]> {
  const { data, error } = await supabaseAdmin.from("content_cards").select(COLUNAS).eq("client_id", clientId).is("archived_at", null).not("social_media", "is", null);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Linha[]).filter((c) => mesmaPessoa(c.social_media, de) && cardAberto({ status: c.status, archivedAt: c.archived_at }));
}

export async function GET(req: NextRequest) {
  const gate = await requireRole(req, GESTAO);
  if (gate instanceof NextResponse) return gate;
  const p = req.nextUrl.searchParams;
  const clientId = p.get("clientId"), de = p.get("de");
  if (!clientId || !de) return NextResponse.json({ error: "Informe o cliente e de quem são os cards." }, { status: 400 });
  try {
    return NextResponse.json({ total: (await abertos(clientId, de)).length });
  } catch (e) {
    return NextResponse.json({ error: `Não consegui contar os cards (${e instanceof Error ? e.message : "erro"}).` }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireRole(req, GESTAO);
  if (gate instanceof NextResponse) return gate;
  const b = await req.json().catch(() => null) as { clientId?: string; de?: string; cardId?: string; para?: string } | null;
  const para = (b?.para ?? "").trim();
  if (!para || (!b?.cardId && !(b?.clientId && b?.de))) return NextResponse.json({ error: "Informe os cards e para quem vão." }, { status: 400 });
  try {
    const { data: equipe, error: erroEquipe } = await supabaseAdmin.from("team_members").select("name, is_active, deleted_at").eq("role", "social");
    if (erroEquipe) throw new Error(erroEquipe.message);
    const pessoa = membroDaEquipe(para, (equipe ?? []).filter((m) => m.is_active !== false && !m.deleted_at) as { name: string }[]);
    if (!pessoa) return NextResponse.json({ error: `${para} não é social ativo na equipe. Nada mudou.` }, { status: 409 });

    let lista: Linha[];
    if (b!.cardId) {
      const { data, error } = await supabaseAdmin.from("content_cards").select(COLUNAS).eq("id", b!.cardId).maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return NextResponse.json({ error: "Card não encontrado." }, { status: 404 });
      const c = data as Linha;
      // Trocou no meio: a gestão decide de novo, vendo com quem está.
      if (b!.de !== undefined && chaveDaPessoa(c.social_media) !== chaveDaPessoa(b!.de) && !mesmaPessoa(c.social_media, pessoa.name)) {
        return NextResponse.json({ error: `Este card está com ${c.social_media || "ninguém"} agora — outra pessoa trocou no meio. Atualize e confira.` }, { status: 409 });
      }
      lista = [c];
    } else lista = await abertos(b!.clientId!, b!.de!);
    lista = lista.filter((c) => !mesmaPessoa(c.social_media, pessoa.name));

    // Por nome gravado: "José" e "Jose " podem conviver, e a trava é no valor lido.
    const grupos = new Map<string | null, string[]>();
    for (const c of lista) grupos.set(c.social_media, [...(grupos.get(c.social_media) ?? []), c.id]);
    const movidos: string[] = [];
    let falha: string | null = null;
    for (const [antes, ids] of grupos) {
      for (let i = 0; i < ids.length; i += 60) {
        const q = supabaseAdmin.from("content_cards").update({ social_media: pessoa.name, updated_at: new Date().toISOString() }).in("id", ids.slice(i, i + 60));
        const { data, error } = await (antes === null ? q.is("social_media", null) : q.eq("social_media", antes)).select("id");
        if (error) { falha = error.message; break; }
        movidos.push(...(data ?? []).map((x) => x.id as string));
      }
    }
    if (movidos.length) {
      const um = movidos.length === 1 ? lista.find((c) => c.id === movidos[0]) : null;
      const { error } = await supabaseAdmin.from("notifications").insert({
        type: "content", title: um ? "Card passou para você" : `${movidos.length} cards passaram para você`,
        body: um ? `"${um.title ?? "Sem título"}" — ${um.client_name ?? ""}` : (lista[0]?.client_name ?? ""),
        client_id: lista[0]?.client_id ?? null, card_id: um?.id ?? null, target_user: pessoa.name,
      });
      if (error) console.error("[mover-responsavel] aviso:", error.message);
    }
    const ficaram = lista.length - movidos.length;
    if (falha && !movidos.length) return NextResponse.json({ error: `Não consegui mover os cards (${falha}). Nada mudou.` }, { status: 500 });
    return NextResponse.json({ movidos: movidos.length, ids: movidos, para: pessoa.name, ficaram, ...(falha ? { aviso: `${ficaram} card(s) não foram movidos (${falha}).` } : ficaram ? { aviso: `${ficaram} card(s) mudaram de responsável no meio e ficaram como estão.` } : {}) });
  } catch (e) {
    return NextResponse.json({ error: `Não consegui mover os cards (${e instanceof Error ? e.message : "erro"}).` }, { status: 500 });
  }
}
