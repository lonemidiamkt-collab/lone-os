// @vitest-environment node
// Link de cadastro depois de ENVIADO (auditoria de segurança, 01/12/2026): não devolve CPF/endereço,
// não aceita auto_save, reenvio, remoção de documento, upload nem consulta de CNPJ, e expira
// PRAZO_POS_ENVIO_DIAS depois do envio. Dados inventados.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { bancoEmMemoria } from "./helpers/banco-em-memoria";

process.env.VAULT_KEY = randomBytes(32).toString("base64");
const banco = bancoEmMemoria();
let logado = false;

vi.mock("@supabase/supabase-js", () => ({ createClient: () => banco.supabaseAdmin }));
vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: banco.supabaseAdmin }));
vi.mock("@/lib/supabase/auth-server", () => ({ getServerUser: async () => (logado ? { id: "u1" } : null) }));
vi.mock("@/lib/api/require-role", () => ({ requireRole: async () => ({ ok: true }), GESTAO: ["admin", "manager"] }));
vi.mock("@/lib/crm/ligar-cadastro", () => ({ aoConcluirCadastro: async () => {}, ligarCadastroNovo: async () => {} }));
vi.mock("@/lib/onboarding/sincronia-server", () => ({ sincronizarRascunho: async () => ({ clientId: null, campos: [] }) }));
vi.mock("@/lib/cs/notify", () => ({ csSendGroupText: async () => ({ ok: true }) }));
vi.mock("@/lib/portal/link-automatico", () => ({ dispararLinkDoPortal: () => {} }));
vi.mock("@/lib/drive/sincronizar-pasta", () => ({ dispararPastaDoCliente: () => {}, dispararSincroniaSeTemPasta: () => {} }));
vi.mock("@/lib/empresa/receita-server", () => ({ consultarCnpj: async () => ({ ok: false, motivo: "não deveria consultar", status: 500 }) }));

const { GET, POST } = await import("@/app/api/onboarding/route");
const { GET: cnpjGET } = await import("@/app/api/onboarding/cnpj/route");
const { POST: uploadPOST } = await import("@/app/api/onboarding/upload/route");
const { estadoDoLink, linkAceitaEscrita, PRAZO_POS_ENVIO_DIAS } = await import("@/lib/onboarding/link");
const { falhaDeAbertura } = await import("@/lib/onboarding/pagina");

const CLIENTE = "3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a";
const post = (body: unknown) => POST(new NextRequest("http://x/api/onboarding", { method: "POST", body: JSON.stringify(body) }));
const get = (token: string) => GET(new NextRequest(`http://x/api/onboarding?token=${token}`));

const DIA = 86_400_000;
const enviadoHa = (dias: number) => new Date(Date.now() - dias * DIA).toISOString();

const linhaEnviada = (dias = 2) => ({
  id: "s1", client_id: CLIENTE, token: "ob-enviado", status: "submitted", submitted_at: enviadoHa(dias),
  created_at: enviadoHa(dias + 3), contact_name: "Pessoa Inventada", contact_cpf: "000.000.000-00",
  endereco_rua: "Rua Imaginária", endereco_cidade: "Cidade Fictícia", cnpj: "00.000.000/0001-00",
});

beforeEach(() => {
  banco.limpar();
  logado = false;
  banco.db.clients = [{ id: CLIENTE, name: "Loja Fictícia", draft_status: "awaiting_approval" }];
  banco.db.client_onboarding_submissions = [
    linhaEnviada(),
    { id: "s2", client_id: CLIENTE, token: "ob-aberto", status: "pending", created_at: enviadoHa(1), contact_name: "Pessoa Inventada" },
  ];
});

describe("estadoDoLink", () => {
  const agora = new Date("2026-12-01T12:00:00Z");
  it("pendente = aberto; enviado dentro do prazo = enviado; depois = expirado", () => {
    expect(estadoDoLink({ status: "pending" }, agora)).toBe("aberto");
    expect(estadoDoLink({ status: "submitted", submitted_at: "2026-11-25T12:00:00Z" }, agora)).toBe("enviado");
    const antes = new Date(agora.getTime() - (PRAZO_POS_ENVIO_DIAS + 1) * DIA).toISOString();
    expect(estadoDoLink({ status: "submitted", submitted_at: antes }, agora)).toBe("expirado");
  });
  it("enviado sem data (linha antiga) fica como enviado, nunca aberto", () => {
    expect(estadoDoLink({ status: "submitted", submitted_at: null }, agora)).toBe("enviado");
    expect(linkAceitaEscrita({ status: "submitted" })).toBe(false);
    expect(linkAceitaEscrita(null)).toBe(false);
  });
  it("a página trata 410 (expirado) como link que não abre, não como sistema fora do ar", () => {
    expect(falhaDeAbertura(410)).toBe("invalido");
  });
});

describe("GET do link enviado", () => {
  it("devolve só o status, sem CPF, endereço nem CNPJ", async () => {
    const r = await get("ob-enviado");
    expect(r.status).toBe(200);
    const corpo = await r.json();
    expect(corpo.error).toBe("already_submitted");
    expect(corpo.status).toBe("submitted");
    const texto = JSON.stringify(corpo);
    for (const dado of ["000.000.000-00", "Rua Imaginária", "Pessoa Inventada", "00.000.000/0001-00"]) expect(texto).not.toContain(dado);
    expect(corpo).not.toHaveProperty("submission");
  });

  it("passado o prazo depois do envio, 410 (expirado)", async () => {
    banco.db.client_onboarding_submissions[0] = linhaEnviada(PRAZO_POS_ENVIO_DIAS + 5);
    const r = await get("ob-enviado");
    expect(r.status).toBe(410);
    expect(JSON.stringify(await r.json())).not.toContain("Pessoa Inventada");
  });

  it("link ainda aberto continua devolvendo o rascunho", async () => {
    const r = await get("ob-aberto");
    expect(r.status).toBe(200);
    expect((await r.json()).contact_name).toBe("Pessoa Inventada");
  });
});

describe("escritas pelo link enviado", () => {
  it("auto_save é recusado (409) e nada muda", async () => {
    const r = await post({ action: "auto_save", token: "ob-enviado", contactName: "Outro Nome", contactCpf: "111.111.111-11" });
    expect(r.status).toBe(409);
    const s1 = banco.db.client_onboarding_submissions[0];
    expect(s1.contact_name).toBe("Pessoa Inventada");
    expect(s1.contact_cpf).toBe("000.000.000-00");
  });

  it("submit de novo é recusado (409) e a linha continua como estava", async () => {
    const r = await post({ action: "submit", token: "ob-enviado", nomeFantasia: "Outro", contactName: "Outro Nome" });
    expect(r.status).toBe(409);
    expect(banco.db.client_onboarding_submissions[0].contact_name).toBe("Pessoa Inventada");
  });

  it("remover_doc é recusado (409)", async () => {
    banco.db.client_onboarding_submissions[0] = { ...linhaEnviada(), doc_logo: "https://x/logo.png" };
    const r = await post({ action: "remover_doc", token: "ob-enviado", campo: "doc_logo", url: "https://x/logo.png" });
    expect(r.status).toBe(409);
    expect(banco.db.client_onboarding_submissions[0].doc_logo).toBe("https://x/logo.png");
  });

  it("link expirado recusa com 410", async () => {
    banco.db.client_onboarding_submissions[0] = linhaEnviada(PRAZO_POS_ENVIO_DIAS + 5);
    const r = await post({ action: "auto_save", token: "ob-enviado", contactName: "Outro" });
    expect(r.status).toBe(410);
  });

  it("consulta de CNPJ pelo link enviado é recusada", async () => {
    const r = await cnpjGET(new NextRequest("http://x/api/onboarding/cnpj?token=ob-enviado&cnpj=00000000000100"));
    expect(r.status).toBe(409);
  });

  it("upload anônimo pelo link enviado é recusado", async () => {
    const fd = new FormData();
    fd.append("file", new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "logo.png", { type: "image/png" }));
    fd.append("clientId", CLIENTE);
    fd.append("docType", "logo");
    fd.append("token", "ob-enviado");
    const r = await uploadPOST(new NextRequest("http://x/api/onboarding/upload", { method: "POST", body: fd }));
    expect(r.status).toBe(409);
  });

  it("o link ainda aberto continua salvando o rascunho", async () => {
    const r = await post({ action: "auto_save", token: "ob-aberto", contactName: "Nome Novo" });
    expect(r.status).toBe(200);
    expect(banco.db.client_onboarding_submissions[1].contact_name).toBe("Nome Novo");
  });
});
