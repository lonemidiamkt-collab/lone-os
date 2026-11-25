export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/ops/cancelar-entrega { cardId, entregaId, operationId } — desfaz a entrega enquanto o social não conferiu
// (Onda 4, 4.11). A regra é lib/conteudo/cancelar-entrega.ts; a transação é cancelar_entrega (20261125140000).
// Idempotente por operationId.

import { NextRequest, NextResponse } from "next/server";
import { requireRole, GESTAO } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { comExecucao, anotar } from "@/lib/obs/correlacao";
import { snakeToContentCard, snakeToDesignRequest } from "@/lib/supabase/queries";
import { statusDaEtapa } from "@/lib/conteudo/etapas";
import { porQueNaoCancela } from "@/lib/conteudo/cancelar-entrega";
import { nomeDoMembro } from "@/lib/conteudo/producao-server";

export async function POST(req: NextRequest) {
  const gate = await requireRole(req, [...GESTAO, "designer"]);
  if (gate instanceof NextResponse) return gate;
  const b = await req.json().catch(() => null) as { cardId?: string; entregaId?: string; operationId?: string } | null;
  if (!b?.cardId || !b.entregaId || !b.operationId) return NextResponse.json({ error: "cardId, entregaId e operationId são obrigatórios." }, { status: 400 });
  return comExecucao({ origem: "ops:cancelar-entrega", ator: gate.user.email, papel: gate.papel }, async () => {
    let quem: string;
    try { quem = (await nomeDoMembro(gate.user.email)) || gate.user.email || ""; }
    catch (e) { return NextResponse.json({ error: `${e instanceof Error ? e.message : "Não consegui conferir quem é você."} Nada mudou.` }, { status: 500 }); }
    const { data: feito, error: eFeito } = await supabaseAdmin.from("ops_log").select("id").eq("action", "cancelar_entrega").eq("operation_id", b.operationId!).maybeSingle();
    const { data: lido, error } = await supabaseAdmin.from("content_cards").select("*").eq("id", b.cardId!).maybeSingle();
    if (error || eFeito) return NextResponse.json({ error: `Não consegui ler o card (${(error ?? eFeito)!.message}). Nada mudou.` }, { status: 500 });
    if (!lido) return NextResponse.json({ error: "Card não encontrado — ele pode ter sido apagado." }, { status: 404 });
    if (!feito) {
      const motivo = porQueNaoCancela({ ...snakeToContentCard(lido), entregaAtualId: b.entregaId }, gate.papel, quem);
      if (motivo) return NextResponse.json({ error: motivo }, { status: 409 });
    }
    const { data, error: eRpc } = await supabaseAdmin.rpc("cancelar_entrega", {
      p_card_id: b.cardId, p_delivery_id: b.entregaId, p_status_lido: lido.status, p_status_volta: statusDaEtapa("com_designer"),
      p_quem: quem, p_operation_id: b.operationId,
    });
    if (eRpc) {
      anotar(`cancelar_entrega recusada: ${eRpc.message}`);
      // A migração ainda não foi aplicada: diz isso, em vez de um erro de banco.
      if (eRpc.code === "PGRST202" || /could not find the function/i.test(eRpc.message)) {
        return NextResponse.json({ error: "Cancelar entrega ainda não está ligado no banco (falta aplicar a migração 20261125140000). Use \"Trocar arte\"." }, { status: 503 });
      }
      const status = /não encontrado/i.test(eRpc.message) ? 404 : /^P0/.test(eRpc.code ?? "") ? 409 : 500;
      return NextResponse.json({ error: status === 500 ? `Não consegui cancelar a entrega (${eRpc.message}).` : eRpc.message }, { status });
    }
    const r = data as { repetida?: boolean; versao: number; valia_anterior: boolean; versao_anterior: number | null; entrega_atual: string | null; demanda: string | null; faltam?: number };
    const frase = r.valia_anterior ? `Entrega da versão ${r.versao} cancelada: volta a valer a versão ${r.versao_anterior}.` : `Entrega da versão ${r.versao} cancelada: o card voltou para o designer.${r.faltam ? ` A versão ${r.versao_anterior} não volta a valer: ${r.faltam === 1 ? "1 arte dela não está mais guardada" : `${r.faltam} artes dela não estão mais guardadas`}.` : ""}`;
    if (!r.repetida) {
      const { error: eAviso } = await supabaseAdmin.from("notifications").insert({
        type: "content", title: "Entrega de arte cancelada", body: `"${lido.title}" (${lido.client_name}) — ${frase}`,
        client_id: lido.client_id, target_user: lido.social_media ?? null, card_id: b.cardId,
      });
      if (eAviso) anotar(`cancelar_entrega: aviso não gravado (${eAviso.message})`);
      const { error: eComentario } = await supabaseAdmin.from("card_comments").insert({ card_id: b.cardId, author: quem, role: "system", text: `↩️ ${frase}` });
      if (eComentario) anotar(`cancelar_entrega: comentário não gravado (${eComentario.message})`);
    }
    const [rCard, rPedido, rAnexos] = await Promise.all([
      supabaseAdmin.from("content_cards").select("*").eq("id", b.cardId!).maybeSingle(),
      r.demanda ? supabaseAdmin.from("design_requests").select("*").eq("id", r.demanda).maybeSingle() : Promise.resolve({ data: null, error: null }),
      supabaseAdmin.from("card_attachments").select("id, card_id, url, path, position, created_at, tipo, delivery_id").eq("card_id", b.cardId!).order("position", { ascending: true }),
    ]);
    // Já está cancelada: o que não deu para reler a tela busca de novo (null), sem dizer que falhou.
    for (const x of [rCard, rPedido, rAnexos]) if (x.error) anotar(`cancelar_entrega: releitura (${x.error.message})`);
    const card = rCard.data, pedido = rPedido.data, anexos = rAnexos.data;
    anotar(`cancelar_entrega ${b.cardId} v${r.versao}${r.repetida ? " [repetida]" : ""}`);
    return NextResponse.json({
      frase, entregaAtualId: r.entrega_atual, anexos: anexos ?? null,
      card: card ? snakeToContentCard(card) : null, pedido: pedido ? snakeToDesignRequest(pedido) : null,
    });
  });
}
