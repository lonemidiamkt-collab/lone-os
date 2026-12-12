// @vitest-environment node
// tests/modelos-num-lugar.test.ts — leva 1-M (25/11/2026). gpt-4o, gpt-4o-mini, gpt-4o-mini-tts e
// whisper-1 saem da API entre 06/01 e 26/02/2027. O nome do modelo só pode estar em lib/ai/modelos.ts
// (e nas tabelas de preço): assim a troca é num lugar só e nenhum agente fica para trás.

import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { DESLIGAMENTO_NA_API, MODELO_FORTE, MODELO_IMAGEM, MODELO_RAPIDO, MODELO_TRANSCRICAO, MODELO_VOZ, limiteDeSaida } from "@/lib/ai/modelos";
import { precoDe } from "@/lib/obs/preco-llm";

const PERMITIDOS = new Set(["lib/ai/modelos.ts", "lib/obs/preco-llm.ts", "lib/obs/llm.ts"]);
const NOME = /["'`](gpt-4o-mini-tts|gpt-4o-mini|gpt-4o|whisper-1|gpt-image-[\w.-]+|gpt-realtime-[\w.-]+)["'`]/;

function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === "node_modules" || n.startsWith(".") ? [] : arquivos(p);
    return /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

describe("modelo da OpenAI num lugar só", () => {
  it("nenhum arquivo do app escreve o nome do modelo (fora lib/ai/modelos.ts e as tabelas de preço)", () => {
    const fora: string[] = [];
    for (const f of ["app", "lib", "components"].flatMap(arquivos)) {
      if (PERMITIDOS.has(f)) continue;
      readFileSync(f, "utf8").split("\n").forEach((l, i) => {
        const codigo = l.replace(/\/\/.*$/, ""); // comentário pode citar o nome
        if (NOME.test(codigo)) fora.push(`${f}:${i + 1}`);
      });
    }
    expect(fora).toEqual([]);
  });

  it("a troca de 12/12/2026: nenhum modelo em uso tem desligamento marcado antes de abril/2027", () => {
    expect([MODELO_RAPIDO, MODELO_FORTE, MODELO_VOZ, MODELO_TRANSCRICAO]).toEqual(["gpt-6-luna", "gpt-6.1-terra", "gpt-realtime-2.1-mini", "gpt-transcribe"]);
    for (const m of [MODELO_RAPIDO, MODELO_FORTE, MODELO_VOZ, MODELO_TRANSCRICAO]) expect(DESLIGAMENTO_NA_API[m]).toBeUndefined();
    expect(DESLIGAMENTO_NA_API["gpt-4o-mini"]).toBe("2027-01-14");
  });

  it("família 6 vai sem raciocínio: o teto curto não acaba antes da resposta", () => {
    expect(limiteDeSaida(MODELO_RAPIDO, 60)).toEqual({ max_completion_tokens: 60, reasoning_effort: "none" });
    expect(limiteDeSaida(MODELO_FORTE, 500, 0.4)).toEqual({ max_completion_tokens: 500, reasoning_effort: "none" });
    expect(limiteDeSaida("gpt-5.4-mini", 300)).toEqual({ max_completion_tokens: 300 });
    expect(limiteDeSaida("gpt-4o-mini", 300, 0.5)).toEqual({ max_tokens: 300, temperature: 0.5 });
  });

  it("todo modelo em uso tem preço na tabela (senão o custo some do painel)", () => {
    for (const m of [MODELO_RAPIDO, MODELO_FORTE, MODELO_VOZ, MODELO_IMAGEM]) expect(precoDe(m)).not.toBeNull();
  });

  it("imagem: gpt-image-1 saiu da API em 23/10/2026 — a arte usa o substituto indicado pela OpenAI", () => {
    expect(MODELO_IMAGEM).not.toBe("gpt-image-1");
    expect(MODELO_IMAGEM).toMatch(/^gpt-image-2\.5-(sunburst|flare)$/);
  });
});
