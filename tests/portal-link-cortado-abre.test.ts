// tests/portal-link-cortado-abre.test.ts — link antigo do grupo que chega cortado e mesmo assim abre (11/12/2026).
// Lógica pura de lib/portal/link-cortado.ts e o caminho do servidor (lib/portal/link-cortado-servidor.ts) com o
// banco simulado. UUIDs inventados.

import { describe, it, expect, vi, beforeEach } from "vitest";

const LINK_A = "5b0c6a2e-8f1d-4c3a-9e7b-2d4f6a8c0e1f";
const LINK_B = "5b0c6a2e-0000-4111-8222-333344445555"; // mesmo começo de 8 que o A
const LINK_C = "9d8e7f60-1a2b-4c3d-8e4f-5a6b7c8d9e0f";
const sem = (u: string) => u.replace(/-/g, "");

// Banco simulado: lista de links ativos e a leitura de um link.
const banco = vi.hoisted(() => ({
  linhas: [] as Array<Record<string, unknown>>,
  validos: new Set<string>(),
  erroLista: null as null | { message: string },
}));

vi.mock("@/lib/supabase/server", () => {
  const consulta = () => {
    let token: string | null = null;
    const q: Record<string, unknown> = {
      select: () => q,
      not: () => q,
      is: () => q,
      eq: (col: string, v: unknown) => { if (col === "public_report_token") token = String(v); return q; },
      limit: async () => ({ data: banco.erroLista ? null : banco.linhas, error: banco.erroLista }),
      maybeSingle: async () => ({
        data: token && banco.validos.has(token) ? { id: "c-" + token.slice(0, 4), public_report_enabled: true, active: true } : null,
        error: null,
      }),
    };
    return q;
  };
  return { supabaseAdmin: { from: () => consulta() } };
});

import {
  abrirPorPedacoLigado,
  candidatosDoAparelho,
  casarPedaco,
  comHifens,
  criarLimiteDoPedaco,
  lembrarNoAparelho,
  lerListaDoAparelho,
  normalizarPedaco,
  unicoCandidato,
  valorDoCookie,
  MAX_NO_APARELHO,
} from "@/lib/portal/link-cortado";

function uuidInventado(i: number): string {
  const h = i.toString(16).padStart(8, "0");
  return `${h}-1111-4222-8333-${h}4444`;
}

describe("o pedaço do link", () => {
  it("compara sem hífens e em minúsculo", () => {
    expect(normalizarPedaco("48E1A2B3-9")).toBe("48e1a2b39");
    expect(normalizarPedaco("b6c1fcab")).toBe("b6c1fcab");
    expect(normalizarPedaco("wp-login.php")).toBeNull();
    expect(normalizarPedaco(sem(LINK_A))).toBeNull(); // o código inteiro não é pedaço
    expect(casarPedaco("5B0C6A2E-8F", [LINK_A, LINK_C])).toEqual([sem(LINK_A)]);
    expect(casarPedaco("5b0c6a2e8f", [sem(LINK_A), LINK_C])).toEqual([sem(LINK_A)]);
  });

  it("camada B: 8+ hexadecimais e um único link ativo começando com eles", () => {
    expect(unicoCandidato("9d8e7f60", [LINK_A, LINK_C])).toBe(LINK_C);
    expect(unicoCandidato("9d8e7f60-1", [LINK_A, LINK_C])).toBe(LINK_C);
    expect(unicoCandidato("9D8E7F601A2B", [sem(LINK_A), sem(LINK_C)])).toBe(LINK_C);
  });

  it("camada B: menos de 8 hexadecimais nunca abre (hífen não conta)", () => {
    expect(unicoCandidato("9d8e7f6", [LINK_C])).toBeNull();
    expect(unicoCandidato("9d8e-7f6", [LINK_C])).toBeNull();
    expect(unicoCandidato("9d8e", [LINK_C])).toBeNull();
  });

  it("camada B: dois candidatos ou nenhum = não abre", () => {
    expect(unicoCandidato("5b0c6a2e", [LINK_A, LINK_B, LINK_C])).toBeNull();
    expect(unicoCandidato("5b0c6a2e-", [LINK_A, LINK_B])).toBeNull();
    // Um caractere a mais desfaz o empate.
    expect(unicoCandidato("5b0c6a2e-8", [LINK_A, LINK_B])).toBe(LINK_A);
    expect(unicoCandidato("ffffffff", [LINK_A, LINK_B])).toBeNull();
    // O mesmo link repetido na lista não é empate.
    expect(unicoCandidato("9d8e7f60", [LINK_C, sem(LINK_C)])).toBe(LINK_C);
  });
});

describe("memória do aparelho (cookie)", () => {
  it("o mais recente primeiro, sem repetir, e o que já estava vai para a frente", () => {
    let lista = lembrarNoAparelho([], LINK_A);
    lista = lembrarNoAparelho(lista, LINK_C);
    lista = lembrarNoAparelho(lista, sem(LINK_A));
    expect(lista).toEqual([sem(LINK_A), sem(LINK_C)]);
    expect(lerListaDoAparelho(valorDoCookie(lista))).toEqual(lista);
  });

  it("lista cheia: guarda no máximo 30 e o mais antigo sai", () => {
    let lista: string[] = [];
    for (let i = 0; i < MAX_NO_APARELHO; i++) lista = lembrarNoAparelho(lista, uuidInventado(i));
    expect(lista).toHaveLength(MAX_NO_APARELHO);
    lista = lembrarNoAparelho(lista, LINK_A);
    expect(lista).toHaveLength(MAX_NO_APARELHO);
    expect(lista[0]).toBe(sem(LINK_A));
    expect(lista).not.toContain(sem(uuidInventado(0)));
    expect(lista).toContain(sem(uuidInventado(1)));
    expect(valorDoCookie(lista).length).toBeLessThan(1100);
  });

  it("cookie estragado ou forjado: só código válido entra, no máximo 30", () => {
    expect(lerListaDoAparelho(undefined)).toEqual([]);
    expect(lerListaDoAparelho("lixo.;drop.123")).toEqual([]);
    const grande = Array.from({ length: 50 }, (_, i) => sem(uuidInventado(i))).join(".");
    expect(lerListaDoAparelho(grande)).toHaveLength(MAX_NO_APARELHO);
  });

  it("qualquer tamanho de pedaço casa com o que o aparelho já abriu (o mais recente primeiro)", () => {
    const cookie = valorDoCookie([sem(LINK_B), sem(LINK_C), sem(LINK_A)]);
    expect(candidatosDoAparelho("9d8e", cookie)).toEqual([LINK_C]);
    expect(candidatosDoAparelho("5b0c", cookie)).toEqual([LINK_B, LINK_A]);
    expect(candidatosDoAparelho("5b0c6a2e-8", cookie)).toEqual([LINK_A]);
    expect(candidatosDoAparelho("abcd", cookie)).toEqual([]);
    expect(comHifens(sem(LINK_A))).toBe(LINK_A);
  });
});

describe("limite de tentativas por pedaço", () => {
  it("10 por IP na janela; a 11ª não passa; a janela vence e libera", () => {
    const l = criarLimiteDoPedaco(10, 60, 3_600_000);
    for (let i = 0; i < 10; i++) expect(l.pode("1.1.1.1", 0)).toBe(true);
    expect(l.pode("1.1.1.1", 0)).toBe(false);
    expect(l.pode("2.2.2.2", 0)).toBe(true); // outro IP segue
    expect(l.pode("1.1.1.1", 3_600_001)).toBe(true);
  });

  it("teto geral: muitos IPs juntos param no teto; IP já bloqueado não gasta o teto", () => {
    const l = criarLimiteDoPedaco(10, 60, 3_600_000);
    for (let i = 0; i < 30; i++) l.pode("9.9.9.9", 0); // 10 contam, 20 barradas sem gastar o teto
    let passaram = 10;
    for (let i = 0; i < 100; i++) if (l.pode(`10.0.0.${i}`, 0)) passaram++;
    expect(passaram).toBe(60);
    expect(l.pode("10.0.1.1", 0)).toBe(false);
    expect(l.pode("10.0.1.1", 3_600_001)).toBe(true);
  });

  it("muitos IPs não crescem a memória sem fim, e o teto geral continua valendo", () => {
    const l = criarLimiteDoPedaco(1, 5, 3_600_000, 3);
    let passaram = 0;
    for (let i = 0; i < 20; i++) if (l.pode(`ip${i}`, 0)) passaram++;
    expect(passaram).toBe(5);
  });

  it("a camada B liga por padrão e desliga com PORTAL_ABRIR_POR_PEDACO=off", () => {
    expect(abrirPorPedacoLigado(undefined)).toBe(true);
    expect(abrirPorPedacoLigado("")).toBe(true);
    expect(abrirPorPedacoLigado("on")).toBe(true);
    for (const v of ["off", "OFF", "0", "false", "nao", "desligado"]) expect(abrirPorPedacoLigado(v)).toBe(false);
  });
});

describe("resolverLinkCortado (banco simulado)", () => {
  beforeEach(() => {
    vi.resetModules();
    banco.linhas = [LINK_A, LINK_C].map((t) => ({ public_report_token: t, public_report_enabled: true, active: true }));
    banco.validos = new Set([LINK_A, LINK_C]);
    banco.erroLista = null;
    delete process.env.PORTAL_ABRIR_POR_PEDACO;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  const pedido = (pedaco: string, extra: Partial<{ cookie: string; ip: string }> = {}) =>
    ({ pedaco, cookie: extra.cookie, ip: extra.ip ?? "1.1.1.1", aparelho: "iphone-safari" });

  it("cookie: pedaço de 4 caracteres abre o link que o aparelho já abriu, se ainda vale", async () => {
    const { resolverLinkCortado } = await import("@/lib/portal/link-cortado-servidor");
    expect(await resolverLinkCortado(pedido("9d8e", { cookie: sem(LINK_C) }))).toBe(LINK_C);
    banco.validos.delete(LINK_C);
    expect(await resolverLinkCortado(pedido("9d8e", { cookie: sem(LINK_C) }))).toBeNull();
    // O log não leva o token.
    const linhas = (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]));
    expect(linhas.some((l) => l.includes("camada=cookie tamanho=4 aparelho=iphone-safari"))).toBe(true);
    expect(linhas.some((l) => l.includes("9d8e"))).toBe(false);
  });

  it("cookie: pedaço de 1 a 3 caracteres também abre pelo aparelho; sem cookie, nunca", async () => {
    const { resolverLinkCortado } = await import("@/lib/portal/link-cortado-servidor");
    expect(await resolverLinkCortado(pedido("9d8", { cookie: valorDoCookie([sem(LINK_A), sem(LINK_C)]) }))).toBe(LINK_C);
    expect(await resolverLinkCortado(pedido("9", { cookie: sem(LINK_C) }))).toBe(LINK_C);
    expect(await resolverLinkCortado(pedido("9d8"))).toBeNull();
    expect(await resolverLinkCortado(pedido("9d8e7f6"))).toBeNull(); // 7 sem cookie: a camada B nem tenta
  });

  it("cookie forjado com código que nunca existiu não abre nada (cada um é conferido no banco)", async () => {
    const { resolverLinkCortado } = await import("@/lib/portal/link-cortado-servidor");
    banco.linhas = [];
    expect(await resolverLinkCortado(pedido("5b0c", { cookie: sem(LINK_B) }))).toBeNull();
  });

  it("log da camada B: camada=pedaco, tamanho e aparelho, nunca o código", async () => {
    const { resolverLinkCortado } = await import("@/lib/portal/link-cortado-servidor");
    expect(await resolverLinkCortado(pedido("9d8e7f60-1a", { ip: "z" }))).toBe(LINK_C);
    const linhas = (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]));
    expect(linhas).toContain("[portal] link cortado resolvido: camada=pedaco tamanho=10 aparelho=iphone-safari");
    expect(linhas.some((l) => l.includes("9d8e7f60"))).toBe(false);
  });

  it("pedaço: 8+ e único entre os ativos abre; ambíguo, curto ou desligado, não", async () => {
    const { resolverLinkCortado } = await import("@/lib/portal/link-cortado-servidor");
    expect(await resolverLinkCortado(pedido("9d8e7f60", { ip: "a" }))).toBe(LINK_C);
    expect(await resolverLinkCortado(pedido("9d8e7f6", { ip: "b" }))).toBeNull();
    banco.linhas.push({ public_report_token: LINK_B, public_report_enabled: true, active: true });
    vi.resetModules();
    const m2 = await import("@/lib/portal/link-cortado-servidor");
    expect(await m2.resolverLinkCortado(pedido("5b0c6a2e", { ip: "c" }))).toBeNull();
    process.env.PORTAL_ABRIR_POR_PEDACO = "off";
    expect(await m2.resolverLinkCortado(pedido("9d8e7f60", { ip: "d" }))).toBeNull();
  });

  it("link sem hífens lê o mesmo cliente no banco (abre direto, sem 307)", async () => {
    const { lerLinkDoPortal } = await import("@/lib/portal/token");
    expect((await lerLinkDoPortal(sem(LINK_A))).estado).toBe("ok");
    expect((await lerLinkDoPortal(sem(LINK_A).toUpperCase())).estado).toBe("ok");
    expect((await lerLinkDoPortal(sem(LINK_B))).estado).toBe("invalido");
  });

  it("pedaço de cliente pausado não conta como candidato (mesma regra do link)", async () => {
    banco.linhas = [
      { public_report_token: LINK_A, public_report_enabled: true, active: true, paused_at: "2026-12-01" },
      { public_report_token: LINK_B, public_report_enabled: true, active: true },
    ];
    const { resolverLinkCortado } = await import("@/lib/portal/link-cortado-servidor");
    expect(await resolverLinkCortado(pedido("5b0c6a2e"))).toBe(LINK_B);
  });

  it("passou de 10 tentativas no IP: nem o pedaço certo abre; banco fora = não abre", async () => {
    const { resolverLinkCortado } = await import("@/lib/portal/link-cortado-servidor");
    for (let i = 0; i < 10; i++) await resolverLinkCortado(pedido("ffffffff", { ip: "x" }));
    expect(await resolverLinkCortado(pedido("9d8e7f60", { ip: "x" }))).toBeNull();
    vi.resetModules();
    banco.erroLista = { message: "fora" };
    const m2 = await import("@/lib/portal/link-cortado-servidor");
    expect(await m2.resolverLinkCortado(pedido("9d8e7f60", { ip: "y" }))).toBeNull();
  });
});

describe("a página e a rota da memória", () => {
  it("redirect 307 (nunca 308), cookie httpOnly/Secure/Lax de 1 ano só em /portal, e sem cache", async () => {
    const { readFileSync } = await import("node:fs");
    const pagina = readFileSync("app/portal/[token]/page.tsx", "utf8");
    expect(pagina).toMatch(/if \(destino\) redirect\(`\/portal\/\$\{codigoSemHifen\(destino\)\}`\)/);
    expect(pagina).not.toMatch(/permanentRedirect|RedirectType\.push|308/);
    // O pedaço sai antes de ir ao banco, e o log não leva o token.
    expect(pagina.indexOf("resolverLinkCortado({")).toBeLessThan(pagina.indexOf("await lerLinkDoPortal<"));
    expect(pagina).toMatch(/export const dynamic = "force-dynamic"/);
    const rota = readFileSync("app/portal/[token]/lembrar/route.ts", "utf8");
    for (const trecho of ["httpOnly: true", "secure: true", 'sameSite: "lax"', 'path: "/portal"', "maxAge: COOKIE_APARELHO_SEGUNDOS", '"Cache-Control": "no-store"']) {
      expect(rota).toContain(trecho);
    }
  });
});
