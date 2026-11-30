import { describe, it, expect, vi } from "vitest";
vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: {} }));
import { rodadaOk } from "@/lib/system/trava-rodada";
import { readFileSync } from "node:fs";

describe("rodadaOk — falha de um tipo inteiro não some atrás do outro", () => {
  it("relatório 0 de 54 com suporte enviado NÃO é ok (caso de 30/11)", () => {
    expect(rodadaOk({ supportSent: 2, supportFail: 0, reportSent: 0, reportFail: 54 })).toBe(false);
  });
  it("tudo enviado é ok", () => {
    expect(rodadaOk({ supportSent: 10, supportFail: 0, reportSent: 40, reportFail: 0 })).toBe(true);
  });
  it("falha parcial continua ok (a conferência avisa o time de cada falha)", () => {
    expect(rodadaOk({ supportSent: 10, supportFail: 1, reportSent: 39, reportFail: 1 })).toBe(true);
  });
  it("dia sem relatório (só suporte) é ok", () => {
    expect(rodadaOk({ supportSent: 12, supportFail: 0, reportSent: 0, reportFail: 0 })).toBe(true);
  });
  it("nada enviado não é ok", () => {
    expect(rodadaOk({ supportSent: 0, supportFail: 0, reportSent: 0, reportFail: 0 })).toBe(false);
  });
  it("a rota usa rodadaOk no ok da resposta", () => {
    const rota = readFileSync("app/api/system/client-messages/route.ts", "utf8");
    expect(rota).toMatch(/const ok = rodadaOk\(/);
    expect(rota).not.toMatch(/ok: totalSent > 0/);
  });
});
