export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/cards/[id]/historico-arte — a etapa de design do card, contada (Leva 5b).
// Entregas (versões em creative_deliveries) e alterações pedidas (a reprovação do social vira
// cs_rework_events; o ajuste do cliente e toda "pedir alteração" ficam no ops_log da transição).
// O card aberto mostra isto no lugar do modal de "demanda" que o designer tinha à parte.

import { NextRequest, NextResponse } from "next/server";
import { exigirPapelDoCard } from "@/lib/api/papel-do-card";
import { supabaseAdmin } from "@/lib/supabase/server";

export interface EntregaArte { versao: number; por: string; em: string; substituida: boolean; motivoRevisao: string | null }
/** O ajuste no registro da entrega (categoria marcada pela pessoa ou pela IA). Ausente = ainda não registrado. */
export interface AjusteDaAlteracao { id: string; categorias: string[] | null; causa: string | null; classificadoPor: "pessoa" | "ia" | null }
export interface AlteracaoArte { em: string; por: string | null; motivo: string | null; origem: "social" | "transicao"; ajuste?: AjusteDaAlteracao }

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await exigirPapelDoCard(req);
  if (gate instanceof NextResponse) return gate;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Card inválido" }, { status: 400 });

  const [entregas, retrabalho, ops, registro] = await Promise.all([
    supabaseAdmin.from("creative_deliveries").select("version, delivered_by, delivered_at, status, revision_reason")
      .eq("card_id", id).order("version", { ascending: false }).limit(30),
    supabaseAdmin.from("cs_rework_events").select("created_at, reviewed_by, reason")
      .eq("card_id", id).order("created_at", { ascending: false }).limit(30),
    supabaseAdmin.from("ops_log").select("created_at, actor, after")
      .eq("card_id", id).eq("action", "design:pedir_alteracao").order("created_at", { ascending: false }).limit(30),
    // O registro da entrega (23/12/2026). Tabela faltando não derruba o histórico: só vem sem categoria.
    supabaseAdmin.from("entrega_ajustes").select("id, em, categorias, causa, classificado_por").eq("card_id", id).limit(60),
  ]);
  const falha = entregas.error ?? retrabalho.error ?? ops.error;
  if (falha) return NextResponse.json({ error: `Não consegui ler o histórico da arte (${falha.message}).` }, { status: 500 });

  const alteracoes: AlteracaoArte[] = [];
  for (const r of retrabalho.data ?? []) {
    alteracoes.push({ em: r.created_at as string, por: (r.reviewed_by as string) ?? null, motivo: (r.reason as string) ?? null, origem: "social" });
  }
  // A transição registra toda alteração (social, cliente, CS). A do social já veio acima: só entra a
  // que não tem par no retrabalho (mesmo minuto) — ajuste do cliente no portal ou no WhatsApp.
  const minuto = (s: string) => s.slice(0, 16);
  const jaTem = new Set(alteracoes.map((a) => minuto(a.em)));
  for (const o of ops.data ?? []) {
    const em = o.created_at as string;
    if (jaTem.has(minuto(em))) continue;
    // `motivo` = só o deste pedido; o do card soma os pendentes (registros antigos não têm o primeiro).
    const depois = o.after as { motivo?: string | null; card?: { alteracao_motivo?: string | null } } | null;
    alteracoes.push({ em, por: (o.actor as string) ?? null, motivo: depois?.motivo ?? depois?.card?.alteracao_motivo ?? null, origem: "transicao" });
  }
  alteracoes.sort((a, b) => b.em.localeCompare(a.em));
  const minutoUtc = (s: string) => new Date(s).toISOString().slice(0, 16);
  const ajustes = new Map((registro.error ? [] : registro.data ?? []).map((r) => [minutoUtc(r.em as string), r]));
  for (const a of alteracoes) {
    const r = ajustes.get(minutoUtc(a.em));
    if (r) a.ajuste = { id: r.id as string, categorias: (r.categorias as string[]) ?? null, causa: (r.causa as string) ?? null, classificadoPor: (r.classificado_por as "pessoa" | "ia") ?? null };
  }

  return NextResponse.json({
    entregas: (entregas.data ?? []).map((e): EntregaArte => ({
      versao: e.version as number,
      por: (e.delivered_by as string) ?? "",
      em: e.delivered_at as string,
      substituida: e.status === "substituida",
      motivoRevisao: (e.revision_reason as string) ?? null,
    })),
    alteracoes,
  });
}
