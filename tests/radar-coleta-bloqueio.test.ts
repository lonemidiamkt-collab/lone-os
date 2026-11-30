import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// Banco falso: cada from(tabela) devolve um encadeamento que resolve com o dado da tabela.
const dados: Record<string, unknown> = {};
function cadeia(tabela: string) {
  const resultado = () => ({ data: dados[tabela] ?? null, error: null });
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq", "not", "order", "limit", "update", "insert", "in"]) c[m] = () => c;
  c.single = async () => ({ data: Array.isArray(dados[tabela]) ? (dados[tabela] as unknown[])[0] : dados[tabela], error: null });
  c.then = (ok: (v: unknown) => unknown) => Promise.resolve(resultado()).then(ok);
  return c;
}
vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: { from: (t: string) => cadeia(t) } }));
vi.mock("@/lib/api/cron-guard", () => ({ requireCron: () => null }));

const lerPerfil = vi.fn();
vi.mock("@/lib/radar/provider", async (orig) => {
  const real = await orig<typeof import("@/lib/radar/provider")>();
  return { ...real, metaProvider: () => ({ nome: "falso", lerPerfil }) };
});

import { POST } from "@/app/api/system/radar-coleta/route";
import { PerfilInacessivel } from "@/lib/radar/provider";

const req = () => new NextRequest("http://x/api/system/radar-coleta?dry=1", { method: "POST" });
const perfis = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, username: `perfil_${i}`, nicho: "teste", followers: 100 }));

describe("radar-coleta — recusa do app e rodada vazia aparecem como falha, uma vez", () => {
  beforeEach(() => {
    lerPerfil.mockReset();
    dados.agency_settings = [{ key: "meta_token", value: "tok" }];
    dados.clients = [{ ig_business_account_id: "ig1" }];
    dados.radar_media = [];
  });

  it("#10 no primeiro perfil para a rodada com UM erro, sem tentar os outros", async () => {
    dados.radar_profiles = perfis(50);
    lerPerfil.mockRejectedValue(new PerfilInacessivel("perfil_0", 10, "(#10) Application does not have permission for this action"));
    const j = await (await POST(req())).json();
    expect(lerPerfil).toHaveBeenCalledTimes(1);
    expect(j.ok).toBe(false);
    expect(j.erros).toHaveLength(1);
    expect(j.erros[0]).toMatch(/recusou a permissão do app/);
  });

  it("#10 depois de perfis lidos é do perfil: segue a rodada", async () => {
    dados.radar_profiles = perfis(3);
    lerPerfil
      .mockResolvedValueOnce({ perfil: { username: "perfil_0", followers: 100, mediaCount: 0 }, midias: [] })
      .mockRejectedValueOnce(new PerfilInacessivel("perfil_1", 10, "(#10) Application does not have permission for this action"))
      .mockResolvedValueOnce({ perfil: { username: "perfil_2", followers: 100, mediaCount: 0 }, midias: [] });
    const j = await (await POST(req())).json();
    expect(lerPerfil).toHaveBeenCalledTimes(3);
    expect(j.perfis_lidos).toBe(2);
    expect(j.erros).toHaveLength(1);
  });

  it("limite da Meta logo no primeiro perfil: nada lido vira falha, não ok", async () => {
    dados.radar_profiles = perfis(5);
    lerPerfil.mockRejectedValue(new PerfilInacessivel("perfil_0", 4, "(#4) Application request limit reached"));
    const j = await (await POST(req())).json();
    expect(j.ok).toBe(false);
    expect(j.nada_lido).toBeTruthy();
    expect(j.parou_no_limite).toBeTruthy();
  });

  it("limite no meio da rodada, com perfis lidos, continua ok", async () => {
    dados.radar_profiles = perfis(3);
    lerPerfil
      .mockResolvedValueOnce({ perfil: { username: "perfil_0", followers: 100, mediaCount: 0 }, midias: [] })
      .mockRejectedValueOnce(new PerfilInacessivel("perfil_1", 4, "(#4) Application request limit reached"));
    const j = await (await POST(req())).json();
    expect(j.ok).toBe(true);
    expect(j.perfis_lidos).toBe(1);
  });
});
