export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getServerUser } from "@/lib/supabase/auth-server";
import { buscarMembroPorEmail } from "@/lib/equipe/membro-server";
import { resolverDonos } from "@/lib/cs/dono-tarefa";
import { ehGestao, ehTabelaAusente, podeExcluirTarefa } from "@/lib/tarefas/lixeira";

// POST /api/tasks/delete — exclui uma tarefa (01/12/2026, auditoria B17).
//
// Antes: qualquer sessão válida apagava qualquer tarefa, de vez. Agora:
//   - só exclui a gestão (admin/manager), quem criou ou o dono (pessoa, ou responsável do papel no cliente);
//   - a linha vai inteira para `tarefas_lixeira` e só então sai de `tasks`. Todo leitor de `tasks` deixa de vê-la
//     sem filtro novo, e ela pode voltar (SQL na migration 20261201130000);
//   - o "Desfazer" é da tela: ela só chama esta rota quando o aviso some (stores/useOperationalStore.ts).
//
// Sem a migration aplicada (a tabela não existe), a rota apaga como antes e responde `lixeira: false` — a permissão
// e o "Desfazer" da tela já valem. Qualquer OUTRO erro da lixeira não apaga nada: melhor não excluir que perder.

export async function POST(req: NextRequest) {
  const user = await getServerUser(req);
  if (!user) return NextResponse.json({ error: "Sessão inválida" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const id = (body as { id?: string }).id;
  if (!id || typeof id !== "string") {
    return NextResponse.json({ error: "id obrigatório" }, { status: 400 });
  }

  try {
    const { data: tarefa, error: eLer } = await supabaseAdmin.from("tasks").select("*").eq("id", id).maybeSingle();
    if (eLer) return NextResponse.json({ error: eLer.message }, { status: 500 });
    if (!tarefa) return NextResponse.json({ error: "Tarefa não encontrada (talvez já tenha sido excluída)." }, { status: 404 });

    const { membro, erro: eMembro } = await buscarMembroPorEmail<{ name?: string | null }>(user.email, "name, email");
    const gestao = ehGestao(user.papel, user.isAdmin);
    if (!gestao && eMembro) return NextResponse.json({ error: "Não consegui conferir quem você é na equipe. Tenta de novo." }, { status: 503 });
    const nome = (membro?.name as string | null | undefined) ?? null;

    const donos = gestao ? new Map<string, string | null>() : await resolverDonos([{
      id, assigned_to: tarefa.assigned_to as string | null, client_id: tarefa.client_id as string | null,
    }]);
    const pode = podeExcluirTarefa({ gestao, nome }, {
      criadaPor: tarefa.created_by as string | null,
      atribuidaA: tarefa.assigned_to as string | null,
      dono: donos.get(id) ?? null,
    });
    if (!pode) {
      return NextResponse.json({ error: "Só quem criou a tarefa, quem é responsável por ela ou a gestão pode excluir." }, { status: 403 });
    }

    // Lixeira primeiro: se a cópia não gravou, a tarefa não sai.
    const { error: eLixo } = await supabaseAdmin.from("tarefas_lixeira")
      .upsert({ id, tarefa, excluida_por: nome ?? user.email, excluida_em: new Date().toISOString() });
    const semLixeira = !!eLixo && ehTabelaAusente(eLixo);
    if (eLixo && !semLixeira) {
      return NextResponse.json({ error: `Não guardei a tarefa na lixeira (${eLixo.message}); nada foi excluído.` }, { status: 500 });
    }

    const { error } = await supabaseAdmin.from("tasks").delete().eq("id", id);
    if (error) {
      // A tarefa ficou em `tasks`: a cópia na lixeira sai para não haver duas.
      if (!semLixeira) await supabaseAdmin.from("tarefas_lixeira").delete().eq("id", id);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ success: true, lixeira: !semLixeira });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
