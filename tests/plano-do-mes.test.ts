import { describe, it, expect } from "vitest";
import {
  lerLinhaDoPlano, mesDe, nomeDoMes, planoDoMesSchema, planoParaLoninho, somarMes, temaDoDiaParaLegenda, type PlanoDoMes,
} from "@/lib/conteudo/plano-do-mes";

const plano: PlanoDoMes = {
  mes: "2027-01", foco: "Verão: área externa", objetivo: "Vender piso antiderrapante", observacoes: null,
  dias: [
    { dia: "2027-01-05", tipo: "post", tema: "Piso para varanda", obs: null },
    { dia: "2027-01-05", tipo: "promo", tema: "Semana do antiderrapante", obs: "até 10/01" },
    { dia: "2027-01-20", tipo: "data", tema: "Dia de São Sebastião", obs: null },
  ],
};

describe("mês", () => {
  it("mesDe usa o fuso de Brasília e aceita AAAA-MM-DD", () => {
    expect(mesDe("2027-01-31")).toBe("2027-01");
    // 01/02 00:30 UTC ainda é 31/01 em Brasília.
    expect(mesDe(new Date("2027-02-01T00:30:00Z"))).toBe("2027-01");
  });
  it("somarMes vira o ano", () => {
    expect(somarMes("2026-12", 1)).toBe("2027-01");
    expect(somarMes("2027-01", -1)).toBe("2026-12");
  });
  it("nome do mês", () => expect(nomeDoMes("2027-03")).toBe("março de 2027"));
});

describe("validação", () => {
  const base = { mes: "2027-01", dias: [{ dia: "2027-01-05", tipo: "post", tema: "Piso" }] };
  it("aceita o plano e limpa os vazios", () => {
    const r = planoDoMesSchema.safeParse({ ...base, foco: "  ", objetivo: " X " });
    expect(r.success && r.data.foco).toBe(null);
    expect(r.success && r.data.objetivo).toBe("X");
  });
  it("recusa dia de outro mês e diz qual", () => {
    const r = planoDoMesSchema.safeParse({ ...base, dias: [{ dia: "2027-02-01", tipo: "post", tema: "Piso" }] });
    expect(r.success).toBe(false);
    expect(!r.success && r.error.issues[0].message).toContain("01/02/2027");
  });
  it("recusa dia que não existe e tema vazio", () => {
    expect(planoDoMesSchema.safeParse({ mes: "2027-02", dias: [{ dia: "2027-02-30", tipo: "post", tema: "Piso" }] }).success).toBe(false);
    expect(planoDoMesSchema.safeParse({ ...base, dias: [{ dia: "2027-01-05", tipo: "post", tema: " " }] }).success).toBe(false);
  });
  it("recusa tipo desconhecido e mês torto", () => {
    expect(planoDoMesSchema.safeParse({ ...base, dias: [{ dia: "2027-01-05", tipo: "festa", tema: "Piso" }] }).success).toBe(false);
    expect(planoDoMesSchema.safeParse({ ...base, mes: "2027-13" }).success).toBe(false);
  });
});

describe("leitura do banco", () => {
  it("jsonb torto não derruba e a lista sai em ordem", () => {
    const p = lerLinhaDoPlano({
      foco: "F", objetivo_principal: "O",
      dias: [{ dia: "2027-01-20", tipo: "data", tema: "B" }, null, { dia: "x", tema: "C" }, { dia: "2027-01-02", tipo: "??", tema: "A" }],
    }, "2027-01");
    expect(p.dias.map((d) => d.tema)).toEqual(["A", "B"]);
    expect(p.dias[0].tipo).toBe("post");
    expect(p.objetivo).toBe("O");
  });
  it("sem linha = plano vazio do mês", () => {
    expect(lerLinhaDoPlano(null, "2027-01")).toMatchObject({ mes: "2027-01", foco: null, dias: [] });
  });
});

describe("o que a legenda recebe", () => {
  it("tema do dia (com promoção) + foco do mês", () => {
    const t = temaDoDiaParaLegenda(plano, "2027-01-05")!;
    expect(t).toContain("Piso para varanda");
    expect(t).toContain("Semana do antiderrapante (promoção) — até 10/01");
    expect(t).toContain("foco do mês: Verão: área externa");
  });
  it("dia sem nada planejado leva só o foco; sem plano, nada", () => {
    expect(temaDoDiaParaLegenda(plano, "2027-01-06")).toBe("foco do mês: Verão: área externa");
    expect(temaDoDiaParaLegenda(null, "2027-01-06")).toBeNull();
    expect(temaDoDiaParaLegenda({ ...plano, foco: null }, "2027-01-06")).toBeNull();
  });
});

describe("o que o Loninho recebe", () => {
  it("foco, objetivo e só os próximos dias", () => {
    const t = planoParaLoninho(plano, "2027-01-04")!;
    expect(t).toContain("JANEIRO DE 2027");
    expect(t).toContain("Foco do mês: Verão: área externa");
    expect(t).toContain("Piso para varanda");
    expect(t).not.toContain("São Sebastião"); // 20/01 está fora dos 10 dias
  });
  it("plano vazio não vira texto", () => {
    expect(planoParaLoninho({ mes: "2027-01", foco: null, objetivo: null, observacoes: null, dias: [] }, "2027-01-04")).toBeNull();
    expect(planoParaLoninho(null, "2027-01-04")).toBeNull();
  });
});
