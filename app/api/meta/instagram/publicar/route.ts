// app/api/meta/instagram/publicar/route.ts — publica UM card no Instagram do cliente.
//
// UM CARD POR CHAMADA, SEMPRE PEDIDO POR UMA PESSOA. Não existe laço, não existe cron, não existe
// "publicar todos". Publicar não tem desfazer: sai no perfil do cliente e quem viu, viu.
//
// GET  ?cardId=...            → o que ACONTECERIA (dry-run): conta, artes, legenda, proporção.
//                               Serve pra conferir antes, e não toca na Meta.
// POST { cardId, confirmar }  → publica. Sem `confirmar: true` devolve o dry-run e não publica.
//
// Só gestão. O social pede, a gestão confirma — mesma regra do resto do sistema.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { lerArtesDaEntrega } from "@/lib/conteudo/artes-da-entrega-server";
import { frasesDoQueFicaDeFora } from "@/lib/cs/envio-aprovacao";
import { statusDaEtapa } from "@/lib/conteudo/etapas";
import { nomeDoMembro, trocarEtapa } from "@/lib/conteudo/producao-server";
import { NextRequest, NextResponse } from "next/server";
import { requireRole, GESTAO } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { publicarNoInstagram, urlJpeg, conferirProporcao } from "@/lib/meta/igPublicar";

const BASE = process.env.NEXT_PUBLIC_APP_URL || "https://painel.lonemidia.com";

interface Preparo {
  ok: boolean;
  cliente?: string;
  igUserId?: string;
  legenda?: string;
  artes?: string[];
  jpegs?: string[];
  avisos?: string[];
  erro?: string;
}

async function preparar(cardId: string): Promise<Preparo> {
  const { data: card, error: eCard } = await supabaseAdmin
    .from("content_cards").select("id, title, caption, image_url, client_id, status, alteracao_pendente_em")
    .eq("id", cardId).maybeSingle();
  if (eCard) return { ok: false, erro: `não consegui ler o card (${eCard.message})` };
  if (!card) return { ok: false, erro: "card não encontrado" };

  const { data: cli, error: eCli } = await supabaseAdmin
    .from("clients").select("name, nome_fantasia, ig_business_account_id, active")
    .eq("id", card.client_id).maybeSingle();
  if (eCli) return { ok: false, erro: `não consegui ler o cliente (${eCli.message})` };
  if (!cli) return { ok: false, erro: "cliente não encontrado" };
  const cliente = (cli.nome_fantasia as string) || (cli.name as string);
  if (cli.active === false) return { ok: false, cliente, erro: "cliente inativo" };
  if (!cli.ig_business_account_id) {
    return { ok: false, cliente, erro: "cliente sem Instagram vinculado no cadastro" };
  }

  // Alteração pedida = esta arte foi recusada. Não vai ao ar.
  if (card.alteracao_pendente_em) return { ok: false, cliente, erro: "há alteração pedida nesta arte — publique depois da nova entrega" };

  // SÓ A ENTREGA ATUAL VAI PRO AR (lib/conteudo/artes-da-entrega.ts): nem referência, nem a versão anterior que ficou no
  // card, nem arte sem "Entregar arte" — é o erro mais caro que esta rota pode cometer, porque parece ter funcionado.
  const lidas = await lerArtesDaEntrega([{ id: cardId, image_url: card.image_url as string | null }]);
  if (!lidas.ok) return { ok: false, cliente, erro: lidas.erro };
  const escolha = lidas.porCard.get(cardId)!;
  const { referencias } = escolha.fora;
  // Sem classificação é legado: pode ser referência, pode ser entrega. Adivinhar publica a coisa errada.
  if (escolha.legado) {
    return {
      ok: false, cliente,
      erro: `card tem ${escolha.artes.length} anexo(s) sem classificação (referência ou entrega). `
          + `Abra o card e marque qual é a arte final — não vou adivinhar e publicar a referência.`,
    };
  }
  // Capa legada (link) não é anexo entregue: continua fora da publicação.
  const daEntrega = escolha.artes.filter((a) => a.id);
  if (!daEntrega.length) {
    return { ok: false, cliente, erro: referencias ? `card só tem referência (${referencias}), o designer ainda não entregou a arte` : "card sem nenhuma arte entregue como arquivo" };
  }
  const artes = daEntrega.map((a) => a.url).filter((u, i, arr) => u && arr.indexOf(u) === i);

  const legenda = ((card.caption as string) || "").trim();
  const avisos: string[] = [];
  for (const f of frasesDoQueFicaDeFora({ ...escolha.fora, semImagem: 0, acimaDoLimite: 0 })) avisos.push(f);
  // Legenda vazia não impede o post, mas quem confirma precisa saber que vai sair sem texto.
  if (!legenda) avisos.push("card SEM legenda — o post sairia sem texto");
  if (artes.length > 10) avisos.push(`card tem ${artes.length} artes; o carrossel só aceita 10 — as demais ficariam de fora`);

  const usadas = artes.slice(0, 10);
  const jpegs = usadas.map((u) => urlJpeg(BASE, u));

  // Confere proporção de cada uma ANTES de falar com a Meta: descobrir no meio do carrossel
  // deixaria containers órfãos e um post pela metade.
  for (let i = 0; i < jpegs.length; i++) {
    const p = await conferirProporcao(jpegs[i]);
    if (!p.ok) return { ok: false, cliente, erro: `arte ${i + 1}: ${p.erro}` };
  }

  return {
    ok: true, cliente, igUserId: cli.ig_business_account_id as string,
    legenda, artes: usadas, jpegs, avisos,
  };
}

export async function GET(req: NextRequest) {
  const gate = await requireRole(req, GESTAO);
  if (gate instanceof NextResponse) return gate;
  const cardId = req.nextUrl.searchParams.get("cardId") ?? "";
  if (!cardId) return NextResponse.json({ error: "cardId obrigatório" }, { status: 400 });
  const p = await preparar(cardId);
  return NextResponse.json({ ...p, publicado: false, nota: "isto é uma prévia — nada foi publicado" });
}

export async function POST(req: NextRequest) {
  const gate = await requireRole(req, GESTAO);
  if (gate instanceof NextResponse) return gate;

  const body = await req.json().catch(() => ({}));
  const cardId = body?.cardId as string;
  if (!cardId) return NextResponse.json({ error: "cardId obrigatório" }, { status: 400 });

  const p = await preparar(cardId);
  if (!p.ok) return NextResponse.json({ ...p, publicado: false }, { status: 422 });

  if (body?.confirmar !== true) {
    return NextResponse.json({ ...p, publicado: false, nota: "prévia — mande confirmar: true pra publicar de verdade" });
  }

  // 22/12/2026: o mesmo card pode estar na fila do Programador. Publicar à mão por cima = post em dobro.
  const naFila = await publicacaoViva(cardId);
  if (naFila === "erro") {
    return NextResponse.json({ ok: false, publicado: false, erro: "Não consegui conferir se este card já está programado. Nada foi publicado; tente de novo." }, { status: 503 });
  }
  if (naFila) {
    return NextResponse.json({
      ok: false, publicado: false,
      erro: `Este card já está no Programador (${naFila}). Cancele a publicação programada antes de publicar à mão.`,
    }, { status: 409 });
  }

  const r = await publicarNoInstagram(p.igUserId!, p.jpegs!, p.legenda!);
  if (!r.ok) return NextResponse.json({ ok: false, cliente: p.cliente, publicado: false, erro: r.erro }, { status: 502 });

  // Registra o que foi ao ar. Post publicado que o sistema não sabe que existe vira relatório errado.
  let aviso: string | null = null;
  const quem = (await nomeDoMembro(gate.user.email).catch(() => null)) || gate.user.email || "equipe";
  try {
    const t = await trocarEtapa(cardId, statusDaEtapa("no_ar"), {
      quem,
      extras: () => ({
        publish_verified_by: "Lone OS (publicado à mão)",
        ig_media_id: r.postId ?? null,
        ig_permalink: r.permalink ?? null,
      }),
    });
    if (!t.ok) aviso = `O post foi publicado, mas o card não foi para "No ar": ${t.erro} Mova à mão.`;
  } catch (e) { aviso = `O post foi publicado, mas o card não foi para "No ar" (${e instanceof Error ? e.message : "erro"}). Mova à mão.`; }
  if (aviso) console.error("[instagram/publicar]", aviso);
  const { error: eLog } = await supabaseAdmin.from("ops_log").insert({
    operation_id: `publicar-manual-${cardId}-${r.postId ?? Date.now()}`,
    action: "publicacao:manual",
    actor: quem,
    card_id: cardId,
    before: null,
    after: { destino: "instagram", post_id: r.postId ?? null, permalink: r.permalink ?? null },
  });
  if (eLog) console.error("[instagram/publicar] ops_log:", eLog.message);

  return NextResponse.json({
    ok: true, publicado: true, cliente: p.cliente, aviso,
    postId: r.postId, permalink: r.permalink, artes: p.jpegs!.length,
  });
}

/** Estado da publicação viva do card no Programador; null = nenhuma; "erro" = não deu para conferir. */
async function publicacaoViva(cardId: string): Promise<string | null | "erro"> {
  const { data, error } = await supabaseAdmin.from("publicacoes").select("estado")
    .eq("card_id", cardId).eq("destino", "instagram").neq("estado", "cancelado").limit(1);
  if (error) {
    // Tabela ainda não criada (migration do Programador não aplicada): não há fila para conflitar.
    if (error.code === "42P01" || error.code === "PGRST205") return null;
    return "erro";
  }
  return (data?.[0]?.estado as string | undefined) ?? null;
}
