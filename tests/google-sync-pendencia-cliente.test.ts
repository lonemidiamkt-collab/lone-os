import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/api/cron-guard", () => ({ requireCron: () => null }));
vi.mock("@/lib/google/colunas", () => ({ temColunasGoogle: async () => true }));
vi.mock("@/lib/google/marketing-auth", () => ({ tokenMarketing: async () => ({ token: "t" }), fraseSemToken: () => "" }));
const { sincronizarCliente } = vi.hoisted(() => ({ sincronizarCliente: vi.fn() }));
vi.mock("@/lib/google/sincronizar", () => ({
  clientesComGoogle: async () => ({ clientes: [{ id: "a", name: "Loja A" }, { id: "b", name: "Loja B" }], erro: null }),
  sincronizarCliente,
  detectarVinculos: async () => ({ vinculados: [], sugestoes: [], erros: [] }),
}));

import { POST } from "@/app/api/system/google-sync/route";

const SEM_ACESSO = "A conta Google conectada não gerencia este Perfil da Empresa. Peça ao cliente para adicionar a Lone como gerente do perfil e escolha o perfil de novo na ficha.";
const req = () => new NextRequest("http://x/api/system/google-sync", { method: "POST" });
type Cli = { id: string };

describe("google-sync — acesso que só o cliente dá não deixa a rotina vermelha", () => {
  beforeEach(() => { sincronizarCliente.mockReset(); });

  it("perfil sem a Lone como gerente vira pendência do cliente, e a rodada fica ok", async () => {
    sincronizarCliente.mockImplementation(async (c: Cli) => {
      if (c.id === "a") return { perfil: { ok: false, erro: SEM_ACESSO } };
      return { ads: { ok: true }, perfil: { ok: true } };
    });
    const j = await (await POST(req())).json();
    expect(j.ok).toBe(true);
    expect(j.status).toBe("ok_com_pendencia");
    expect(j.falhas).toEqual([]);
    expect(j.pendencias_do_cliente[0]).toMatch(/Loja A: Perfil: A conta Google conectada não gerencia/);
  });

  it("falha do sistema continua derrubando o ok, mesmo ao lado de uma pendência", async () => {
    sincronizarCliente.mockImplementation(async (c: Cli) => {
      if (c.id === "a") return { perfil: { ok: false, erro: SEM_ACESSO } };
      return { ads: { ok: false, erro: "HTTP 500 do Google" } };
    });
    const j = await (await POST(req())).json();
    expect(j.ok).toBe(false);
    expect(j.falhas).toHaveLength(1);
    expect(j.falhas[0]).toMatch(/Loja B: Google Ads: HTTP 500/);
    expect(j.pendencias_do_cliente).toHaveLength(1);
  });
});
