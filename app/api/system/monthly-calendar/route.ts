// app/api/system/monthly-calendar/route.ts
//
// Planejamento mensal nos GRUPOS DOS CLIENTES — "qual a promoção do próximo mês?"
// + calendário (feriados/datas comemorativas) do mês SEGUINTE em PDF, pra equipe
// já desenvolver as artes e entregar o planejamento ao cliente.
//
// Regra de data: dispara no DIA 20; se 20 cair em fim de semana, envia no próximo
// dia útil (segunda). O cron cobre os dias 20,21,22 às 08:00 BRT e a rota só envia
// no "dia efetivo" do mês — idempotente por GRUPO/dia (não duplica). Cadastros que dividem o
// grupo (Bazar Ribeiro, Veneza) recebem UM calendário, com as lojas citadas juntas (21/10/2026).
//   0 11 20,21,22 * * cron-call.sh monthly-calendar POST
//
// Trava global: traffic_monthly_calendar_enabled (default false).
// Texto da legenda: agency_settings.monthly_calendar_message (placeholders
// {cliente} {mes} {Mes}); cai no DEFAULT_MESSAGE se vazio.
//   ?dryRun=1   → gera o PDF (preview no Storage) + lista quem receberia (NÃO envia)
//   ?force=1    → ignora a checagem de dia efetivo e a idempotência
//   ?clientId=X → só esse cliente (ignora a trava) — teste pontual
//   ?testJid=X  → envia o PDF+msg real p/ esse grupo (ex.: grupo interno) e retorna

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 800;

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { linkDaPrevia } from "@/lib/storage/link-da-previa";
import { sendEmail } from "@/lib/email/emailService";
import { requireCron } from "@/lib/api/cron-guard";
import {
  selectActiveClientsWithGroup, clientDisplayName,
} from "@/lib/traffic/weekly-report";
import { buildClientCalendarHtml } from "@/lib/holidays/client-calendar-html";
import { holidaysPdfFilename } from "@/lib/holidays/pdf-server";
import { htmlToPdf } from "@/lib/traffic/renderPdf";
import { sendMediaDocument } from "@/lib/whatsapp/evolution";
import { csSendGroupDocument } from "@/lib/cs/notify";
import { bloqueiaReenvio, erroParaLog, podeTrocarDeNumero } from "@/lib/whatsapp/desfecho-envio";
import { agruparPorGrupo, juntarNomes } from "@/lib/whatsapp/grupo-compartilhado";

import { conferirEAvisar } from "@/lib/cs/entregas";

/**
 * O calendário do mês passa a sair pelo LONINHO (decisão do Roberto, 27/07): a pergunta da
 * promoção é CONVERSA — quem manda precisa entender a resposta, e o agente lê o grupo.
 * Se o agente não estiver naquele grupo, cai pro número do gestor em vez de o cliente ficar sem.
 *
 * Só cai pro gestor quando é CERTO que não saiu (21/10/2026): o PDF que estoura os 60 s costuma ter
 * chegado, e mandar de novo pelo gestor punha dois calendários no grupo.
 */
async function enviarCalendario(jid: string, b64: string, fileName: string, caption: string) {
  const r = await csSendGroupDocument(jid, b64, fileName, caption);
  if (!podeTrocarDeNumero(r)) return r;
  return sendMediaDocument(jid, b64, fileName, caption);
}

const ADMIN_EMAIL = "lonemidiamkt@gmail.com";
const REPORTS_BUCKET = "reports";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const MONTH_PT = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

const DEFAULT_MESSAGE =
  "Oi, {cliente}! 👋 {Mes} tá chegando!\n\n" +
  "Pra gente já adiantar as *artes* e montar o *planejamento do mês*, " +
  "qual vai ser a sua *promoção/oferta de {mes}*? 🎯\n\n" +
  "Mandei junto o *calendário de {mes}* com os feriados e datas comemorativas — " +
  "dá uma olhada que tem oportunidades boas. Assim que você passar a promo, " +
  "a gente desenvolve tudo e te entrega o planejamento. 🚀";

// ── Datas (tudo em BRT, sem depender do TZ do servidor) ──────────
/** Data de hoje em São Paulo como "YYYY-MM-DD". */
function dateKeyBRT(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
}
/** Primeiro dia útil >= 20 do mês (sáb→seg, dom→seg). */
function effectiveSendDay(year: number, month1to12: number): number {
  const dow20 = new Date(Date.UTC(year, month1to12 - 1, 20)).getUTCDay(); // 0=Dom..6=Sáb
  if (dow20 === 6) return 22; // sábado → segunda
  if (dow20 === 0) return 21; // domingo → segunda
  return 20;
}

// ── Config / idempotência ────────────────────────────────────────
async function calendarEnabled(): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("agency_settings").select("value").eq("key", "traffic_monthly_calendar_enabled").maybeSingle();
  return (data?.value ?? "false") === "true";
}
async function loadMessageTemplate(): Promise<string> {
  const { data } = await supabaseAdmin
    .from("agency_settings").select("value").eq("key", "monthly_calendar_message").maybeSingle();
  return (data?.value ?? "").trim() || DEFAULT_MESSAGE;
}
function renderCaption(tpl: string, cliente: string, mes: string): string {
  const Mes = mes.charAt(0).toUpperCase() + mes.slice(1);
  return tpl.replace(/\{cliente\}/g, cliente).replace(/\{Mes\}/g, Mes).replace(/\{mes\}/g, mes);
}
/** O GRUPO já recebeu o calendário hoje? Basta um cadastro do grupo ter recebido — ou ter envio
 *  incerto (pode ter chegado; reenviar às cegas é o que manda em dobro). Registro que não dá para
 *  ler volta `{ erro }` (01/12/2026): antes virava "não recebeu" e o calendário saía de novo. */
async function grupoJaRecebeu(clientIdsDoGrupo: string[], dateKey: string): Promise<boolean | { erro: string }> {
  const { data, error } = await supabaseAdmin
    .from("client_group_message_log")
    .select("status, error").in("client_id", clientIdsDoGrupo).eq("date_key", dateKey).eq("kind", "calendar").in("status", ["sent", "failed"]);
  if (error) return { erro: error.message };
  return (data ?? []).some((l) => bloqueiaReenvio(l as { status: string; error: string | null }));
}
/** Grava o desfecho pra CADA loja do grupo: todas receberam (ou não) o mesmo envio — e o sinal de
 *  "promoção do mês sem resposta" (lib/cs/mensagem-cliente.ts) lê o calendário por cliente. */
async function logMsg(clientIds: string[], dateKey: string, status: string, error?: string | null) {
  const { error: e } = await supabaseAdmin.from("client_group_message_log")
    .insert(clientIds.map((id) => ({ client_id: id, date_key: dateKey, kind: "calendar", status, error: error ?? null })));
  if (e) console.error(`[monthly-calendar] não registrou ${status} de ${clientIds.join(",")}:`, e.message);
}
async function notifyAdminFailure(subject: string, detail: string) {
  try {
    await sendEmail({
      to: ADMIN_EMAIL, subject: `[Lone OS] ${subject}`,
      html: `<p>${subject}</p><pre>${detail.replace(/[<>]/g, "")}</pre>`,
      templateName: "monthly_calendar_alert",
    });
  } catch (e) { console.error("[monthly-calendar] fallback e-mail falhou:", e); }
}

export async function POST(req: NextRequest) {
  const denied = requireCron(req);
  if (denied) return denied;

  const url = new URL(req.url);
  const dryRun = url.searchParams.get("dryRun") === "1";
  const force = url.searchParams.get("force") === "1";
  const onlyClientId = url.searchParams.get("clientId");
  const testJid = url.searchParams.get("testJid");
  const testName = url.searchParams.get("testName") || "equipe"; // nome usado no teste via testJid

  // Datas em BRT
  const dateKey = dateKeyBRT();
  const [y, mo, day] = dateKey.split("-").map(Number);
  const sendDay = effectiveSendDay(y, mo);
  const isSendDay = day === sendDay;
  // Mês ALVO do calendário = mês seguinte ao corrente
  const target = mo === 12 ? { year: y + 1, month: 1 } : { year: y, month: mo + 1 };
  const mesNome = MONTH_PT[target.month - 1];

  try {
    // Trava global (exceto dryRun / teste de 1 cliente / testJid)
    if (!dryRun && !onlyClientId && !testJid && !(await calendarEnabled())) {
      // `executado: false` (25/10/2026, auditoria 10.2): "Rodar agora" e o registro do cron dizem "não enviou".
      return NextResponse.json({
        ok: true, executado: false, motivo: "calendário mensal desligado (traffic_monthly_calendar_enabled = false)",
        status: "disabled", message: "traffic_monthly_calendar_enabled=false",
      });
    }

    // Só envia no dia efetivo (a menos de force/teste/dryRun)
    if (!force && !dryRun && !onlyClientId && !testJid && !isSendDay) {
      return NextResponse.json({
        ok: true, executado: false, esperado: true, motivo: `hoje não é o dia de envio — o deste mês é o dia ${sendDay}`,
        status: "skipped",
        message: `Hoje (${dateKey}) não é o dia de envio deste mês — dia efetivo = ${sendDay}.`,
      });
    }

    // Gera o calendário do mês alvo UMA vez (reusado por todos): HTML premium
    // (tema escuro, capa + página de cards) renderizado pelo chromium/browserless.
    const fileName = holidaysPdfFilename(target.year, target.month);
    const html = await buildClientCalendarHtml({ year: target.year, month: target.month, region: "BRASIL" });
    if (!html) {
      await notifyAdminFailure("Calendário mensal não gerado", `Sem datas para ${mesNome}/${target.year}.`);
      return NextResponse.json({ ok: false, status: "failed", error: "Sem datas no mês" }, { status: 200 });
    }
    const render = await htmlToPdf(html);
    if (!render.ok || !render.buffer) {
      await notifyAdminFailure("Calendário mensal não gerado", `htmlToPdf: ${render.error ?? "falha"} (${mesNome}/${target.year}).`);
      return NextResponse.json({ ok: false, status: "failed", error: render.error ?? "PDF não gerado" }, { status: 200 });
    }
    const pdf = render.buffer;

    // dryRun: salva preview no Storage e lista elegíveis (não envia nada)
    if (dryRun) {
      const path = `preview/${fileName}`;
      const up = await supabaseAdmin.storage.from(REPORTS_BUCKET).upload(path, pdf, { contentType: "application/pdf", upsert: true });
      // Bucket privado: link assinado de 7 dias (Fase 0, 0C — o link público dava 400). A prévia é só
      // um extra do dryRun: sem link, segue com previewUrl null e diz por quê.
      const link = up.error ? null : await linkDaPrevia(supabaseAdmin, REPORTS_BUCKET, path);
      const pub = link?.ok ? link.url : null;
      const previewErro = up.error ? `Storage: ${up.error.message}` : link && !link.ok ? link.erro : null;
      const clients = await selectActiveClientsWithGroup(onlyClientId);
      const withGroup = clients.filter((c) => c.whatsapp_group_jid);
      return NextResponse.json({
        ok: true, status: "dry_run", mes: `${mesNome}/${target.year}`,
        isSendDay, sendDay, dateKey, pdfBytes: pdf.length, previewUrl: pub, previewErro,
        eligible: withGroup.length,
        withGroup: withGroup.map(clientDisplayName),
        semGrupo: clients.filter((c) => !c.whatsapp_group_jid).map(clientDisplayName),
      });
    }

    const template = await loadMessageTemplate();

    // testJid: 1 envio real p/ um grupo (ex.: interno) — valida msg+PDF sem tocar clientes.
    // ?testName= define o nome do cliente simulado na legenda (default "equipe").
    if (testJid) {
      const res = await sendMediaDocument(testJid, pdf.toString("base64"), fileName, renderCaption(template, testName, mesNome));
      return NextResponse.json({ ok: res.ok, status: res.ok ? "test_sent" : "failed", testJid, testName, error: res.error ?? null });
    }

    // Envio real aos grupos dos clientes
    const clients = await selectActiveClientsWithGroup(onlyClientId);
    const withGroup = clients.filter((c) => c.whatsapp_group_jid);
    const semGrupo = clients.filter((c) => !c.whatsapp_group_jid).map(clientDisplayName);
    if (withGroup.length === 0) {
      return NextResponse.json({ ok: true, status: "skipped", message: "Nenhum cliente com grupo confirmado", semGrupo });
    }

    // UM ENVIO POR GRUPO (21/10/2026). O dedup era por cliente: Bazar Ribeiro Maricá e Saquarema,
    // que dividem o grupo, recebiam o calendário duas vezes — cada um com o próprio nome na legenda.
    // Agora o grupo recebe um só, citando as lojas juntas ("Oi, Bazar Ribeiro Maricá e Bazar
    // Ribeiro Saquarema!"). Mesma ideia do dedup por grupo do client-messages.
    let sent = 0, failed = 0, incertos = 0;
    const errors: string[] = [];
    const grupos = agruparPorGrupo(withGroup);
    for (let i = 0; i < grupos.length; i++) {
      const g = grupos[i];
      const ids = g.clientes.map((c) => c.id);
      const name = juntarNomes(g.clientes.map(clientDisplayName));
      const ja = force ? false : await grupoJaRecebeu(ids, dateKey);
      if (typeof ja === "object") {
        // Sem saber se já recebeu, não manda: duplicar no grupo do cliente é pior que reenviar depois.
        failed++; errors.push(`${name}: não consegui conferir se já tinha recebido (${ja.erro}) — não enviei`);
        continue;
      }
      if (ja) continue;
      const res = await enviarCalendario(g.jid, pdf.toString("base64"), fileName, renderCaption(template, name, mesNome));
      if (res.ok) { sent++; await logMsg(ids, dateKey, "sent"); }
      else {
        if (res.incerto) incertos++; else failed++;
        errors.push(`${name}: ${res.error}`);
        await logMsg(ids, dateKey, "failed", erroParaLog(res));
      }
      if (i < grupos.length - 1) await sleep(2500);
    }

    if (failed + incertos > 0) await notifyAdminFailure(`Calendário mensal (${mesNome}): ${failed} falha(s), ${incertos} incerto(s)`, errors.join("\n") || "—");

    // Confere no grupo interno quem ficou sem o calendário (o e-mail acima ninguém lê).
    const conferencia = onlyClientId ? null : await conferirEAvisar(
      "calendar", dateKey, withGroup.map((c) => ({ id: c.id, nome: clientDisplayName(c) })),
    );

    return NextResponse.json({
      ok: sent > 0, status: sent > 0 ? "sent" : "failed",
      mes: `${mesNome}/${target.year}`, sent, failed, incertos, grupos: grupos.length, lojas: withGroup.length,
      semGrupo, conferencia, errors,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[monthly-calendar] erro:", msg);
    await notifyAdminFailure("Calendário mensal — erro inesperado", msg);
    return NextResponse.json({ ok: false, status: "error", error: msg }, { status: 200 });
  }
}
