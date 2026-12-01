// lib/auth/sessao-da-acao.ts — quem chama uma SERVER ACTION é da equipe? (auditoria 01/12/2026)
//
// Server action é um POST público para o Next: o middleware não a barra (a página que a usa pode ser
// pública) e ela não recebe NextRequest. Até aqui a única do projeto (lib/actions/metaHealth.ts) não
// conferia ninguém e dizia a qualquer um o estado do token da Meta.
//
// A sessão do painel mora no localStorage do navegador (lib/supabase/client.ts), não em cookie — então
// a action recebe o access_token como argumento (o mesmo que o authedFetch manda no header) e a
// conferência é a MESMA das rotas: getServerUser (token válido, conta não desativada, segunda etapa).
// Além disso precisa estar na equipe (papel em team_members) ou ser admin.

import { NextRequest } from "next/server";
import { getServerUser, type ServerUser } from "@/lib/supabase/auth-server";

export async function equipeDaAcao(accessToken: string | null | undefined): Promise<ServerUser | null> {
  if (!accessToken || typeof accessToken !== "string") return null;
  const req = new NextRequest("http://acao.interna/", { headers: { authorization: `Bearer ${accessToken}` } });
  const user = await getServerUser(req);
  if (!user) return null;
  // `null` = o e-mail não está na equipe; `undefined` = não deu para ler a equipe agora (mesma
  // regra de require-role: não tranca por oscilação do banco).
  if (user.papel === null && !user.isAdmin) return null;
  return user;
}
