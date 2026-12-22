// lib/clients/pode-mexer-briefing.ts — quem pode ler e reescrever o briefing (e a ficha de legenda) de UM cliente.
// Saiu de app/api/cs/enriquecer-briefing/route.ts (22/12/2026) para a ficha de legenda usar a mesma regra.

import { supabaseAdmin } from "@/lib/supabase/server";
import { mesmaPessoa } from "@/lib/equipe/pessoa";
import { papelDoUsuario } from "@/lib/api/require-role";

/**
 * Gestão vê qualquer cliente; o SOCIAL só os da carteira dele.
 *
 * Antes a rota exigia isAdmin puro — e o briefing é justamente o que o social precisa manter
 * (é dele que sai roteiro e planejamento). Deixar só pra gestão obrigava o Roberto a ser o
 * gargalo de todo briefing.
 *
 * A checagem é por CLIENTE, não só por papel: sem isso um social poderia ler e reescrever o
 * briefing de cliente que não é dele mandando outro clientId na mão.
 */
export async function podeMexerNoBriefing(
  user: { email: string; isAdmin: boolean },
  clientId: string,
): Promise<boolean> {
  if (user.isAdmin) return true;
  const papel = await papelDoUsuario(user as never);
  if (papel === "admin" || papel === "manager") return true;

  // CADA PAPEL TEM SUA COLUNA DE CARTEIRA. Checar sempre `assigned_social` daria 403 pro tráfego
  // e pro designer, que também mantêm briefing dos clientes deles.
  const coluna =
    papel === "social" ? "assigned_social"
    : papel === "traffic" ? "assigned_traffic"
    : papel === "designer" ? "assigned_designer"
    : null;
  if (!coluna) return false;

  const { data: membro } = await supabaseAdmin
    .from("team_members").select("name").eq("email", (user.email || "").toLowerCase()).maybeSingle();
  const nome = (membro?.name as string) || "";
  if (!nome) return false;
  const { data: cli } = await supabaseAdmin
    .from("clients").select(coluna).eq("id", clientId).maybeSingle();
  return mesmaPessoa((cli as Record<string, unknown> | null)?.[coluna] as string | null, nome);
}
