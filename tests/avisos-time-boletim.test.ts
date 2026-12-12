import { describe, it, expect } from "vitest";
import { decidirCanal, ehGrupoDoTime, gruposDoTime, tituloDoTexto } from "@/lib/avisos-time/porta";
import { montarBoletim, legendaComMencoes, semLinhaDeAcao, semTituloRepetido, trocarMencoes, tituloDoBoletim, type ItemFila } from "@/lib/avisos-time/boletim";

const base = { grupoDoTime: true, respostaCitada: false, modo: "boletim" as const, urgentesHoje: 0, teto: 8 };

describe("porta dos avisos do time", () => {
  it("sem prioridade declarada sai como sempre saiu (texto na hora)", () => {
    expect(decidirCanal({ ...base, prioridade: undefined }).canal).toBe("texto");
  });

  it("informativo e decisão vão para a fila do boletim", () => {
    expect(decidirCanal({ ...base, prioridade: "info" })).toMatchObject({ canal: "fila", prioridadeNaFila: "info" });
    expect(decidirCanal({ ...base, prioridade: "decisao" })).toMatchObject({ canal: "fila", prioridadeNaFila: "decisao" });
  });

  it("urgente sai em texto até o teto; passou do teto, vai para o boletim como decisão", () => {
    expect(decidirCanal({ ...base, prioridade: "urgente", urgentesHoje: 7 }).canal).toBe("texto");
    expect(decidirCanal({ ...base, prioridade: "urgente", urgentesHoje: 8 })).toMatchObject({ canal: "fila", prioridadeNaFila: "decisao" });
  });

  it("outros grupos, resposta citada e o interruptor em 'texto' não passam pela fila", () => {
    expect(decidirCanal({ ...base, prioridade: "info", grupoDoTime: false }).canal).toBe("texto");
    expect(decidirCanal({ ...base, prioridade: "info", respostaCitada: true }).canal).toBe("texto");
    expect(decidirCanal({ ...base, prioridade: "info", modo: "texto" }).canal).toBe("texto");
  });

  it("só os grupos de artes e da equipe contam como grupos do time", () => {
    const env = { CS_INTERNAL_GROUP_JID: "artes@g.us", CS_TEAM_GROUP_JID: " equipe@g.us ", CS_TRAFFIC_GROUP_JID: "trafego@g.us" };
    expect(gruposDoTime(env)).toEqual(["artes@g.us", "equipe@g.us"]);
    expect(ehGrupoDoTime("equipe@g.us", env)).toBe(true);
    expect(ehGrupoDoTime("trafego@g.us", env)).toBe(false);
    expect(ehGrupoDoTime("", env)).toBe(false);
  });

  it("o título do item é o cabeçalho em negrito; sem cabeçalho, o nome da rotina", () => {
    expect(tituloDoTexto("\n🆕 *NOVO PEDIDO — Ótica Sol*\n👤 Ana")).toBe("NOVO PEDIDO — Ótica Sol");
    expect(tituloDoTexto("@5522981701631, 2 coisas esperando você", "cs-vigilancia")).toBe("Cobrança do dia");
    expect(tituloDoTexto("Oi Thiago! Hoje é dia de postagem", "rotina-sem-nome")).toBe("Aviso");
    expect(tituloDoTexto("⚠️ *6 clientes ficaram sem a mensagem* — falta o grupo:\n• Boali")).toBe("6 clientes ficaram sem a mensagem");
    expect(tituloDoTexto("")).toBe("Aviso");
  });
});

describe("boletim do time", () => {
  const agora = new Date("2026-12-14T14:00:00Z"); // 11h em Brasília
  const item = (p: Partial<ItemFila>): ItemFila => ({
    id: Math.random().toString(36), created_at: "2026-12-14T12:30:00Z", prioridade: "info",
    titulo: "Aviso", texto: "texto", codigo: null, mencionados: null, ...p,
  });

  it("o título diz a hora de Brasília", () => {
    expect(tituloDoBoletim(agora)).toBe("Boletim das 11h");
  });

  it("decisões vêm primeiro, com o código para responder; nenhum texto se perde", () => {
    const b = montarBoletim([
      item({ titulo: "Datas do mês", texto: "• 15/12 Dia do Arquiteto", created_at: "2026-12-14T12:00:00Z" }),
      item({ prioridade: "decisao", titulo: "NOVO PEDIDO — Ótica Sol", codigo: "a1b2", texto: "📩 Post de Natal\n\n👉 Responde aqui: *ok* · *não*", mencionados: ["5522@s.whatsapp.net"] }),
    ], agora);
    expect(b.texto.indexOf("PRECISA DE DECISÃO")).toBeLessThan(b.texto.indexOf("AVISOS"));
    expect(b.texto).toContain("*ok a1b2*");
    expect(b.texto).toContain("Post de Natal");
    expect(b.texto).toContain("Dia do Arquiteto");
    expect(b.texto).not.toContain("Responde aqui");
    expect(b.decisoes).toBe(1);
    expect(b.avisos).toBe(1);
    expect(b.mencionados).toEqual(["5522@s.whatsapp.net"]);
    expect(b.resumo).toBe("1 decisão e 1 aviso — responda com ok + código");
  });

  it("decisão sem código mantém o texto inteiro, inclusive a linha de ação", () => {
    const b = montarBoletim([item({ prioridade: "decisao", texto: "Regras da semana\n👉 ok todas" })], agora);
    expect(b.texto).toContain("👉 ok todas");
  });

  it("tirar a linha de ação não mexe em mais nada", () => {
    expect(semLinhaDeAcao("a\n\n👉 responde\n\nb")).toBe("a\n\nb");
  });

  it("a linha 'Responde nesta mensagem' da pauta também sai (no PDF não há mensagem para responder)", () => {
    expect(semLinhaDeAcao("pauta\nResponde *nesta mensagem*: *ok* · *não*")).toBe("pauta");
  });

  it("linha comum nunca sai, mesmo que comece igual ao título", () => {
    expect(semTituloRepetido("Oi Thiago! post hoje e mais 8. Consegue cardar?", "Aviso")).toBe("Oi Thiago! post hoje e mais 8. Consegue cardar?");
  });

  it("o título não aparece repetido logo abaixo dele", () => {
    const t = "🆕 *NOVO PEDIDO — Ótica Sol*\n👤 Ana";
    expect(semTituloRepetido(t, "NOVO PEDIDO — Ótica Sol")).toBe("👤 Ana");
    expect(semTituloRepetido(t, "Outro título")).toBe(t);
  });

  it("menção vira o nome no PDF e continua notificando pela legenda", () => {
    const nomes = new Map([["5522981701631", "Thiago"]]);
    expect(trocarMencoes("@5522981701631, 2 coisas esperando você", nomes)).toBe("*Thiago*, 2 coisas esperando você");
    expect(trocarMencoes("@5511999999999 olha", nomes)).toBe("*equipe* olha");
    const b = montarBoletim([item({ titulo: "Cobrança do dia", texto: "@5522981701631, 2 coisas\n• Madereira" })], agora, nomes);
    expect(b.texto).not.toContain("@5522");
    expect(b.texto).toContain("*Thiago*, 2 coisas");
    expect(b.mencionados).toEqual(["5522981701631@s.whatsapp.net"]);
    expect(legendaComMencoes("1 aviso", b.mencionados)).toBe("1 aviso\n@5522981701631");
  });

  it("complemento do mesmo pedido entra junto dele, como atualização", () => {
    const b = montarBoletim([
      item({ prioridade: "decisao", codigo: "981a", titulo: "NOVO PEDIDO — Madereira", texto: "🆕 *NOVO PEDIDO — Madereira*\nRetirar promoção", created_at: "2026-12-14T12:03:00Z" }),
      item({ prioridade: "decisao", codigo: "981a", titulo: "COMPLEMENTO — Madereira", texto: "🔁 *COMPLEMENTO — Madereira*\nAgora: só telhas\n\n👉 Vale o mesmo: *ok*", created_at: "2026-12-14T12:10:00Z" }),
    ], agora);
    expect(b.decisoes).toBe(1);
    expect(b.texto).toContain("Atualizado às 09:10");
    expect(b.texto).toContain("Agora: só telhas");
    expect(b.texto).not.toContain("Vale o mesmo");
  });
});
