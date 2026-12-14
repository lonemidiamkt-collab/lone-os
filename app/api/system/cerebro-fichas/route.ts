export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-guard";
import { carregarFicha } from "@/lib/cerebro/carregar";
import { hashDaFicha } from "@/lib/cerebro/ficha";

// POST /api/system/cerebro-fichas — fotografa a ficha de cada cliente ativo (Cérebro do cliente, 13/12/2026).
//
// Para cada cliente ativo monta a ficha (lib/cerebro/carregar.ts) e grava uma versão nova em client_fichas só
// quando o conteúdo mudou. Devolve quantas mudaram e quais clientes estão com a ficha desatualizada (nada
// revisado por pessoa há mais de 60 dias) — é a lista que o social precisa olhar.
//
// Ensaio: ?dry=1 monta tudo e devolve o resumo, sem gravar. ?cliente=<uuid> faz um só e devolve a ficha.
// Falha num cliente não para os outros, mas deixa a rotina com ok:false para a Central de Automações mostrar.

export async function POST(req: NextRequest) {
  const denied = requireCron(req); if (denied) return denied;
  const dry = req.nextUrl.searchParams.get("dry") !== null;
  const umSo = req.nextUrl.searchParams.get("cliente");
  const { supabaseAdmin } = await import("@/lib/supabase/server");

  let ids: { id: string; name: string }[];
  if (umSo) {
    if (!/^[0-9a-f-]{36}$/i.test(umSo)) return NextResponse.json({ ok: false, erro: "cliente inválido" }, { status: 400 });
    ids = [{ id: umSo, name: "" }];
  } else {
    const { data, error } = await supabaseAdmin.from("clients").select("id, name").eq("active", true).order("name");
    if (error) return NextResponse.json({ ok: false, erro: `Não li os clientes: ${error.message}` }, { status: 500 });
    ids = (data ?? []) as { id: string; name: string }[];
  }

  const agora = new Date();
  let novas = 0;
  const desatualizadas: { cliente: string; avisos: string[] }[] = [];
  const falhas: { cliente: string; erro: string }[] = [];
  let unica: unknown = null;

  for (const c of ids) {
    try {
      const ficha = await carregarFicha(c.id, agora);
      if (umSo) unica = ficha;
      if (ficha.desatualizada || ficha.avisos.some((a) => a.startsWith("não li"))) desatualizadas.push({ cliente: ficha.nome, avisos: ficha.avisos });
      const hash = hashDaFicha(ficha);
      const { data: ultima, error: eUlt } = await supabaseAdmin.from("client_fichas").select("versao, hash")
        .eq("client_id", c.id).order("versao", { ascending: false }).limit(1).maybeSingle();
      if (eUlt) throw new Error(`não li a última versão: ${eUlt.message}`);
      if (ultima?.hash === hash) continue;
      novas++;
      if (dry) continue;
      const { error: eIns } = await supabaseAdmin.from("client_fichas").insert({
        client_id: c.id, versao: (ultima?.versao ?? 0) + 1, hash, conteudo: ficha,
        desatualizada: ficha.desatualizada, avisos: ficha.avisos,
      });
      if (eIns) throw new Error(`não gravei a versão nova: ${eIns.message}`);
    } catch (e) {
      falhas.push({ cliente: c.name || c.id, erro: e instanceof Error ? e.message : String(e) });
    }
  }

  return NextResponse.json({
    ok: falhas.length === 0, ensaio: dry, clientes: ids.length, versoesNovas: novas,
    desatualizadas: desatualizadas.length, listaDesatualizadas: desatualizadas, falhas,
    ...(umSo ? { ficha: unica } : {}),
  }, { status: falhas.length && falhas.length === ids.length ? 500 : 200 });
}
