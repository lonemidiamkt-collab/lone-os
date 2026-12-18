import { describe, expect, it } from "vitest";
import {
  arrobaNormalizada, chaveRecusa, compacto, contarPalavras, decidir, palavras, pontuar, semelhanca,
  PONTOS_FORTE, PONTOS_SUGESTAO, type ClienteCasavel, type Recurso,
} from "@/lib/integracoes/casamento";

// Dados inventados. A cidade "Vale Claro" aparece no nome de vários clientes (como acontece de verdade com a cidade
// onde a agência tem muitos clientes) — o caso que mais engana um casamento por nome.
const cli = (id: string, nome: string, extra: Partial<ClienteCasavel> = {}): ClienteCasavel => ({ id, nomes: [nome], ligado: {}, ...extra });

const BASE: ClienteCasavel[] = [
  cli("c1", "Vale Claro Tintas", { nomes: ["Vale Claro Tintas", "Vale Claro Tintas", "DEPOSITO DAS TINTAS VALE CLARO LTDA"] }),
  cli("c2", "Pedro Tintas Vale Claro"),
  cli("c3", "Bolo Fofo Vale Claro"),
  cli("c4", "Clínica Vitalle Vale Claro"),
  cli("c5", "Pizzaria Forno Vale Claro"),
  cli("c6", "Gelato Vale Claro"),
  cli("c7", "Mercadão Material de Construção"),
  cli("c8", "Zeta Material de Construção"),
  cli("c9", "Ômega Material de Construção"),
];

describe("palavras / normalização", () => {
  it("tira a Lone, o rótulo e o sufixo de empresa", () => {
    expect(palavras("LM - Vale Claro Tintas")).toEqual(["vale", "claro", "tinta"]);
    expect(palavras("Marketing - Bolo Fofo (Lone mídia)")).toEqual(["bolo", "fofo"]);
    expect(palavras("Marketing - Zeta x Lone mídia")).toEqual(["zeta"]);
    expect(palavras("Vale Claro tintas - Marketing")).toEqual(["vale", "claro", "tinta"]);
    expect(palavras("PEDRO DE OLIVEIRA TINTAS LTDA - ME")).toEqual(["pedro", "oliveira", "tinta"]);
  });
  it("sem acento, apóstrofo e plural simples", () => {
    expect(palavras("Pizzaria Forno’s")).toEqual(["pizzaria", "forno"]);
    expect(palavras("Ômega Construção")).toEqual(["omega", "construcao"]);
  });
  it("domínio do Analytics vira o nome", () => {
    expect(palavras("www.gelatovc.com.br - GA4")).toEqual(["gelatovc"]);
  });
  it("parêntese que não é da Lone fica", () => {
    expect(palavras("Bolo Fofo (Centro)")).toEqual(["bolo", "fofo", "centro"]);
  });
  it("compacto junta palavras e @ normaliza", () => {
    expect(compacto("Body Skin")).toBe(compacto("Bodyskin"));
    expect(arrobaNormalizada("@Vale.Claro_Tintas")).toBe("valeclarotintas");
    expect(arrobaNormalizada("pedrotintasoficial")).toBe("pedrotintas");
  });
});

describe("semelhanca", () => {
  const df = contarPalavras(BASE);
  it("nome igual depois de limpar = 100", () => {
    expect(semelhanca("Vale Claro Tintas", "LM - Vale Claro Tintas", df)).toEqual({ pontos: 100, distintivo: true });
  });
  it("palavra que muitos clientes têm (a cidade, 'tintas') não casa cliente errado", () => {
    const s = semelhanca("Vale Claro Tintas", "LM - Pedro Tintas", df);
    expect(s.pontos).toBeLessThan(PONTOS_SUGESTAO);
    const s2 = semelhanca("Vale Claro Tintas", "Pedro Tintas Vale Claro", df);
    expect(s2.pontos).toBeLessThan(PONTOS_SUGESTAO);
  });
  it("marca rara + cidade comum casa forte com o nome só da marca", () => {
    const s = semelhanca("Bolo Fofo Vale Claro", "Marketing - Bolo Fofo (Lone mídia)", df);
    expect(s.pontos).toBeGreaterThanOrEqual(PONTOS_FORTE);
    expect(s.distintivo).toBe(true);
  });
  it("palavras grudadas casam ('Body Skin' com 'Bodyskin')", () => {
    const s = semelhanca("Body Skin Vale Claro", "LM - Bodyskin", df);
    expect(s.distintivo).toBe(true);
    expect(s.pontos).toBeGreaterThanOrEqual(PONTOS_FORTE);
  });
  it("palavra que sobra e só este cliente tem derruba o forte ('Vitalle' × 'Clínica Vitalle')", () => {
    const s = semelhanca("Clínica Vitalle Vale Claro", "Vitalle", df);
    expect(s.pontos).toBeLessThan(PONTOS_FORTE);
  });
  it("cidade que sobra no nome do cliente não atrapalha ('Pedro Tintas Vale Claro' × 'LM - Pedro Tintas')", () => {
    expect(semelhanca("Pedro Tintas Vale Claro", "LM - Pedro Tintas", df).pontos).toBeGreaterThanOrEqual(PONTOS_FORTE);
  });
  it("só palavras comuns em comum não é distintivo", () => {
    const s = semelhanca("Mercadão Material de Construção", "Material de Construção Vale Claro", df);
    expect(s.distintivo).toBe(false);
  });
});

describe("pontuar", () => {
  const df = contarPalavras(BASE);
  it("mesmo telefone é forte", () => {
    const c = cli("c1", "Vale Claro Tintas", { telefones: ["(22) 99876-5432"] });
    const r: Recurso = { tipo: "perfil", chave: "locations/1", nome: "Depósito X", telefone: "+55 22 9876-5432" };
    expect(pontuar(c, r, df)).toMatchObject({ pontos: 100, motivo: "mesmo telefone", distintivo: true });
  });
  it("mesmo @ da ficha é forte", () => {
    const c = cli("c2", "Pedro Tintas Vale Claro", { arrobas: ["pedrotintasoficial"] });
    const r: Recurso = { tipo: "instagram", chave: "1789", nome: "Página qualquer", arroba: "pedrotintas" };
    expect(pontuar(c, r, df)).toMatchObject({ pontos: 100, motivo: "mesmo @ da ficha" });
  });
  it("@ igual ao nome do cliente", () => {
    const c = cli("c1", "Vale Claro Tintas");
    const r: Recurso = { tipo: "instagram", chave: "1790", nome: "VC Tintas", arroba: "valeclarotintas" };
    expect(pontuar(c, r, df)).toMatchObject({ pontos: 95, motivo: "@ igual ao nome" });
  });
  it("usa a razão social e os outros nomes do recurso", () => {
    const c = BASE[0];
    const r: Recurso = { tipo: "analytics", chave: "properties/9", nome: "Site", outrosNomes: ["Depósito das Tintas Vale Claro"] };
    expect(pontuar(c, r, df).pontos).toBe(100);
  });
});

describe("decidir — liga sozinho × sugere", () => {
  const meta = (chave: string, nome: string): Recurso => ({ tipo: "meta", chave, nome });

  it("forte, único dos dois lados e livre: liga sozinho", () => {
    const r = decidir({ tipo: "meta", clientes: BASE, recursos: [meta("act_1", "LM - Vale Claro Tintas"), meta("act_2", "LM - Pedro Tintas")] });
    expect(r.automaticos.map((a) => [a.clientId, a.chave])).toEqual(expect.arrayContaining([["c1", "act_1"], ["c2", "act_2"]]));
    expect(r.sugestoes).toEqual([]);
  });

  it("cliente que já tem o tipo não é tocado", () => {
    const clientes = BASE.map((c) => (c.id === "c1" ? { ...c, ligado: { meta: "act_9" } } : c));
    const r = decidir({ tipo: "meta", clientes, recursos: [meta("act_1", "LM - Vale Claro Tintas")] });
    expect(r.automaticos).toEqual([]);
    expect(r.sugestoes).toEqual([]);
  });

  it("recurso já ligado a outro cliente ATIVO: nem liga nem sugere", () => {
    const clientes = [...BASE, cli("c10", "Outro Nome", { ligado: { whatsapp: "g1@g.us" } })];
    const r = decidir({ tipo: "whatsapp", clientes, recursos: [{ tipo: "whatsapp", chave: "g1@g.us", nome: "Gelato Vale Claro - Marketing" }] });
    expect(r.automaticos).toEqual([]);
    expect(r.sugestoes).toEqual([]);
  });

  it("recurso que esteve em ex-cliente: só sugere, dizendo de quem era", () => {
    const clientes = [...BASE, cli("c11", "Gelato Antigo", { ligado: { whatsapp: "g2@g.us" }, ativo: false })];
    const r = decidir({ tipo: "whatsapp", clientes, recursos: [{ tipo: "whatsapp", chave: "g2@g.us", nome: "Marketing - Gelato Vale Claro" }], nomeDe: (id) => (id === "c11" ? "Gelato Antigo" : id) });
    expect(r.automaticos).toEqual([]);
    expect(r.sugestoes).toMatchObject([{ clientId: "c6", chave: "g2@g.us", donoAnterior: "Gelato Antigo (ex-cliente)" }]);
  });

  it("duas opções fortes para o mesmo cliente: sugere as duas, não liga", () => {
    const r = decidir({ tipo: "meta", clientes: BASE, recursos: [meta("act_1", "LM - Bolo Fofo"), meta("act_3", "Bolo Fofo Vale Claro")] });
    expect(r.automaticos).toEqual([]);
    expect(r.sugestoes.filter((s) => s.clientId === "c3").map((s) => s.chave).sort()).toEqual(["act_1", "act_3"]);
  });

  it("dois clientes com o mesmo nome forte: não liga nenhum", () => {
    const clientes = [...BASE, cli("c12", "Gelato Vale Claro")];
    const r = decidir({ tipo: "meta", clientes, recursos: [meta("act_5", "LM - Gelato Vale Claro")] });
    expect(r.automaticos).toEqual([]);
    expect(r.sugestoes.map((s) => s.clientId).sort()).toEqual(["c12", "c6"]);
  });

  it("concorrente que já tem vínculo também conta (pode ser a segunda conta dele)", () => {
    const clientes = [...BASE, cli("c12", "Gelato Vale Claro", { ligado: { meta: "act_77" } })];
    const r = decidir({ tipo: "meta", clientes, recursos: [meta("act_5", "LM - Gelato Vale Claro")] });
    expect(r.automaticos).toEqual([]);
    expect(r.sugestoes.map((s) => s.clientId)).toEqual(["c6"]);
  });

  it("nome parecido (abaixo do forte) vira sugestão", () => {
    const r = decidir({ tipo: "meta", clientes: BASE, recursos: [meta("act_8", "LM - Clínica Vitalle Estética")] });
    expect(r.automaticos).toEqual([]);
    expect(r.sugestoes).toMatchObject([{ clientId: "c4", chave: "act_8" }]);
    expect(r.sugestoes[0].pontos).toBeLessThan(PONTOS_FORTE);
  });

  it("par recusado (ou desfeito) não volta nem como sugestão", () => {
    const r = decidir({ tipo: "meta", clientes: BASE, recursos: [meta("act_1", "LM - Vale Claro Tintas")], recusas: new Set([chaveRecusa("c1", "act_1")]) });
    expect(r.automaticos).toEqual([]);
    expect(r.sugestoes).toEqual([]);
  });

  it("apenasSugerir (Instagram só com @ público): sugere mesmo com casamento forte", () => {
    const clientes = BASE.map((c) => (c.id === "c1" ? { ...c, apenasSugerir: ["instagram" as const] } : c));
    const r = decidir({ tipo: "instagram", clientes, recursos: [{ tipo: "instagram", chave: "17", nome: "Vale Claro Tintas", arroba: "valeclarotintas" }] });
    expect(r.automaticos).toEqual([]);
    expect(r.sugestoes).toMatchObject([{ clientId: "c1", chave: "17" }]);
  });

  it("ex-cliente nunca recebe ligação", () => {
    const clientes = BASE.map((c) => (c.id === "c5" ? { ...c, ativo: false } : c));
    const r = decidir({ tipo: "meta", clientes, recursos: [meta("act_4", "LM - Pizzaria Forno Vale Claro")] });
    expect(r.automaticos).toEqual([]);
    expect(r.sugestoes).toEqual([]);
  });

  it("grupo com cidade comum não casa com o cliente errado da mesma cidade", () => {
    const r = decidir({ tipo: "whatsapp", clientes: BASE, recursos: [{ tipo: "whatsapp", chave: "g3@g.us", nome: "Marketing - Pedro Tintas" }] });
    expect(r.automaticos.map((a) => a.clientId)).toEqual(["c2"]);
    expect(r.sugestoes.some((s) => s.clientId === "c1")).toBe(false);
  });

  it("guarda o extra (login da MCC) para a gravação", () => {
    const r = decidir({ tipo: "google_ads", clientes: BASE, recursos: [{ tipo: "google_ads", chave: "1234567890", nome: "Zeta Material de Construção", extra: { loginId: "9999999999" } }] });
    expect(r.automaticos).toMatchObject([{ clientId: "c8", extra: { loginId: "9999999999" } }]);
  });

  it("recurso repetido na lista (dois Business) conta uma vez só", () => {
    const r = decidir({ tipo: "meta", clientes: BASE, recursos: [meta("act_1", "LM - Vale Claro Tintas"), meta("act_1", "LM - Vale Claro Tintas")] });
    expect(r.automaticos).toHaveLength(1);
  });
});
