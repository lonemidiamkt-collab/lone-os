// lib/traffic/saldo-em-pdf.ts — alerta de saldo e de conta parada sai em UM PDF, nunca uma mensagem por conta.
//
// Roberto (14/12/2026), com print do grupo: "saldo e diagnóstico não é mais para enviar em texto,
// somente em PDF ... a regra é transformar tudo em PDF organizado". O resumo das 8h já era PDF, mas o
// sync de saldo a cada 2 h e os alertas urgentes de terça/quinta mandavam um "🚨 SALDO CRÍTICO" por
// conta — 9 mensagens seguidas às 08:01, logo depois do PDF.
//
// Agora cada rodada junta o que tem para avisar num documento só, com a mesma página do resumo de
// saldos (lib/reports/saldosPdf.ts). Se o PDF não renderizar, sai UM texto com a lista inteira:
// aviso de saldo zerado que some é pior que aviso fora do formato (docs/ERRO_RECUPERAVEL.md).

import type { DigestAccount } from "@/lib/budgets/alert-engine";

export interface ResultadoPdfDeAviso {
  ok: boolean;
  formato: "pdf" | "texto";
  /** Pode ter saído (timeout do WhatsApp): quem chamou não deve reenviar às cegas. */
  incerto?: boolean;
  error?: string;
}

function diaBRT(agora: Date): string {
  return agora.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }).replace(/\//g, "-");
}

/** A legenda curta do PDF de alerta. Pura. */
export function legendaAlertaSaldo(contas: Pick<DigestAccount, "clientName" | "alert">[], titulo = "Saldo crítico agora"): string {
  const criticas = contas.filter((c) => c.alert.severity === "critical").length;
  const atencao = contas.length - criticas;
  const partes = [
    criticas ? `${criticas} ${criticas === 1 ? "precisa" : "precisam"} de recarga` : "",
    atencao ? `${atencao} acabando` : "",
  ].filter(Boolean).join(" · ");
  const nomes = contas.slice(0, 4).map((c) => c.clientName).join(", ");
  return `🚨 *${titulo}* — ${partes || `${contas.length} ${contas.length === 1 ? "conta" : "contas"}`}.\n` +
    `${nomes}${contas.length > 4 ? ` e mais ${contas.length - 4}` : ""}.\n` +
    "O PDF tem valor, gasto por dia e quanto dura cada uma.";
}

/** Manda os alertas de saldo desta rodada como um PDF (com menção ao gestor de tráfego). */
export async function enviarAlertaDeSaldoEmPdf(
  groupJid: string,
  contas: DigestAccount[],
  agora: Date = new Date(),
  textoReserva?: string,
): Promise<ResultadoPdfDeAviso> {
  if (!contas.length) return { ok: true, formato: "pdf" };
  const { saldosPdfHtml } = await import("@/lib/reports/saldosPdf");
  const { htmlToPdf } = await import("@/lib/traffic/renderPdf");
  const { loadLoneLogo } = await import("@/lib/cs/roteiro-pdf");
  const { csSendGroupDocument } = await import("@/lib/cs/notify");
  const { responsavelDeTrafego } = await import("@/lib/cs/mencao");

  const gestor = await responsavelDeTrafego().catch(() => ({ trecho: "", jids: [] as string[] }));
  const legenda = `${gestor.trecho ? `${gestor.trecho}\n` : ""}${legendaAlertaSaldo(contas)}`;
  try {
    const logo = await loadLoneLogo().catch(() => "");
    const quando = agora.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "long", hour: "2-digit", minute: "2-digit" });
    const pdf = await htmlToPdf(saldosPdfHtml(contas, logo, quando));
    if (pdf.ok && pdf.buffer) {
      const r = await csSendGroupDocument(
        groupJid, pdf.buffer.toString("base64"), `Saldo critico ${diaBRT(agora)}.pdf`, legenda, "application/pdf", gestor.jids,
      );
      if (r.ok || r.incerto) return { ok: r.ok, formato: "pdf", incerto: r.incerto, error: r.error };
      console.error("[saldo-em-pdf] envio do PDF falhou, vai em texto:", r.error);
    } else {
      console.error("[saldo-em-pdf] PDF não renderizou, vai em texto:", pdf.error);
    }
  } catch (e) {
    console.error("[saldo-em-pdf] erro no PDF, vai em texto:", e instanceof Error ? e.message : e);
  }
  // Reserva: UMA mensagem com tudo, nunca uma por conta.
  const { csSendGroupText } = await import("@/lib/cs/notify");
  const texto = `${legenda.replace("O PDF tem valor, gasto por dia e quanto dura cada uma.", "_O PDF falhou; segue a lista._")}\n\n${textoReserva ?? ""}`.trim();
  const r = await csSendGroupText(groupJid, texto, undefined, { origem: "saldo-alerta", destino: "interno" }, gestor.jids);
  return { ok: r.ok, formato: "texto", incerto: r.incerto, error: r.error };
}

/** Alertas operacionais urgentes (terça/quinta) num PDF só, pelo mesmo caminho dos avisos internos. */
export async function enviarUrgentesEmPdf(
  groupJid: string,
  itens: { cliente: string; motivos: string[] }[],
): Promise<ResultadoPdfDeAviso> {
  const { enviarAviso } = await import("@/lib/cs/enviar-aviso");
  const { responsavelDeTrafego } = await import("@/lib/cs/mencao");
  const gestor = await responsavelDeTrafego().catch(() => ({ trecho: "", jids: [] as string[] }));
  const texto = itens.map((i) => [`*${i.cliente}*`, ...i.motivos.map((m) => `• ${m}`)].join("\n")).join("\n\n");
  const nomes = itens.slice(0, 4).map((i) => i.cliente).join(", ");
  const r = await enviarAviso(groupJid, texto, {
    titulo: "Contas paradas ou com problema",
    arquivo: "Contas com problema",
    resumo: `${gestor.trecho ? `${gestor.trecho} ` : ""}${itens.length} ${itens.length === 1 ? "conta precisa" : "contas precisam"} de ação: ${nomes}${itens.length > 4 ? ` e mais ${itens.length - 4}` : ""}.`,
    mencionados: gestor.jids,
    forcar: "pdf",
  }, { origem: "urgent-alerts", destino: "interno" });
  return { ok: r.ok, formato: r.formato, error: r.error };
}

/** Título do PDF a partir da 1ª linha do aviso ("*3 contas ativas sem gasto hoje* (leitura das 14:05)"). Pura. */
export function separarTitulo(texto: string): { titulo: string; corpo: string } {
  const [primeira, ...resto] = (texto ?? "").split("\n");
  const titulo = primeira.replace(/[*_]/g, "").replace(/^[^\p{L}\p{N}]+/u, "").trim() || "Aviso do tráfego";
  return { titulo: titulo.slice(0, 120), corpo: resto.join("\n").trim() || primeira };
}

/** Aviso do tráfego que já vinha montado em texto: sai como PDF, com a 1ª linha como título e legenda. */
export async function avisoDoTrafegoEmPdf(
  jid: string, texto: string, origem: string, mencionados: string[] = [],
): Promise<ResultadoPdfDeAviso> {
  const { enviarAviso } = await import("@/lib/cs/enviar-aviso");
  const { titulo, corpo } = separarTitulo(texto);
  const r = await enviarAviso(jid, corpo, { titulo, mencionados, forcar: "pdf" }, { origem, destino: "interno" });
  return { ok: r.ok, formato: r.formato, error: r.error };
}
