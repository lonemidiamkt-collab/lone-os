// Aprovar cadastro pendente passa por /api/clients/update: a gerência aprova (como já lia e aprovava), e só isso.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const b = vi.hoisted(() => ({ papel: "manager", admin: false, rascunho: "submitted" as string | null, erroLer: null as null | { message: string }, gravou: [] as Record<string, unknown>[] }));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => ({ id: "u", email: "g@x.co", isAdmin: b.admin, papel: b.papel }) }));
vi.mock("@/lib/portal/link-automatico", () => ({ dispararLinkDoPortal: () => {} }));
vi.mock("@/lib/drive/sincronizar-pasta", () => ({ dispararPastaDoCliente: () => {}, dispararSincroniaSeTemPasta: () => {} }));
vi.mock("@/lib/clients/historico", () => ({ registrarHistorico: async () => {} }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseAdmin: { from: () => {
    let patch: Record<string, unknown> | null = null;
    const c: Record<string, unknown> = {
      select: () => c, eq: () => c, update: (p: Record<string, unknown>) => { patch = p; b.gravou.push(p); return c; },
      maybeSingle: async () => ({ data: b.erroLer ? null : { draft_status: b.rascunho }, error: b.erroLer }),
      single: async () => ({ data: { id: "x", ...patch }, error: null }),
    };
    return c;
  } },
}));
const { POST } = await import("@/app/api/clients/update/route");
const ID = "11111111-1111-4111-8111-111111111111";
const enviar = (c: object) => POST(new NextRequest("http://x", { method: "POST", body: JSON.stringify({ id: ID, ...c }) }));
const aprovacao = { name: "Padaria", cpfCnpj: "1", phone: null, cnpj: null, razaoSocial: null, endereco: null, emailCorporativo: null, serviceType: "lone_growth", assignedDesigner: "Zoé", draftStatus: null };
beforeEach(() => { b.papel = "manager"; b.admin = false; b.rascunho = "submitted"; b.erroLer = null; b.gravou = []; });

describe("aprovar cadastro", () => {
  it("gerente aprova rascunho (antes a rota recusaria toda aprovação dele)", async () => {
    const r = await enviar(aprovacao);
    expect(r.status).toBe(200);
    expect(b.gravou[0]).toMatchObject({ assigned_designer: "Zoé", draft_status: null });
  });
  it("cliente que não é rascunho: gerente continua sem mexer em dado sensível", async () => {
    b.rascunho = null;
    expect((await enviar(aprovacao)).status).toBe(403);
    expect(b.gravou).toEqual([]);
  });
  it("credencial, verba e status não entram de carona na aprovação", async () => {
    for (const extra of [{ facebookLogin: "x" }, { monthlyBudget: 1 }, { status: "good" }, { docIdentidade: "legal://x" }]) {
      expect((await enviar({ ...aprovacao, ...extra })).status).toBe(403);
    }
    expect(b.gravou).toEqual([]);
  });
  it("outros papéis, e aprovação sem draftStatus, seguem barrados; leitura que falha não vira permissão", async () => {
    b.papel = "social";
    expect((await enviar(aprovacao)).status).toBe(403);
    b.papel = "manager";
    const { draftStatus: _fora, ...sem } = aprovacao;
    expect((await enviar(sem)).status).toBe(403);
    b.erroLer = { message: "timeout" };
    expect((await enviar(aprovacao)).status).toBe(503);
    expect(b.gravou).toEqual([]);
  });
});
