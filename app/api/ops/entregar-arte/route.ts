export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { deveAssumir } from "@/app/api/design-requests/permissao";
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { comExecucao, anotar, idCorrelacao } from "@/lib/obs/correlacao";
import { fraseDaQueda } from "@/lib/conteudo/producao";
import { contextoDoPedido, executarTransicao, nomeDoMembro } from "@/lib/conteudo/producao-server";
import { snakeToContentCard } from "@/lib/supabase/queries";
import type { ContentCard } from "@/lib/types";

// POST /api/ops/entregar-arte — a OPERAÇÃO de entregar arte (Fase 1 do domínio criativo).
// { cardId, designRequestId?, attachmentIds[], urlsExternas?[], operationId }
// Tudo que precisa concordar (anexos → entrega, versão da entrega, card, demanda, audit) acontece
// numa transação no banco (entregar_arte). Idempotente por operationId. Devolve o estado final.
// Só depois do commit: a transição "entregue" (lib/conteudo/producao-server.ts) leva o card pra
// Revisão interna (Leva 5b — a entrega é o que tira o card do designer), depois o aviso ao social; a
// revisão por IA é disparada pelo cliente (best-effort, como antes).
export async function POST(req: NextRequest) {
  const gate = await requireRole(req, ["designer", "admin", "manager"]);
  if (gate instanceof NextResponse) return gate;
  const b = await req.json().catch(() => null) as { cardId?: string; designRequestId?: string | null; attachmentIds?: string[]; urlsExternas?: string[]; operationId?: string } | null;
  if (!b?.cardId || !b.operationId || (!b.attachmentIds?.length && !b.urlsExternas?.length)) {
    return NextResponse.json({ error: "cardId, operationId e pelo menos uma arte (anexo ou link) são obrigatórios" }, { status: 400 });
  }
  return comExecucao({ origem: "ops:entregar-arte", ator: gate.user.email, papel: gate.papel }, async () => {
    let nome: string;
    try { nome = (await nomeDoMembro(gate.user.email)) ?? ""; }
    catch (e) { return NextResponse.json({ error: `${e instanceof Error ? e.message : "Não consegui conferir quem é você."} Nada foi entregue — tente de novo.` }, { status: 500 }); }
    const quem = nome || gate.user.email || "designer";
    const { data, error } = await supabaseAdmin.rpc("entregar_arte", {
      p_card_id: b.cardId, p_design_request_id: b.designRequestId ?? null,
      p_attachment_ids: b.attachmentIds ?? [], p_urls_externas: b.urlsExternas ?? [],
      p_quem: quem, p_operation_id: b.operationId, p_correlation_id: idCorrelacao(),
    });
    if (error) {
      // Mensagens da função são escritas para a pessoa ler (não código de erro).
      const status = /não encontrad/i.test(error.message) ? 404 : /arquivado|não pode ser entregue|não pertence|sem arte|obrigatório/i.test(error.message) ? 409 : 500;
      anotar(`entregar_arte recusada: ${error.message}`);
      return NextResponse.json({ error: error.message }, { status });
    }
    const estado = data as { repetida?: boolean; delivery: { version: number; urls: string[] }; card: { id: string; status?: string }; demanda: { id: string } | null; cardCompleto?: ContentCard; aviso?: string };
    // A entrega já está gravada (arte, versão, pedido concluído). Falta a ETAPA: o card sai de "Com o designer" pra
    // "Revisão interna", e o que valia para a arte anterior cai (D6). Idempotente — repetir não derruba nada a mais.
    const etapa = await executarTransicao(b.cardId!, { tipo: "entregue", quem, arteNova: true }, { quem, operationId: `${b.operationId}:etapa` });
    if (!etapa.ok) {
      // Responder "entregue" deixaria a arte nova com a aprovação da antiga. O mesmo clique refaz só o que faltou.
      anotar(`entregue: a arte foi gravada mas a etapa não andou (${etapa.erro})`);
      return NextResponse.json({ error: `A arte foi gravada, mas o card não andou (${etapa.erro}). Clique em Entregar de novo: não cria outra versão.` }, { status: etapa.status >= 500 ? 500 : 409 });
    }
    // Entregou arte sem dono: fica gravado quem fez (3.3). O pedido já está concluído; só preenche o vazio.
    if (gate.papel === "designer" && etapa.pedido?.id && !String(etapa.pedido.assigned_designer ?? "").trim()) {
      try {
        const ctx = await contextoDoPedido(etapa.pedido.id as string);
        if (ctx && deveAssumir(gate.papel, nome, ctx)) {
          const { error: e } = await supabaseAdmin.from("design_requests").update({ assigned_designer: quem })
            .eq("id", etapa.pedido.id as string).is("assigned_designer", null);
          if (e) throw new Error(e.message);
        }
      } catch (e) { anotar(`entregue: não gravei o responsável (${e instanceof Error ? e.message : "erro"})`); }
    }
    estado.card.status = etapa.card.status as string;
    const queda = etapa.antes ? fraseDaQueda(etapa.antes, etapa.card) : null;
    if (queda) estado.aviso = queda;
    const { data: card } = await supabaseAdmin.from("content_cards").select("*").eq("id", b.cardId).maybeSingle();
    if (card) estado.cardCompleto = snakeToContentCard(card);
    // Repetida sem nada a fazer: o aviso já saiu na primeira vez.
    if (card && (!estado.repetida || !etapa.semEfeito)) {
      // Aviso ao social (sino) + revisão por IA — fora da transação, nunca bloqueiam a entrega.
      await supabaseAdmin.from("notifications").insert({
        type: "content", title: queda ? "Arte trocada: confira de novo" : "Arte entregue pelo Designer",
        body: `"${card.title}" (${card.client_name}) — v${estado.delivery.version}, ${estado.delivery.urls.length} arte(s). ${queda ?? "Pronta para conferir."}`,
        client_id: card.client_id, target_user: card.social_media ?? null, card_id: b.cardId,
      }).then(({ error: e }) => { if (e) console.error("[entregar-arte] notificação:", e.message); });
      if (queda) {
        await supabaseAdmin.from("card_comments").insert({ card_id: b.cardId, author: quem, role: "system", text: `🔁 ${queda}` })
          .then(({ error: e }) => { if (e) console.error("[entregar-arte] comentário:", e.message); });
      }
    }
    anotar(`entregar_arte ${b.cardId} v${estado.delivery.version} (${estado.delivery.urls.length} artes)${estado.repetida ? " [repetida]" : ""}`);
    return NextResponse.json(estado);
  });
}
