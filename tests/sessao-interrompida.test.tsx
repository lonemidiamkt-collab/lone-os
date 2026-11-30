// tests/sessao-interrompida.test.tsx — 25/10/2026, onda 6 da auditoria de erro recuperável, 8.3, 8.4 e 8.5.
// A decisão inteira, do evento do Supabase à tela (não só o componente):
//  · 8.3 a sessão que cai (outra aba saiu, inatividade) NÃO troca a página pelo login: o formulário
//        aberto fica montado por baixo do pedido de senha; "Sair" e a inatividade usam signOut LOCAL;
//  · 8.4 o pedido que voltou 401 espera a pessoa entrar de novo e é repetido sozinho;
//  · 8.5 o login diz por que não entrou (senha × rede × limite), e só a senha errada apaga o campo;
//  · 0B (Fase 0, 25/11/2026) a lista pública não tem e-mail: na 1ª vez no aparelho a pessoa digita o
//        e-mail; depois o aparelho lembra.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

type Sessao = { access_token: string; expires_at: number; user: { id: string; email: string } } | null;
const sb = vi.hoisted(() => ({
  sessao: null as Sessao,
  ouvinte: null as null | ((evento: string, s: unknown) => void),
  signOuts: [] as unknown[],
  senhaCerta: "certa",
  falhaDeRede: false,
}));
const novaSessao = (tok: string): Sessao => ({ access_token: tok, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: "u-thiago", email: "thiago@lonemidia.com" } });

vi.mock("@/lib/supabase/client", () => ({
  REALTIME_ENABLED: false,
  supabase: {
    from: () => { throw new Error("sem banco no teste"); },
    auth: {
      getSession: async () => ({ data: { session: sb.sessao } }),
      refreshSession: async () => ({ data: { session: null } }),
      onAuthStateChange: (cb: (e: string, s: unknown) => void) => { sb.ouvinte = cb; return { data: { subscription: { unsubscribe: () => {} } } }; },
      signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
        if (sb.falhaDeRede) return { data: { session: null, user: null }, error: { name: "AuthRetryableFetchError", status: 0, message: "Failed to fetch" } };
        if (password !== sb.senhaCerta || email !== "thiago@lonemidia.com") return { data: { session: null, user: null }, error: { status: 400, code: "invalid_credentials", message: "Invalid login credentials" } };
        sb.sessao = novaSessao("token-novo");
        sb.ouvinte?.("SIGNED_IN", sb.sessao);
        return { data: { session: sb.sessao, user: sb.sessao!.user }, error: null };
      },
      signOut: async (opts?: unknown) => { sb.signOuts.push(opts); sb.sessao = null; sb.ouvinte?.("SIGNED_OUT", null); return { error: null }; },
      mfa: {
        listFactors: async () => ({ data: { all: [], totp: [] }, error: null }),
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null }),
      },
    },
  },
}));

const servidor = vi.hoisted(() => ({ tokensValidos: new Set<string>(), chamadasSalvar: [] as string[], nome: "Thiago", segurar: null as Promise<void> | null }));
vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
  const auth = new Headers(init?.headers).get("Authorization")?.replace("Bearer ", "") ?? "";
  if (url === "/api/team/roster") {
    // Como a rota de verdade (leva 0B): sem sessão válida, só id, nome, iniciais e função.
    const base = { id: "tm-thiago", name: servidor.nome, role: "social", initials: "TH", color: "" };
    const completo = servidor.tokensValidos.has(auth);
    if (completo && servidor.segurar) await servidor.segurar; // a resposta com token demora (corrida com o Sair)
    return new Response(JSON.stringify({ profiles: [completo ? { ...base, email: "thiago@lonemidia.com", teamMemberId: "tm-thiago" } : base] }), { status: 200 });
  }
  if (url === "/api/auth/team-member") {
    return servidor.tokensValidos.has(auth) ? new Response(JSON.stringify({ id: "tm-thiago" }), { status: 200 }) : new Response("{}", { status: 401 });
  }
  if (url === "/api/salvar") {
    servidor.chamadasSalvar.push(auth);
    return servidor.tokensValidos.has(auth) ? new Response("{\"ok\":true}", { status: 200 }) : new Response("{}", { status: 401 });
  }
  return new Response("{}", { status: 404 });
}));

const { RoleProvider, useRole } = await import("@/lib/context/RoleContext");
const { AuthGate } = await import("@/components/AppShell");
const { authedFetch } = await import("@/lib/supabase/authed-fetch");

function Pagina() {
  const { logout, login } = useRole();
  return (
    <div>
      <label>Legenda do post <input aria-label="legenda" defaultValue="" /></label>
      <button onClick={() => void logout()}>Sair</button>
      <button onClick={() => void login("tm-thiago", "x")}>noop</button>
    </div>
  );
}

const montar = () => render(<RoleProvider><AuthGate><Pagina /></AuthGate></RoleProvider>);

beforeEach(() => {
  localStorage.clear();
  sb.sessao = novaSessao("token-1");
  sb.signOuts.length = 0;
  sb.falhaDeRede = false;
  servidor.tokensValidos = new Set(["token-1"]);
  servidor.chamadasSalvar.length = 0;
  servidor.nome = "Thiago";
  servidor.segurar = null;
});

describe("8.3: sessão que cai não apaga a página", () => {
  it("outra aba saiu: o formulário continua digitado por baixo do pedido de senha; entrou de novo, segue igual", async () => {
    montar();
    const campo = await screen.findByLabelText("legenda");
    fireEvent.change(campo, { target: { value: "Promoção de sexta, texto pela metade" } });

    await act(async () => { sb.sessao = null; sb.ouvinte?.("SIGNED_OUT", null); });
    expect(await screen.findByRole("dialog")).toHaveTextContent(/Sua sessão expirou/);
    expect(screen.getByLabelText("legenda")).toHaveValue("Promoção de sexta, texto pela metade");

    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "errada" } });
    fireEvent.click(screen.getByRole("button", { name: /continuar/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Senha incorreta/);

    servidor.tokensValidos.add("token-novo");
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "certa" } });
    fireEvent.click(screen.getByRole("button", { name: /continuar/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByLabelText("legenda")).toHaveValue("Promoção de sexta, texto pela metade");
  });

  it("'Sair' de propósito: signOut LOCAL (não derruba celular e outros computadores) e volta à tela de login", async () => {
    montar();
    await screen.findByLabelText("legenda");
    fireEvent.click(screen.getByRole("button", { name: "Sair" }));
    expect(await screen.findByText(/Bem-vindo de volta/)).toBeInTheDocument();
    expect(sb.signOuts).toEqual([{ scope: "local" }]);
    expect(screen.queryByLabelText("legenda")).not.toBeInTheDocument();
  });
});

describe("8.4: o pedido que voltou 401 é repetido depois de entrar de novo", () => {
  it("o 'Salvando…' termina sozinho com o token novo, sem recarregar a página", async () => {
    montar();
    await screen.findByLabelText("legenda");
    servidor.tokensValidos.delete("token-1"); // o servidor passou a recusar a sessão

    let resposta: Response | null = null;
    const pedido = authedFetch("/api/salvar", { method: "POST", body: "{\"legenda\":\"x\"}" }).then((r) => { resposta = r; });
    expect(await screen.findByRole("dialog")).toHaveTextContent(/Sua sessão expirou/);
    expect(resposta).toBeNull(); // ainda esperando, em vez de devolver o erro

    servidor.tokensValidos.add("token-novo");
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "certa" } });
    fireEvent.click(screen.getByRole("button", { name: /continuar/i }));
    await pedido;
    expect(resposta!.status).toBe(200);
    expect(servidor.chamadasSalvar.at(-1)).toBe("token-novo");
  });

  it("401 que é falta de permissão (sessão boa) não cobre a página", async () => {
    montar();
    await screen.findByLabelText("legenda");
    // /api/salvar recusa o token-1, mas /api/auth/team-member aceita: é permissão, não sessão.
    const original = servidor.tokensValidos;
    servidor.tokensValidos = new Set(["token-1"]);
    const naoSalva = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => (url === "/api/salvar" ? new Response("{}", { status: 401 }) : naoSalva(url as string, init)));
    const r = await authedFetch("/api/salvar", { method: "POST" });
    expect(r.status).toBe(401);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    vi.mocked(fetch).mockImplementation(naoSalva);
    servidor.tokensValidos = original;
  });
});

describe("8.5: login diz o motivo", () => {
  it("rede caída não diz 'senha incorreta' nem apaga a senha", async () => {
    sb.sessao = null;
    montar();
    fireEvent.click(await screen.findByText(/Selecione um usuário/));
    fireEvent.click(await screen.findByRole("button", { name: /Thiago/ }));
    fireEvent.change(screen.getByLabelText("Seu e-mail"), { target: { value: "thiago@lonemidia.com" } });
    const senha = screen.getByPlaceholderText("Sua senha");
    fireEvent.change(senha, { target: { value: "minha-senha" } });
    sb.falhaDeRede = true;
    fireEvent.click(screen.getByRole("button", { name: /entrar/i }));
    expect(await screen.findByText(/Sem conexão com o servidor/)).toBeInTheDocument();
    expect(screen.queryByText(/Senha incorreta/)).not.toBeInTheDocument();
    expect(screen.queryByText(/modo local/i)).not.toBeInTheDocument();
    expect(senha).toHaveValue("minha-senha");
  });
});

describe("0B: e-mail uma vez por aparelho", () => {
  const CHAVE = "lone-os:email-login:tm-thiago";
  const escolherThiago = async () => {
    fireEvent.click(await screen.findByText(/Selecione um usuário/));
    fireEvent.click(await screen.findByRole("button", { name: /Thiago/ }));
  };

  it("1ª vez pede o e-mail; entrou, o aparelho lembra; depois de sair, é só a senha", async () => {
    sb.sessao = null;
    servidor.tokensValidos.add("token-novo");
    montar();
    await escolherThiago();
    fireEvent.change(screen.getByPlaceholderText("Sua senha"), { target: { value: "certa" } });
    expect(screen.getByRole("button", { name: /entrar/i })).toBeDisabled(); // falta o e-mail
    fireEvent.change(screen.getByLabelText("Seu e-mail"), { target: { value: "  Thiago@LoneMidia.com " } });
    fireEvent.click(screen.getByRole("button", { name: /entrar/i }));
    expect(await screen.findByLabelText("legenda")).toBeInTheDocument();
    expect(localStorage.getItem(CHAVE)).toBe("thiago@lonemidia.com");

    fireEvent.click(screen.getByRole("button", { name: "Sair" }));
    await screen.findByText(/Bem-vindo de volta/);
    await escolherThiago();
    expect(screen.queryByLabelText("Seu e-mail")).not.toBeInTheDocument();
    expect(screen.getByText(/Entrando como/)).toHaveTextContent("thiago@lonemidia.com");
    fireEvent.change(screen.getByPlaceholderText("Sua senha"), { target: { value: "certa" } });
    fireEvent.click(screen.getByRole("button", { name: /entrar/i }));
    expect(await screen.findByLabelText("legenda")).toBeInTheDocument();
  });

  it("quem já estava logado (sessão restaurada) não precisa digitar: o aparelho aprende sozinho", async () => {
    montar();
    await screen.findByLabelText("legenda");
    expect(localStorage.getItem(CHAVE)).toBe("thiago@lonemidia.com");
  });

  it("e-mail errado diz 'E-mail ou senha incorretos' e o campo do e-mail continua lá", async () => {
    sb.sessao = null;
    montar();
    await escolherThiago();
    fireEvent.change(screen.getByLabelText("Seu e-mail"), { target: { value: "outro@exemplo.test" } });
    fireEvent.change(screen.getByPlaceholderText("Sua senha"), { target: { value: "certa" } });
    fireEvent.click(screen.getByRole("button", { name: /entrar/i }));
    expect(await screen.findByText(/E-mail ou senha incorretos/)).toBeInTheDocument();
    expect(screen.getByLabelText("Seu e-mail")).toHaveValue("outro@exemplo.test");
    expect(localStorage.getItem(CHAVE)).toBeNull(); // só lembra depois de entrar
  });

  it("'Trocar' volta a pedir o e-mail", async () => {
    sb.sessao = null;
    localStorage.setItem(CHAVE, "thiago@lonemidia.com");
    montar();
    await escolherThiago();
    fireEvent.click(screen.getByRole("button", { name: "Trocar" }));
    expect(screen.getByLabelText("Seu e-mail")).toHaveValue("");
  });
});

// Integração de 30/11/2026: a Onda 1 confere o nome ao voltar para a aba (renomearam a pessoa com a página aberta).
// Ela buscava a lista SEM token — depois da leva 0B essa é a pública, sem e-mail, e trocava a completa por ela.
describe("nome novo com a página aberta", () => {
  function QuemSou() {
    const { currentUser, profiles } = useRole();
    return <p>{currentUser} · {profiles.length && profiles.every((p) => !!p.email) ? "com e-mail" : "sem e-mail"}</p>;
  }

  it("ao voltar para a aba, o nome novo chega e a lista continua a completa (com e-mail)", async () => {
    render(<RoleProvider><AuthGate><QuemSou /></AuthGate></RoleProvider>);
    expect(await screen.findByText("Thiago · com e-mail")).toBeInTheDocument();
    servidor.nome = "Thiago Renomeado";
    const daqui = Date.now() + 61_000;
    const relogio = vi.spyOn(Date, "now").mockReturnValue(daqui);
    try {
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(await screen.findByText("Thiago Renomeado · com e-mail")).toBeInTheDocument();
    } finally { relogio.mockRestore(); }
  });
});

// Revisão da integração: a conferência estava em voo quando a pessoa clicou em Sair. A resposta chegava depois e punha a
// lista completa (com e-mails) de volta na tela de login, desfazendo a limpeza do logout (Fase 0).
describe("Sair durante a conferência de nome", () => {
  function Sonda() {
    const { profiles, isAuthenticated } = useRole();
    return <p data-testid="sonda">{isAuthenticated ? "dentro" : "fora"} · {profiles.some((p) => !!p.email) ? "com e-mail" : "sem e-mail"}</p>;
  }
  function Sair() { const { logout } = useRole(); return <button onClick={() => void logout()}>Sair</button>; }

  it("a lista completa que chega depois do Sair não volta para a tela de login", async () => {
    render(<RoleProvider><Sonda /><AuthGate><Sair /></AuthGate></RoleProvider>);
    await waitFor(() => expect(screen.getByTestId("sonda")).toHaveTextContent("dentro · com e-mail"));
    let soltar!: () => void;
    servidor.segurar = new Promise<void>((r) => { soltar = r; });
    const relogio = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
    try {
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await new Promise((r) => setTimeout(r, 20)); });
      fireEvent.click(screen.getByText("Sair"));
      await waitFor(() => expect(screen.getByTestId("sonda")).toHaveTextContent("fora · sem e-mail"));
      await act(async () => { soltar(); await new Promise((r) => setTimeout(r, 50)); });
      expect(screen.getByTestId("sonda")).toHaveTextContent("fora · sem e-mail");
    } finally { relogio.mockRestore(); }
  });
});
