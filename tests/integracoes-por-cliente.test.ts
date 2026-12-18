import { describe, expect, it } from "vitest";
import { celula, contarPorColuna, faltaAlgo, montarLinha, ondeResolver, pedidoDeLigar, type DadosCliente } from "@/lib/integracoes/por-cliente";

const base: DadosCliente = { id: "11111111-1111-1111-1111-111111111111", nome: "Cliente Teste" };

describe("celula", () => {
  it("ligado, com erro e falta — Meta", () => {
    expect(celula("meta", { ...base, meta: { conta: "act_1", nomeConta: "LM - Teste" } })).toMatchObject({ estado: "ligado", texto: "LM - Teste" });
    expect(celula("meta", { ...base, meta: { conta: "act_1", nomeConta: "LM - Teste", erro: "conta desativada na Meta" } }))
      .toMatchObject({ estado: "erro", detalhe: "conta desativada na Meta" });
    expect(celula("meta", { ...base, meta: { conta: null, nomeConta: null } })).toMatchObject({ estado: "falta" });
  });

  it("sem vínculo e com sugestão = sugestão", () => {
    const c = celula("whatsapp", { ...base, whatsapp: { jid: null, nome: null }, sugestoes: { whatsapp: [{ chave: "g@g.us", nome: "Marketing - Teste", pontos: 90, motivo: "mesmo nome" }] } });
    expect(c).toMatchObject({ estado: "sugestao", texto: "Marketing - Teste" });
    expect(c.sugestoes).toHaveLength(1);
  });

  it("não conferido nunca vira 'falta' nem 'ligado'", () => {
    const c = celula("meta", { ...base, meta: { conta: null, nomeConta: null }, naoConferido: { meta: "não li a carteira" } });
    expect(c).toMatchObject({ estado: "erro", texto: "Não consegui conferir" });
    const a = celula("ancora", { ...base, crm: undefined, naoConferido: { ancora: "não li as conexões" } });
    expect(a.estado).toBe("erro");
  });

  it("grupo que sumiu da instância é erro", () => {
    expect(celula("whatsapp", { ...base, whatsapp: { jid: "g@g.us", nome: "Grupo", sumiu: true } })).toMatchObject({ estado: "erro" });
  });

  it("Instagram só com @ público: ligado (público) ou sugestão da conta completa", () => {
    expect(celula("instagram", { ...base, instagram: { igId: null, arroba: null, publico: "teste" } })).toMatchObject({ estado: "ligado", detalhe: "só o perfil público" });
    expect(celula("instagram", { ...base, instagram: { igId: null, arroba: null, publico: "teste" }, sugestoes: { instagram: [{ chave: "17", nome: "Teste", pontos: 100, motivo: "mesmo @ da ficha" }] } }))
      .toMatchObject({ estado: "sugestao" });
  });

  it("CRM: Âncora ativo, pausado, Kommo, cadastrou sem conexão", () => {
    expect(celula("ancora", { ...base, crm: { provedor: "ancora", ativa: true, erro: null } })).toMatchObject({ estado: "ligado", texto: "Âncora" });
    expect(celula("ancora", { ...base, crm: { provedor: "ancora", ativa: false, erro: null } })).toMatchObject({ estado: "erro", texto: "Âncora pausado" });
    expect(celula("ancora", { ...base, crm: { provedor: "kommo", ativa: true, erro: null } })).toMatchObject({ estado: "ligado", texto: "Kommo" });
    expect(celula("ancora", { ...base, crm: null, ancoraCadastrou: true })).toMatchObject({ estado: "sugestao" });
    expect(celula("ancora", { ...base, crm: null })).toMatchObject({ estado: "falta" });
  });

  it("Site = API aberta do CRM", () => {
    expect(celula("site", { ...base, crm: { provedor: "api_aberta", ativa: true, erro: null } })).toMatchObject({ estado: "ligado" });
    expect(celula("site", { ...base, crm: { provedor: "ancora", ativa: true, erro: null } })).toMatchObject({ estado: "falta" });
  });

  it("ligado sozinho leva o registro do desfazer", () => {
    const c = celula("perfil", { ...base, perfil: { local: "locations/1", nome: "Teste" }, automaticos: { perfil: { logId: "L1", em: "2026-12-18T10:00:00Z" } } });
    expect(c).toMatchObject({ estado: "ligado", automatico: { logId: "L1" }, detalhe: "ligado sozinho pela descoberta" });
  });

  it("Google com aviso parcial continua ligado (o erro de verdade é o que a rota passa)", () => {
    expect(celula("google_ads", { ...base, googleAds: { conta: "1234567890", nome: "Teste", erro: null } }).estado).toBe("ligado");
  });
});

describe("linha, filtro e contagem", () => {
  const tudo: DadosCliente = {
    ...base,
    meta: { conta: "act_1", nomeConta: "A" }, instagram: { igId: "1", arroba: "a", publico: null },
    googleAds: { conta: "1", nome: "A" }, perfil: { local: "locations/1", nome: "A" }, analytics: { propriedade: "properties/1", nome: "A" },
    whatsapp: { jid: "g", nome: "G" }, crm: { provedor: "api_aberta", ativa: true, erro: null },
  };
  it("faltando algo", () => {
    const l = montarLinha(tudo);
    // api_aberta preenche Site e a coluna de CRM: tudo ligado.
    expect(faltaAlgo(l)).toBe(false);
    const l2 = montarLinha({ ...tudo, whatsapp: { jid: null, nome: null } });
    expect(faltaAlgo(l2)).toBe(true);
    expect(faltaAlgo(l2, "whatsapp")).toBe(true);
    expect(faltaAlgo(l2, "meta")).toBe(false);
  });
  it("conta por coluna", () => {
    const c = contarPorColuna([montarLinha(tudo), montarLinha({ ...base })]);
    expect(c.meta).toEqual({ ligado: 1, sugestao: 0, falta: 1, erro: 0 });
  });
});

describe("pedidoDeLigar — reaproveita a rota de cada campo", () => {
  const s = { chave: "k", nome: "N", extra: { loginId: "L", pageId: "P", username: "u" } };
  it.each([
    ["meta", "/api/clients/update", { id: base.id, metaAdAccountId: "k", metaAdAccountName: "N" }],
    ["instagram", "/api/meta/instagram/discover", { clientId: base.id, igId: "k", pageId: "P", igUsername: "u" }],
    ["google_ads", `/api/clients/${base.id}/google`, { acao: "vincular_ads", id: "k", nome: "N", loginId: "L" }],
    ["perfil", `/api/clients/${base.id}/google`, { acao: "vincular_perfil", local: "k", nome: "N" }],
    ["analytics", `/api/clients/${base.id}/google`, { acao: "vincular_analytics", propriedade: "k", nome: "N" }],
    ["whatsapp", "/api/clients/group-mapping", { mappings: [{ clientId: base.id, groupJid: "k", groupName: "N" }] }],
  ] as const)("%s", (tipo, url, corpo) => {
    expect(pedidoDeLigar(tipo, base.id, s)).toEqual({ url, corpo });
  });
  it("onde resolver", () => {
    expect(ondeResolver("whatsapp", "x")).toBe("/settings/grupos");
    expect(ondeResolver("ancora", "x")).toBe("/clients/x?tab=integracoes");
    expect(ondeResolver("meta", "x")).toBe("/clients/x?tab=admin");
  });
});
