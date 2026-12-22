export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import * as Sentry from "@sentry/nextjs";
import { NextRequest, NextResponse } from "next/server";
import { getServerUser } from "@/lib/supabase/auth-server";
import { conteudoDaNovaVersao } from "../../_versao";
import { supabaseAdmin } from "@/lib/supabase/server";
import {
  canRestore,
  resolveMemberId,
  fetchBriefingVersion,
  fetchCurrentBriefing,
} from "../../_lib";

// ── POST /api/clients/[id]/briefing/restore/[versionId] ───────
// Roles: admin apenas (canRestore)
// Cria nova versão copiando todos os campos de uma versão antiga.
// A versão restaurada recebe o próximo número de versão disponível.

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; versionId: string }> },
) {
  const { id: clientId, versionId } = await params;

  const user = await getServerUser(req);
  if (!user) return NextResponse.json({ error: "Sessão inválida" }, { status: 401 });
  if (!canRestore(user)) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  Sentry.setContext("briefing_restore", { client_id: clientId, version_id: versionId, user_email: user.email });

  try {
    // ── 1. Busca versão alvo ──────────────────────────────────────
    const target = await fetchBriefingVersion(versionId, clientId);
    if (!target) {
      return NextResponse.json({ error: "Versão não encontrada" }, { status: 404 });
    }

    const memberId = await resolveMemberId(user.email);

    // A versão crua (sem os joins de fetchBriefingVersion, que não são colunas) — lida ANTES de
    // desmarcar a atual: se falhar aqui, nada mudou.
    const { data: crua, error: eCrua } = await supabaseAdmin
      .from("client_briefings").select("*").eq("id", versionId).eq("client_id", clientId).maybeSingle();
    if (eCrua || !crua) {
      return NextResponse.json({ error: `Não consegui ler a versão para restaurar${eCrua ? ` (${eCrua.message})` : ""}.` }, { status: 500 });
    }


    // ── 2. Calcula próxima versão ─────────────────────────────────
    const { data: maxRow } = await supabaseAdmin
      .from("client_briefings")
      .select("version")
      .eq("client_id", clientId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();

    const nextVersion = (maxRow?.version ?? 0) + 1;

    // ── 3. Desativa versão atual ──────────────────────────────────
    await supabaseAdmin
      .from("client_briefings")
      .update({ is_current: false })
      .eq("client_id", clientId)
      .eq("is_current", true);

    // ── 4. Insere cópia como nova versão atual ────────────────────
    // 22/12/2026: copiava uma lista fixa de colunas (a do 043) e perdia contato, os campos do
    // estrategista e a ficha de legenda. Agora copia TODAS as colunas de conteúdo da versão alvo.
    const { error: insertError } = await supabaseAdmin
      .from("client_briefings")
      .insert({
        ...conteudoDaNovaVersao(null, crua as Record<string, unknown>),
        client_id:  clientId,
        version:    nextVersion,
        is_current: true,
        created_by: memberId,
      });

    if (insertError) {
      Sentry.captureException(insertError, {
        extra: { client_id: clientId, version_id: versionId, user_email: user.email },
      });
      return NextResponse.json({ error: insertError.message }, { status: 500 });
    }

    // ── 5. Retorna objeto canônico da view ────────────────────────
    const { briefing, total_versions } = await fetchCurrentBriefing(clientId);
    return NextResponse.json({
      briefing,
      total_versions,
      restored_from_version: target.version,
    }, { status: 201 });

  } catch (err) {
    Sentry.captureException(err, {
      extra: { client_id: clientId, version_id: versionId, user_email: user.email },
    });
    return NextResponse.json({ error: "Erro interno ao restaurar versão" }, { status: 500 });
  }
}
