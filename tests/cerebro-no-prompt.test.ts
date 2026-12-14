// tests/cerebro-no-prompt.test.ts — a ficha do Cérebro entra no prompt do briefing de arte e da legenda só com o
// interruptor ligado (13/12/2026). Ligado = valor "on" em agency_settings; falha não derruba o agente.

import { beforeEach, describe, expect, it, vi } from "vitest";

const valores: Record<string, string | undefined> = {};
let falharLeitura = false;
vi.mock("@/lib/supabase/server", () => ({
  supabaseAdmin: {
    from: () => ({
      select: () => ({
        eq: (_c: string, chave: string) => ({
          maybeSingle: async () => (falharLeitura ? { data: null, error: { message: "fora do ar" } } : { data: valores[chave] === undefined ? null : { value: valores[chave] }, error: null }),
        }),
      }),
    }),
  },
}));
const carregar = vi.fn();
vi.mock("@/lib/cerebro/carregar", () => ({ carregarFicha: (...a: unknown[]) => carregar(...a) }));
const chamadas: { user: string; origem: string }[] = [];
vi.mock("@/lib/ai/openai", () => ({ chatJson: async (p: { user: string; origem: string }) => { chamadas.push(p); return { ok: true, data: {} }; } }));

import { fichaNoPrompt, limparCacheDoCerebro, AVISO_FONTE_UNICA } from "@/lib/cerebro/no-prompt";
import { montarFicha } from "@/lib/cerebro/ficha";
import { gerarLegenda } from "@/lib/cs/legenda";
import { gerarBriefingDesign } from "@/lib/cs/briefing-design";

const FICHA = montarFicha({ cliente: { id: "c1", name: "Bruno Tintas", service_type: "assessoria_social", endereco: "RJ-106, 899", phone: "(22) 99822-4630" } }, new Date("2026-12-13T12:00:00Z"));

beforeEach(() => {
  for (const k of Object.keys(valores)) delete valores[k];
  falharLeitura = false; carregar.mockReset(); carregar.mockResolvedValue(FICHA); chamadas.length = 0; limparCacheDoCerebro();
});

describe("fichaNoPrompt", () => {
  it("desligado (sem chave ou valor diferente de on): não lê a ficha", async () => {
    expect(await fichaNoPrompt("social:legenda", "c1", "conteudo")).toBeNull();
    valores.cerebro_legenda = "sim";
    limparCacheDoCerebro();
    expect(await fichaNoPrompt("social:legenda", "c1", "conteudo")).toBeNull();
    expect(carregar).not.toHaveBeenCalled();
  });

  it("ligado: devolve a ficha no perfil pedido, com o aviso de fonte única", async () => {
    valores.cerebro_briefing_arte = "on";
    const t = await fichaNoPrompt("design:briefing-arte", "c1", "arte");
    expect(t).toContain("FICHA DO CLIENTE: Bruno Tintas");
    expect(t).toContain("Contrato: só social");
    expect(t).toContain("RJ-106, 899");
    expect(t?.endsWith(AVISO_FONTE_UNICA)).toBe(true);
  });

  it("cada agente tem o seu interruptor", async () => {
    valores.cerebro_briefing_arte = "on";
    expect(await fichaNoPrompt("social:legenda", "c1", "conteudo")).toBeNull();
  });

  it("falha ao ler o interruptor ou ao montar a ficha: o agente segue sem ela", async () => {
    falharLeitura = true;
    expect(await fichaNoPrompt("social:legenda", "c1", "conteudo")).toBeNull();
    falharLeitura = false; limparCacheDoCerebro();
    valores.cerebro_legenda = "on";
    carregar.mockRejectedValueOnce(new Error("Não li o cliente"));
    expect(await fichaNoPrompt("social:legenda", "c1", "conteudo")).toBeNull();
  });

  it("sem cliente não tenta", async () => {
    valores.cerebro_legenda = "on";
    expect(await fichaNoPrompt("social:legenda", null, "conteudo")).toBeNull();
  });
});

describe("a ficha chega ao prompt", () => {
  it("legenda e briefing de arte levam o bloco da ficha quando vem", async () => {
    await gerarLegenda({ clienteNome: "Bruno Tintas", titulo: "post", fichaCliente: "FICHA DO CLIENTE: teste" });
    await gerarBriefingDesign({ clienteNome: "Bruno Tintas", titulo: "post", fichaCliente: "FICHA DO CLIENTE: teste" });
    expect(chamadas.map((c) => c.origem)).toEqual(["social:legenda", "design:briefing-arte"]);
    for (const c of chamadas) expect(c.user).toContain("FICHA DO CLIENTE: teste");
  });

  it("sem ficha, o prompt fica como era", async () => {
    await gerarLegenda({ clienteNome: "Bruno Tintas", titulo: "post" });
    expect(chamadas[0].user).not.toContain("FICHA DO CLIENTE");
  });
});
