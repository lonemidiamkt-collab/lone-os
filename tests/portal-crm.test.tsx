// Aba "Atendimento e vendas" do portal (18/11/2026, visual do painel novo): roda o componente com a API simulada.
// O que importa: os números do CRM aparecem nos cartões do painel; período que não pôde ser lido diz "atualizando",
// nunca zero; nome de etapa vira texto (não HTML). Nomes e números inventados.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { deAncora } from "@/lib/crm-externo/metricas";
import { montarRelatorioCrm } from "@/lib/crm-externo/relatorio";
import { janelaDoRelatorio, janelaAnterior } from "@/lib/reports/relatorioCliente";

const api = vi.hoisted(() => ({ chamar: vi.fn() }));
vi.mock("@/lib/api/chamar", () => ({ chamar: api.chamar }));
const { default: PortalCrm } = await import("@/components/portal/PortalCrm");

const janela = janelaDoRelatorio("2026-11-09", "2026-11-15");
const metricas = deAncora({
  resumo: { receita_janela: 1_250_000, vendas_janela: 5, leads_janela: 40, coorte: { leads: 40, convertidos: 6 },
    funil_por_etapa: [{ stage_id: "s1", negocios: 7 }] },
  atendimento: { sla: { mediana_secs: 180, p90_secs: 900, respondidas: 28, faixas: { boa: 20, atencao: 5, estourada: 3 } } },
  recuperadas: null,
  etapas: [{ id: "s1", nome: "<b>Proposta</b>", posicao: 1, funil: "f1" }],
});
const relatorio = montarRelatorioCrm({ provedor: "ancora", janela, anterior: janelaAnterior(janela), atual: metricas, doAnterior: null });

beforeEach(() => api.chamar.mockReset());

describe("aba Atendimento e vendas", () => {
  it("mostra os números nos cartões, as faixas de resposta e o funil", async () => {
    api.chamar.mockResolvedValue({ ok: true, status: 200, erro: null, data: { conectado: true, relatorio, indisponivel: false } });
    render(<PortalCrm token="t1" />);
    expect(await screen.findByText("Vendas")).toBeTruthy();
    expect(screen.getByText("Leads")).toBeTruthy();
    expect(screen.getByText("3 min")).toBeTruthy();
    expect(screen.getByText("Menos de 5 min")).toBeTruthy();
    expect(screen.getByText("<b>Proposta</b>")).toBeTruthy(); // texto, não HTML
    expect(screen.getByText(/Do seu CRM \(Âncora CRM\)/)).toBeTruthy();
    expect(api.chamar).toHaveBeenCalledWith("/api/portal/t1/crm", { period_kind: "last_week" });
  });

  it("CRM que não respondeu: 'atualizando', sem cartão com zero", async () => {
    api.chamar.mockResolvedValue({ ok: true, status: 200, erro: null, data: { conectado: true, relatorio: null, indisponivel: true } });
    render(<PortalCrm token="t1" />);
    await waitFor(() => expect(screen.getByText(/estão sendo atualizados/)).toBeTruthy());
    expect(screen.queryByText("Vendas")).toBeNull();
  });

  it("CRM sem uso (leu certo, nenhum atendimento): estado vazio honesto, sem grade de zeros (01/12/2026)", async () => {
    const zerado = deAncora({
      resumo: { receita_janela: 0, vendas_janela: 0, leads_janela: 0, coorte: { leads: 0, convertidos: 0 }, funil_por_etapa: [] },
      atendimento: { sla: { mediana_secs: null, p90_secs: null, respondidas: 0, faixas: { boa: 0, atencao: 0, estourada: 0 } } },
      recuperadas: { reversao: { negocios: 0, receita_cents: 0 }, reconquista: { negocios: 0, receita_cents: 0 } },
    });
    const semUso = montarRelatorioCrm({ provedor: "ancora", janela, anterior: janelaAnterior(janela), atual: zerado, doAnterior: zerado });
    api.chamar.mockResolvedValue({ ok: true, status: 200, erro: null, data: { conectado: true, relatorio: semUso, indisponivel: false } });
    render(<PortalCrm token="t1" />);
    await waitFor(() => expect(screen.getByText(/Ainda não há atendimento registrado no CRM neste período/)).toBeTruthy());
    expect(screen.queryByText("Vendas")).toBeNull();
    expect(screen.queryByText("Leads")).toBeNull();
    expect(screen.queryByText(/R\$\s?0/)).toBeNull();
    expect(screen.queryByText(/estão sendo atualizados/)).toBeNull();
  });

  it("orçamentos: card do período com as datas e a ponte com o funil de hoje (01/12/2026)", async () => {
    const j = janelaDoRelatorio("2026-11-24", "2026-11-30");
    const m = deAncora({
      resumo: { receita_janela: 0, vendas_janela: 0, leads_janela: 6, coorte: { leads: 6, convertidos: 0 }, funil_por_etapa: [{ stage_id: "s1", negocios: 1 }] },
      atendimento: { sla: { mediana_secs: 60, p90_secs: 120, respondidas: 6, faixas: { boa: 6, atencao: 0, estourada: 0 } } },
      recuperadas: null,
      vendas: { periodo: { ciclo_mediana_horas: null, ciclos_contados: 0, perdidos: 0, orcamentos_criados: 0, orcamentos_criados_cents: 0 }, agora: { abertos: 1, pipeline_cents: 79_900 } },
      etapas: [{ id: "s1", nome: "Proposta", posicao: 1, funil: "f1" }],
    });
    const r = montarRelatorioCrm({ provedor: "ancora", janela: j, anterior: null, atual: m, doAnterior: null });
    api.chamar.mockResolvedValue({ ok: true, status: 200, erro: null, data: { conectado: true, relatorio: r, indisponivel: false } });
    render(<PortalCrm token="t1" />);
    expect(await screen.findByText("Orçamentos novos")).toBeTruthy();
    expect(screen.getByText((t) => t.replace(/\u00a0/g, " ") === "Criados de 24/11 a 30/11 · 1 em aberto hoje · R$ 799,00")).toBeTruthy();
    expect(screen.getByText(/não só os do período/)).toBeTruthy();
  });

  it("falha de rede: aviso com tentar de novo", async () => {
    api.chamar.mockResolvedValue({ ok: false, status: 0, erro: null, data: null });
    render(<PortalCrm token="t1" />);
    await waitFor(() => expect(screen.getByText(/Verifique sua conexão/)).toBeTruthy());
    expect(screen.getByText("Tentar de novo")).toBeTruthy();
  });
});
