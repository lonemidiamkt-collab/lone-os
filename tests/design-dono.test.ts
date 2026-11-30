import { describe, it, expect } from "vitest";
import { donoDaDemanda, ehDoQuadro, quadrosDisponiveis, contagemPorQuadro, demandasVivas, guardaEscolhaDeFila, quadroInicial, SEM_DONO } from "@/lib/design/dono";

// Números reais de 10/09/2026: 490 demandas de clientes do Rodrigo, 184 do Gabriel Sodre, 58 de
// clientes sem designer. E 13 demandas com o nome cravado no título ("[Gabriel] SEX 11 - ..."),
// que era o contorno manual por não existir coluna de designer na tabela.
const CLIENTES = [
  { id: "c1", assignedDesigner: "Rodrigo" },
  { id: "c2", assignedDesigner: "Gabriel Sodre" },
  { id: "c3", assignedDesigner: null },
  { id: "c4", assignedDesigner: "  " },
];

describe("dono da demanda", () => {
  it("sem atribuição, vale a carteira do cliente", () => {
    expect(donoDaDemanda({ clientId: "c1" }, CLIENTES)).toBe("Rodrigo");
    expect(donoDaDemanda({ clientId: "c2" }, CLIENTES)).toBe("Gabriel Sodre");
  });

  it("atribuição explícita vence a carteira", () => {
    // "O Gabriel pegou uma do Rodrigo hoje" fica registrado sem mexer no cadastro do cliente.
    expect(donoDaDemanda({ clientId: "c1", assignedDesigner: "Gabriel Sodre" }, CLIENTES)).toBe("Gabriel Sodre");
  });

  it("cliente sem designer devolve null, não string vazia", () => {
    // null é "não sei de quem é", não "de ninguém" — a demanda ainda precisa aparecer em algum lugar.
    expect(donoDaDemanda({ clientId: "c3" }, CLIENTES)).toBeNull();
    expect(donoDaDemanda({ clientId: "c4" }, CLIENTES)).toBeNull();
    expect(donoDaDemanda({ clientId: "inexistente" }, CLIENTES)).toBeNull();
  });

  it("espaço em branco não vira dono", () => {
    expect(donoDaDemanda({ clientId: "c1", assignedDesigner: "   " }, CLIENTES)).toBe("Rodrigo");
  });
});

describe("filtro de quadro", () => {
  const rodrigo = { clientId: "c1" };
  const gabriel = { clientId: "c2" };
  const orfa = { clientId: "c3" };

  it("cada um vê o seu", () => {
    expect(ehDoQuadro(rodrigo, CLIENTES, "Rodrigo")).toBe(true);
    expect(ehDoQuadro(gabriel, CLIENTES, "Rodrigo")).toBe(false);
    expect(ehDoQuadro(gabriel, CLIENTES, "Gabriel Sodre")).toBe(true);
  });

  it("'Todos' vê tudo, inclusive as sem dono", () => {
    for (const d of [rodrigo, gabriel, orfa]) {
      expect(ehDoQuadro(d, CLIENTES, "Todos")).toBe(true);
    }
  });

  it("as órfãs têm um quadro próprio — senão ninguém descobre que existem", () => {
    expect(ehDoQuadro(orfa, CLIENTES, SEM_DONO)).toBe(true);
    expect(ehDoQuadro(rodrigo, CLIENTES, SEM_DONO)).toBe(false);
  });

  it("a demanda assumida sai do quadro de origem e entra no de quem assumiu", () => {
    const assumida = { clientId: "c1", assignedDesigner: "Gabriel Sodre" };
    expect(ehDoQuadro(assumida, CLIENTES, "Rodrigo")).toBe(false);
    expect(ehDoQuadro(assumida, CLIENTES, "Gabriel Sodre")).toBe(true);
  });
});

describe("quadros disponíveis", () => {
  it("sai do dado, não de lista escrita no código", () => {
    // Um terceiro designer que entre amanhã ganha quadro sozinho. Foi o que não aconteceu quando
    // o Gabriel entrou.
    const clientes = [...CLIENTES, { id: "c5", assignedDesigner: "Novato" }];
    expect(quadrosDisponiveis([{ clientId: "c1" }], clientes)).toEqual(["Gabriel Sodre", "Novato", "Rodrigo"]);
  });

  it("designer sem nenhuma demanda ainda também aparece", () => {
    expect(quadrosDisponiveis([], CLIENTES)).toEqual(["Gabriel Sodre", "Rodrigo"]);
  });

  it("acrescenta o quadro das órfãs só quando há órfã", () => {
    expect(quadrosDisponiveis([{ clientId: "c3" }], CLIENTES)).toContain(SEM_DONO);
    expect(quadrosDisponiveis([{ clientId: "c1" }], CLIENTES)).not.toContain(SEM_DONO);
  });
});

describe("contagem por quadro", () => {
  it("conta só o que está aberto", () => {
    const demandas = [
      { clientId: "c1", status: "queued" },
      { clientId: "c1", status: "done" },
      { clientId: "c2", status: "in_progress" },
      { clientId: "c3", status: "queued" },
    ];
    expect(contagemPorQuadro(demandas, CLIENTES)).toEqual({ Rodrigo: 1, "Gabriel Sodre": 1, [SEM_DONO]: 1 });
  });
});

// 30/11/2026: o seletor de fila contava pedidos de card ARQUIVADO (o arquivamento não fecha o pedido).
// Em produção, um designer via "21" no seletor e 6 artes na fila; e uma fila "(sem designer)" vazia
// aparecia só por causa de dois pedidos fantasmas. Nomes inventados.
describe("pedido de card arquivado não conta na fila", () => {
  const clientes = [{ id: "k1", assignedDesigner: "Lia Traço" }, { id: "k2", assignedDesigner: null }];
  const cardsVivos = new Set(["vivo"]);
  const demandas = [
    { clientId: "k1", contentCardId: "vivo", status: "queued" },
    { clientId: "k1", contentCardId: "arquivado-1", status: "queued" },
    { clientId: "k1", contentCardId: "arquivado-2", status: "in_progress" },
    { clientId: "k2", contentCardId: "arquivado-3", status: "queued" },
  ];

  it("o defeito: contando tudo, o seletor diz 3 e mostra uma fila sem designer que não tem nada", () => {
    expect(contagemPorQuadro(demandas, clientes)).toEqual({ "Lia Traço": 3, [SEM_DONO]: 1 });
    expect(quadrosDisponiveis(demandas, clientes)).toContain(SEM_DONO);
  });

  it("só pedido com card vivo (ou sem card) entra na conta e cria fila", () => {
    const vivas = demandasVivas(demandas, cardsVivos);
    expect(contagemPorQuadro(vivas, clientes)).toEqual({ "Lia Traço": 1 });
    expect(quadrosDisponiveis(vivas, clientes)).not.toContain(SEM_DONO);
    expect(demandasVivas<{ clientId: string; status: string; contentCardId?: string | null }>([{ clientId: "k1", status: "queued" }], cardsVivos)).toHaveLength(1);
  });
});

// 30/11/2026: a escolha de fila era gravada com POST numa rota que só aceita PATCH — nunca salvou
// (0 linhas no banco). Antes de consertar a gravação, a regra: o designer SEMPRE abre na própria
// fila (olhar a do colega é para ajudar, não pode virar o padrão de amanhã e esconder as artes dele).
describe("em que fila a tela abre", () => {
  it("designer abre na própria, mesmo com outra salva", () => {
    expect(quadroInicial({ ehDesigner: true, eu: "Lia Traço", salvo: "Davi Cor" })).toBe("Lia Traço");
  });
  it("gestão e social abrem na salva; sem salva, no time inteiro", () => {
    expect(quadroInicial({ ehDesigner: false, eu: "Gestora", salvo: "Davi Cor" })).toBe("Davi Cor");
    expect(quadroInicial({ ehDesigner: false, eu: "Gestora", salvo: "" })).toBe("Todos");
    expect(quadroInicial({ ehDesigner: false, eu: "Gestora", salvo: 42 })).toBe("Todos");
  });
  it("só a escolha de quem não é designer é guardada", () => {
    expect(guardaEscolhaDeFila(true)).toBe(false);
    expect(guardaEscolhaDeFila(false)).toBe(true);
  });
});
