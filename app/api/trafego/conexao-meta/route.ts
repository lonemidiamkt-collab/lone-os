export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { requireRole, type Papel } from "@/lib/api/require-role";
import { lerConexao } from "@/lib/trafego/anuncios-server";
import { getMetaToken } from "@/lib/traffic/sync-core";
import { GRAPH_URL } from "@/lib/meta/config";
import { ESCOPO_PROGRAMADOS } from "@/lib/meta/troca-token";

/** O token tem a permissão de ler programados? null = não deu para conferir agora (a tela não afirma nada). */
async function temProgramados(): Promise<boolean | null> {
  try {
    const token = await getMetaToken();
    if (!token) return null;
    const r = await fetch(`${GRAPH_URL}/me/permissions?${new URLSearchParams({ access_token: token })}`, { signal: AbortSignal.timeout(6_000) });
    const j = (await r.json()) as { data?: { permission?: string; status?: string }[] };
    if (!Array.isArray(j.data)) return null;
    return j.data.some((p) => p.permission === ESCOPO_PROGRAMADOS && p.status === "granted");
  } catch {
    return null; // a URL leva o token: nunca entra em log
  }
}

// GET /api/trafego/conexao-meta — estado do token da agência para a tela Sistema › Conexão Meta.
// Nunca devolve o token (quem precisa dele é só o admin, via /api/meta/token). Sem isto, gestor e
// tráfego abriam a tela e viam "Desconectado" com a Meta funcionando: a rota do token só responde
// ao admin e o hook entendia o 401 como "sem conexão".

const TRAFEGO: Papel[] = ["admin", "manager", "traffic"];

export async function GET(req: NextRequest) {
  const gate = await requireRole(req, TRAFEGO);
  if (gate instanceof NextResponse) return gate;
  try {
    const c = await lerConexao();
    const programados = c.estado === "ok" ? await temProgramados() : null;
    return NextResponse.json({ estado: c.estado, expiraEm: c.expiraEm, tipo: c.tipo, programados });
  } catch (err) {
    console.error("[trafego/conexao-meta]", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Não consegui ler o estado da conexão." }, { status: 500 });
  }
}
