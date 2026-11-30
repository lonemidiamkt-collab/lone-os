export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { decryptVault } from "@/lib/crypto/vault";
import { getServerUser } from "@/lib/supabase/auth-server";
import { supabaseAdmin } from "@/lib/supabase/server";
import * as db from "@/lib/supabase/queries";

/** Uma leitura que falha não derruba a carga nem vira vazio: volta como o erro. */
const ouErro = <T,>(p: Promise<T>): Promise<T | Error> => p.then((t) => t, (e: unknown) => (e instanceof Error ? e : new Error(String(e))));
const seLeu = <T,>(v: T | Error): T | null => (v instanceof Error ? null : v);
const motivo = (v: unknown): string | null => (v instanceof Error ? v.message : null);

export async function GET(req: NextRequest) {
  const user = await getServerUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Cofre (client_access — senhas em texto plano) só pra admin/manager/social. Tráfego, designer
  // e comercial/SDR NÃO recebem — antes qualquer logado puxava o cofre inteiro por aqui.
  const { data: tm } = await supabaseAdmin.from("team_members").select("role").eq("email", user.email).maybeSingle();
  const role = ((tm?.role as string) || "").toLowerCase();
  const canSeeCofre = user.isAdmin || ["admin", "manager", "social"].includes(role);

  const [
    timeline, onboardingItems, tasks, notices,
    creativeAssets, socialProofs, quinzReports,
    moodEntries, clientAccessCifrado,
  ] = await Promise.all([
    db.fetchTimeline(),
    ouErro(db.lerOnboardingItems()),
    // 25/10/2026 (13.4): tarefas que não carregam vêm como `tarefasErro` (o resto da carga segue) — nunca lista vazia.
    ouErro(db.fetchTasks()),
    db.fetchNotices(),
    ouErro(db.lerCreativeAssets()),
    db.fetchSocialProofs(),
    db.fetchQuinzReports(),
    db.fetchMoodEntries(),
    canSeeCofre ? ouErro(db.lerClientAccess()) : Promise.resolve({}),
  ]);

  // A SENHA SAI DO BANCO CIFRADA E É ABERTA AQUI. Esta rota roda no servidor, único lugar onde a
  // VAULT_KEY existe — decifrar em queries.ts arrastaria node:crypto pro pacote do navegador (o
  // build quebrou assim), e se passasse seria pior: a chave do cofre indo pro lado de fora.
  const CAMPOS_SENHA = ["instagramPassword", "facebookPassword", "tiktokPassword",
                        "linkedinPassword", "youtubePassword", "mlabsPassword"] as const;
  const clientAccess: Record<string, Record<string, unknown>> = {};
  for (const [id, acc] of Object.entries((seLeu(clientAccessCifrado) ?? {}) as Record<string, Record<string, unknown>>)) {
    const aberto: Record<string, unknown> = { ...acc };
    for (const campo of CAMPOS_SENHA) {
      const v = acc[campo];
      // decryptVault devolve o próprio valor quando não tem o prefixo v1: — linha antiga em texto
      // puro continua legível, então a migração não deixa ninguém sem acesso no meio do caminho.
      if (typeof v === "string" && v) aberto[campo] = decryptVault(v) ?? v;
    }
    clientAccess[id] = aberto;
  }

  // `crisisNotes` saiu (Leva 6B): a "nota de crise" da ficha foi removida na Leva 1 e ninguém mais lia.
  // `globalChat` saiu (Leva 5a): o Chat Interno não tem tela desde a Leva 1 (2 mensagens na vida).
  // 25/11/2026 (Onda 2, 2.5/2.11): onboarding, acessos e marca que não carregam vêm null, com o motivo em `erros`.
  return NextResponse.json({
    timeline, onboardingItems: seLeu(onboardingItems), tasks: seLeu(tasks), tarefasErro: motivo(tasks), notices,
    creativeAssets: seLeu(creativeAssets), socialProofs, quinzReports,
    moodEntries, clientAccess: clientAccessCifrado instanceof Error ? null : clientAccess,
    erros: { onboarding: motivo(onboardingItems), acessos: motivo(clientAccessCifrado), marca: motivo(creativeAssets) },
  });
}
