// tests/pedido-card-arquivado.test.ts — B12 da auditoria de 01/12/2026: arquivar o card de conteúdo
// não fechava o pedido de arte ligado a ele, e o pedido seguia "atrasado" no Início do designer e no
// alerta de arte atrasada. Pedido de card arquivado sai das listas; desarquivou, volta.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { DADOS_VAZIOS, montarContexto, type ClienteRow, type Dados, type PedidoArteRow } from "@/lib/inicio/dados";
import { gerarItens } from "@/lib/inicio/regras";
import { montarInicio } from "@/lib/inicio/feed";
import { resumoCarteira } from "@/lib/inicio/resumos";
import type { Viewer } from "@/lib/inicio/tipos";
import { cardsDosPedidos, marcarCardArquivado, pedidoEmAberto, semCardArquivado } from "@/lib/design/pedido-de-card-arquivado";

const AGORA = new Date("2026-09-24T15:00:00Z");
const HOJE = "2026-09-24";
const dataMenos = (n: number) => new Date(Date.parse(`${HOJE}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(AGORA); });
afterAll(() => { vi.useRealTimers(); });

function cliente(id: string, designer: string): ClienteRow {
  return {
    id, name: `Loja Exemplo ${id}`, nome_fantasia: null, logo: null, doc_logo: null, status: "active", active: true,
    churned_at: null, draft_status: null, paused_at: null, paused_until: null, created_at: "2026-01-01T00:00:00Z",
    assigned_social: null, assigned_traffic: null, assigned_designer: designer, service_type: "lone_growth",
    current_health_level: "saudavel", current_health_score: 85, last_client_msg_at: AGORA.toISOString(), agente_ativo: true,
    meta_ad_account_id: "act_1", public_report_enabled: true, instagram_user: "x", last_post_date: AGORA.toISOString(),
  };
}

const DESIGNER: Viewer = { nome: "Designer Teste", papel: "designer" };

function dados(pedidos: PedidoArteRow[]): Dados {
  return {
    ...DADOS_VAZIOS,
    time: [{ nome: "Designer Teste", papel: "designer" }],
    clientes: [cliente("a", "Designer Teste")],
    pedidosArte: pedidos,
    // Card da semana que vem: a regra de lacuna não entra no caminho.
    cards: [{ id: "semana-a", client_id: "a", title: "Semana", status: "ideas", due_date: "2026-09-29", social_media: null,
      designer_delivered_at: null, social_confirmed_at: null, client_approved_at: null, status_changed_at: null,
      column_entered_at: null, publish_verified_at: null }],
  };
}

const pedido = (o: Partial<PedidoArteRow> & { id: string }): PedidoArteRow => ({
  title: "Carrossel de teste", client_id: "a", status: "queued", assigned_designer: null,
  deadline: dataMenos(3), content_card_id: `card-${o.id}`, ...o,
});

describe("pedido de arte de card arquivado (B12)", () => {
  it("não entra no alerta de arte atrasada", () => {
    const d = dados([pedido({ id: "p1", card_arquivado: true })]);
    const itens = gerarItens(d, montarContexto(d, AGORA)).filter((i) => i.problema === "arte_atrasada");
    expect(itens).toHaveLength(0);
  });

  it("não conta como atrasado nem na fila no Início do designer", () => {
    const d = dados([pedido({ id: "p1", card_arquivado: true }), pedido({ id: "p2" })]);
    const r = montarInicio(d, DESIGNER, AGORA);
    expect(r.resumo).toMatchObject({ tipo: "designer", designer: { atrasados: 1, fila: 1 } });
    const ids = (r.resumo as { designer: { pedidos: { id: string }[] } }).designer.pedidos.map((p) => p.id);
    expect(ids).toEqual(["p2"]);
  });

  it("não conta na fila de design do resumo da gestão", () => {
    const d = dados([pedido({ id: "p1", card_arquivado: true }), pedido({ id: "p2", deadline: dataMenos(-5) })]);
    expect(resumoCarteira(d, montarContexto(d, AGORA)).design.fila).toBe(1);
  });

  it("desarquivar traz o pedido de volta (nada foi gravado no pedido)", () => {
    const base = [pedido({ id: "p1" })];
    const arquivado = marcarCardArquivado(base, new Set(["card-p1"]));
    const desarquivado = marcarCardArquivado(base, new Set());
    expect(gerarItens(dados(arquivado), montarContexto(dados(arquivado), AGORA)).some((i) => i.problema === "arte_atrasada")).toBe(false);
    expect(gerarItens(dados(desarquivado), montarContexto(dados(desarquivado), AGORA)).some((i) => i.problema === "arte_atrasada")).toBe(true);
  });

  it("regra pura: pedido sem card nunca é arquivado; entregue não está em aberto", () => {
    const lista = [
      { id: "1", content_card_id: "c1", status: "queued" },
      { id: "2", content_card_id: null, status: "queued" },
      { id: "3", content_card_id: "c3", status: "in_progress" },
      { id: "4", content_card_id: "c1", status: "in_progress" },
    ];
    expect(cardsDosPedidos(lista)).toEqual(["c1", "c3"]);
    const marcados = marcarCardArquivado(lista, new Set(["c1"]));
    expect(marcados.map((p) => p.card_arquivado)).toEqual([true, false, false, true]);
    expect(marcados.filter(pedidoEmAberto).map((p) => p.id)).toEqual(["2", "3"]);
    expect(pedidoEmAberto({ status: "done", card_arquivado: false })).toBe(false);
    expect(semCardArquivado(lista, new Set(["c1"])).map((p) => p.id)).toEqual(["2", "3"]);
  });
});
