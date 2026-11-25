// "É a mesma pessoa?" — acento, caixa e espaço não separam ninguém do próprio quadro (Onda 1.2).
import { describe, expect, it } from "vitest";
import { membroDaEquipe, mesmaPessoa, nomesParecidos, opcoesDePessoa } from "@/lib/equipe/pessoa";
import { contagemPorQuadro, ehDoQuadro, quadrosDisponiveis, SEM_DONO } from "@/lib/design/dono";

const equipe = [{ name: "José Lima" }, { name: "Carla Souza" }, { name: "Carla Dias" }];

describe("mesma pessoa", () => {
  it("acento, caixa e espaço", () => {
    expect(mesmaPessoa("José ", "jose")).toBe(true);
    expect(mesmaPessoa("Ana  Paula", "ana paula")).toBe(true);
    expect(mesmaPessoa("Bruno", "Brunno")).toBe(false);
  });
  it("ninguém não é igual a ninguém", () => {
    expect(mesmaPessoa("", "")).toBe(false);
    expect(mesmaPessoa(null, undefined)).toBe(false);
  });
  it("primeiro nome só vale quando é único", () => {
    expect(membroDaEquipe("jose", equipe)?.name).toBe("José Lima");
    expect(membroDaEquipe("Carla", equipe)).toBeNull();
    expect(membroDaEquipe("José Antônio", equipe)).toBeNull();
  });
});

describe("o nome gravado sempre aparece no campo", () => {
  it("fora da equipe", () => expect(opcoesDePessoa("Fulano", equipe)[0]).toEqual({ valor: "Fulano", rotulo: "Fulano (fora da equipe)" }));
  it("grafia diferente", () => expect(opcoesDePessoa("jose lima", equipe)[0].rotulo).toBe("jose lima (grafia diferente de José Lima)"));
  it("igual ou vazio: só a equipe", () => {
    expect(opcoesDePessoa("Carla Dias", equipe)).toHaveLength(3);
    expect(opcoesDePessoa(null, equipe)).toHaveLength(3);
  });
});

describe("quadro do designer", () => {
  const clientes = [{ id: "1", assignedDesigner: "José " }, { id: "2", assignedDesigner: "jose" }, { id: "3", assignedDesigner: null }];
  const demandas = [{ clientId: "1", status: "queued" }, { clientId: "2", status: "queued" }, { clientId: "3", status: "queued" }];
  it("grafias da mesma pessoa são UM quadro, com a conta junta", () => {
    const quadros = quadrosDisponiveis(demandas, clientes);
    expect(quadros).toEqual(["José", SEM_DONO]);
    expect(contagemPorQuadro(demandas, clientes)).toEqual({ "José": 2, [SEM_DONO]: 1 });
    expect(demandas.map((d) => ehDoQuadro(d, clientes, "JOSÉ"))).toEqual([true, true, false]);
  });
});

describe("grafias parecidas (só aponta, não junta)", () => {
  const time = [{ name: "Mateus" }, { name: "Matias" }, { name: "Ana" }];
  it("uma letra a mais e sobrenome a mais aparecem; outra pessoa da equipe e nome distante não", () => {
    expect(nomesParecidos("Mateus", ["Matheus", "mateus ", "Mateus Alves", "Matias", "Marcelo", null, ""], time)).toEqual(["Matheus", "Mateus Alves"]);
  });
  it("nome curto não casa por aproximação", () => expect(nomesParecidos("Ana", ["Eva", "Ada"], time)).toEqual([]));
});
