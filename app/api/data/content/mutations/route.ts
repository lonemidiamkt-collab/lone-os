export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getServerUser } from "@/lib/supabase/auth-server";
import * as db from "@/lib/supabase/queries";

const jaGravados = new Map<string, Promise<void>>();

export async function POST(req: NextRequest) {
  const user = await getServerUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const { action } = body;

  switch (action) {
    case "upsertContentApproval": {
      await db.upsertContentApproval(body.approval);
      return NextResponse.json({ ok: true });
    }
    case "addCardComment": {
      // Resposta que se perdeu e a pessoa enviou de novo: o mesmo envio não vira dois comentários.
      const chave = typeof body.chave === "string" && body.chave ? `${user.id}|${body.chave}` : null;
      try {
        if (chave && await jaGravados.get(chave)?.then(() => true, () => false)) return NextResponse.json({ ok: true });
        const gravando = db.insertCardComment(body.cardId, body.author, body.text, body.role);
        if (chave) {
          gravando.catch(() => { if (jaGravados.get(chave) === gravando) jaGravados.delete(chave); });
          jaGravados.set(chave, gravando);
          if (jaGravados.size > 500) jaGravados.delete(jaGravados.keys().next().value!);
        }
        await gravando;
        return NextResponse.json({ ok: true });
      } catch (e) {
        return NextResponse.json({ error: e instanceof Error ? e.message : "erro ao salvar comentário" }, { status: 500 });
      }
    }
    default:
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }
}
