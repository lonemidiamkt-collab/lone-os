// tests/pdf-logo-ancora.test.ts — 07/12/2026. A folha "Atendimento e vendas" do PDF leva o símbolo do Âncora na
// frente do título, como a Meta e o Google nas folhas deles. Kommo e API aberta continuam só com o texto.
import { describe, expect, it } from "vitest";
import { deAncora, metricasVazias } from "@/lib/crm-externo/metricas";
import { montarRelatorioCrm } from "@/lib/crm-externo/relatorio";
import { folhaCrm } from "@/lib/reports/relatorioCrmPdf";
import { LOGO_ANCORA_PNG } from "@/lib/reports/logoAncora";
import { CSS_SIMBOLOS } from "@/lib/reports/simbolosPlataforma";

const janela = { inicio: "2026-11-30", fim: "2026-12-06", dias: 7, tipo: "semana", rotulo: "30 nov a 6 dez 2026" } as never;
const bruto = {
  resumo: { receita_janela: 50000, vendas_janela: 2, leads_janela: 40, coorte: { leads: 40, convertidos: 2 }, funil_por_etapa: [] },
  atendimento: { sla: { mediana_secs: 300, p90_secs: 900, respondidas: 30, faixas: { boa: 20, atencao: 5, estourada: 5 } } },
  recuperadas: { reversao: { negocios: 0, receita_cents: 0 }, reconquista: { negocios: 0, receita_cents: 0 } },
  vendas: { periodo: { ciclo_mediana_horas: 10, ciclos_contados: 2, perdidos: 0, orcamentos_criados: 3, orcamentos_criados_cents: 0 }, agora: { abertos: 1, pipeline_cents: 10000 } },
  etapas: [],
};

describe("símbolo do Âncora na folha do CRM", () => {
  it("Âncora: título com o símbolo (PNG embutido, sem internet de fora)", () => {
    const r = montarRelatorioCrm({ provedor: "ancora", janela, anterior: null as never, atual: deAncora(bruto as never), doAnterior: null });
    const html = folhaCrm(r, "Loja Exemplo", "2026-12-07");
    expect(html).toContain('class="simbolo simbolo-ancora"');
    expect(html).toContain(LOGO_ANCORA_PNG);
    expect(html).toMatch(/olho olho-simbolo olho-crm/);
    expect(LOGO_ANCORA_PNG).toMatch(/^data:image\/png;base64,[A-Za-z0-9+/=]{1000,}$/);
    expect(CSS_SIMBOLOS).toContain(".simbolo-ancora img");
  });

  it("outro CRM (Kommo): só o texto, sem o símbolo do Âncora", () => {
    const r = montarRelatorioCrm({ provedor: "kommo", janela, anterior: null as never, atual: { ...metricasVazias(), leads: 10 } as never, doAnterior: null });
    const html = folhaCrm(r, "Loja Exemplo", "2026-12-07");
    expect(html).not.toContain("simbolo-ancora");
    expect(html).toContain('class="olho olho-crm"');
  });
});
