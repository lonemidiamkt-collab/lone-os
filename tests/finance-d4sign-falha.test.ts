// @vitest-environment node
// tests/finance-d4sign-falha.test.ts — no Financeiro, falha ao ler os contratos da D4Sign aparece como falha
// (auditoria 01/12/2026, B9). Antes a leitura que falhava virava lista vazia e todo cliente saía com
// `contratoEsperando: null` — o Financeiro mostrava "nenhum contrato esperando assinatura".

import { beforeEach, describe, expect, it, vi } from "vitest";

let d4signFalha = false;
const clientes = [{
  id: "c-1", name: "Loja Inventada", service_type: "lone_growth", lifecycle: "ativo", active: true, draft_status: null,
  join_date: "2026-08-01", activated_at: null, paused_at: null, paused_until: null, churned_at: null, churn_category: null,
  churn_reason: null, source_lead_id: null, faturamento_faixa: null, contrato_assinado_em: null,
}];

vi.mock("@/lib/integracoes/finance-porta", () => ({ recusarLeituraFinance: () => null }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseAdmin: {
    from: (tabela: string) => {
      const resposta = () => {
        if (tabela === "clients") return { data: clientes, error: null };
        if (tabela === "client_offboardings") return { data: [], error: null };
        if (tabela === "d4sign_documentos") {
          return d4signFalha
            ? { data: null, error: { message: "canceling statement due to statement timeout" } }
            : { data: [{ client_id: "c-1", enviado_em: "2026-11-28T12:00:00Z", signatarios: [{ papel: "cliente", assinou: false }] }], error: null };
        }
        return { data: [], error: null };
      };
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order", "is", "eq"]) q[m] = () => q;
      q.then = (ok: (v: unknown) => unknown, erro: (e: unknown) => unknown) => Promise.resolve(resposta()).then(ok, erro);
      return q;
    },
  },
}));

import { NextRequest } from "next/server";
import { GET } from "@/app/api/integracoes/finance/clientes/route";

const ler = async () => (await GET(new NextRequest("http://localhost/api/integracoes/finance/clientes"))).json();

beforeEach(() => { d4signFalha = false; });

describe("contratos da D4Sign na leitura do Financeiro", () => {
  it("leitura normal: contratos lidos e o contrato esperando aparece", async () => {
    const r = await ler();
    expect(r.contratos).toEqual({ lidos: true, erro: null });
    expect(r.clientes[0].contratoEsperando).toEqual({ desde: "2026-11-28", falta: ["cliente"] });
  });

  it("D4Sign falhou: a resposta diz que NÃO leu, com mensagem clara — não 'nenhum contrato esperando'", async () => {
    d4signFalha = true;
    const res = await GET(new NextRequest("http://localhost/api/integracoes/finance/clientes"));
    expect(res.status).toBe(200);           // os clientes continuam chegando
    const r = await res.json();
    expect(r.contratos.lidos).toBe(false);
    expect(r.contratos.erro).toMatch(/^Não deu para ler a D4Sign agora/);
    expect(r.contratos.erro).toMatch(/não quer dizer que não há nenhum/);
    // O erro cru do banco não vai para fora.
    expect(JSON.stringify(r)).not.toMatch(/statement timeout/);
    expect(r.clientes).toHaveLength(1);
  });
});
