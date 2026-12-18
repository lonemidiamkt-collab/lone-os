// tests/crm-ancora-sincronia.test.ts — a sincronia do Âncora (lib/crm-externo/ancora-sincronia.ts), lógica pura.
// Dez/2026: cliente cadastrou numa quinta com o WhatsApp conectado e só ia aparecer na segunda. Aqui: o que nasce,
// o que nasce pausado esperando o WhatsApp, o que volta sozinho e o que NUNCA é desfeito. Ids inventados.
import { describe, expect, it } from "vitest";
import {
  explicarPausaAncora, inicioDaConfig, motivoDaPausa, planejarSincronia, semPausa,
  type ConexaoExistente,
} from "@/lib/crm-externo/ancora-sincronia";
import type { EstadoDoCliente } from "@/lib/integracoes/ancora";

const HOJE = "2026-12-18";

function estado(ref: string, o: { estado?: EstadoDoCliente["estado"]; cadastrou_em?: string | null; whatsapp?: boolean | null } = {}): EstadoDoCliente {
  const est = o.estado ?? "cadastrou";
  return {
    ref_externa: ref, estado: est, link: null, expira_em: null, gerado_em: "2026-12-11T18:00:00.000Z",
    cadastrou_em: est === "cadastrou" ? (o.cadastrou_em === undefined ? "2026-12-17T13:40:00.000Z" : o.cadastrou_em) : null,
    plano: "tracao", parceria: true,
    empresa: est !== "cadastrou" || o.whatsapp === null ? null
      : { nome: "Empresa Inventada", assinatura: null, whatsapp_conectado: o.whatsapp ?? true, acesso_da_agencia: true },
  };
}
const existentes = (...l: [string, ConexaoExistente][]) => new Map(l);
const pedidos = (...ids: string[]) => new Set(ids);

describe("conexão nova", () => {
  it("cadastrou com WhatsApp conectado: nasce ATIVA, automática, com o dia do cadastro em São Paulo", () => {
    const p = planejarSincronia([estado("c1")], pedidos("c1"), existentes(), HOJE);
    expect(p.novas).toEqual([{ client_id: "c1", provedor: "ancora", ativa: true, origem: "automatica",
      criado_por: "detecção automática", config: { inicio: "2026-12-17" } }]);
    expect(p.mudancas).toEqual([]);
  });

  it("cadastro de madrugada (UTC já no dia seguinte) fica no dia de São Paulo", () => {
    const p = planejarSincronia([estado("c1", { cadastrou_em: "2026-12-18T02:30:00.000Z" })], pedidos("c1"), existentes(), HOJE);
    expect(p.novas[0].config.inicio).toBe("2026-12-17");
  });

  it("cadastrou SEM WhatsApp: nasce pausada esperando o WhatsApp (CRM sem uso não vai para o portal)", () => {
    const p = planejarSincronia([estado("c1", { whatsapp: false })], pedidos("c1"), existentes(), HOJE);
    expect(p.novas[0]).toMatchObject({ ativa: false, config: { inicio: "2026-12-17", pausa: "sem_whatsapp" } });
  });

  it("sem dado da empresa (não se sabe do WhatsApp): segue o de sempre, ativa", () => {
    const p = planejarSincronia([estado("c1", { whatsapp: null })], pedidos("c1"), existentes(), HOJE);
    expect(p.novas[0].ativa).toBe(true);
  });

  it("data de cadastro torta: nasce sem início (a leitura pergunta depois)", () => {
    const p = planejarSincronia([estado("c1", { cadastrou_em: "ontem" })], pedidos("c1"), existentes(), HOJE);
    expect(p.novas[0].config).toEqual({});
  });

  it("link gerado, vencido ou sem convite: nada nasce", () => {
    const p = planejarSincronia(
      [estado("a", { estado: "link_gerado" }), estado("b", { estado: "vencido" }), estado("c", { estado: "sem_convite" })],
      pedidos("a", "b", "c"), existentes(), HOJE);
    expect(p).toEqual({ novas: [], mudancas: [] });
  });

  it("referência que não foi perguntada (ou repetida) é ignorada", () => {
    const p = planejarSincronia([estado("estranho"), estado("c1"), estado("c1")], pedidos("c1"), existentes(), HOJE);
    expect(p.novas.map((n) => n.client_id)).toEqual(["c1"]);
  });
});

describe("conexão que já existe", () => {
  it("outro CRM conectado: o dele vale, nada muda", () => {
    const p = planejarSincronia([estado("c1")], pedidos("c1"),
      existentes(["c1", { id: "k", provedor: "kommo", ativa: true, config: { subdominio: "x.kommo.com" } }]), HOJE);
    expect(p).toEqual({ novas: [], mudancas: [] });
  });

  it("pausada esperando o WhatsApp e ele conectou: volta ATIVA, sem o motivo, com início = hoje", () => {
    const p = planejarSincronia([estado("c1", { cadastrou_em: "2026-11-27T14:45:00.000Z" })], pedidos("c1"),
      existentes(["c1", { id: "x1", provedor: "ancora", ativa: false, config: { inicio: "2026-11-27", pausa: "sem_whatsapp" } }]), HOJE);
    expect(p.mudancas).toEqual([{ id: "x1", client_id: "c1", motivo: "whatsapp", dados: { ativa: true, config: { inicio: HOJE } } }]);
    expect(p.novas).toEqual([]);
  });

  it("pausada esperando o WhatsApp e ele continua desconectado: fica como está", () => {
    const p = planejarSincronia([estado("c1", { whatsapp: false })], pedidos("c1"),
      existentes(["c1", { id: "x1", provedor: "ancora", ativa: false, config: { inicio: "2026-11-27", pausa: "sem_whatsapp" } }]), HOJE);
    expect(p.mudancas).toEqual([]);
  });

  it("pausa feita pelo time (manual ou antiga sem motivo) NUNCA volta sozinha, mesmo com WhatsApp", () => {
    const p = planejarSincronia([estado("c1"), estado("c2")], pedidos("c1", "c2"), existentes(
      ["c1", { id: "x1", provedor: "ancora", ativa: false, config: { inicio: "2026-11-27", pausa: "manual" } }],
      ["c2", { id: "x2", provedor: "ancora", ativa: false, config: { inicio: "2026-11-27" } }],
    ), HOJE);
    expect(p.mudancas).toEqual([]);
  });

  it("ativa sem o dia do cadastro: completa o início e mantém o resto da config", () => {
    const p = planejarSincronia([estado("c1", { cadastrou_em: "2026-11-02T13:00:00.000Z" })], pedidos("c1"),
      existentes(["c1", { id: "x1", provedor: "ancora", ativa: true, config: null }]), HOJE);
    expect(p.mudancas).toEqual([{ id: "x1", client_id: "c1", motivo: "inicio", dados: { config: { inicio: "2026-11-02" } } }]);
  });

  it("ativa e com início: nada a fazer (a sincronia de 15 em 15 min não regrava à toa)", () => {
    const p = planejarSincronia([estado("c1")], pedidos("c1"),
      existentes(["c1", { id: "x1", provedor: "ancora", ativa: true, config: { inicio: "2026-12-17" } }]), HOJE);
    expect(p).toEqual({ novas: [], mudancas: [] });
  });
});

describe("ajudantes", () => {
  it("inicioDaConfig só aceita AAAA-MM-DD", () => {
    expect(inicioDaConfig({ inicio: "2026-12-17" })).toBe("2026-12-17");
    expect(inicioDaConfig({ inicio: "17/12/2026" })).toBeNull();
    expect(inicioDaConfig(null)).toBeNull();
  });

  it("motivoDaPausa e semPausa", () => {
    expect(motivoDaPausa({ pausa: "sem_whatsapp" })).toBe("sem_whatsapp");
    expect(motivoDaPausa({ pausa: "outro" as never })).toBeNull();
    expect(semPausa({ inicio: "2026-12-01", pausa: "manual" })).toEqual({ inicio: "2026-12-01" });
    expect(semPausa(null)).toEqual({});
  });

  it("a ficha explica a pausa do Âncora", () => {
    expect(explicarPausaAncora({ pausa: "sem_whatsapp" }, false)).toMatch(/Esperando o cliente conectar o WhatsApp/);
    expect(explicarPausaAncora({ pausa: "sem_whatsapp" }, true)).toMatch(/próxima conferência/);
    expect(explicarPausaAncora({}, true)).toMatch(/Voltar a usar no relatório/);
    expect(explicarPausaAncora({ pausa: "manual" }, true)).toBeNull();
    expect(explicarPausaAncora({}, false)).toBeNull();
  });
});
