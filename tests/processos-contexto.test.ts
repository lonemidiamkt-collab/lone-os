// O contexto dos processos para o Loninho e os agentes (lib/processos/contexto.ts): LIMITE de tamanho é
// contrato, o que não coube é dito, a gaveta ADM não entra no Loninho do grupo e o interruptor nasce desligado.
import { beforeEach, describe, expect, it, vi } from "vitest";

const valores: Record<string, string | undefined> = {};
vi.mock("@/lib/supabase/server", () => ({
  supabaseAdmin: {
    from: () => ({
      select: () => ({
        eq: (_c: string, chave: string) => ({
          maybeSingle: async () => ({ data: valores[chave] === undefined ? null : { value: valores[chave] }, error: null }),
        }),
      }),
    }),
  },
}));
const carregarPublicados = vi.fn();
vi.mock("@/lib/processos/carregar", () => ({ carregarPublicados: (...a: unknown[]) => carregarPublicados(...a) }));
vi.mock("@/lib/processos/anexos", () => ({ temTabelaAnexos: async () => false, listarAnexos: async () => [] }));

import {
  montarContexto, LIMITE_PADRAO, GAVETAS_DO_LONINHO, processosNoPromptDoLoninho, limparCacheDosProcessos,
  INTERRUPTOR_PROCESSOS_LONINHO,
} from "@/lib/processos/contexto";
import { montarDocumento, type DocProcesso } from "@/lib/processos/documento";
import { PROCESSO, VERSAO, PASSOS } from "./fixtures/processo-inventado";

const BASE = montarDocumento(PROCESSO, VERSAO, PASSOS);
const muitos = (n: number): DocProcesso[] =>
  Array.from({ length: n }, (_, i) => ({ ...BASE, codigo: `DES-${String(i + 1).padStart(2, "0")}`, titulo: `Processo inventado número ${i + 1}` }));

beforeEach(() => {
  for (const k of Object.keys(valores)) delete valores[k];
  carregarPublicados.mockReset();
  limparCacheDosProcessos();
});

describe("montarContexto — limite de tamanho", () => {
  it("cabe tudo: traz o processo completo, com passos e 'pronto quando'", () => {
    const t = montarContexto([BASE], [], 6000);
    expect(t).toContain("DES-01 — Entregar a arte para aprovação do cliente");
    expect(t).toContain("1. Conferir a arte contra o briefing");
    expect(t).toContain("Pronto quando:");
    expect(t).not.toContain("Não couberam");
  });

  it("nunca passa do limite, com qualquer volume", () => {
    for (const limite of [800, 1500, 3000, LIMITE_PADRAO]) {
      for (const n of [1, 5, 30, 120]) {
        const t = montarContexto(muitos(n), [{ area: "design", titulo: "Manual", texto: "x ".repeat(50_000) }], limite);
        expect(t.length, `limite ${limite}, ${n} processos`).toBeLessThanOrEqual(limite);
      }
    }
  });

  it("quando aperta, primeiro encurta (forma compacta) e depois diz o que ficou de fora", () => {
    const t = montarContexto(muitos(60), [], 3000);
    expect(t).toMatch(/Passos: 1\. Conferir/); // forma compacta apareceu
    expect(t).toMatch(/Não couberam aqui: DES-\d+/);
    expect(t).toContain("Estão em Processos, no painel");
  });

  it("PDF anexado entra resumido (no máximo ~1.500 caracteres do texto)", () => {
    const t = montarContexto([], [{ area: "design", titulo: "Apostila", texto: "Regra de ouro. ".repeat(1000) }], 6000);
    expect(t).toContain("PDF anexado (Design): Apostila");
    const trecho = t.split("PDF anexado (Design): Apostila\n")[1].split("\n\n")[0];
    expect(trecho.length).toBeLessThanOrEqual(1500);
  });

  it("PDF sem texto não entra; sem nada publicado, devolve vazio (não inventa bloco)", () => {
    expect(montarContexto([], [{ area: "design", titulo: "Escaneado", texto: "   " }], 6000)).toBe("");
    expect(montarContexto([], [], 6000)).toBe("");
  });
});

describe("Loninho — interruptor desligado por padrão, sem a gaveta ADM", () => {
  it("a gaveta Administrativo/Financeiro nunca entra no Loninho do grupo", () => {
    expect(GAVETAS_DO_LONINHO).not.toContain("adm");
    expect(GAVETAS_DO_LONINHO).toContain("design");
  });

  it("sem a chave (padrão) ou com valor diferente de 'on': não lê nada", async () => {
    expect(await processosNoPromptDoLoninho()).toBeNull();
    valores[INTERRUPTOR_PROCESSOS_LONINHO] = "sim";
    limparCacheDosProcessos();
    expect(await processosNoPromptDoLoninho()).toBeNull();
    expect(carregarPublicados).not.toHaveBeenCalled();
  });

  it("ligado: lê as gavetas do Loninho e devolve o bloco dentro do limite", async () => {
    valores[INTERRUPTOR_PROCESSOS_LONINHO] = "on";
    carregarPublicados.mockResolvedValue(muitos(40).map((doc) => ({ id: doc.codigo, slug: doc.codigo, area: "design", updatedAt: null, doc })));
    const t = await processosNoPromptDoLoninho(2000);
    expect(carregarPublicados).toHaveBeenCalledWith(GAVETAS_DO_LONINHO);
    expect(t).toMatch(/^# Processos da Lone/);
    expect(t!.length).toBeLessThanOrEqual(2000);
  });

  it("falha ao ler os processos não derruba o Loninho: devolve null", async () => {
    valores[INTERRUPTOR_PROCESSOS_LONINHO] = "on";
    carregarPublicados.mockRejectedValue(new Error("banco fora"));
    expect(await processosNoPromptDoLoninho()).toBeNull();
  });
});
