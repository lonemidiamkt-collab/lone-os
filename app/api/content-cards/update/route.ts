export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getServerUser } from "@/lib/supabase/auth-server";
import { papelDoUsuario, GESTAO } from "@/lib/api/require-role";
import { PAPEIS_DO_CARD } from "@/lib/api/papel-do-card";
import { montarUpdate } from "../campos";
import { snakeToContentCard, snakeToDesignRequest } from "@/lib/supabase/queries";
import { ehStatusDoCard, type StatusDoCard } from "@/lib/conteudo/etapas";
import { papelPode, podeConferir } from "@/lib/conteudo/producao";
import { aprovarArte, COLUNAS_DA_TROCA, conferirArte, contextoDoPedido, executarTransicao, lerCardEPedido, moverCard, nomeDoMembro } from "@/lib/conteudo/producao-server";
import { podeAtualizarDemanda } from "@/app/api/design-requests/permissao";
import { conferirBase, gravarEdicao, type ResultadoGravacao } from "@/lib/conteudo/edicao-card-server";

const recusar = (r: Extract<ResultadoGravacao, { ok: false }>) =>
  NextResponse.json({ error: r.erro, ...(r.conflitos ? { conflitos: r.conflitos } : {}) }, { status: r.status });
const negar = (status: number, error: string, mais: Record<string, unknown> = {}) => NextResponse.json({ error, ...mais }, { status });

// POST /api/content-cards/update { id, ...campos, base?, statusVisto?, entregaVista?, semArteMotivo?, contentApproval? }
//
// Onda 4 (4.4/4.6/4.12): a tela diz o que quer e o que VIA (statusVisto, entregaVista); quem decide a etapa, a hora e o
// nome de cada carimbo é o servidor. Devolve o card como ficou.
export async function POST(req: NextRequest) {
  const user = await getServerUser(req);
  if (!user) return negar(401, "Sessão inválida");
  const papel = await papelDoUsuario(user);
  if (!papel || !PAPEIS_DO_CARD.includes(papel)) return negar(403, "Seu perfil não mexe nos cards de conteúdo.");

  const body = await req.json().catch(() => null);
  if (!body?.id) return negar(400, "id obrigatório");
  const { id, base, contentApproval: avaliacaoPedida, statusVisto, entregaVista, semArteMotivo, ...updates } = body as Record<string, unknown> & { id: string };
  const contentApproval = avaliacaoPedida as { status: string; reason?: string } | undefined;
  const visto = { ...(typeof statusVisto === "string" ? { status: statusVisto } : {}), ...(entregaVista !== undefined ? { entrega: entregaVista as string | null } : {}) };

  if (contentApproval && !podeConferir(papel)) return negar(403, "Quem aprova ou recusa a arte é o social.");
  if (contentApproval && contentApproval.status !== "approved" && contentApproval.status !== "rejected") return negar(400, "Avaliação desconhecida.");
  if (contentApproval?.status === "rejected" && !contentApproval.reason?.trim()) return negar(400, "Diga o que precisa mudar na arte.");

  const gestao = GESTAO.includes(papel);
  const montado = montarUpdate(updates, { gestao, podeArquivar: gestao || papel === "social", confere: podeConferir(papel) });
  if (!montado.ok) return negar(montado.status, montado.erro);
  const row = montado.row;
  if (!Object.keys(row).length && !contentApproval) return NextResponse.json({ success: true });

  try {
    // Outra pessoa mexeu no mesmo campo? Recusa ANTES da troca de etapa — senão metade do pedido valeria.
    const conferida = await conferirBase(id, row, base);
    if (!conferida.ok) return recusar(conferida);

    const aprovando = contentApproval?.status === "approved";
    const recusando = contentApproval?.status === "rejected";
    let etapa: StatusDoCard | null = null;
    if (!contentApproval && typeof row.status === "string") {
      if (!ehStatusDoCard(row.status)) return negar(400, "Etapa desconhecida.");
      etapa = row.status;
    }
    const conferindo = !!row.social_confirmed_at;
    let movido: Record<string, unknown> | null = null;
    let pedido: Record<string, unknown> | null = null;
    let pedidoRemovido: string | null = null;
    const motivoSemArte = typeof semArteMotivo === "string" ? semArteMotivo : null;

    let nome = "";
    if (aprovando || recusando || etapa || conferindo) {
      try { nome = (await nomeDoMembro(user.email)) ?? ""; }
      catch (e) { return negar(500, `${e instanceof Error ? e.message : "Não consegui conferir quem é você."} Nada mudou.`); }
    }
    const quem = nome || user.email || "equipe";

    if (aprovando) {
      const r = await aprovarArte(id, { quem, visto, semArteMotivo: motivoSemArte });
      if (!r.ok) return negar(r.status, r.erro, r.precisa ? { precisa: r.precisa } : {});
      movido = r.card;
    } else if (recusando) {
      if (!papelPode(papel, "pedir_alteracao")) return negar(403, "Quem recusa a arte é o social.");
      const r = await executarTransicao(id, { tipo: "pedir_alteracao", motivo: contentApproval!.reason! }, { quem, origem: "social" });
      if (!r.ok) return negar(r.status, r.erro);
      movido = r.card; pedido = r.pedido;
    } else if (etapa) {
      // Devolver (bloquear) é do designer dono da arte (4.12) — a mesma regra de /api/conteudo/design.
      if (etapa === "blocked" && papel === "designer") {
        const lido = await lerCardEPedido(id);
        if (lido.erro) return negar(500, `Não consegui conferir de quem é a arte (${lido.erro}). Nada mudou.`);
        const ctx = lido.pedido ? await contextoDoPedido(lido.pedido.id as string) : null;
        const d = ctx ? podeAtualizarDemanda(papel, nome, ctx, {}) : { ok: true as const };
        if (!d.ok) return negar(d.status, d.erro);
      }
      const r = await moverCard(id, etapa, {
        quem, papel, visto, dueDate: (row.due_date as string) ?? null,
        semArteMotivo: motivoSemArte, motivoBloqueio: (row.blocked_reason as string) || null,
      });
      if (!r.ok) return negar(r.status, r.erro, r.precisa ? { precisa: r.precisa } : {});
      movido = r.card; pedido = r.pedido; pedidoRemovido = r.pedidoRemovido;
    } else if (conferindo) {
      const r = await conferirArte(id, quem, visto.entrega);
      if (!r.ok) return negar(r.status, r.erro);
      movido = r.card;
    }
    if (movido) for (const c of COLUNAS_DA_TROCA) delete row[c];

    if (Object.keys(row).length > 0) {
      const g = await gravarEdicao(id, row, base);
      if (!g.ok) {
        if (!movido) return recusar(g);
        // A etapa já andou: a tela precisa saber disso junto com o que não gravou.
        return negar(g.status, `O card mudou de etapa, mas o resto não gravou: ${g.erro}`, { movido: true, ...(g.conflitos ? { conflitos: g.conflitos } : {}) });
      }
    }

    if (!movido) return NextResponse.json({ success: true });
    // Já está gravado: releitura que falha não vira erro. Sem o card, a tela recarrega o quadro.
    const { data: final, error: eFinal } = await supabaseAdmin.from("content_cards").select("*").eq("id", id).maybeSingle();
    if (eFinal) console.error("[content-cards/update] releitura do card:", eFinal.message);
    const { data: dr, error: eDr } = pedido?.id ? await supabaseAdmin.from("design_requests").select("*").eq("id", pedido.id as string).maybeSingle() : { data: null, error: null };
    if (eDr) console.error("[content-cards/update] releitura do pedido:", eDr.message);
    return NextResponse.json({ success: true, card: final ? snakeToContentCard(final) : null, pedido: dr ? snakeToDesignRequest(dr) : null, pedidoRemovido });
  } catch (err) {
    return negar(500, err instanceof Error ? err.message : String(err));
  }
}
