// tests/regras-revisao.test.ts — regra ativa só sai com ok de gente, e volta com "volta <código>" (13/12/2026).
//
// O que isto protege (regras do dono): nada desliga sozinho, nada é apagado, toda desativação grava
// motivo_desativacao e desativada_em, e o "volta" devolve a regra exatamente como estava.

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Banco } from "./apoio/banco";

const { banco, enviados } = vi.hoisted(() => ({ banco: {} as Banco, enviados: [] as { jid: string; texto: string }[] }));
vi.mock("@/lib/supabase/server", async () => ({ supabaseAdmin: (await import("./apoio/banco")).criarBanco(banco) }));
vi.mock("@/lib/cs/notify", () => ({
  csSendGroupText: vi.fn(async (jid: string, texto: string) => { enviados.push({ jid, texto }); return { ok: true, id: "msg-resumo" }; }),
}));
vi.mock("@/lib/cs/briefing-sync", () => ({ sincronizarBriefingAprendido: vi.fn(async () => {}) }));
vi.mock("@/lib/ai/openai", () => ({ isOpenAIConfigured: () => false, chatJson: vi.fn() }));

import { zerar } from "./apoio/banco";
import {
  decidirRevisao, enviarResumoRevisao, escolherParaResumo, expirarRevisoes, motivoDesativacao, parseDecisaoRevisao, planejarRevisao,
  textoDaDecisao, textoResumoRevisao, varrerRegras, type ItemRevisao, type LinhaRevisao,
} from "@/lib/cs/regras-revisao";

describe("comando no grupo", () => {
  it("ok / não / volta com um ou vários códigos", () => {
    expect(parseDecisaoRevisao("ok a1b2")).toEqual({ acao: "desligar", codigos: ["a1b2"], todas: false });
    expect(parseDecisaoRevisao("Desliga a1b2, C3D4!")).toEqual({ acao: "desligar", codigos: ["a1b2", "c3d4"], todas: false });
    expect(parseDecisaoRevisao("não a1b2")).toEqual({ acao: "manter", codigos: ["a1b2"], todas: false });
    expect(parseDecisaoRevisao("mantém a1b2 c3d4")?.acao).toBe("manter");
    expect(parseDecisaoRevisao("volta a1b2")).toEqual({ acao: "religar", codigos: ["a1b2"], todas: false });
    expect(parseDecisaoRevisao("reativa a1b2")?.acao).toBe("religar");
    expect(parseDecisaoRevisao("ok todas")).toEqual({ acao: "desligar", codigos: [], todas: true });
  });

  it("texto solto e 'ok' sem código ficam para os outros leitores", () => {
    expect(parseDecisaoRevisao("ok")).toBeNull();
    expect(parseDecisaoRevisao("ok pode mandar")).toBeNull();
    expect(parseDecisaoRevisao("volta amanhã")).toBeNull();
    expect(parseDecisaoRevisao("ok a1b2 zzzz")).toBeNull();
  });

  const linha = (codigo: string, estado: string): LinhaRevisao => ({
    id: `id-${codigo}-${estado}`, codigo, rule_id: `r-${codigo}`, client_id: "c1", grupo: "vencida", motivo: "m",
    estado, conflito: null, antes: null, cliente: "X", texto: `regra ${codigo}`,
  });

  it("planeja: desligar decide pendente; religar decide desligada; o resto já foi decidido", () => {
    const p = planejarRevisao("desligar", ["a1b2", "c3d4", "ffff"], [linha("a1b2", "pendente"), linha("c3d4", "mantida")]);
    expect(p.decidir.map((l) => l.codigo)).toEqual(["a1b2"]);
    expect(p.jaDecididas.map((l) => l.codigo)).toEqual(["c3d4"]);
    expect(p.naoAchados).toEqual(["ffff"]);
    expect(planejarRevisao("religar", ["a1b2"], [linha("a1b2", "pendente")]).jaDecididas).toHaveLength(1);
    expect(planejarRevisao("religar", ["a1b2"], [linha("a1b2", "expirada"), linha("a1b2", "desativada")]).decidir).toHaveLength(1);
  });

  it("o motivo gravado diz o grupo, o porquê, quem deu o ok e o código", () => {
    const m = motivoDesativacao({ grupo: "vencida", motivo: "a data 28/10 já passou", codigo: "a1b2" }, "Roberto");
    expect(m).toBe("revisão de regras (data ou evento que já passou): a data 28/10 já passou — ok de Roberto [a1b2]");
  });
});

describe("resumo no grupo interno", () => {
  const item = (codigo: string, clientId: string, grupo: ItemRevisao["grupo"], extra: Partial<ItemRevisao> = {}): ItemRevisao => ({
    codigo, clientId, cliente: clientId === "ven" ? "Veneza Estofados" : "Engetec", grupo, texto: `regra ${codigo}`,
    motivo: "a data 28/10 já passou", criada: "2026-10-11T00:00:00Z", ...extra,
  });

  it("briga sai com as duas regras, os códigos e a sugestão; a ficha fixa aparece sem código", () => {
    const t = textoResumoRevisao([
      item("a1b2", "ven", "contradicao", { conflito: "cor:verde", sugerida: true, criada: "2026-08-31T00:00:00Z", motivo: "briga com outra regra sobre a cor verde — é a mais antiga, sugiro tirar esta", outras: [{ texto: "regra c3d4" }] }),
      item("c3d4", "ven", "contradicao", { conflito: "cor:verde", sugerida: false, motivo: "briga com outra regra sobre a cor verde — é a mais nova", outras: [{ texto: "regra a1b2" }, { texto: "Muitos itens = carrossel. (ficha fixa do cliente)" }] }),
      item("e5f6", "eng", "vencida"),
    ], 0);
    expect(t).toMatch(/^🧹 \*Revisão das regras dos clientes\* \(3\)/);
    expect(t).toMatch(/⚔️ Briga sobre a cor verde — escolha qual sai:\n• _regra a1b2_ \(31\/08\) — \*a1b2\* ← sugiro tirar/);
    expect(t).toMatch(/• _regra c3d4_ \(11\/10\) — \*c3d4\*\n/);
    expect(t).toMatch(/ficha fixa do cliente\)_ — não sai por aqui/);
    expect(t).toMatch(/📅 _regra e5f6_ — a data 28\/10 já passou — \*e5f6\*/);
    expect(t).toMatch(/volta <código>/);
    expect(t).toMatch(/ok todas.*briga ⚔️ você escolhe/);
  });

  it("uma briga nunca é cortada entre dois resumos", () => {
    const itens = [
      item("0001", "eng", "vencida"), item("0002", "eng", "vencida"),
      item("0003", "ven", "contradicao", { conflito: "x" }), item("0004", "ven", "contradicao", { conflito: "x" }),
    ];
    const { lista, restantes } = escolherParaResumo(itens, 3);
    expect(lista.map((i) => i.codigo)).toEqual(["0001", "0002"]);
    expect(restantes).toBe(2);
  });
});

// ── Banco ────────────────────────────────────────────────────────────────────

const REGRA_ATIVA = { id: "r1", client_id: "c1", texto: "Incluir a data do sorteio: será dia 28/10.", ativo: true, estado: "ativa", motivo_desativacao: null, desativada_em: null, created_at: "2026-10-18T12:00:00Z" };
const revisao = (o: Record<string, unknown>) => ({
  id: `rev-${o.codigo}`, rule_id: "r1", client_id: "c1", grupo: "vencida", motivo: "a data 28/10 já passou", estado: "pendente",
  conflito: null, antes: null, msg_id: null, created_at: "2026-12-13T10:00:00Z",
  evidencia: { texto: REGRA_ATIVA.texto, cliente: "Engetec", criada: REGRA_ATIVA.created_at }, ...o,
});

describe("decidir no banco", () => {
  beforeEach(() => {
    zerar(banco, { cs_client_rules: [{ ...REGRA_ATIVA }], cs_regras_revisao: [revisao({ codigo: "a1b2" })] });
    enviados.length = 0;
  });

  it("ok desliga: ativo=false com motivo e data, guarda o antes, e a linha NÃO some", async () => {
    const r = await decidirRevisao({ acao: "desligar", codigos: ["a1b2"], todas: false, quem: "Roberto", papel: "admin" });
    expect(r.tipo).toBe("decididas");
    const regra = banco.t.cs_client_rules[0];
    expect(regra.ativo).toBe(false);
    expect(regra.texto).toBe(REGRA_ATIVA.texto);
    expect(String(regra.motivo_desativacao)).toMatch(/^revisão de regras \(data ou evento que já passou\).*ok de Roberto \[a1b2\]$/);
    expect(regra.desativada_em).toBeTruthy();
    const rev = banco.t.cs_regras_revisao[0];
    expect(rev.estado).toBe("desativada");
    expect(rev.decidida_por).toBe("Roberto");
    expect(rev.antes).toEqual({ ativo: true, estado: "ativa", motivo_desativacao: null, desativada_em: null });
    expect(banco.escritas).not.toContain("delete:cs_client_rules");
    if (r.tipo === "decididas") expect(textoDaDecisao(r)).toMatch(/Desliguei 1 regra[\s\S]*volta a1b2/);
  });

  it("volta religa EXATAMENTE como estava (inclusive motivo antigo de outra desativação)", async () => {
    banco.t.cs_client_rules[0].motivo_desativacao = "texto antigo";
    await decidirRevisao({ acao: "desligar", codigos: ["a1b2"], todas: false, quem: "Roberto", papel: "admin" });
    const r = await decidirRevisao({ acao: "religar", codigos: ["a1b2"], todas: false, quem: "Julio", papel: "manager" });
    expect(r.tipo).toBe("decididas");
    const regra = banco.t.cs_client_rules[0];
    expect(regra.ativo).toBe(true);
    expect(regra.estado).toBe("ativa");
    expect(regra.motivo_desativacao).toBe("texto antigo");
    expect(regra.desativada_em).toBeNull();
    expect(banco.t.cs_regras_revisao[0].estado).toBe("desfeita");
    expect(banco.t.cs_regras_revisao[0].desfeita_por).toBe("Julio");
    if (r.tipo === "decididas") expect(textoDaDecisao(r)).toMatch(/Religuei 1 regra/);
  });

  it("desligar e religar é de gestor/admin; social não desliga, mas pode mandar manter", async () => {
    expect(await decidirRevisao({ acao: "desligar", codigos: ["a1b2"], todas: false, quem: "Ana", papel: "social" }))
      .toEqual({ tipo: "sem_autoridade", nivelExigido: "D" });
    expect(banco.t.cs_client_rules[0].ativo).toBe(true);
    const r = await decidirRevisao({ acao: "manter", codigos: ["a1b2"], todas: false, quem: "Ana", papel: "social" });
    expect(r.tipo).toBe("decididas");
    expect(banco.t.cs_regras_revisao[0].estado).toBe("mantida");
    expect(banco.t.cs_client_rules[0].ativo).toBe(true);
  });

  it("código que não é de revisão devolve nao_achei (segue para regras novas e demandas)", async () => {
    expect(await decidirRevisao({ acao: "desligar", codigos: ["ffff"], todas: false, quem: "R", papel: "admin" })).toEqual({ tipo: "nao_achei" });
  });

  it("'ok todas' citando o resumo desliga vencida e pontual, mas NUNCA escolhe lado de briga", async () => {
    banco.t.cs_client_rules.push({ ...REGRA_ATIVA, id: "r2" }, { ...REGRA_ATIVA, id: "r3" });
    banco.t.cs_regras_revisao = [
      revisao({ codigo: "a1b2", msg_id: "m1" }),
      revisao({ codigo: "c3d4", rule_id: "r2", grupo: "contradicao", conflito: "cor:verde", msg_id: "m1" }),
      revisao({ codigo: "e5f6", rule_id: "r3", grupo: "pontual", msg_id: "m1" }),
    ];
    const r = await decidirRevisao({ acao: "desligar", codigos: [], todas: true, quotedMsgId: "m1", quem: "R", papel: "admin" });
    if (r.tipo !== "decididas") throw new Error(r.tipo);
    expect(r.itens.map((l) => l.codigo).sort()).toEqual(["a1b2", "e5f6"]);
    expect(r.contradicoesPuladas).toBe(1);
    expect(banco.t.cs_client_rules.find((x) => x.id === "r2")?.ativo).toBe(true);
    expect(textoDaDecisao(r)).toMatch(/1 regra de briga ficou de fora/);
  });

  it("regra já desligada por outro caminho não é tocada de novo", async () => {
    banco.t.cs_client_rules[0].ativo = false;
    banco.t.cs_client_rules[0].motivo_desativacao = "faxina antiga";
    const r = await decidirRevisao({ acao: "desligar", codigos: ["a1b2"], todas: false, quem: "R", papel: "admin" });
    if (r.tipo !== "decididas") throw new Error(r.tipo);
    expect(r.itens).toHaveLength(0);
    expect(r.jaDesligadas).toBe(1);
    expect(banco.t.cs_client_rules[0].motivo_desativacao).toBe("faxina antiga");
  });

  it("se a fila não registra o desligamento, a regra é religada na hora (nunca fica desligada sem volta)", async () => {
    let n = 0;
    const original = banco.t.cs_regras_revisao;
    // A 1ª gravação na fila (o "antes") passa; a 2ª (estado = desativada) falha.
    banco.noMeio = { tabela: "cs_regras_revisao", f: () => { n++; banco.noMeio = { tabela: "cs_client_rules", f: () => { banco.falha.add("update:cs_regras_revisao"); } }; } };
    const r = await decidirRevisao({ acao: "desligar", codigos: ["a1b2"], todas: false, quem: "R", papel: "admin" });
    if (r.tipo !== "decididas") throw new Error(r.tipo);
    expect(n).toBe(1);
    expect(r.falhas).toHaveLength(1);
    expect(banco.t.cs_client_rules[0].ativo).toBe(true);
    expect(original[0].estado).toBe("pendente");
    expect(textoDaDecisao(r)).toMatch(/❌ Não consegui mexer em 1/);
  });

  it("proposta sem resposta em 14 dias expira e a REGRA fica ativa", async () => {
    banco.t.cs_regras_revisao[0].created_at = "2026-11-01T00:00:00Z";
    expect(await expirarRevisoes(new Date("2026-12-13T12:00:00Z"))).toBe(1);
    expect(banco.t.cs_regras_revisao[0].estado).toBe("expirada");
    expect(banco.t.cs_client_rules[0].ativo).toBe(true);
  });

  it("o resumo vai SEMPRE ao grupo interno e liga as propostas à mensagem", async () => {
    vi.stubEnv("CS_INTERNAL_GROUP_JID", "interno@g.us");
    const r = await enviarResumoRevisao({ dry: false });
    expect(r.enviado).toBe(true);
    expect(enviados).toEqual([{ jid: "interno@g.us", texto: expect.stringMatching(/Engetec[\s\S]*\*a1b2\*/) }]);
    expect(banco.t.cs_regras_revisao[0].msg_id).toBe("msg-resumo");
    vi.unstubAllEnvs();
  });

  it("com o boletim ligado: só códigos no texto, marca como anunciada e não repete no próximo resumo", async () => {
    vi.stubEnv("CS_INTERNAL_GROUP_JID", "interno@g.us");
    banco.t.agency_settings = [{ key: "avisos_time_modo", value: "boletim" }];
    const { csSendGroupText } = await import("@/lib/cs/notify");
    vi.mocked(csSendGroupText).mockImplementationOnce(async (jid: string, texto: string) => { enviados.push({ jid, texto }); return { ok: true, enfileirado: true }; });
    const r = await enviarResumoRevisao({ dry: false });
    expect(r.enviado).toBe(true);
    expect(enviados[0].texto).not.toMatch(/ok todas/);
    expect(enviados[0].texto).toMatch(/ok a1b2 c3d4/);
    expect(String(banco.t.cs_regras_revisao[0].msg_id)).toMatch(/^boletim:/);
    const de_novo = await enviarResumoRevisao({ dry: false });
    expect(de_novo.listadas).toBe(0);
    expect(enviados).toHaveLength(1);
    vi.unstubAllEnvs();
  });
});

describe("varredura", () => {
  const regraBanco = (id: string, texto: string, created_at = "2026-10-18T12:00:00Z") =>
    ({ id, client_id: "c1", texto, ativo: true, estado: "ativa", created_at, expires_at: null, clients: { name: "engetec", nome_fantasia: "Engetec" } });

  beforeEach(() => {
    zerar(banco, {
      cs_client_rules: [
        regraBanco("r1", "Incluir a data do sorteio: será dia 28/10."),
        regraBanco("r2", "Usar a marca Taf em todas as comunicações e artes."),
        regraBanco("r3", "Conferir os valores: usar 3,50 por 2,90."),
      ],
      cs_regras_revisao: [],
      cs_demandas: [],
    });
    enviados.length = 0;
  });

  it("?dry=1: relatório e prévia, sem gravar NADA e sem mandar mensagem", async () => {
    const r = await varrerRegras({ dry: true, ia: true, agora: new Date("2026-12-13T12:00:00Z") });
    expect(r.modo).toBe("simulação");
    expect(r.relatorio.totalAtivas).toBe(3);
    expect(r.relatorio.porGrupo).toEqual({ contradicao: 0, vencida: 1, pontual: 1 });
    expect(r.relatorio.piores[0]).toMatchObject({ cliente: "Engetec", total: 2 });
    expect(r.resumo.texto).toMatch(/\*····\*/);
    expect(r.avisos).toContain("IA não configurada: as dúvidas ficaram fora da lista, sem conferir");
    expect(banco.escritas).toEqual([]);
    expect(enviados).toEqual([]);
  });

  it("simulação sem a tabela da fila (migração não aplicada) avisa em vez de calar", async () => {
    banco.falha.add("cs_regras_revisao");
    const r = await varrerRegras({ dry: true, ia: false, agora: new Date("2026-12-13T12:00:00Z") });
    expect(r.avisos.some((a) => /não li a fila de revisão/.test(a))).toBe(true);
    expect(r.relatorio.porGrupo.vencida).toBe(1);
  });

  it("leitura das regras que falha derruba a varredura (nunca '0 problemas')", async () => {
    banco.falha.add("cs_client_rules");
    await expect(varrerRegras({ dry: true, ia: false })).rejects.toThrow(/cs_client_rules/);
  });

  it("aplicando: grava propostas com código, NÃO desliga nada, e não repete o que já está na fila", async () => {
    const agora = new Date("2026-12-13T12:00:00Z");
    const r = await varrerRegras({ dry: false, ia: false, agora });
    expect(r.novas).toBe(2);
    expect(banco.t.cs_client_rules.every((x) => x.ativo === true)).toBe(true);
    expect(banco.t.cs_regras_revisao.every((x) => /^[a-f0-9]{4}$/.test(String(x.codigo)) && x.estado === "pendente")).toBe(true);
    expect(enviados).toEqual([]); // sem ?enviar=1, nenhuma mensagem
    const de_novo = await varrerRegras({ dry: false, ia: false, agora });
    expect(de_novo.novas).toBe(0);
    expect(de_novo.jaNaFila).toBe(2);
  });

  it("o que alguém mandou manter não volta a ser perguntado", async () => {
    const agora = new Date("2026-12-13T12:00:00Z");
    await varrerRegras({ dry: false, ia: false, agora });
    const codigo = String(banco.t.cs_regras_revisao.find((x) => x.rule_id === "r1")?.codigo);
    await decidirRevisao({ acao: "manter", codigos: [codigo], todas: false, quem: "R", papel: "admin" });
    const r = await varrerRegras({ dry: false, ia: false, agora });
    expect(r.jaMantidas).toBe(1);
    expect(r.novas).toBe(0);
  });
});
