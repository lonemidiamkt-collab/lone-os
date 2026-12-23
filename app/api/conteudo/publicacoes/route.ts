// app/api/conteudo/publicacoes/route.ts — Programador: programar, reprogramar, cancelar e reconfirmar o post do card.
//
// GET  ?cardId=…  → publicações do card + o post como está agora (prévia), sem gravar nada.
// POST { acao, cardId, operationId, … }:
//   programar   { publicarEm, destinos, confirmar, motivoSemAprovacao? } — sem confirmar: só a prévia
//   reprogramar { publicarEm }
//   publicar_agora {} — só segurado ou que falhou; sai em 2 minutos, com o card conferido de novo
//   cancelar    { destino? }
//   reconfirmar {}
//
// Publicar não tem desfazer: nada aqui publica. Quem publica é a rodada da fila, na hora marcada.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextRequest, NextResponse } from "next/server";
import { requireRole, type Papel } from "@/lib/api/require-role";
import { nomeDoMembro } from "@/lib/conteudo/producao-server";
import { DESTINOS, isoParaSaoPaulo, type Destino } from "@/lib/conteudo/programador";
import {
  cancelar,
  lerPostDoCard,
  OPERACAO_RE,
  programadorLigado,
  programar,
  publicacoesDoCard,
  reconfirmar,
  reprogramar,
} from "@/lib/conteudo/programador-server";

// Quem programa: social, tráfego e gestão. Designer não (decisão do Roberto, 23/12/2026).
const QUEM_USA: Papel[] = ["admin", "manager", "social", "traffic"];
const ehGestao = (p: string | null) => p === "admin" || p === "manager";

async function portao(req: NextRequest) {
  const gate = await requireRole(req, QUEM_USA);
  if (gate instanceof NextResponse) return gate;
  const ligado = await programadorLigado();
  if (!ligado && !ehGestao(gate.papel)) {
    return NextResponse.json({ error: "O Programador ainda está em teste com a gestão." }, { status: 403 });
  }
  return { ...gate, ligado };
}

export async function GET(req: NextRequest) {
  const g = await portao(req);
  if (g instanceof NextResponse) return g;
  const cardId = req.nextUrl.searchParams.get("cardId") ?? "";
  if (!cardId) return NextResponse.json({ error: "cardId obrigatório" }, { status: 400 });

  const [pubs, post] = await Promise.all([publicacoesDoCard(cardId), lerPostDoCard(cardId)]);
  if (!pubs.ok) return NextResponse.json({ error: pubs.erro }, { status: pubs.status });
  return NextResponse.json({
    ligado: g.ligado,
    semTabela: pubs.semTabela,
    publicacoes: pubs.lista.map((x) => ({
      id: x.id,
      destino: x.destino,
      estado: x.estado,
      publicarEm: x.publicar_em,
      quando: isoParaSaoPaulo(x.publicar_em),
      origem: x.origem,
      erro: x.erro,
      motivoSegurado: x.motivo_segurado,
      permalink: x.permalink,
      publicadoEm: x.publicado_em,
      programadoPor: x.programado_por,
      artes: x.foto?.artes?.map((a) => a.url) ?? [],
      legenda: x.foto?.legenda ?? "",
    })),
    // O post como está agora; falha ao ler vira mensagem, não tela vazia.
    post: post.ok ? post.post : null,
    postErro: post.ok ? null : post.erro,
  });
}

export async function POST(req: NextRequest) {
  const g = await portao(req);
  if (g instanceof NextResponse) return g;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const acao = String(body?.acao ?? "");
  const cardId = String(body?.cardId ?? "");
  const operationId = String(body?.operationId ?? "");
  if (!cardId || !OPERACAO_RE.test(operationId)) return NextResponse.json({ error: "Pedido sem identificação válida. Recarregue a página." }, { status: 400 });
  const quem = (await nomeDoMembro(g.user.email).catch(() => null)) || g.user.email || "equipe";

  if (acao === "programar") {
    const destinos = (Array.isArray(body?.destinos) ? body.destinos : []).filter((d): d is Destino =>
      (DESTINOS as readonly string[]).includes(String(d)),
    );
    const r = await programar(
      {
        cardId,
        operationId,
        quem,
        papel: g.papel,
        publicarEm: String(body?.publicarEm ?? ""),
        destinos,
        motivoSemAprovacao: typeof body?.motivoSemAprovacao === "string" ? body.motivoSemAprovacao : null,
      },
      body?.confirmar === true,
    );
    if (!r.ok) return NextResponse.json({ error: r.erro }, { status: r.status });
    return NextResponse.json(r);
  }

  if (acao === "reprogramar") {
    const r = await reprogramar({ cardId, operationId, quem, publicarEm: String(body?.publicarEm ?? "") });
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.erro }, { status: r.status });
  }

  if (acao === "publicar_agora") {
    const r = await reprogramar({ cardId, operationId, quem, publicarEm: "", agoraMesmo: true });
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.erro }, { status: r.status });
  }

  if (acao === "cancelar") {
    const destino = (DESTINOS as readonly string[]).includes(String(body?.destino)) ? (body!.destino as Destino) : null;
    const r = await cancelar({ cardId, operationId, quem, destino });
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.erro }, { status: r.status });
  }

  if (acao === "reconfirmar") {
    const r = await reconfirmar({ cardId, operationId, quem, papel: g.papel });
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.erro }, { status: r.status });
  }

  return NextResponse.json({ error: "acao desconhecida" }, { status: 400 });
}
