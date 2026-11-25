export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { deveAssumir } from "@/app/api/design-requests/permissao";
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { comExecucao, anotar, idCorrelacao } from "@/lib/obs/correlacao";
import { fraseDaQueda } from "@/lib/conteudo/producao";
import { contextoDoPedido, executarTransicao, nomeDoMembro } from "@/lib/conteudo/producao-server";
import { verificarArteDoCard } from "@/lib/cs/verificar-arte";
import { snakeToContentCard } from "@/lib/supabase/queries";
import type { ContentCard } from "@/lib/types";

// POST /api/ops/entregar-arte — a OPERAÇÃO de entregar arte (Fase 1 do domínio criativo).
// { cardId, designRequestId?, attachmentIds[], urlsExternas?[], operationId }
// Tudo que precisa concordar (anexos → entrega, versão da entrega, card, demanda, audit) acontece
// numa transação no banco (entregar_arte). Idempotente por operationId. Devolve o estado final.
// Só depois do commit: a transição "entregue" (lib/conteudo/producao-server.ts) leva o card pra
// Revisão interna (Leva 5b — a entrega é o que tira o card do designer), depois o aviso ao social; a
// revisão por IA é disparada pelo cliente (best-effort, como antes).
const TITULO_ENTREGUE = "Arte entregue pelo Designer", TITULO_TROCADA = "Arte trocada: confira de novo";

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
    // O card ANTES da entrega: com a migração 20261125141000 a própria função derruba o que valia para a arte anterior
    // (D6), e só esta leitura sabe o que caiu. Sem ela não entrega: o aviso ao social sairia errado.
    const { data: antes, error: eAntes } = await supabaseAdmin.from("content_cards")
      .select("status, social_confirmed_at, client_approved_at").eq("id", b.cardId!).maybeSingle();
    if (eAntes) return NextResponse.json({ error: `Não consegui ler o card (${eAntes.message}). Nada foi entregue — tente de novo.` }, { status: 500 });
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
    let avisado = false;
    let anterior: Record<string, unknown> | null = antes;
    if (estado.repetida) {
      // Clique repetido responde o que aconteceu ANTES. Se no meio a entrega foi cancelada, trocada ou recusada, seguir
      // marcaria o card como entregue de novo, com uma arte que não vale mais.
      const [versao, agora, log] = await Promise.all([
        supabaseAdmin.from("creative_deliveries").select("id, status, delivered_at").eq("operation_id", b.operationId!).maybeSingle(),
        supabaseAdmin.from("content_cards").select("designer_delivered_at, alteracao_pendente_em").eq("id", b.cardId!).maybeSingle(),
        supabaseAdmin.from("ops_log").select("before").eq("action", "entregar_arte").eq("operation_id", b.operationId!).maybeSingle(),
      ]);
      const naoLi = versao.error ?? agora.error ?? log.error;
      if (naoLi) return NextResponse.json({ error: `Não consegui conferir se esta entrega ainda vale (${naoLi.message}). Tente de novo.` }, { status: 500 });
      if (versao.data?.status !== "entregue" || !agora.data?.designer_delivered_at || agora.data.alteracao_pendente_em) {
        return NextResponse.json({ error: "Esta entrega já tinha sido feita e depois deixou de valer (foi cancelada, trocada ou teve alteração pedida). Atualize o card e entregue de novo.", refazer: true }, { status: 409 });
      }
      anterior = ((log.data?.before as { card?: Record<string, unknown> } | null)?.card) ?? null;
      // A primeira pode ter parado depois da gravação e antes do aviso: só não repete o aviso que saiu.
      const { data: ja } = await supabaseAdmin.from("notifications").select("id").eq("card_id", b.cardId!).in("title", [TITULO_ENTREGUE, TITULO_TROCADA])
        .gte("created_at", versao.data.delivered_at as string).limit(1);
      avisado = !!ja?.length;
    }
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
    // Na repetida, o "antes" é o que a primeira chamada registrou (a função já pode ter derrubado), sobre o que esta leu.
    if (estado.repetida) anterior = { ...etapa.antes, ...anterior };
    const queda = anterior ? fraseDaQueda(anterior, etapa.card) : null;
    if (queda) estado.aviso = queda;
    const { data: card, error: eCard } = await supabaseAdmin.from("content_cards").select("*").eq("id", b.cardId).maybeSingle();
    if (eCard) anotar(`entregue: não reli o card (${eCard.message})`);
    if (card) estado.cardCompleto = snakeToContentCard(card);
    if (card && !avisado) {
      // Aviso ao social (sino) + revisão por IA — fora da transação, nunca bloqueiam a entrega.
      await supabaseAdmin.from("notifications").insert({
        type: "content", title: queda ? TITULO_TROCADA : TITULO_ENTREGUE,
        body: `"${card.title}" (${card.client_name}) — v${estado.delivery.version}, ${estado.delivery.urls.length} arte(s). ${queda ?? "Pronta para conferir."}`,
        client_id: card.client_id, target_user: card.social_media ?? null, card_id: b.cardId,
      }).then(({ error: e }) => { if (e) console.error("[entregar-arte] notificação:", e.message); });
      // Confere a arte contra as regras do cliente (custa IA só se há regra). Ficava no update do card, que deixou de
      // gravar a entrega na Onda 4 — sem isto ninguém mais era avisado. Nunca bloqueia nem espera.
      void verificarArteDoCard(b.cardId!).then((v) => { if (v.status === "alertado") console.warn(`[entregar-arte] arte pode violar regra (${b.cardId}): ${v.resumo}`); })
        .catch((e) => console.error("[entregar-arte] verificação da arte:", e));
      if (queda) {
        await supabaseAdmin.from("card_comments").insert({ card_id: b.cardId, author: quem, role: "system", text: `🔁 ${queda}` })
          .then(({ error: e }) => { if (e) console.error("[entregar-arte] comentário:", e.message); });
      }
    }
    anotar(`entregar_arte ${b.cardId} v${estado.delivery.version} (${estado.delivery.urls.length} artes)${estado.repetida ? " [repetida]" : ""}`);
    return NextResponse.json(estado);
  });
}
