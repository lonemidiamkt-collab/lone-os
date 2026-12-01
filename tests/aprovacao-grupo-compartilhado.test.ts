// tests/aprovacao-grupo-compartilhado.test.ts — B11 da auditoria de 01/12/2026: grupo de WhatsApp
// ligado a dois clientes. O inbound usava clients[0] (qualquer um dos dois) e o "aprovado" do
// cliente B marcava o card do cliente A. Agora só aprova o cliente/card que a mensagem aponta;
// sem isso, não marca nada e avisa a equipe.
//
// Três níveis: a regra pura (lib/cs/aprovacao-grupo-compartilhado), a leitura que acha o cliente e o
// card da mensagem (…-server, com o banco de mentira) e o inbound, que agora usa essa decisão.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  clienteDaMensagem, clientePeloNome, idsDeCardNoTexto, textoAprovacaoGrupoCompartilhado,
} from "@/lib/cs/aprovacao-grupo-compartilhado";

const A = { id: "11111111-1111-4111-8111-111111111111", nome: "Padaria Exemplo Centro" };
const B = { id: "22222222-2222-4222-8222-222222222222", nome: "Padaria Exemplo Litoral" };
const CARD_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CARD_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("regra: de qual cliente é a mensagem num grupo de dois clientes", () => {
  it("resposta citando a arte decide pelo card da arte", () => {
    const r = clienteDaMensagem({ clientes: [A, B], arteCitada: { id: CARD_B, clientId: B.id }, texto: "aprovado!" });
    expect(r).toEqual({ tipo: "cliente", clienteId: B.id, por: "arte_citada", cardId: CARD_B });
  });

  it("arte citada de cliente que não é do grupo não conta", () => {
    const r = clienteDaMensagem({ clientes: [A, B], arteCitada: { id: CARD_A, clientId: "outro" }, texto: "aprovado" });
    expect(r.tipo).toBe("incerto");
  });

  it("id do card escrito na mensagem decide; ids de clientes diferentes não", () => {
    expect(idsDeCardNoTexto(`ok pode postar ${CARD_A.toUpperCase()}`)).toEqual([CARD_A]);
    expect(clienteDaMensagem({ clientes: [A, B], cardsNoTexto: [{ id: CARD_A, clientId: A.id }], texto: "ok" }))
      .toEqual({ tipo: "cliente", clienteId: A.id, por: "id_do_card", cardId: CARD_A });
    expect(clienteDaMensagem({
      clientes: [A, B], cardsNoTexto: [{ id: CARD_A, clientId: A.id }, { id: CARD_B, clientId: B.id }], texto: "ok",
    }).tipo).toBe("incerto");
  });

  it("nome: vale a parte do nome que distingue um cliente do outro", () => {
    expect(clientePeloNome([A, B], "Aprovado a do litoral 👏")).toBe(B.id);
    expect(clientePeloNome([A, B], "pode postar a arte da padaria exemplo")).toBeNull(); // os dois têm
    expect(clientePeloNome([A, B], "aprovei a do centro e a do litoral")).toBeNull(); // os dois citados
    expect(clienteDaMensagem({ clientes: [A, B], texto: "Aprovado, a do Centro tá linda" }))
      .toEqual({ tipo: "cliente", clienteId: A.id, por: "nome", cardId: null });
  });

  it("'aprovado' sem pista nenhuma é incerto — não chuta", () => {
    expect(clienteDaMensagem({ clientes: [A, B], texto: "Aprovado! Pode postar" }).tipo).toBe("incerto");
  });

  it("o aviso à equipe diz que o grupo tem dois clientes e que não marcou nada", () => {
    const t = textoAprovacaoGrupoCompartilhado([A.nome, B.nome], [{ title: "Post de sexta", cliente: A.nome }, { title: "Story", cliente: B.nome }]);
    expect(t).toContain("Padaria Exemplo Centro e Padaria Exemplo Litoral");
    expect(t).toContain("2 clientes");
    expect(t).toContain("Não marquei nenhuma");
    expect(t).toContain("Post de sexta (Padaria Exemplo Centro)");
  });
});

// ── A leitura: arte citada, id do card, nome — com o banco de mentira ─────────────────────────

type Linha = Record<string, unknown>;
const banco = vi.hoisted(() => ({ tabelas: {} as Record<string, Linha[]> }));

vi.mock("@/lib/supabase/server", () => {
  type Filtro = [string, string, unknown];
  const casa = (l: Linha, [col, op, v]: Filtro): boolean => {
    const x = l[col];
    if (op === "eq") return x === v;
    if (op === "in") return (v as unknown[]).includes(x);
    if (op === "contains") {
      // Como o PostgREST: `cs.<json>` em coluna jsonb. Se vier literal de array ({…}), não casa nada.
      const txt = String(v);
      if (!txt.startsWith("[")) return false;
      const alvo = JSON.parse(txt) as Linha[];
      return Array.isArray(x) && alvo.every((a) => (x as Linha[]).some((y) => Object.entries(a).every(([k, w]) => y[k] === w)));
    }
    return true;
  };
  const consulta = (tabela: string) => {
    const filtros: Filtro[] = [];
    let lim: number | null = null;
    const q: Record<string, unknown> = {
      select: () => q, order: () => q,
      eq: (c: string, v: unknown) => { filtros.push([c, "eq", v]); return q; },
      in: (c: string, v: unknown[]) => { filtros.push([c, "in", v]); return q; },
      contains: (c: string, v: unknown) => { filtros.push([c, "contains", typeof v === "string" ? v : `{${String(v)}}`]); return q; },
      limit: (n: number) => { lim = n; return q; },
      then: (ok: (r: unknown) => unknown, erro?: (e: unknown) => unknown) => {
        const ls = (banco.tabelas[tabela] ?? []).filter((l) => filtros.every((f) => casa(l, f)));
        return Promise.resolve({ data: lim != null ? ls.slice(0, lim) : ls, error: null }).then(ok, erro);
      },
    };
    return q;
  };
  return { supabaseAdmin: { from: (t: string) => consulta(t) } };
});

const GRUPO = "120363000000000001@g.us";
const CLIENTES = [{ id: A.id, name: A.nome }, { id: B.id, name: B.nome }];

describe("leitura: de qual cliente é o 'aprovado' no grupo de dois clientes", () => {
  beforeEach(() => {
    banco.tabelas = {
      content_cards: [{ id: CARD_A, client_id: A.id }, { id: CARD_B, client_id: B.id }],
      card_envios_cliente: [
        { card_id: CARD_A, client_id: A.id, grupo_jid: GRUPO, texto: "Oi, pessoal! Seguem a arte.", resultado: [{ ok: true, msgId: "ARTE-A-1" }] },
        { card_id: CARD_B, client_id: B.id, grupo_jid: GRUPO, texto: "Pessoal, estou enviando a arte.", resultado: [{ ok: true, msgId: "ARTE-B-1" }] },
      ],
    };
  });

  const decidir = async (texto: string, extra: { quotedMsgId?: string; quotedText?: string } = {}) => {
    const { clienteDaAprovacaoNoGrupo } = await import("@/lib/cs/aprovacao-grupo-compartilhado-server");
    return clienteDaAprovacaoNoGrupo({ groupJid: GRUPO, clientes: CLIENTES, nomeDe: (c) => c.name, texto, ...extra });
  };

  it("o erro original: 'aprovado' sem pista não vai para o primeiro cliente do grupo", async () => {
    const r = await decidir("Aprovado! Pode postar 👏");
    expect(r.cliente).toBeNull(); // antes: clients[0] (cliente A) e o card de A era aprovado
    expect(r.cardId).toBeNull();
  });

  it("resposta citando a arte do cliente B vai para o card de B", async () => {
    const r = await decidir("Aprovado!", { quotedMsgId: "ARTE-B-1" });
    expect(r).toEqual({ cliente: CLIENTES[1], cardId: CARD_B, por: "arte_citada" });
  });

  it("envio antigo, sem id gravado: a legenda citada acha o card se for de um card só", async () => {
    const r = await decidir("ok", { quotedMsgId: "SEM-REGISTRO", quotedText: "Oi, pessoal! Seguem a arte." });
    expect(r).toMatchObject({ cliente: CLIENTES[0], cardId: CARD_A, por: "arte_citada" });
    banco.tabelas.card_envios_cliente.push({ card_id: CARD_B, client_id: B.id, grupo_jid: GRUPO, texto: "Oi, pessoal! Seguem a arte.", resultado: [] });
    expect((await decidir("ok", { quotedText: "Oi, pessoal! Seguem a arte." })).cliente).toBeNull();
  });

  it("id do card e nome também decidem", async () => {
    expect(await decidir(`pode postar o ${CARD_B}`)).toEqual({ cliente: CLIENTES[1], cardId: CARD_B, por: "id_do_card" });
    expect(await decidir("A do Centro tá aprovada")).toEqual({ cliente: CLIENTES[0], cardId: null, por: "nome" });
  });

  it("grupo de um cliente só segue como antes, sem consultar nada", async () => {
    const { clienteDaAprovacaoNoGrupo } = await import("@/lib/cs/aprovacao-grupo-compartilhado-server");
    const r = await clienteDaAprovacaoNoGrupo({ groupJid: GRUPO, clientes: [CLIENTES[0]], nomeDe: (c) => c.name, texto: "aprovado" });
    expect(r.cliente).toBe(CLIENTES[0]);
  });
});

describe("o envio da arte guarda o id da mensagem (é o que a citação casa)", () => {
  it("mandarArtes grava msgId de cada arte que saiu", async () => {
    const { mandarArtes } = await import("@/lib/cs/envio-aprovacao");
    let n = 0;
    const r = await mandarArtes([{ id: "x1", url: "https://exemplo.test/1.png" }, { id: "x2", url: "https://exemplo.test/2.png" }], "legenda",
      async () => ({ ok: true, id: `MSG-${++n}` }), { esperar: async () => {} });
    expect(r.map((x) => x.msgId)).toEqual(["MSG-1", "MSG-2"]);
  });
});

describe("o inbound usa a decisão", () => {
  const inbound = readFileSync(path.resolve(__dirname, "..", "app/api/cs/inbound/route.ts"), "utf8");

  it("num grupo de mais de um cliente a aprovação não começa por clients[0]", () => {
    expect(inbound).toContain("let cAprov: typeof c | null = multiCliente ? null : c;");
    expect(inbound).toContain("clienteDaAprovacaoNoGrupo({");
    expect(inbound).toContain("aprovacaoEmGrupoCompartilhado(msg.text, clients)");
    // A busca dos cards candidatos é do cliente decidido, e do card citado quando houver.
    expect(inbound).toMatch(/\.eq\("client_id", cA\.id as string\)/);
    expect(inbound).toContain('if (cardApontado) qCand = qCand.eq("id", cardApontado);');
  });

  it("foto do time num grupo de dois clientes não avança card; a resposta do time fecha a pendência dos dois", () => {
    expect(inbound).toContain("if (!clis || clis.length !== 1) return;");
    expect(inbound).toMatch(/for \(const cl of cls\) \{\s*n \+= await fecharPorResposta/);
  });
});
