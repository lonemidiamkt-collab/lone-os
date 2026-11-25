export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { requireRole, GESTAO, type Papel } from "@/lib/api/require-role";
import { nomeDoMembro } from "@/lib/conteudo/producao-server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { encryptVault } from "@/lib/crypto/vault";
import * as db from "@/lib/supabase/queries";
import type { ClientAccess } from "@/lib/types";

type Acessos = { [K in keyof ClientAccess]?: ClientAccess[K] | null };

// Mantém o cadastro do admin (tabela `clients`) em sincronia com o Cofre do social
// (tabela `client_access`). Assim, quando o social atualiza uma senha que o cliente
// trocou, o admin vê a mesma coisa. Login fica plano; senha é criptografada (vault).
/** Devolve o que NÃO foi sincronizado (null = tudo certo). */
async function syncAccessToClients(clientId: string, access: Acessos): Promise<string | null> {
  let aviso: string | null = null;
  const patch: Record<string, unknown> = {};
  if (access.instagramLogin !== undefined) patch.instagram_login = access.instagramLogin || null;
  if (access.facebookLogin !== undefined) patch.facebook_login = access.facebookLogin || null;

  // A senha é criptografada no vault antes de ir pra coluna que o Cofre admin
  // decripta. Se VAULT_KEY faltar/falhar, encryptVault LANÇA — sem este try/catch
  // o erro derrubava todo o POST (o save do social já tinha gravado em client_access,
  // deixando as tabelas dessincronizadas). Em falha: PULAMOS a senha (gravar plaintext
  // na coluna vault quebraria o decrypt do Cofre), logamos, e seguimos com o login.
  try {
    if (access.instagramPassword !== undefined)
      patch.instagram_password = access.instagramPassword ? encryptVault(access.instagramPassword) : null;
    if (access.facebookPassword !== undefined)
      patch.facebook_password = access.facebookPassword ? encryptVault(access.facebookPassword) : null;
  } catch (err) {
    delete patch.instagram_password;
    delete patch.facebook_password;
    aviso = "Os acessos foram salvos aqui, mas a senha não chegou ao Cofre da gestão (a cifra falhou). Salve de novo; se repetir, avise a gestão.";
    console.error("[syncAccessToClients] encryptVault falhou — senha NÃO sincronizada p/ clients:", err);
  }

  if (Object.keys(patch).length === 0) return aviso;
  const { data, error } = await supabaseAdmin.from("clients").update(patch).eq("id", clientId).select("id");
  if (error || !data?.length) {
    console.error("[syncAccessToClients] falhou:", error?.message ?? "0 linhas");
    return "Os acessos foram salvos aqui, mas o Cofre da gestão não foi atualizado. Salve de novo; se repetir, avise a gestão.";
  }
  return aviso;
}

const frase = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : "erro desconhecido");

const PRODUCAO: Papel[] = [...GESTAO, "social", "designer", "traffic"];
const TODOS: Papel[] = [...PRODUCAO, "comercial"];
/** Quem faz cada ação (Onda 4, 4.12). Bastava estar logado: qualquer papel regravava as senhas do cliente. */
const QUEM_PODE: Record<string, Papel[]> = {
  insertTimeline: TODOS, insertMood: TODOS,
  updateOnboarding: PRODUCAO, insertCreativeAsset: PRODUCAO, insertSocialProof: TODOS,
  // Quem LÊ os acessos (/api/data/operational) é quem grava.
  upsertClientAccess: [...GESTAO, "social"],
  insertQuinzReport: PRODUCAO, insertNotice: GESTAO, deleteNotice: GESTAO,
};

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const action = body?.action as string | undefined;
  if (!action || !Object.hasOwn(QUEM_PODE, action)) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  const gate = await requireRole(req, QUEM_PODE[action]);
  if (gate instanceof NextResponse) return gate;
  // Quem fez é a SESSÃO, nunca o corpo: o registro de quem trocou uma senha podia dizer qualquer nome (Onda 4, 4.12).
  let actor: string;
  try { actor = (await nomeDoMembro(gate.user.email)) || gate.user.email || "equipe"; }
  catch (e) { return NextResponse.json({ error: `${frase(e)} Nada foi gravado.` }, { status: 500 }); }

  switch (action) {
    case "insertTimeline": {
      await db.insertTimelineEntry({ ...body.entry, actor });
      const timeline = await db.fetchTimeline();
      return NextResponse.json({ timeline });
    }
    case "updateOnboarding": {
      // Falha do banco volta como falha (24/10/2026, auditoria 3.15) — antes respondia ok sempre.
      try {
        await db.updateOnboardingItemDb(body.itemId, body.completed, actor);
      } catch (e) {
        return NextResponse.json({ error: `o banco não gravou (${frase(e)})` }, { status: 500 });
      }
      return NextResponse.json({ ok: true });
    }
    case "insertMood": {
      await db.insertMoodEntry(body.clientId, body.mood, body.note, actor);
      return NextResponse.json({ ok: true });
    }
    case "upsertClientAccess": {
      // CIFRA ANTES DE GRAVAR. queries.ts é compartilhado com o navegador e não pode importar
      // cripto; a chave vive aqui, no servidor. Sem isto, cada edição no cofre reabria o buraco.
      const CAMPOS_SENHA = ["instagramPassword", "facebookPassword", "tiktokPassword",
                            "linkedinPassword", "youtubePassword", "mlabsPassword"] as const;
      const acesso = { ...(body.access ?? {}) } as Record<string, unknown>;
      // Falha volta como falha (25/11/2026, Onda 2, 2.5): respondia ok com o banco recusando, e a chave
      // do cofre ausente derrubava a rota sem mensagem.
      try {
        for (const campo of CAMPOS_SENHA) {
          const v = acesso[campo];
          if (typeof v === "string" && v.trim()) acesso[campo] = encryptVault(v.trim());
        }
        await db.upsertClientAccess(body.clientId, acesso, actor);
      } catch (e) {
        console.error("[mutations] upsertClientAccess:", frase(e));
        return NextResponse.json({ error: `o banco não gravou os acessos (${frase(e)}).` }, { status: 500 });
      }
      return NextResponse.json({ ok: true, aviso: await syncAccessToClients(body.clientId, body.access ?? {}) });
    }
    case "insertCreativeAsset": {
      try { await db.insertCreativeAsset({ ...body.asset, uploadedBy: actor }); }
      catch (e) { return NextResponse.json({ error: `o banco não gravou a referência (${frase(e)}).` }, { status: 500 }); }
      // Gravou: se só a releitura falhar, quem chamou soma o item — não troca a lista por vazio.
      const creativeAssets = await db.lerCreativeAssets().catch(() => null);
      return NextResponse.json({ creativeAssets });
    }
    case "insertSocialProof": {
      try { await db.insertSocialProof(body.entry); }
      catch (e) { return NextResponse.json({ error: `o banco não gravou o resultado (${frase(e)}).` }, { status: 500 }); }
      const socialProofs = await db.fetchSocialProofs();
      return NextResponse.json({ socialProofs });
    }
    case "insertQuinzReport": {
      await db.insertQuinzReport(body.report);
      const quinzReports = await db.fetchQuinzReports();
      return NextResponse.json({ quinzReports });
    }
    case "insertNotice": {
      await db.insertNotice(body.data);
      const notices = await db.fetchNotices();
      return NextResponse.json({ notices });
    }
    case "deleteNotice": {
      await db.deleteNoticeDb(body.id);
      const notices = await db.fetchNotices();
      return NextResponse.json({ notices });
    }
    default:
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }
}
