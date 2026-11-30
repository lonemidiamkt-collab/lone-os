import { describe, expect, it } from "vitest";
import { motivosPedidos, resumoDoMotivo, somarMotivo } from "@/lib/conteudo/motivo-alteracao";

const EM = "2026-11-25T15:30:00Z"; // 12:30 em São Paulo
const DEPOIS = "2026-11-25T17:00:00Z";

describe("somar pedido de alteração", () => {
  it("sem pendente: só o novo (o motivo da entrega passada não volta)", () => {
    expect(somarMotivo({ motivo: "velho", em: null }, { motivo: " preço ", quem: "Ana", em: EM })).toBe("preço");
  });
  it("com pendente: os dois, com hora e autor; o terceiro também", () => {
    const dois = somarMotivo({ motivo: "preço", em: EM }, { motivo: "foto", quem: "Ana", em: DEPOIS });
    expect(dois).toBe("[1º pedido · 25/11 12:30]\npreço\n\n[Ana · 25/11 14:00]\nfoto");
    const tres = somarMotivo({ motivo: dois, em: DEPOIS }, { motivo: "logo\n\n[maior]", quem: "Léo [x]", em: DEPOIS });
    expect(motivosPedidos(tres)).toEqual(["preço", "foto", "logo\n\n[maior]"]);
    expect(resumoDoMotivo(dois)).toBe("2 pedidos · último: foto");
  });
  it("o mesmo pedido de novo não entra duas vezes", () => {
    expect(somarMotivo({ motivo: "preço", em: EM }, { motivo: "preço ", quem: "Ana", em: DEPOIS })).toBe("preço");
  });
  it("motivo longo não é cortado em 1000", () => {
    expect(somarMotivo({}, { motivo: "a".repeat(2500), em: EM })).toHaveLength(2500);
  });
  it("um só, ou nenhum", () => {
    expect(resumoDoMotivo("preço")).toBe("preço");
    expect(resumoDoMotivo(undefined)).toBe("");
  });
});
