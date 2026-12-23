// app/api/conteudo/publicacoes/fila/route.ts — a aba Programar (23/12/2026).
//
// GET  ?de=AAAA-MM-DD&ate=AAAA-MM-DD → a fila (de card e avulso) agrupada por post, mais os clientes que podem
//      receber post (com Instagram/Página ligados). Sem datas: de hoje a 30 dias, mais o que espera alguém.
// POST { acao, operationId, … }:
//   programar_avulso { clientId, cardId?, destinos, publicarEm, legenda, imagens[], video?, confirmar } — sem
//                    confirmar: só a prévia, nada gravado
//   reprogramar      { ids[], publicarEm }
//   publicar_agora   { ids[] } — só segurado ou que falhou; sai em 2 minutos
//   cancelar         { ids[] }
// Reconfirmar (arte do card mudou) continua no card.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextRequest, NextResponse } from "next/server";
import { nomeDoMembro } from "@/lib/conteudo/producao-server";
import { DESTINOS, type Destino } from "@/lib/conteudo/programador";
import { OPERACAO_RE } from "@/lib/conteudo/programador-server";
import { ehGestao, portaoDoProgramador } from "@/lib/conteudo/programador-portao";
import { cancelarGrupo, clientesParaProgramar, lerFila, programarAvulso, reprogramarGrupo } from "@/lib/conteudo/programador-avulso-server";

const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
const hojeSP = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const somarDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export async function GET(req: NextRequest) {
  const g = await portaoDoProgramador(req);
  if (g instanceof NextResponse) return g;
  const sp = req.nextUrl.searchParams;
  const de = DATA_RE.test(sp.get("de") ?? "") ? sp.get("de")! : hojeSP();
  const ate = DATA_RE.test(sp.get("ate") ?? "") ? sp.get("ate")! : somarDias(de, 30);
  if (ate < de || Date.parse(ate) - Date.parse(de) > 120 * 86_400_000) {
    return NextResponse.json({ error: "Período inválido (até 120 dias)." }, { status: 400 });
  }
  const [fila, clientes] = await Promise.all([lerFila({ de: `${de}T03:00:00Z`, ate: `${somarDias(ate, 1)}T02:59:59Z` }), clientesParaProgramar()]);
  if (!fila.ok) return NextResponse.json({ error: fila.erro }, { status: fila.status });
  if (!clientes.ok) return NextResponse.json({ error: clientes.erro }, { status: clientes.status });
  return NextResponse.json({ ligado: g.ligado, gestao: ehGestao(g.papel), semTabela: fila.semTabela, de, ate, itens: fila.itens, clientes: clientes.lista });
}

const lista = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

export async function POST(req: NextRequest) {
  const g = await portaoDoProgramador(req);
  if (g instanceof NextResponse) return g;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const acao = String(body?.acao ?? "");
  const operationId = String(body?.operationId ?? "");
  if (!OPERACAO_RE.test(operationId)) return NextResponse.json({ error: "Pedido sem identificação válida. Recarregue a página." }, { status: 400 });
  const quem = (await nomeDoMembro(g.user.email).catch(() => null)) || g.user.email || "equipe";

  if (acao === "programar_avulso") {
    const destinos = lista(body?.destinos).filter((d): d is Destino => (DESTINOS as readonly string[]).includes(d));
    const r = await programarAvulso(
      {
        clientId: String(body?.clientId ?? ""),
        cardId: typeof body?.cardId === "string" && body.cardId ? body.cardId : null,
        destinos,
        publicarEm: String(body?.publicarEm ?? ""),
        legenda: String(body?.legenda ?? "").slice(0, 5000),
        imagens: lista(body?.imagens).slice(0, 11),
        video: typeof body?.video === "string" && body.video ? body.video : null,
        operationId,
        quem,
        papel: g.papel,
      },
      body?.confirmar === true,
    );
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.erro }, { status: r.status });
  }

  const ids = lista(body?.ids);
  if (acao === "reprogramar" || acao === "publicar_agora") {
    const r = await reprogramarGrupo({ ids, publicarEm: String(body?.publicarEm ?? ""), quem, operationId, agoraMesmo: acao === "publicar_agora" });
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.erro }, { status: r.status });
  }
  if (acao === "cancelar") {
    const r = await cancelarGrupo({ ids, quem, operationId });
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.erro }, { status: r.status });
  }
  return NextResponse.json({ error: "acao desconhecida" }, { status: 400 });
}
