// Serviço × responsável: UMA tabela para Novo cliente, Editar e Pendentes (Onda 1.2).
import { describe, expect, it } from "vitest";
import { carteiraDe, equipeQueNaoFicou, exigencia, fraseDoQueNaoFicou, motivoDaEquipe, resolverEquipe, resumoDaEquipe, sugerirResponsavel } from "@/lib/clients/equipe-do-servico";
import { camposDaEquipe, formDoCliente, soOQueMudou } from "@/lib/clients/editar-cliente";
import type { Client } from "@/lib/types";

const O = "obrigatorio", P = "opcional", N = "nao_se_aplica";
describe("tabela", () => {
  it.each([
    ["lone_growth", O, O, O], ["assessoria_trafego", O, N, P], ["assessoria_social", N, O, O], ["assessoria_design", N, P, O],
    ["trafego_pago", O, N, P], ["trafego_social_site", O, O, O], ["site", N, N, P], ["", N, N, P],
  ])("%s", (s, t, so, d) => {
    expect([exigencia(s, "assignedTraffic"), exigencia(s, "assignedSocial"), exigencia(s, "assignedDesigner")]).toEqual([t, so, d]);
  });
});

const designers = [{ name: "Aline", role: "designer" }, { name: "Bia", role: "designer" }];
const carteira = [
  { assignedDesigner: "Aline" }, { assignedDesigner: "aline " }, { assignedDesigner: "Bia" },
  { assignedDesigner: "Bia", active: false }, { assignedDesigner: "Bia", draftStatus: "awaiting_approval" },
];
describe("sugestão por carga", () => {
  it("quem tem menos clientes ativos — não o primeiro do alfabeto", () => {
    expect(carteiraDe("Aline", "assignedDesigner", carteira)).toBe(2);
    expect(sugerirResponsavel("assignedDesigner", designers, carteira)).toBe("Bia");
  });
  it("ausente não é sugerido; sem ninguém, nada", () => {
    expect(sugerirResponsavel("assignedDesigner", [designers[0], { ...designers[1], unavailable_until: "2999-01-01" }], carteira)).toBe("Aline");
    expect(sugerirResponsavel("assignedDesigner", [], carteira)).toBeNull();
  });
  it("tráfego sugere gestor de tráfego antes da gerência", () => {
    expect(sugerirResponsavel("assignedTraffic", [{ name: "Ava", role: "manager" }, { name: "Zeca", role: "traffic" }], [])).toBe("Zeca");
  });
});

const resolver = (servico: string, o: Partial<Parameters<typeof resolverEquipe>[0]> = {}) =>
  Object.fromEntries(resolverEquipe({ servico, escolhas: {}, candidatos: (c) => (c === "assignedDesigner" ? designers : [{ name: "Sol" }]), carteira, ...o }).map((x) => [x.campo, x]));
describe("o que vai ser gravado", () => {
  it("só social: designer entra (antes gravava vazio)", () => {
    expect(resolver("assessoria_social").assignedDesigner).toMatchObject({ valor: "Bia", sugerido: true });
    expect(resolver("assessoria_social").assignedTraffic.valor).toBe("");
  });
  it("gravado vence a sugestão; escolha vence os dois; opcional não é sugerido", () => {
    expect(resolver("lone_growth", { gravado: { assignedDesigner: "Aline" } }).assignedDesigner).toMatchObject({ valor: "Aline", sugerido: false });
    expect(resolver("lone_growth", { gravado: { assignedDesigner: "Aline" }, escolhas: { assignedDesigner: "Bia" } }).assignedDesigner.valor).toBe("Bia");
    expect(resolver("assessoria_trafego").assignedDesigner.valor).toBe("");
    expect(resolver("assessoria_trafego", { escolhas: { assignedDesigner: "Bia" } }).assignedDesigner.valor).toBe("Bia");
  });
  it("por que não dá para aprovar: carregando ≠ erro ≠ falta escolher ≠ equipe sem designer", () => {
    const vazio = resolverEquipe({ servico: "assessoria_design", escolhas: {}, candidatos: () => [], carteira: [] });
    expect(motivoDaEquipe(vazio, { loading: true })).toMatch(/Carregando/);
    expect(motivoDaEquipe(vazio, { erro: "x" })).toMatch(/Não consegui carregar a equipe/);
    expect(motivoDaEquipe(vazio, {})).toBeNull();
    const tirou = resolverEquipe({ servico: "assessoria_design", escolhas: { assignedDesigner: "" }, candidatos: () => designers, carteira: [] });
    expect(motivoDaEquipe(tirou, {})).toBe("Falta escolher: Designer.");
  });
});

describe("editar cliente usa a mesma tabela", () => {
  const cli = (o: Partial<Client>) => ({ id: "c", name: "Loja", postsGoal: 12, ...o }) as Client;
  it("tráfego sem designer pode receber o primeiro", () => {
    const c = cli({ serviceType: "assessoria_trafego" });
    expect(camposDaEquipe("assessoria_trafego", c).needsDesigner).toBe(true);
    const f = formDoCliente(c);
    expect(soOQueMudou(f, { ...f, assignedDesigner: "Bia" }, c)).toEqual({ assignedDesigner: "Bia" });
  });
});

describe("conferir o que ficou gravado", () => {
  it("o banco recusou calado: diz qual campo e o que ficou", () => {
    const d = equipeQueNaoFicou({ assignedSocial: "Sol", assignedDesigner: "Bia" }, { assigned_social: null, assigned_designer: "Bia" });
    expect(d).toEqual([{ campo: "assignedSocial", rotulo: "Social Media", ficou: "" }]);
    expect(fraseDoQueNaoFicou(d)).toMatch(/Social Media ficou "ninguém"/);
  });
  it("tirar alguém (vazio) é igual a null; sem linha ou sem a coluna não acusa", () => {
    expect(equipeQueNaoFicou({ assignedDesigner: "" }, { assigned_designer: null })).toEqual([]);
    expect(equipeQueNaoFicou({ assignedDesigner: "Bia" }, null)).toEqual([]);
    expect(equipeQueNaoFicou({ assignedDesigner: "Bia" }, {})).toEqual([]);
  });
  it("a confirmação diz quem ficou", () => expect(resumoDaEquipe({ assignedDesigner: "Bia", phone: "1" })).toBe("Designer: Bia"));
});
