// Teste OFFLINE das permissões do Hub de Processos.
// Permissão é o que mais falha em silêncio: a tela esconde o botão, a pessoa acha que está
// protegido, e a rota continua aberta. Aqui a regra é testada isolada.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { pode, areasQuePodeCriar, podeVerGaveta, gavetasVisiveis, gavetaDoPapel } from "@/lib/processos/permissoes";
import { AREAS_PROCESSO } from "@/lib/processos/gavetas";

describe("ver — processo escondido é processo não seguido", () => {
  it("todo papel com login enxerga qualquer área", () => {
    for (const p of ["admin", "manager", "traffic", "social", "designer", "comercial"] as const) {
      expect(pode(p, "ver", "traffic")).toBe(true);
      expect(pode(p, "ver", "cs")).toBe(true);
    }
  });

  it("sem papel não vê nada", () => {
    expect(pode(null, "ver", "social")).toBe(false);
  });
});

describe("publicar — dizer 'é assim que a Lone trabalha' é da gestão", () => {
  it("admin e manager publicam", () => {
    expect(pode("admin", "publicar", "social")).toBe(true);
    expect(pode("manager", "publicar", "traffic")).toBe(true);
  });

  it("social NÃO publica, nem na própria área", () => {
    expect(pode("social", "publicar", "social")).toBe(false);
  });

  it("ninguém do time descontinua processo", () => {
    expect(pode("traffic", "descontinuar", "traffic")).toBe(false);
    expect(pode("designer", "descontinuar", "social")).toBe(false);
    expect(pode("admin", "descontinuar", "social")).toBe(true);
  });
});

describe("criar — cada um escreve da sua área", () => {
  it("social cria processo de social e de CS, mas NÃO de tráfego", () => {
    expect(pode("social", "criar", "social")).toBe(true);
    expect(pode("social", "criar", "cs")).toBe(true);
    expect(pode("social", "criar", "traffic")).toBe(false);
  });

  it("tráfego cria o de tráfego e não mexe no social", () => {
    expect(pode("traffic", "criar", "traffic")).toBe(true);
    expect(pode("traffic", "criar", "social")).toBe(false);
  });

  it("designer participa dos processos de social (é quem executa parte deles)", () => {
    expect(pode("designer", "criar", "social")).toBe(true);
    expect(pode("designer", "criar", "comercial")).toBe(false);
  });

  it("área geral é da gestão — ninguém do time escreve regra da casa inteira", () => {
    expect(pode("social", "criar", "geral")).toBe(false);
    expect(pode("admin", "criar", "geral")).toBe(true);
  });
});

describe("areasQuePodeCriar — a tela não pode prometer o que a rota nega", () => {
  it("gestão vê todas", () => {
    expect(areasQuePodeCriar("admin")).toHaveLength(AREAS_PROCESSO.length);
    expect(areasQuePodeCriar("manager")).toContain("adm");
  });

  it("social vê social e cs", () => {
    expect(areasQuePodeCriar("social").sort()).toEqual(["cs", "social"]);
  });

  it("comercial vê só a dele", () => {
    expect(areasQuePodeCriar("comercial")).toEqual(["comercial"]);
  });
});

describe("gavetas — cada setor tem a sua, ADM só para a gestão", () => {
  const TIME = ["traffic", "social", "designer", "comercial"] as const;

  it("existem as 7 gavetas pedidas", () => {
    expect(AREAS_PROCESSO).toEqual(["social", "design", "traffic", "cs", "comercial", "adm", "geral"]);
  });

  it("gaveta Administrativo/Financeiro: só admin e manager veem", () => {
    expect(podeVerGaveta("admin", "adm")).toBe(true);
    expect(podeVerGaveta("manager", "adm")).toBe(true);
    for (const p of TIME) expect(podeVerGaveta(p, "adm"), p).toBe(false);
    expect(podeVerGaveta(null, "adm")).toBe(false);
  });

  it("quem não vê a ADM também não 'vê' pelo pode() — a rota usa os dois", () => {
    for (const p of TIME) {
      expect(pode(p, "ver", "adm")).toBe(false);
      expect(pode(p, "criar", "adm")).toBe(false);
      expect(pode(p, "anexar", "adm")).toBe(false);
    }
  });

  it("as outras gavetas continuam abertas a todo login (processo escondido é processo não seguido)", () => {
    for (const p of TIME) {
      for (const a of AREAS_PROCESSO.filter((x) => x !== "adm")) expect(podeVerGaveta(p, a), `${p} → ${a}`).toBe(true);
    }
  });

  it("gavetasVisiveis: sem a ADM para o time, com a ADM para a gestão", () => {
    expect(gavetasVisiveis("social")).not.toContain("adm");
    expect(gavetasVisiveis("social")).toHaveLength(6);
    expect(gavetasVisiveis("admin")).toHaveLength(7);
    expect(gavetasVisiveis(null)).toEqual([]);
  });

  it("a gaveta do próprio setor vem primeiro", () => {
    expect(gavetasVisiveis("designer")[0]).toBe("design");
    expect(gavetasVisiveis("traffic")[0]).toBe("traffic");
    expect(gavetasVisiveis("comercial")[0]).toBe("comercial");
    expect(gavetasVisiveis("social")[0]).toBe("social");
    expect(gavetasVisiveis("manager")[0]).toBe("adm");
    expect(gavetaDoPapel("designer")).toBe("design");
  });

  it("anexar PDF: gestão ou o setor da gaveta", () => {
    expect(pode("designer", "anexar", "design")).toBe(true);
    expect(pode("social", "anexar", "design")).toBe(false);
    expect(pode("traffic", "anexar", "traffic")).toBe(true);
    expect(pode("traffic", "anexar", "comercial")).toBe(false);
    expect(pode("manager", "anexar", "geral")).toBe(true);
    expect(pode("social", "anexar", "geral")).toBe(false);
  });

  it("designer escreve na gaveta Design; social não", () => {
    expect(pode("designer", "criar", "design")).toBe(true);
    expect(pode("social", "criar", "design")).toBe(false);
  });
});

describe("visibilidade garantida no SERVIDOR, não só na tela", () => {
  const ler = (f: string) => readFileSync(f, "utf8");
  it("lista, processo, PDF, PDF da gaveta e anexos conferem a gaveta na rota", () => {
    expect(ler("app/api/processos/route.ts")).toMatch(/podeVerGaveta\(gate\.papel/);
    expect(ler("app/api/processos/[slug]/route.ts")).toMatch(/podeVerGaveta\(gate\.papel/);
    expect(ler("app/api/processos/[slug]/pdf/route.ts")).toMatch(/podeVerGaveta\(gate\.papel/);
    expect(ler("app/api/processos/gaveta/[area]/pdf/route.ts")).toMatch(/podeVerGaveta\(gate\.papel/);
    expect(ler("app/api/processos/anexos/route.ts")).toMatch(/podeVerGaveta\(gate\.papel/);
    expect(ler("app/api/processos/anexos/route.ts")).toMatch(/pode\(gate\.papel, "anexar"/);
  });
});
