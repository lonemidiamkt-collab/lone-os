import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { htmlToPdf, pdfRetry } from "@/lib/traffic/renderPdf";

const pdfBom = () => new Response(new Uint8Array(2000), { status: 200 });
const erro500 = () => new Response("Failed to launch the browser process", { status: 500 });

describe("htmlToPdf — nova tentativa quando o Chromium cai", () => {
  const original = { ...pdfRetry };
  beforeEach(() => { pdfRetry.esperaMs = 0; });
  afterEach(() => { Object.assign(pdfRetry, original); vi.unstubAllGlobals(); });

  it("500 seguido de sucesso devolve o PDF", async () => {
    const f = vi.fn().mockResolvedValueOnce(erro500()).mockResolvedValueOnce(pdfBom());
    vi.stubGlobal("fetch", f);
    const r = await htmlToPdf("<p>x</p>");
    expect(r.ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("conexão recusada repete; três falhas seguidas viram falha com o motivo", async () => {
    const f = vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED"));
    vi.stubGlobal("fetch", f);
    const r = await htmlToPdf("<p>x</p>");
    expect(r.ok).toBe(false);
    expect(r.error).toContain("ECONNREFUSED");
    expect(f).toHaveBeenCalledTimes(3);
    expect(r).not.toHaveProperty("repetir");
  });

  it("tempo esgotado não repete", async () => {
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    const f = vi.fn().mockRejectedValue(abort);
    vi.stubGlobal("fetch", f);
    const r = await htmlToPdf("<p>x</p>");
    expect(r.ok).toBe(false);
    expect(r.error).toContain("timeout");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("erro 4xx (pedido errado) não repete", async () => {
    const f = vi.fn().mockResolvedValue(new Response("bad", { status: 400 }));
    vi.stubGlobal("fetch", f);
    const r = await htmlToPdf("<p>x</p>");
    expect(r.ok).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
  });
});
