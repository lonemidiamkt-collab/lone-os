export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { requireCron } from "@/lib/api/cron-guard";
import { csSendGroupText } from "@/lib/cs/notify";
import { spNow, ymd, addDays, isBusinessDay } from "@/lib/cs/vigilancia";
import { resultadoDosEnvios, type FalhaEnvio } from "@/lib/automacoes/envios";
import { idsCobrados, tipoDaCobranca, separarQuemJaRecebeu } from "@/lib/tarefas/cobranca";

// POST /api/system/task-reminders — COBRANÇA de tarefas pelo Lone CS no grupo da Equipe.
// Regra (pedido do Roberto): véspera, dia do prazo e atrasadas; se estourar, cobra 1x/dia até marcarem como feita.
// ?preview = não posta.
//
// Só em DIA ÚTIL (seg a sex, fora feriado nacional, fuso de SP). O crontab chama todo dia (`0 12 * * *` e
// `0 13 * * *`, 9h e 10h BRT) e a cobrança saía no sábado e no domingo no grupo da equipe (01/12/2026, auditoria B13).
//
// No máximo UM PDF por pessoa por dia (01/12/2026, auditoria B14). Antes, véspera só entrava às 10h e o dedup era por
// tarefa: quem tinha atrasada e véspera recebia um PDF às 9h e outro às 10h. Agora tudo entra a partir das 9h, a
// rodada das 10h é repescagem de quem não recebeu, e o envio fica registrado por pessoa e dia
// (lib/tarefas/cobranca-registro.ts).

const primeiroNome = (n: string) => (n || "").trim().split(/\s+/)[0] || n;

export async function POST(req: NextRequest) {
  const denied = requireCron(req);
  if (denied) return denied;
  const previewOnly = req.nextUrl.searchParams.get("preview") !== null;

  const now = spNow();
  const hora = now.getHours();
  const hoje = ymd(now);
  const amanha = ymd(addDays(now, 1));
  const somenteLeitura = previewOnly || req.nextUrl.searchParams.get("baixar") === "1";

  // Fim de semana e feriado: não cobra nem fecha setup. Ensaio e download continuam valendo para conferir.
  if (!somenteLeitura && !(await isBusinessDay(now))) {
    return NextResponse.json({ ok: true, skip: "fora de dia útil", dia: hoje });
  }

  // O QUE JÁ SE RESOLVEU SAI ANTES DE VIRAR COBRANÇA (02/10). 43 das 45 tarefas cobradas eram
  // checklist de setup de cliente que já está no ar há meses ("venceu há 51 dias" da bio do Veneza,
  // que posta 8 vezes por mês). Ver lib/cs/setup-fechar.ts. Ensaio e download não gravam nada.
  const { fecharSetupResolvido } = await import("@/lib/cs/setup-fechar-server");
  const fechamento = await fecharSetupResolvido({ aplicar: !somenteLeitura });
  const resolvidas = new Set(fechamento.fechadas.map((f) => f.id));

  const { data: tasksBrutas, error } = await supabaseAdmin
    .from("tasks")
    // client_id entra pra resolver papel genérico → pessoa pelo responsável daquele cliente.
    .select("id, title, assigned_to, client_id, client_name, due_date, priority, status, last_reminded_at")
    .neq("status", "done")
    .not("due_date", "is", null);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const tasks = (tasksBrutas ?? []).filter((t) => !resolvidas.has(t.id as string));

  // O dedup diário impede cobrar duas vezes — e também impede CONFERIR o formato depois que a
  // cobrança do dia já saiu. `?forcar=1` só faz sentido junto de `?preview=1`, que não envia nada.
  // `forcar=1` reenvia mesmo já tendo cobrado hoje. É pedido explícito de quem chamou — o cron
  // nunca passa esse parâmetro, então a cobrança automática continua uma vez por dia.
  const ignorarDedup = req.nextUrl.searchParams.get("forcar") === "1";
  const jaLembradaHoje = (iso: string | null) =>
    !ignorarDedup && !!iso && ymd(spNow(new Date(iso))) === hoje;

  type Item = { id: string; tipo: "atrasada" | "hoje" | "vespera"; task: (typeof tasks)[number] };
  const aCobrar: Item[] = [];
  for (const t of tasks ?? []) {
    const due = (t.due_date as string)?.slice(0, 10);
    if (!due || jaLembradaHoje(t.last_reminded_at as string | null)) continue;
    const tipo = tipoDaCobranca(due, hoje, amanha, hora);
    if (tipo) aCobrar.push({ id: t.id as string, tipo, task: t });
  }

  if (aCobrar.length === 0) {
    return NextResponse.json({ ok: true, cobrar: 0, hora, hoje });
  }

  // Agrupa por PESSOA — resolvendo papel genérico antes.
  //
  // A lista saía com "Rodrigo" e "designer" como se fossem duas pessoas, cada uma com metade das
  // tarefas dele. Das tarefas abertas, 14 estavam em papel genérico e TODAS tinham cliente: o dono
  // real vem do responsável daquele cliente por área.
  const { resolverDonos } = await import("@/lib/cs/dono-tarefa");
  const donos = await resolverDonos(aCobrar.map((it) => ({
    id: it.id,
    assigned_to: it.task.assigned_to as string | null,
    client_id: it.task.client_id as string | null,
  })));

  const todasPorPessoa = new Map<string, Item[]>();
  for (const it of aCobrar) {
    // "sem dono" fica explícito: é pendência de cadastro, e escolher um nome faria a cobrança ir
    // para a pessoa errada.
    const p = donos.get(it.id) || "sem dono";
    (todasPorPessoa.get(p) ?? todasPorPessoa.set(p, []).get(p)!).push(it);
  }

  // Quem já recebeu a cobrança hoje não recebe outra (B14). As tarefas novas dela ficam sem marca e entram amanhã.
  const { quemJaRecebeuHoje, reservarEnvio, confirmarEnvio, liberarEnvio } = await import("@/lib/tarefas/cobranca-registro");
  const registro = ignorarDedup ? { chaves: new Set<string>(), avisos: [] as string[] } : await quemJaRecebeuHoje(hoje);
  const { aEnviar: porPessoa, jaCobrados } = separarQuemJaRecebeu(todasPorPessoa, registro.chaves);
  if (porPessoa.size === 0) {
    return NextResponse.json({ ok: true, cobrar: 0, ja_cobrados_hoje: jaCobrados, avisos_registro: registro.avisos, hora, hoje });
  }

  const rotulo = (tipo: Item["tipo"], due: string) =>
    tipo === "atrasada" ? `🔴 venceu ${due.slice(8, 10)}/${due.slice(5, 7)}`
      : tipo === "hoje" ? "🟡 vence hoje"
        : "🔔 vence amanhã";

  // ── O detalhe vai em PDF; no grupo fica só a manchete de cada um ────────────
  //
  // A mensagem antiga tinha 40+ linhas com tudo de todo mundo junto, e cada pessoa precisava caçar
  // a própria parte no meio da lista dos outros. Roberto: "seria melhor em PDF? separar por
  // funcionário e marcar eles".
  const { tarefasPdfHtml, tarefasPessoaPdfHtml, legendaPessoa } = await import("@/lib/reports/tarefasPdf");
  const { mencionar } = await import("@/lib/cs/mencao");

  const diasDe = (due: string) => Math.floor(
    (new Date(`${hoje}T12:00:00Z`).getTime() - new Date(`${due}T12:00:00Z`).getTime()) / 864e5,
  );

  const blocosPdf = [...porPessoa.entries()]
    .map(([pessoa, itens]) => ({
      pessoa: pessoa === "sem dono" ? "Sem dono (falta atribuir)" : primeiroNome(pessoa),
      pessoaOriginal: pessoa,
      tarefas: itens
        .map((it) => ({
          titulo: it.task.title as string,
          cliente: (it.task.client_name as string) || null,
          vencimento: (it.task.due_date as string).slice(0, 10),
          diasAtraso: diasDe((it.task.due_date as string).slice(0, 10)),
        }))
        .sort((a, b) => b.diasAtraso - a.diasAtraso),
    }))
    // Quem tem mais atraso primeiro — é onde o dia começa.
    .sort((a, b) => (b.tarefas[0]?.diasAtraso ?? 0) - (a.tarefas[0]?.diasAtraso ?? 0));

  // Menção de verdade: nome escrito não notifica ninguém.
  const mencoes = new Map<string, string>();
  const jidsTodos: string[] = [];
  for (const b of blocosPdf) {
    if (b.pessoaOriginal === "sem dono") continue;
    const m = await mencionar(b.pessoaOriginal).catch(() => ({ trecho: "", jids: [], notifica: false }));
    if (m.trecho) mencoes.set(b.pessoa, m.trecho);
    jidsTodos.push(...m.jids);
  }

  if (previewOnly) {
    return NextResponse.json({
      ok: true, cobrar: aCobrar.length, hora,
      ja_cobrados_hoje: jaCobrados,
      avisos_registro: registro.avisos,
      pessoas: blocosPdf.map((b) => ({ pessoa: b.pessoa, tarefas: b.tarefas.length, marcado: mencoes.has(b.pessoa) })),
      setup_resolvido: fechamento.fechadas.map((f) => `${f.cliente}: ${f.tarefa} — ${f.motivo}`),
      exemplo_legenda: blocosPdf[0] ? legendaPessoa(blocosPdf[0], mencoes.get(blocosPdf[0].pessoa) ?? "") : "",
    });
  }

  // ?baixar=1 devolve o PDF sem enviar. O mesmo parâmetro já pegou "0.0105 dias" no relatório de
  // saldos antes do documento chegar ao grupo — conferir antes é barato.
  const baixar = req.nextUrl.searchParams.get("baixar") === "1";
  if (baixar) {
    const { htmlToPdf } = await import("@/lib/traffic/renderPdf");
    const { loadLoneLogo } = await import("@/lib/cs/roteiro-pdf");
    const logo = await loadLoneLogo().catch(() => "");
    // O ?baixar= devolve o consolidado de propósito: serve pra conferir tudo de uma vez antes de
    // mandar. Quem recebe no grupo recebe o seu, separado.
    const soDe = req.nextUrl.searchParams.get("pessoa");
    const alvo = soDe ? blocosPdf.filter((b) => b.pessoa.toLowerCase().includes(soDe.toLowerCase())) : blocosPdf;
    if (!alvo.length) return NextResponse.json({ error: `ninguém com "${soDe}"` }, { status: 404 });
    const html = soDe && alvo.length === 1
      ? tarefasPessoaPdfHtml(alvo[0], logo, hoje)
      : tarefasPdfHtml(alvo, logo, hoje);
    const pdf = await htmlToPdf(html);
    if (!pdf.ok || !pdf.buffer) return NextResponse.json({ error: pdf.error }, { status: 500 });
    return new NextResponse(new Uint8Array(pdf.buffer), {
      headers: { "content-type": "application/pdf", "content-disposition": 'inline; filename="tarefas.pdf"' },
    });
  }

  // 25/10/2026 (auditoria 13.2): `last_reminded_at` só para quem RECEBEU a cobrança. Antes marcava todas — inclusive
  // as de quem o envio falhou —, e a rodada das 10h não tentava de novo: a cobrança sumia até o dia seguinte. E sem
  // grupo configurado nada saía e a rotina respondia ok:true.
  const dest = process.env.CS_TEAM_GROUP_JID || process.env.CS_INTERNAL_GROUP_JID;
  if (!dest) {
    return NextResponse.json({
      ok: false, cobrar: aCobrar.length, hora,
      erro: "CS_TEAM_GROUP_JID (ou CS_INTERNAL_GROUP_JID) não configurado — nenhuma cobrança saiu e nenhuma tarefa foi marcada como cobrada.",
    });
  }
  const enviados: string[] = [];
  const porTexto: string[] = [];
  const incertos: string[] = [];
  const falhas: FalhaEnvio[] = [];
  const receberam = new Set<string>();
  const avisosRegistro = [...registro.avisos];

  {
    const { htmlToPdf } = await import("@/lib/traffic/renderPdf");
    const { loadLoneLogo } = await import("@/lib/cs/roteiro-pdf");
    const { csSendGroupDocument } = await import("@/lib/cs/notify");
    const logo = await loadLoneLogo().catch(() => "");

    // UM PDF POR PESSOA. Roberto: "o pdf poderia ser separado por pessoa".
    //
    // O documento único já era melhor que a mensagem de 40 linhas, mas ainda obrigava cada um a
    // rolar pela lista dos outros até achar a própria parte. São mais mensagens no grupo — e é o
    // oposto do que ele pediu antes sobre volume — mas a diferença é que cada uma tem UM
    // destinatário e é curta. O que cansa não é a quantidade de mensagens, é ler o que não é seu.
    for (const b of blocosPdf) {
      // Reserva ANTES de enviar: rodada repetida ou simultânea que chegue depois bate na reserva e não manda de novo.
      const reserva = ignorarDedup ? { estado: "sem_registro" as const } : await reservarEnvio(hoje, b.pessoaOriginal, b.tarefas.length);
      if (reserva.estado === "ja_enviado") { jaCobrados.push(b.pessoaOriginal); continue; }
      if (reserva.estado === "sem_registro" && "erro" in reserva && reserva.erro) {
        avisosRegistro.push(`reserva de ${b.pessoa} não gravou (${reserva.erro})`);
      }
      const reservado = reserva.estado === "reservado";

      const primeiro = b.pessoaOriginal === "sem dono" ? "" : b.pessoa;
      const m = primeiro
        ? await mencionar(b.pessoaOriginal).catch(() => ({ trecho: "", jids: [], notifica: false }))
        : { trecho: "", jids: [] as string[], notifica: false };

      const arquivo = `${b.pessoa.replace(/[^\p{L}\p{N} -]/gu, "").trim() || "Tarefas"} — ${hoje.split("-").reverse().join("-")}.pdf`;
      const legenda = legendaPessoa(b, m.trecho);

      try {
        const pdf = await htmlToPdf(tarefasPessoaPdfHtml(b, logo, hoje));
        if (!pdf.ok || !pdf.buffer) throw new Error(pdf.error ?? "render falhou");

        const envio = await csSendGroupDocument(
          dest, pdf.buffer.toString("base64"), arquivo, legenda, "application/pdf", m.jids,
        );
        // "Incerto" = a Evolution respondeu erro genérico mas pode ter entregue: conta como cobrado para a rodada
        // das 10h não repetir, e vai listado na resposta.
        if (envio.ok) { enviados.push(b.pessoa); receberam.add(b.pessoaOriginal); }
        else if (envio.incerto) { incertos.push(b.pessoa); receberam.add(b.pessoaOriginal); }
        else throw new Error(envio.error ?? "envio falhou");
        if (reservado) {
          const e = await confirmarEnvio(hoje, b.pessoaOriginal, envio.ok ? "pdf" : "incerto");
          if (e) avisosRegistro.push(`registro de ${b.pessoa}: ${e}`);
        }
      } catch (e) {
        // Cobrança que some porque o render caiu é pior que cobrança feia: manda o texto.
        const motivoPdf = (e instanceof Error ? e.message : String(e)).slice(0, 80);
        const t = await csSendGroupText(dest, legenda, undefined, { origem: "task-reminders", destino: "interno" }, m.jids)
          .catch((err: unknown) => ({ ok: false as const, error: String(err), incerto: false }));
        if (t.ok) { porTexto.push(b.pessoa); receberam.add(b.pessoaOriginal); }
        else if (t.incerto) { incertos.push(b.pessoa); receberam.add(b.pessoaOriginal); }
        else falhas.push({ alvo: b.pessoa, erro: `PDF: ${motivoPdf}; texto: ${(t.error ?? "não saiu").slice(0, 80)}` });
        if (reservado) {
          // Recebeu por texto: o registro fica. Não recebeu nada: a reserva sai e a rodada das 10h tenta de novo.
          const e = receberam.has(b.pessoaOriginal)
            ? await confirmarEnvio(hoje, b.pessoaOriginal, t.ok ? "texto" : "incerto")
            : await liberarEnvio(hoje, b.pessoaOriginal);
          if (e) avisosRegistro.push(`registro de ${b.pessoa}: ${e}`);
        }
      }
      // Respiro entre documentos: a fila da Evolution engasga com envios colados.
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  // Marca last_reminded_at (dedup 1x/dia) SÓ do que saiu. O que falhou fica sem marca e a próxima rodada tenta.
  const cobradas = idsCobrados(aCobrar.map((it) => ({ id: it.id, pessoa: donos.get(it.id) || "sem dono" })), receberam);
  if (cobradas.length) {
    const nowIso = new Date().toISOString();
    const { error: eMarca } = await supabaseAdmin.from("tasks").update({ last_reminded_at: nowIso }).in("id", cobradas);
    if (eMarca) falhas.push({ alvo: "marca de cobrança", erro: `${eMarca.message} — a próxima rodada pode cobrar de novo` });
  }

  return NextResponse.json({
    ...resultadoDosEnvios(falhas),
    cobrado: cobradas.length,
    a_cobrar: aCobrar.length,
    pdfs_enviados: enviados,
    por_texto: porTexto,
    incertos,
    ja_cobrados_hoje: jaCobrados,
    avisos_registro: avisosRegistro,
    hora,
  });
}
