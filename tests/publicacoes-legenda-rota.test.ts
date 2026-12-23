// Gerar legenda do post solto (app/api/conteudo/publicacoes/legenda, 23/12/2026): lê a imagem e escreve com o
// que o cliente tem guardado. Nomes inventados.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const CLI = "11111111-2222-4333-8444-555555555555";
const m = vi.hoisted(() => ({
  portao: vi.fn(), describe: vi.fn(), gerar: vi.fn(), conferir: vi.fn(), cliente: { data: null as unknown, error: null as unknown },
}));

vi.mock("@/lib/conteudo/programador-portao", () => ({ portaoDoProgramador: m.portao }));
vi.mock("@/lib/ai/openai", () => ({ isOpenAIConfigured: () => true }));
vi.mock("@/lib/supabase/queries", () => ({ fetchClientCsRules: async () => [{ texto: "Nunca citar preço", escopo: "legenda" }, { texto: "só roteiro", escopo: "roteiro" }] }));
vi.mock("@/lib/cs/load-briefing", () => ({ loadBriefingCombinado: async () => "Loja de moda praia" }));
vi.mock("@/lib/cerebro/no-prompt", () => ({ fichaNoPrompt: async () => null }));
vi.mock("@/lib/cs/vision", () => ({ describeImage: m.describe }));
vi.mock("@/lib/cs/legenda", () => ({ gerarLegenda: m.gerar }));
vi.mock("@/lib/cs/legenda-contexto-server", () => ({
  prepararContextoLegenda: async () => ({ fichaLegenda: "voz leve", exemplos: null, usou: { ficha: "cadastro", exemplos: 0, plano: false }, conferir: m.conferir }),
}));
vi.mock("@/lib/conteudo/programador-avulso-server", () => ({ pastaDoCliente: (id: string) => `publicacoes/avulso/${id}/` }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseAdmin: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => m.cliente }) }) }),
    storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `http://storage/${p}` } }) }) },
  },
}));

import { POST } from "@/app/api/conteudo/publicacoes/legenda/route";

const pedir = (corpo: unknown) => POST(new NextRequest("http://x/api/conteudo/publicacoes/legenda", { method: "POST", body: JSON.stringify(corpo) }));

beforeEach(() => {
  vi.clearAllMocks();
  m.portao.mockResolvedValue({ id: "u1" });
  m.cliente = { data: { name: "Loja Exemplo", nome_fantasia: null, nicho: "moda", industry: null, fixed_briefing: null, campaign_briefing: null }, error: null };
  m.describe.mockResolvedValue({ ok: true, descricao: "Biquíni azul na areia" });
  m.gerar.mockResolvedValue({ ok: true, data: { legenda: "Verão chegou!", hashtags: "#praia" } });
  m.conferir.mockResolvedValue({ itens: [], nivel: "ok" });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } })));
});

describe("POST /api/conteudo/publicacoes/legenda", () => {
  it("lê a imagem do cliente e escreve com briefing, regras (sem as de roteiro) e ficha", async () => {
    const r = await pedir({ clientId: CLI, imagens: [`publicacoes/avulso/${CLI}/a.jpg`], tema: "coleção nova" });
    expect(r.status).toBe(200);
    const corpo = await r.json();
    expect(corpo).toMatchObject({ legenda: "Verão chegou!", hashtags: "#praia", conferencia: { nivel: "ok" } });
    expect(corpo.nota).toMatch(/vendo 1 imagem/);
    const entrada = m.gerar.mock.calls[0][0];
    expect(entrada).toMatchObject({ clienteNome: "Loja Exemplo", clienteNicho: "moda", briefing: "Loja de moda praia", titulo: "coleção nova", fichaLegenda: "voz leve" });
    expect(entrada.arteDescricao).toContain("Biquíni azul");
    expect(entrada.regras).toEqual(["Nunca citar preço (legenda)"]);
  });

  it("ignora caminho de outro cliente; sem imagem válida e sem tema recusa", async () => {
    const r = await pedir({ clientId: CLI, imagens: ["publicacoes/avulso/outro/a.jpg", `publicacoes/avulso/${CLI}/../x.jpg`] });
    expect(r.status).toBe(400);
    expect(m.describe).not.toHaveBeenCalled();
    expect(m.gerar).not.toHaveBeenCalled();
  });

  it("imagem que a IA não viu e sem tema: falha clara, não inventa", async () => {
    m.describe.mockResolvedValue({ ok: false });
    const r = await pedir({ clientId: CLI, imagens: [`publicacoes/avulso/${CLI}/a.jpg`] });
    expect(r.status).toBe(502);
    expect(m.gerar).not.toHaveBeenCalled();
  });

  it("só o tema (vídeo): escreve e avisa na nota", async () => {
    const r = await pedir({ clientId: CLI, tema: "promoção de inverno" });
    expect(r.status).toBe(200);
    expect((await r.json()).nota).toMatch(/Sem imagem/);
    expect(m.gerar.mock.calls[0][0].arteDescricao).toBeUndefined();
  });

  it("portão fecha; IA que falha aparece como falha", async () => {
    m.portao.mockResolvedValueOnce(NextResponse.json({ error: "Seu perfil não programa posts." }, { status: 403 }));
    expect((await pedir({ clientId: CLI, tema: "x" })).status).toBe(403);
    m.gerar.mockResolvedValueOnce({ ok: false, error: "limite da IA" });
    const r = await pedir({ clientId: CLI, tema: "x" });
    expect(r.status).toBe(502);
    expect((await r.json()).error).toBe("limite da IA");
  });
});
