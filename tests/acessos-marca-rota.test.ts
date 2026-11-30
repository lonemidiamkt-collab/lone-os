// @vitest-environment node
// Onda 2 (2.5, 2.6): a rota respondia ok com o banco recusando; e o nome da pessoa não entra em coluna UUID.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Erro = { message: string; code?: string };
const b = vi.hoisted(() => ({
  erros: {} as Record<string, (Erro | null)[]>, gravou: [] as { t: string; op: string; linha: Record<string, unknown> }[],
  linhas: {} as Record<string, unknown[]>, cifraFalha: false,
}));
const banco = vi.hoisted(() => ({ from: (t: string) => {
  let op = "ler";
  const c: Record<string, unknown> = {};
  const gravar = (nome: string) => (linha: Record<string, unknown>) => { op = nome; b.gravou.push({ t, op, linha }); return c; };
  Object.assign(c, { select: () => c, order: () => c, eq: () => c, maybeSingle: async () => ({ data: t === "team_members" ? { name: "Sol" } : null, error: null }), insert: gravar("insert"), upsert: gravar("upsert"), update: gravar("update"),
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: b.linhas[t] ?? [], error: b.erros[`${t}:${op}`]?.shift() ?? null }).then(ok) });
  return c;
} }));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ id: "u", email: "s@x.co", isAdmin: false, papel: "social" }) }));
vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: banco }));
vi.mock("@/lib/supabase/client", () => ({ supabase: banco, REALTIME_ENABLED: false }));
vi.mock("@/lib/crypto/vault", () => ({ encryptVault: (v: string) => { if (b.cifraFalha) throw new Error("chave do cofre ausente"); return `cif(${v})`; }, decryptVault: (v: string) => v }));
const { POST } = await import("@/app/api/data/operational/mutations/route");
const enviar = async (c: object) => { const r = await POST(new NextRequest("http://x", { method: "POST", body: JSON.stringify(c) })); return { status: r.status, corpo: await r.json() }; };
const acesso = (access: object) => enviar({ action: "upsertClientAccess", clientId: "a", actor: "Sol", access });
const marca = () => enviar({ action: "insertCreativeAsset", asset: { clientId: "a", type: "logo", url: "u", label: "L", uploadedBy: "Sol", uploadedAt: "2026-11-25" } });
beforeEach(() => { b.erros = {}; b.gravou = []; b.linhas = { clients: [{ id: "a" }] }; b.cifraFalha = false; vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("acessos", () => {
  it("banco recusou: 500 com o motivo, e o Cofre da gestão não é tocado", async () => {
    b.erros["client_access:upsert"] = [{ message: "timeout" }];
    const r = await acesso({ instagramLogin: "@x" });
    expect(r.status).toBe(500);
    expect(r.corpo.error).toMatch(/não gravou os acessos \(timeout\)/);
    expect(b.gravou.some((g) => g.t === "clients")).toBe(false);
  });
  it("chave do cofre ausente: erro com frase e nada gravado (a senha nunca vai aberta)", async () => {
    b.cifraFalha = true;
    expect((await acesso({ instagramPassword: "s" })).status).toBe(500);
    expect(b.gravou).toEqual([]);
  });
  it("null apaga; campo ausente não é mexido; a senha vai cifrada", async () => {
    expect((await acesso({ instagramLogin: null, instagramPassword: "nova" })).corpo).toEqual({ ok: true, aviso: null });
    const linha = b.gravou.find((g) => g.t === "client_access")!.linha;
    expect(linha).toMatchObject({ instagram_login: null, instagram_password: "cif(nova)" });
    expect(linha).not.toHaveProperty("facebook_login");
  });
  it("nome não cabe na coluna do autor: grava os acessos sem o autor", async () => {
    b.erros["client_access:upsert"] = [{ message: "invalid uuid", code: "22P02" }];
    expect((await acesso({ canvaLink: "https://c" })).status).toBe(200);
    expect(b.gravou.filter((g) => g.t === "client_access")[1].linha).not.toHaveProperty("updated_by");
  });
  it("Cofre da gestão não atualizou (0 linhas): sai como aviso", async () => {
    b.linhas.clients = [];
    expect((await acesso({ instagramLogin: "@x" })).corpo.aviso).toMatch(/Cofre da gestão não foi atualizado/);
  });
});

describe("marca", () => {
  it("banco recusou: 500, não 'Referência salva'", async () => {
    b.erros["creative_assets:insert"] = [{ message: "permissão negada" }];
    expect((await marca()).status).toBe(500);
  });
  it("coluna do autor é UUID: grava sem o autor", async () => {
    b.erros["creative_assets:insert"] = [{ message: "invalid uuid", code: "22P02" }];
    expect((await marca()).status).toBe(200);
    expect(b.gravou[1].linha).not.toHaveProperty("uploaded_by");
  });
  it("gravou mas a releitura falhou: devolve null (quem chamou soma), não lista vazia", async () => {
    b.erros["creative_assets:ler"] = [{ message: "timeout" }];
    expect((await marca()).corpo).toEqual({ creativeAssets: null });
  });
});
