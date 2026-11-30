export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { exigirPapelDoCard } from "@/lib/api/papel-do-card";
import { nomeDoMembro } from "@/lib/conteudo/producao-server";
import * as db from "@/lib/supabase/queries";

const jaGravados = new Map<string, Promise<void>>();

export async function POST(req: NextRequest) {
  const gate = await exigirPapelDoCard(req);
  if (gate instanceof NextResponse) return gate;
  const { user, papel } = gate;

  const body = await req.json();
  const { action } = body;

  switch (action) {
    case "upsertContentApproval": {
      // Quem aprova ou recusa é o social (4.12).
      if (papel === "designer" || papel === "traffic") return NextResponse.json({ error: "Quem aprova ou recusa a arte é o social." }, { status: 403 });
      try {
        const quem = (await nomeDoMembro(user.email)) || user.email || "equipe"; // a sessão, nunca o corpo
        await db.upsertContentApproval({ ...body.approval, reviewedBy: quem });
        return NextResponse.json({ ok: true });
      } catch (e) {
        return NextResponse.json({ error: e instanceof Error ? e.message : "Não consegui gravar a avaliação." }, { status: 500 });
      }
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
