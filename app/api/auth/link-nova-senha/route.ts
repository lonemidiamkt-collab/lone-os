export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getServerUser } from "@/lib/supabase/auth-server";
import { linkNovaSenha } from "@/lib/auth/nova-senha";

// POST /api/auth/link-nova-senha { email } — SÓ admin. Gera o link de uso único para a pessoa escolher a
// própria senha em /nova-senha (lib/auth/nova-senha.ts). Não manda nada: devolve o link para o admin enviar.
// 18/12/2026.
export async function POST(req: NextRequest) {
  const user = await getServerUser(req);
  if (!user) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  if (!user.isAdmin) return NextResponse.json({ error: "Só administrador gera link de senha." }, { status: 403 });

  const { email } = (await req.json().catch(() => ({}))) as { email?: string };
  const alvo = (email ?? "").trim().toLowerCase();
  if (!alvo || !alvo.includes("@")) return NextResponse.json({ error: "Informe o e-mail de quem vai trocar a senha." }, { status: 400 });

  const { data, error } = await supabaseAdmin.auth.admin.generateLink({ type: "recovery", email: alvo });
  const codigo = data?.properties?.hashed_token;
  if (error || !codigo) {
    const naoExiste = /not found|no user/i.test(error?.message ?? "");
    return NextResponse.json({ error: naoExiste ? "Não existe login com esse e-mail." : `Não consegui gerar o link (${error?.message ?? "sem código"}).` }, { status: naoExiste ? 404 : 500 });
  }
  const origem = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin;
  return NextResponse.json({ ok: true, link: linkNovaSenha(origem, codigo) });
}
