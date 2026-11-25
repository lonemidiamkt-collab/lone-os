export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import * as Sentry from "@sentry/nextjs";
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { exigirPapelDoCard } from "@/lib/api/papel-do-card";
import { excluirAnexo, restaurarAnexo } from "@/lib/conteudo/anexos-server";

/**
 * DELETE /api/cards/[id]/attachments/[attachmentId] — tira a arte do card (lixeira).
 * O arquivo fica no Storage e a linha no ops_log: PATCH { restaurar: true } devolve. Comercial não mexe (4.12).
 */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string; attachmentId: string }> }) {
  const gate = await exigirPapelDoCard(req);
  if (gate instanceof NextResponse) return gate;
  const { id: cardId, attachmentId } = await params;
  const r = await excluirAnexo(cardId, attachmentId, gate.user.email ?? "equipe");
  if (!r.ok) {
    if (r.status >= 500) Sentry.captureMessage(`[delete-attachment] ${r.erro}`, { level: "error", extra: { cardId, attachmentId } });
    return NextResponse.json({ error: r.erro }, { status: r.status });
  }
  return NextResponse.json({ ok: true });
}

/**
 * PATCH /api/cards/[id]/attachments/[attachmentId]  { tipo: "referencia" | "entrega" } | { restaurar: true }
 *
 * `tipo` diz o que o anexo É: referência que o social passou pro designer, ou a arte final entregue.
 *
 * Existe porque as duas coisas moravam no mesmo lugar e nada as distinguia — a publicação
 * automática pegaria a referência (mais antiga, portanto a capa) e mandaria pro Instagram do
 * cliente como se fosse a arte. Os 782 anexos anteriores a esta separação estão sem classificação,
 * e é por aqui que eles são acertados, um clique por arte.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; attachmentId: string }> }) {
  const gate = await exigirPapelDoCard(req);
  if (gate instanceof NextResponse) return gate;
  const { id: cardId, attachmentId } = await params;
  const body = await req.json().catch(() => ({}));
  if (body?.restaurar === true) {
    const r = await restaurarAnexo(cardId, attachmentId);
    return r.ok ? NextResponse.json({ ok: true, attachment: r.anexo }) : NextResponse.json({ error: r.erro }, { status: r.status });
  }
  const tipo = body?.tipo;
  if (tipo !== "referencia" && tipo !== "entrega") {
    return NextResponse.json({ error: 'tipo deve ser "referencia" ou "entrega"' }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from("card_attachments")
    .update({ tipo })
    .eq("id", attachmentId)
    .eq("card_id", cardId)   // impede mexer em anexo de outro card por id solto
    .select("id, tipo")
    .maybeSingle();

  if (error) {
    Sentry.captureException(error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: "anexo não encontrado neste card" }, { status: 404 });

  return NextResponse.json({ ok: true, attachment: data });
}
