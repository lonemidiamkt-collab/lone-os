// Roberto (14/12/2026): saldo e avisos do tráfego só em PDF — nunca uma mensagem por conta.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { docs, textos, pdf } = vi.hoisted(() => ({
  docs: [] as { jid: string; arquivo: string; legenda: string }[],
  textos: [] as { jid: string; texto: string }[],
  pdf: { ok: true as boolean },
}));

vi.mock("@/lib/reports/saldosPdf", () => ({ saldosPdfHtml: (c: { clientName: string }[]) => `<html>${c.map((x) => x.clientName).join(",")}</html>` }));
vi.mock("@/lib/traffic/renderPdf", () => ({
  htmlToPdf: async () => (pdf.ok ? { ok: true, buffer: Buffer.from("pdf") } : { ok: false, error: "chromium caiu" }),
}));
vi.mock("@/lib/cs/roteiro-pdf", () => ({ loadLoneLogo: async () => "" }));
vi.mock("@/lib/cs/mencao", () => ({ responsavelDeTrafego: async () => ({ trecho: "@Julio", jids: ["julio@s.whatsapp.net"] }) }));
vi.mock("@/lib/cs/notify", () => ({
  csSendGroupDocument: async (jid: string, _b: string, arquivo: string, legenda: string) => { docs.push({ jid, arquivo, legenda }); return { ok: true }; },
  csSendGroupText: async (jid: string, texto: string) => { textos.push({ jid, texto }); return { ok: true }; },
}));

import { enviarAlertaDeSaldoEmPdf, legendaAlertaSaldo, separarTitulo } from "@/lib/traffic/saldo-em-pdf";
import type { DigestAccount } from "@/lib/budgets/alert-engine";

const conta = (nome: string, severity: "critical" | "warning") => ({ clientName: nome, alert: { severity } }) as unknown as DigestAccount;
const nove = ["Bazar Ribeiro Saquarema", "Bruno Tintas Iguaba", "EDUMAR AUTO PEÇAS", "UNAFER", "Body Skin Araruama", "BAZAR RIBEIRO", "Óticas Rhodrigo", "Lagos padrão", "Reformar"]
  .map((n, i) => conta(n, i === 8 ? "warning" : "critical"));

beforeEach(() => { docs.length = 0; textos.length = 0; pdf.ok = true; });

describe("alerta de saldo em PDF", () => {
  it("as 9 contas das 08:01 viram UM PDF com menção ao gestor — nenhum texto", async () => {
    const r = await enviarAlertaDeSaldoEmPdf("trafego@g.us", nove, new Date("2026-12-14T11:01:00Z"), "texto reserva");
    expect(r).toMatchObject({ ok: true, formato: "pdf" });
    expect(docs).toHaveLength(1);
    expect(docs[0].arquivo).toBe("Saldo critico 14-12-2026.pdf");
    expect(docs[0].legenda).toMatch(/^@Julio\n🚨 \*Saldo crítico agora\* — 8 precisam de recarga · 1 acabando\./);
    expect(textos).toHaveLength(0);
  });

  it("PDF que não renderiza: sai UM texto com a lista inteira (aviso não some)", async () => {
    pdf.ok = false;
    const r = await enviarAlertaDeSaldoEmPdf("trafego@g.us", nove, new Date(), "🚨 A\n\n🚨 B");
    expect(r).toMatchObject({ ok: true, formato: "texto" });
    expect(docs).toHaveLength(0);
    expect(textos).toHaveLength(1);
    expect(textos[0].texto).toMatch(/O PDF falhou; segue a lista\./);
    expect(textos[0].texto).toMatch(/🚨 A\n\n🚨 B/);
  });

  it("nada para avisar: não manda nada", async () => {
    expect(await enviarAlertaDeSaldoEmPdf("trafego@g.us", [])).toMatchObject({ ok: true });
    expect(docs.length + textos.length).toBe(0);
  });
});

describe("textos puros", () => {
  it("legenda: uma conta no singular e no máximo 4 nomes", () => {
    expect(legendaAlertaSaldo([conta("UNAFER", "critical")])).toMatch(/1 precisa de recarga\.\nUNAFER\./);
    expect(legendaAlertaSaldo(nove)).toMatch(/e mais 5\./);
  });
  it("título do PDF sai da 1ª linha, sem asterisco nem emoji", () => {
    expect(separarTitulo("*3 contas ativas sem gasto hoje* (leitura das 14:05)\n• A\n• B"))
      .toEqual({ titulo: "3 contas ativas sem gasto hoje (leitura das 14:05)", corpo: "• A\n• B" });
    expect(separarTitulo("⚠️ *Verba do mês acabando*\n• X").titulo).toBe("Verba do mês acabando");
  });
});
