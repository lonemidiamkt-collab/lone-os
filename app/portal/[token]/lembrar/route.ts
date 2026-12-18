export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// MEMÓRIA DO APARELHO (11/12/2026, lib/portal/link-cortado.ts). A página do portal é Server Component e não grava
// cookie; quando um link inteiro e válido abre, o painel chama esta rota (components/portal/LembrarAparelho.tsx) e
// ela guarda o código no cookie httpOnly do caminho /portal. Depois, se o mesmo aparelho tocar num link antigo do
// grupo e chegar só o começo do código, a página acha o link inteiro aqui e abre.
//
// Fica em /portal/<token>/lembrar (e não em /api/portal) porque o cookie é só do caminho /portal: aqui ele chega
// junto e a lista antiga é mantida.

import { NextRequest, NextResponse } from "next/server";
import { lerLinkDoPortal } from "@/lib/portal/token";
import { criarLimite, ipDe } from "@/lib/portal/limite";
import {
  COOKIE_APARELHO,
  COOKIE_APARELHO_SEGUNDOS,
  codigoSemHifen,
  comHifens,
  lembrarNoAparelho,
  lerListaDoAparelho,
  valorDoCookie,
} from "@/lib/portal/link-cortado";

const SEM_CACHE = { "Cache-Control": "no-store" };
// A rota lê o banco a cada chamada: 30 por minuto por IP bastam para quem troca de aba no painel.
const LIMITE = criarLimite(30, 60_000);

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  // Só o próprio painel chama (fetch da mesma origem). Outro site não planta código no aparelho de ninguém.
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return new NextResponse(null, { status: 403, headers: SEM_CACHE });
  if (LIMITE.estourou(ipDe(req.headers))) return new NextResponse(null, { status: 429, headers: SEM_CACHE });

  const { token } = await params;
  const codigo = codigoSemHifen(token);
  if (!codigo) return new NextResponse(null, { status: 404, headers: SEM_CACHE });
  // Só link inteiro e VÁLIDO entra na memória (revogado, desligado, ex-cliente e pausado, não).
  const lido = await lerLinkDoPortal(comHifens(codigo));
  if (lido.estado === "indisponivel") return new NextResponse(null, { status: 503, headers: SEM_CACHE });
  if (lido.estado !== "ok") return new NextResponse(null, { status: 404, headers: SEM_CACHE });

  const lista = lembrarNoAparelho(lerListaDoAparelho(req.cookies.get(COOKIE_APARELHO)?.value), codigo);
  const res = new NextResponse(null, { status: 204, headers: SEM_CACHE });
  res.cookies.set(COOKIE_APARELHO, valorDoCookie(lista), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/portal",
    maxAge: COOKIE_APARELHO_SEGUNDOS,
  });
  return res;
}
