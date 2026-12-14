// app/api/system/budget-digest/route.ts
//
// Digest de saldos Meta Ads enviado ao grupo do gestor de tráfego via Evolution.
// Agendado seg/qua/sex 08:00 BRT (crontab no VPS — ver docs/budget-alerts-evolution.md):
//   0 8 * * 1,3,5 curl -s -X POST https://painel.lonemidia.com/api/system/budget-digest \
//     -H "Authorization: Bearer $CRON_SECRET" >> /var/log/loneos-crons.log 2>&1
//
//   POST            → roda sync, monta relatório completo, envia ao grupo, loga.
//   POST ?dryRun=1  → monta a mensagem com dados reais mas NÃO envia (verificação).
//   POST ?force=1   → ignora a idempotência do dia (reenvia).
//   GET             → health/status (conexão Evolution, grupo, idade do sync, último digest).

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { sendEmail } from "@/lib/email/emailService";
import { requireCron } from "@/lib/api/cron-guard";
import { runBalanceSync, getAlertSettings } from "@/lib/traffic/sync-core";
import {
  buildDigestMessage, countBySeverity, buildRunHeader, buildAccountMessage, sortBySeverity,
  buildGreensSummary, buildCadastroSection, type PendenciaCadastro,
} from "@/lib/budgets/alert-engine";
import { isEvolutionConfigured, checkInstance, sendGroupText } from "@/lib/whatsapp/evolution";

/**
 * Cliente com conta de anúncio mas cadastro incompleto (verba R$ 0 ou sem gestor). Roberto (23/09):
 * "se o cliente tiver com zero de verba, tem que ficar soltando um alerta". Sem verba, o alerta de
 * saldo calcula "% da verba" contra zero e nunca acerta; sem gestor, ninguém é cobrado pelo resultado.
 */
async function secaoCadastro(accounts: { clientId?: string; avgDailySpend: number | null }[]): Promise<string> {
  try {
    const { data } = await supabaseAdmin
      .from("clients")
      .select("id, name, nome_fantasia, monthly_budget, assigned_traffic")
      .eq("active", true).is("churned_at", null).is("draft_status", null)
      .not("meta_ad_account_id", "is", null);
    if (!data?.length) return "";
    const gastoPorCliente = new Map(accounts.filter((a) => a.clientId).map((a) => [a.clientId as string, a.avgDailySpend]));
    const pendencias: PendenciaCadastro[] = [];
    for (const c of data) {
      if (/\(teste\)|🧪/i.test((c.name as string) ?? "")) continue;
      const falta: PendenciaCadastro["falta"] = [];
      if (!c.monthly_budget || Number(c.monthly_budget) <= 0) falta.push("verba");
      if (!((c.assigned_traffic as string) ?? "").trim()) falta.push("gestor");
      if (falta.length) pendencias.push({
        clientName: (c.nome_fantasia as string) || (c.name as string),
        falta, avgDailySpend: gastoPorCliente.get(c.id as string) ?? null,
      });
    }
    return buildCadastroSection(pendencias);
  } catch {
    return ""; // cobrança de cadastro nunca derruba o digest de saldo
  }
}

const ADMIN_EMAIL = "lonemidiamkt@gmail.com";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Intervalo entre mensagens no modo conta-a-conta (evita flood/rate-limit).
const PER_ACCOUNT_DELAY_MS = 1200;

function todayKeyBRT(): string {
  // en-CA => "YYYY-MM-DD"
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}

async function notifyAdminFailure(subject: string, detail: string) {
  try {
    await sendEmail({
      to: ADMIN_EMAIL,
      subject: `[Lone OS] ${subject}`,
      html: `<p>${subject}</p><pre>${detail.replace(/[<>]/g, "")}</pre>`,
      templateName: "budget_digest_alert",
    });
  } catch (e) {
    console.error("[budget-digest] Falha ao enviar e-mail de fallback:", e);
  }
}

// ── POST: monta e envia o digest ─────────────────────────────

export async function POST(req: NextRequest) {
  const denied = requireCron(req);
  if (denied) return denied;

  const url = new URL(req.url);
  const dryRun = url.searchParams.get("dryRun") === "1";
  const force = url.searchParams.get("force") === "1";
  const dateKey = todayKeyBRT();

  try {
    const settings = await getAlertSettings();

    if (!settings.enabled) {
      return NextResponse.json({ ok: true, status: "disabled", message: "Alertas desativados em agency_settings" });
    }

    // Idempotência: 1 digest por dia (salvo dryRun/force).
    if (!dryRun && !force) {
      const { data: already } = await supabaseAdmin
        .from("budget_digest_log")
        .select("id")
        .eq("date_key", dateKey)
        .eq("status", "sent")
        .limit(1);
      if (already && already.length > 0) {
        return NextResponse.json({ ok: true, status: "skipped", message: "Digest já enviado hoje" });
      }
    }

    // Sync fresco (sem disparo em tempo real — o digest já cobre tudo).
    const sync = await runBalanceSync({ settings, dispatchRealtimeAlerts: false });

    if (sync.tokenMissing) {
      if (!dryRun) {
        await supabaseAdmin.from("budget_digest_log").insert({
          date_key: dateKey, status: "failed", error: "Token Meta ausente/expirado",
        });
        await notifyAdminFailure("Digest de saldos falhou", "Token Meta ausente ou expirado — sync não rodou.");
      }
      return NextResponse.json({ ok: false, status: "failed", error: "Token Meta ausente/expirado" }, { status: 200 });
    }

    const counts = countBySeverity(sync.accounts);

    // Modo de entrega: ?mode= sobrescreve o setting (útil p/ preview/dry-run).
    const modeParam = url.searchParams.get("mode");
    // "pdf" é o padrão desde 02/09: um documento no lugar de uma mensagem por conta.
    const mode = modeParam === "per_account" || modeParam === "digest" || modeParam === "pdf"
      ? modeParam
      : "pdf";

    // Verdes (ok): só vão na SEXTA (ou ?greens=summary), num resumo consolidado.
    // Seg/qua → só contas que precisam de ação (crítico/atenção/erro de sync).
    const weekday = new Date().toLocaleDateString("en-US", { timeZone: "America/Sao_Paulo", weekday: "short" });
    const greensParam = url.searchParams.get("greens");
    const includeGreens = greensParam === "summary" ? true : greensParam === "none" ? false : weekday === "Fri";

    // Lista de mensagens a enviar:
    //   digest      → 1 mensagem consolidada
    //   per_account → cabeçalho + 1 msg por conta com problema (+ resumo verde na sexta)
    let messages: string[];
    if (mode === "per_account") {
      const sorted = sortBySeverity(sync.accounts);
      const alertas = sorted.filter((a) => ["critical", "warning", "error"].includes(a.alert.severity));
      const greens = sorted.filter((a) => a.alert.severity === "ok");
      messages = [buildRunHeader(sync.accounts), ...alertas.map(buildAccountMessage)];
      if (includeGreens && greens.length > 0) messages.push(buildGreensSummary(greens));
      const cad = await secaoCadastro(sync.accounts);
      if (cad) messages.push(cad.trimStart());
    } else {
      messages = [buildDigestMessage(sync.accounts) + (await secaoCadastro(sync.accounts))];
    }

    if (dryRun) {
      await supabaseAdmin.from("budget_digest_log").insert({
        date_key: dateKey, status: "dry_run", severity_counts: counts,
        message: `[${mode}] ${messages.length} mensagem(ns)`,
      });
      return NextResponse.json({ ok: true, status: "dry_run", mode, counts, messageCount: messages.length, messages });
    }

    // ── MODO PDF: um documento no lugar de N mensagens ──────────────────────
    //
    // Roberto (02/09): "por que você não cria um PDF e envia mostrando pro gestor de tráfego, em vez
    // de mandar vários, que fica tudo poluído?". No per_account, uma segunda com 8 contas no
    // vermelho vira 9 mensagens seguidas no grupo — e o time rola sem ler. A mesma informação cabe
    // numa página, ordenada pelo que precisa de ação, com o total que ninguém somava de cabeça.
    // ?baixar=1 devolve o PDF sem enviar — é como se confere o documento antes que ele chegue no
    // grupo. Vale para o dryRun também: gerar e olhar não é efeito colateral.
    const baixar = url.searchParams.get("baixar") === "1";
    if (mode === "pdf" && (baixar || (settings.groupJid && !dryRun))) {
      const { saldosPdfHtml, legendaSaldos } = await import("@/lib/reports/saldosPdf");
      const { htmlToPdf } = await import("@/lib/traffic/renderPdf");
      const { loadLoneLogo } = await import("@/lib/cs/roteiro-pdf");
      const { csSendGroupDocument } = await import("@/lib/cs/notify");
      const { responsavelDeTrafego } = await import("@/lib/cs/mencao");

      const logo = await loadLoneLogo().catch(() => "");
      const quando = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "long", year: "numeric" });
      const pdf = await htmlToPdf(saldosPdfHtml(sync.accounts, logo, quando));

      if (baixar) {
        if (!pdf.ok || !pdf.buffer) return NextResponse.json({ error: pdf.error }, { status: 500 });
        return new NextResponse(new Uint8Array(pdf.buffer), {
          headers: { "content-type": "application/pdf", "content-disposition": "inline; filename=\"saldos.pdf\"" },
        });
      }

      if (pdf.ok && pdf.buffer && settings.groupJid) {
        // Saldo zerado é trabalho de alguém, não informação solta no grupo. A menção vai pra quem
        // responde pelo tráfego — descoberto no cadastro, não fixado aqui.
        const gestor = await responsavelDeTrafego().catch(() => ({ trecho: "", jids: [], notifica: false }));
        const legenda = gestor.trecho
          ? `${gestor.trecho}\n${legendaSaldos(sync.accounts)}`
          : legendaSaldos(sync.accounts);

        const r = await csSendGroupDocument(
          settings.groupJid, pdf.buffer.toString("base64"),
          `Saldos ${new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }).replace(/\//g, "-")}.pdf`,
          legenda, "application/pdf", gestor.jids,
        );
        await supabaseAdmin.from("budget_digest_log").insert({
          date_key: dateKey, status: r.ok ? "sent" : "failed", severity_counts: counts,
          message: "[pdf] 1 documento", error: r.ok ? null : (r.error ?? "envio falhou"),
        });
        if (r.ok) {
          // O PDF já mostrou as contas no vermelho: o sync de saldo logo depois não manda outro com as mesmas.
          const { marcarAlertasComoAvisados } = await import("@/lib/traffic/sync-core");
          const marcadas = await marcarAlertasComoAvisados(sync.accounts, settings, new Date().toISOString()).catch(() => 0);
          return NextResponse.json({ ok: true, status: "sent", mode: "pdf", counts, sent: 1, marcadas });
        }
        // PDF falhou no envio: cai pro texto em vez de ficar em silêncio — saldo zerado é urgente.
        console.error("[budget-digest] PDF falhou, caindo pro texto:", r.error);
      } else {
        console.error("[budget-digest] geração do PDF falhou, caindo pro texto:", pdf.error);
      }
    }

    if (!settings.groupJid) {
      await supabaseAdmin.from("budget_digest_log").insert({
        date_key: dateKey, status: "failed", severity_counts: counts,
        message: `[${mode}]`, error: "Grupo (traffic_alert_group_jid) não configurado",
      });
      await notifyAdminFailure("Digest de saldos não enviado", "traffic_alert_group_jid vazio em agency_settings.");
      return NextResponse.json({ ok: false, status: "failed", error: "Grupo não configurado", counts }, { status: 200 });
    }

    // Envia 1 (digest) ou N (per_account) mensagens, com delay entre elas.
    let sent = 0;
    let failed = 0;
    let firstError: string | null = null;
    for (let i = 0; i < messages.length; i++) {
      const res = await sendGroupText(settings.groupJid, messages[i]);
      if (res.ok) sent++;
      else { failed++; firstError ??= res.error ?? "erro desconhecido"; }
      if (i < messages.length - 1) await sleep(PER_ACCOUNT_DELAY_MS);
    }

    if (sent === 0) {
      await supabaseAdmin.from("budget_digest_log").insert({
        date_key: dateKey, status: "failed", severity_counts: counts,
        message: `[${mode}] 0/${messages.length} enviadas`,
        error: firstError ?? "Falha no envio Evolution",
      });
      await notifyAdminFailure(
        "Digest de saldos falhou no envio",
        `Evolution retornou erro: ${firstError ?? "desconhecido"} (modo ${mode}).`,
      );
      return NextResponse.json({ ok: false, status: "failed", mode, error: firstError, counts }, { status: 200 });
    }

    await supabaseAdmin.from("budget_digest_log").insert({
      date_key: dateKey, status: "sent", severity_counts: counts,
      message: `[${mode}] enviadas ${sent}/${messages.length}`,
      error: failed > 0 ? `${failed} falharam (${firstError})` : null,
    });

    return NextResponse.json({ ok: true, status: "sent", mode, counts, sent, failed, total: messages.length });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[budget-digest] erro:", msg);
    if (!dryRun) {
      await supabaseAdmin.from("budget_digest_log").insert({ date_key: dateKey, status: "failed", error: msg });
      await notifyAdminFailure("Digest de saldos — exceção", msg);
    }
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

// ── GET: health/status (verificar esses erros num lugar só) ──

export async function GET(req: NextRequest) {
  const denied = requireCron(req);
  if (denied) return denied;

  const settings = await getAlertSettings();

  // Conexão Evolution
  let evolution: { configured: boolean; connected: boolean; state?: string; error?: string };
  if (!isEvolutionConfigured()) {
    evolution = { configured: false, connected: false, error: "env EVOLUTION_* ausente" };
  } else {
    const check = await checkInstance();
    evolution = check.ok
      ? { configured: true, connected: !!check.data?.connected, state: check.data?.state }
      : { configured: true, connected: false, error: check.error };
  }

  // Idade do último sync
  const { data: lastSync } = await supabaseAdmin
    .from("ad_accounts")
    .select("last_synced_at")
    .order("last_synced_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  const lastSyncedAt = lastSync?.last_synced_at ?? null;
  const syncAgeMin = lastSyncedAt
    ? Math.round((Date.now() - new Date(lastSyncedAt).getTime()) / 60000)
    : null;

  // Último digest
  const { data: lastDigest } = await supabaseAdmin
    .from("budget_digest_log")
    .select("date_key, status, severity_counts, sent_at, error")
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  // Contas em alerta agora (a partir do último sync salvo)
  const { count: criticalCount } = await supabaseAdmin
    .from("ad_accounts")
    .select("id", { count: "exact", head: true })
    .eq("account_status", 1)
    .lte("last_balance", 0);

  const ready =
    settings.enabled && !!settings.groupJid && evolution.configured && evolution.connected;

  return NextResponse.json({
    ready,
    settings: {
      enabled: settings.enabled,
      groupConfigured: !!settings.groupJid,
      warningPct: settings.warningPct,
      criticalPct: settings.criticalPct,
    },
    evolution,
    lastSync: { at: lastSyncedAt, ageMinutes: syncAgeMin },
    accountsZeroedNow: criticalCount ?? 0,
    lastDigest: lastDigest ?? null,
  });
}
