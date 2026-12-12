// @vitest-environment node
// tests/transcricao-modelo-novo.test.ts — troca do whisper-1 pelo gpt-transcribe (12/12/2026).
// O gpt-transcribe trocou `language` por `languages`; mandar o campo errado pode dar 400 e deixar todo
// áudio do WhatsApp sem leitura. Enquanto o whisper-1 existir (até 26/02/2027), recusa do pedido tenta
// de novo nele; crédito acabado (429) não, porque o reserva falharia igual.

import { describe, expect, it, vi, afterEach } from "vitest";
import { camposDaTranscricao, valeTentarReserva, transcreverAudio } from "@/lib/cs/transcribe";

describe("transcrição no modelo novo", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("gpt-transcribe não recebe `language`; whisper-1 continua recebendo", () => {
    const novo = Object.fromEntries(camposDaTranscricao("gpt-transcribe"));
    expect(novo.model).toBe("gpt-transcribe");
    expect(novo).not.toHaveProperty("language");
    expect(novo.prompt).toMatch(/Loninho/);
    expect(Object.fromEntries(camposDaTranscricao("whisper-1")).language).toBe("pt");
  });

  it("só recusa do pedido vale o reserva", () => {
    expect(valeTentarReserva(400)).toBe(true);
    expect(valeTentarReserva(429)).toBe(false);
    expect(valeTentarReserva(500)).toBe(false);
  });

  it("400 no modelo novo → tenta no reserva e devolve o texto dele", async () => {
    process.env.OPENAI_API_KEY ||= "teste";
    const modelos: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
      const m = String((init.body as FormData).get("model"));
      modelos.push(m);
      return m === "gpt-transcribe"
        ? new Response(JSON.stringify({ error: { message: "Unsupported parameter" } }), { status: 400 })
        : new Response(JSON.stringify({ text: "manda a arte do cliente" }), { status: 200 });
    }));
    const r = await transcreverAudio(Buffer.from("abc").toString("base64"), "audio/ogg");
    expect(modelos).toEqual(["gpt-transcribe", "whisper-1"]);
    expect(r).toEqual({ texto: "manda a arte do cliente", erro: null });
  });

  it("crédito acabado não tenta o reserva e diz o erro", async () => {
    process.env.OPENAI_API_KEY ||= "teste";
    const f = vi.fn(async () => new Response(JSON.stringify({ error: { code: "insufficient_quota" } }), { status: 429 }));
    vi.stubGlobal("fetch", f);
    const r = await transcreverAudio(Buffer.from("abc").toString("base64"), "audio/ogg");
    expect(f).toHaveBeenCalledTimes(1);
    expect(r.erro).toMatch(/HTTP 429/);
  });
});
