// @vitest-environment node
// tests/relatorio-pelo-agente.test.ts — 30/11/2026. O número do gestor caiu em 24/11 (aparelho removido
// no celular) e o PDF de segunda não tinha para onde cair. Roberto autorizou: gestor fora → agente.
//  · gestor vivo: sai pelo gestor; falha CERTA cai para o agente; incerta não troca (duplicaria);
//  · gestor fora: direto pelo agente (sem travar 60 s e voltar incerto);
//  · ?refazer=1 passa pela trava do dia e respeita quem já recebeu.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const envio = vi.hoisted(() => ({
  gestor: { ok: true } as { ok: boolean; error?: string; incerto?: boolean },
  agente: { ok: true } as { ok: boolean; error?: string; incerto?: boolean },
  chamadas: [] as string[],
}));
vi.mock("@/lib/whatsapp/evolution", () => ({ sendMediaDocument: async () => { envio.chamadas.push("gestor"); return envio.gestor; } }));
vi.mock("@/lib/cs/notify", () => ({ csSendGroupDocument: async () => { envio.chamadas.push("agente"); return envio.agente; } }));

const { enviarRelatorioPdf } = await import("@/lib/whatsapp/relatorio-envio");
const pedido = (gestorVivo: boolean) => ({ jid: "1203@g.us", base64: "UERG", fileName: "relatorio-loja-exemplo.pdf", legenda: "bom dia", gestorVivo });

beforeEach(() => { envio.gestor = { ok: true }; envio.agente = { ok: true }; envio.chamadas.length = 0; });

describe("por qual número sai o relatório", () => {
  it("gestor vivo e envio ok: só o gestor", async () => {
    expect(await enviarRelatorioPdf(pedido(true))).toEqual({ ok: true, error: undefined, incerto: undefined, via: "gestor" });
    expect(envio.chamadas).toEqual(["gestor"]);
  });

  it("gestor vivo mas recusou (certo que não saiu): cai para o agente", async () => {
    envio.gestor = { ok: false, error: "HTTP 400: Connection Closed" };
    expect(await enviarRelatorioPdf(pedido(true))).toEqual({ ok: true, via: "agente" });
    expect(envio.chamadas).toEqual(["gestor", "agente"]);
  });

  it("gestor vivo e INCERTO (pode ter saído): não manda de novo pelo agente", async () => {
    envio.gestor = { ok: false, incerto: true, error: "tempo esgotado — pode ter saído" };
    expect(await enviarRelatorioPdf(pedido(true))).toMatchObject({ ok: false, incerto: true, via: "gestor" });
    expect(envio.chamadas).toEqual(["gestor"]);
  });

  it("gestor fora: direto pelo agente, sem tentar o gestor", async () => {
    expect(await enviarRelatorioPdf(pedido(false))).toMatchObject({ ok: true, via: "agente" });
    expect(envio.chamadas).toEqual(["agente"]);
    envio.agente = { ok: false, error: "HTTP 400: not in group" };
    expect(await enviarRelatorioPdf(pedido(false))).toMatchObject({ ok: false, via: "agente", error: expect.stringMatching(/gestor fora; agente: HTTP 400/) });
  });

  it("a rota de segunda testa o gestor antes, usa o desvio e tem o refazer", () => {
    const src = readFileSync("app/api/system/client-messages/route.ts", "utf8");
    expect(src).toMatch(/await gestorResponde\(\)/);
    expect(src).toMatch(/enviarRelatorioPdf\(\{ jid, base64: pdf\.buffer\.toString\("base64"\), fileName, legenda, gestorVivo: gestor\.vivo \}\)/);
    expect(src).not.toMatch(/sendMediaDocument\(/);
    // 01/12/2026: o refazer também reserva a rodada (com permitirNovaRodada), para não correr junto com ela.
    expect(src).toMatch(/const reservou = !dryRun && !force;\n\s+if \(reservou\) \{\n\s+const reserva = await reservarRodada\(chaveTrava, dateKey, refazer \? \{ permitirNovaRodada: true \} : \{\}\)/);
    // refazer NÃO pula o "já recebeu": só o force pula
    expect(src).toMatch(/const ja = force \? false : await alreadySent\(c\.id, dateKey, "report"\);/);
    const saude = readFileSync("lib/whatsapp/saude.ts", "utf8");
    expect(saude).toMatch(/export async function gestorResponde[\s\S]*?socketResponde\(gestor\)/);
    expect(saude.match(/export async function gestorResponde[\s\S]*?\n}\n/)?.[0]).not.toMatch(/tentarReconectar/);
  });
});
