export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/server";
import { codigoValido, fraseDoErroDoLink, problemaDaSenha } from "@/lib/auth/nova-senha";

// POST /api/auth/nova-senha { t, senha } — PÚBLICO (é a pessoa sem login que chega pelo link).
// O link só vale porque o GoTrue confere o código de recuperação (uso único, com validade): sem ele, nada muda.
// Conferido o código, o próprio GoTrue diz de quem é o link, e a senha nova vai para ESSA pessoa — nunca para
// um e-mail vindo do corpo do pedido. 18/12/2026, lib/auth/nova-senha.ts.
export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => ({}))) as { t?: unknown; senha?: unknown };
  if (!codigoValido(b.t)) return NextResponse.json({ error: "Link incompleto. Abra de novo o link que você recebeu." }, { status: 400 });
  const problema = problemaDaSenha(b.senha);
  if (problema) return NextResponse.json({ error: problema }, { status: 400 });

  const url = process.env.SUPABASE_INTERNAL_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !chave) return NextResponse.json({ error: "Não consegui conferir o link agora. Tente de novo em instantes." }, { status: 503 });

  // Cliente avulso, sem guardar sessão: só para trocar o código pela identidade de quem recebeu o link.
  const avulso = createClient(url, chave, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await avulso.auth.verifyOtp({ token_hash: (b.t as string).trim(), type: "recovery" });
  const usuario = data?.user;
  if (error || !usuario) {
    console.warn(`[nova-senha] link recusado: ${error?.message ?? "sem usuário"}`);
    return NextResponse.json({ error: fraseDoErroDoLink(error?.message) }, { status: 400 });
  }

  const { error: eTroca } = await supabaseAdmin.auth.admin.updateUserById(usuario.id, { password: b.senha as string });
  if (eTroca) {
    console.error(`[nova-senha] não gravou a senha: ${eTroca.message}`);
    return NextResponse.json({ error: "O link valeu, mas não consegui gravar a senha. Peça um link novo a um administrador." }, { status: 500 });
  }
  // A sessão aberta só para conferir o link não serve para mais nada.
  if (data.session?.access_token) await supabaseAdmin.auth.admin.signOut(data.session.access_token).catch(() => {});
  console.info("[nova-senha] senha trocada pelo link");
  return NextResponse.json({ ok: true, email: usuario.email ?? null });
}
