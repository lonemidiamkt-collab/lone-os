// @vitest-environment node
// Rotas sem login (auditoria 01/12/2026): /api/system/erro-cliente com teto de tamanho, de frequência e
// só campos conhecidos; a server action getMetaHealth só responde à equipe logada. Dados inventados.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const gravados: Record<string, unknown>[] = [];
const sessao: { user: Record<string, unknown> | null; tokenVisto: string | null } = { user: null, tokenVisto: null };

vi.mock("@/lib/supabase/server", () => {
  const consulta = {
    select: () => consulta, in: () => consulta, gte: () => consulta, order: () => consulta, limit: () => consulta,
    maybeSingle: async () => ({ data: null, error: null }),
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok),
  };
  return {
    supabaseAdmin: {
      from: (tabela: string) => tabela === "trilha_navegador"
        ? { insert: (linha: Record<string, unknown>) => { gravados.push(linha); return Promise.resolve({ error: null }); } }
        : consulta,
    },
  };
});
vi.mock("@/lib/supabase/auth-server", () => ({
  getServerUser: async (req: NextRequest) => {
    sessao.tokenVisto = req.headers.get("authorization");
    return sessao.user;
  },
}));

const { POST } = await import("@/app/api/system/erro-cliente/route");
const { corpoErroCliente, MAX_BYTES } = await import("@/lib/obs/erro-cliente");
const { getMetaHealth } = await import("@/lib/actions/metaHealth");

let ipSeq = 0;
const novoIp = () => `203.0.113.${++ipSeq}`;
const enviar = (corpo: unknown, ip = novoIp()) => POST(new NextRequest("http://x/api/system/erro-cliente", {
  method: "POST", body: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
  headers: { "content-type": "application/json", "cf-connecting-ip": ip },
}));

beforeEach(() => { gravados.length = 0; sessao.user = null; sessao.tokenVisto = null; });

describe("corpoErroCliente", () => {
  it("fica só com msg, stack, url e acao; campo a mais some", () => {
    const c = corpoErroCliente({ msg: "quebrou", stack: "at x", url: "/clients", acao: "window.error", extra: "x".repeat(50), quem: "admin" });
    expect(c).toEqual({ msg: "quebrou", stack: "at x", url: "/clients", acao: "window.error" });
  });
  it("sem msg, ou corpo que não é objeto: inválido", () => {
    expect(corpoErroCliente({ stack: "x" })).toBeNull();
    expect(corpoErroCliente([{ msg: "x" }])).toBeNull();
    expect(corpoErroCliente("msg")).toBeNull();
  });
  it("acao fora da lista vira 'outra'; textos são cortados", () => {
    const c = corpoErroCliente({ msg: "m".repeat(5000), url: "/u".repeat(500), acao: "qualquer" })!;
    expect(c.acao).toBe("outra");
    expect(c.msg.length).toBe(600);
    expect(c.url.length).toBe(120);
  });
  it("o token do portal sai da URL da tela", () => {
    const c = corpoErroCliente({ msg: "x", url: "/portal/0f1e2d3c-4b5a-4968-8776-655443322110" })!;
    expect(c.url).toBe("/portal/[token]");
  });
});

describe("POST /api/system/erro-cliente", () => {
  it("anônimo grava só os campos conhecidos", async () => {
    const r = await enviar({ msg: "falhou", url: "/portal/0f1e2d3c-4b5a-4968-8776-655443322110", acao: "window.error", lixo: { a: 1 } });
    expect(r.status).toBe(200);
    expect(gravados).toHaveLength(1);
    expect(gravados[0].pagina).toBe("/portal/[token]");
    expect(JSON.stringify(gravados[0])).not.toContain("lixo");
  });

  it("corpo acima do teto: 413 e nada gravado", async () => {
    const r = await enviar({ msg: "x", stack: "y".repeat(MAX_BYTES + 10) });
    expect(r.status).toBe(413);
    expect(gravados).toHaveLength(0);
  });

  it("corpo inválido: 400", async () => {
    expect((await enviar("não é json")).status).toBe(400);
    expect((await enviar({ sem: "msg" })).status).toBe(400);
  });

  it("anônimo do mesmo IP: depois de 30 por minuto, 429 e não grava", async () => {
    const ip = novoIp();
    for (let i = 0; i < 30; i++) expect((await enviar({ msg: `e${i}` }, ip)).status).toBe(200);
    const r = await enviar({ msg: "a mais" }, ip);
    expect(r.status).toBe(429);
    expect(gravados).toHaveLength(30);
  });

  it("logado tem limite próprio (a equipe divide o IP do escritório)", async () => {
    const ip = novoIp();
    sessao.user = { id: "u-equipe", email: "pessoa@exemplo.test" };
    for (let i = 0; i < 40; i++) expect((await enviar({ msg: `t${i}`, acao: "trilha" }, ip)).status).toBe(200);
  });
});

describe("getMetaHealth (server action)", () => {
  it("sem token de sessão: null, sem ler nada", async () => {
    expect(await getMetaHealth(null)).toBeNull();
    expect(sessao.tokenVisto).toBeNull();
  });

  it("token que não é de sessão válida: null", async () => {
    sessao.user = null;
    expect(await getMetaHealth("token-falso")).toBeNull();
    expect(sessao.tokenVisto).toBe("Bearer token-falso");
  });

  it("logado mas fora da equipe: null", async () => {
    sessao.user = { id: "u2", email: "fora@exemplo.test", isAdmin: false, papel: null };
    expect(await getMetaHealth("token-ok")).toBeNull();
  });

  it("da equipe: responde", async () => {
    sessao.user = { id: "u1", email: "pessoa@exemplo.test", isAdmin: false, papel: "trafego" };
    const r = await getMetaHealth("token-ok");
    expect(r).not.toBeNull();
    expect(r!.token_status.valid).toBe(false);
  });
});
