// @vitest-environment node
// Excluir tarefa: só quem pode, e para a lixeira (01/12/2026, auditoria B17). Dados INVENTADOS.
//
// O QUE ACONTECIA: /api/tasks/delete só conferia a sessão e apagava a linha de vez — qualquer pessoa logada excluía
// qualquer tarefa, sem volta.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

type Linha = Record<string, unknown>;
const banco = vi.hoisted(() => ({
  tasks: [] as Record<string, unknown>[],
  lixeira: [] as Record<string, unknown>[],
  clients: [] as Record<string, unknown>[],
  /** "ausente" = migration não aplicada; "falha" = outro erro qualquer. */
  lixeiraEstado: "ok" as "ok" | "ausente" | "falha",
  usuario: { email: "alguem@exemplo.com", isAdmin: false, papel: "social" as string | null },
  nomes: {} as Record<string, string>,
}));

vi.mock("@/lib/supabase/auth-server", () => ({
  getServerUser: async () => ({ id: "u1", aal: "aal1", duasEtapas: false, ...banco.usuario }),
}));
vi.mock("@/lib/equipe/membro-server", () => ({
  buscarMembroPorEmail: async (email: string) => ({ membro: banco.nomes[email] ? { name: banco.nomes[email], email } : null, erro: null }),
}));
vi.mock("@/lib/supabase/server", () => ({
  supabaseAdmin: {
    from: (tabela: string) => {
      let acao: "select" | "delete" | "upsert" = "select";
      let valores: Linha = {};
      const filtros: ((l: Linha) => boolean)[] = [];
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (c: string, v: unknown) => { filtros.push((l) => l[c] === v); return q; };
      q.in = (c: string, v: unknown[]) => { filtros.push((l) => v.includes(l[c])); return q; };
      q.delete = () => { acao = "delete"; return q; };
      q.upsert = (v: Linha) => { acao = "upsert"; valores = v; return q; };
      const exec = () => {
        if (tabela === "tarefas_lixeira") {
          if (banco.lixeiraEstado === "ausente") return { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.tarefas_lixeira' in the schema cache" } };
          if (banco.lixeiraEstado === "falha") return { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } };
          if (acao === "upsert") { banco.lixeira = banco.lixeira.filter((l) => l.id !== valores.id); banco.lixeira.push(valores); }
          if (acao === "delete") banco.lixeira = banco.lixeira.filter((l) => !filtros.every((f) => f(l)));
          return { data: null, error: null };
        }
        const tab = tabela === "tasks" ? banco.tasks : tabela === "clients" ? banco.clients : [];
        if (acao === "delete") { banco.tasks = banco.tasks.filter((l) => !filtros.every((f) => f(l))); return { data: null, error: null }; }
        return { data: tab.filter((l) => filtros.every((f) => f(l))), error: null };
      };
      q.maybeSingle = () => Promise.resolve(exec()).then((r) => ({ ...r, data: Array.isArray(r.data) ? r.data[0] ?? null : r.data }));
      q.then = (ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) => Promise.resolve(exec()).then(ok, falha);
      return q;
    },
  },
}));

const rota = await import("@/app/api/tasks/delete/route");
const excluir = async (id = "t1") => {
  const r = await rota.POST(new NextRequest("http://x/api/tasks/delete", { method: "POST", body: JSON.stringify({ id }) }));
  return { status: r.status, corpo: await r.json() };
};
const quem = (email: string, nome: string, papel: string | null, isAdmin = false) => {
  banco.usuario = { email, isAdmin, papel };
  banco.nomes[email] = nome;
};

beforeEach(() => {
  banco.lixeiraEstado = "ok";
  banco.lixeira = [];
  banco.nomes = {};
  banco.clients = [{ id: "k1", assigned_social: "Ana Exemplo", assigned_designer: "Bruna Exemplo", assigned_traffic: null }];
  banco.tasks = [
    { id: "t1", title: "Capa do destaque", assigned_to: "designer", client_id: "k1", created_by: "Carla Exemplo", status: "pending" },
    { id: "t2", title: "Relatório do mês", assigned_to: "Davi Exemplo", client_id: null, created_by: "Carla Exemplo", status: "pending" },
  ];
});

describe("POST /api/tasks/delete (B17)", () => {
  it("o erro original: quem não criou nem é responsável excluía. Agora 403 e a tarefa fica", async () => {
    quem("ana@exemplo.com", "Ana Exemplo", "social");
    const r = await excluir("t1");
    expect(r.status).toBe(403);
    expect(banco.tasks.map((t) => t.id)).toContain("t1");
    expect(banco.lixeira).toEqual([]);
  });

  it("quem criou exclui: a linha sai de tasks e vai inteira para a lixeira", async () => {
    quem("carla@exemplo.com", "Carla Exemplo", "social");
    const r = await excluir("t2");
    expect(r).toMatchObject({ status: 200, corpo: { success: true, lixeira: true } });
    expect(banco.tasks.map((t) => t.id)).toEqual(["t1"]);
    expect(banco.lixeira[0]).toMatchObject({ id: "t2", excluida_por: "Carla Exemplo", tarefa: { title: "Relatório do mês" } });
  });

  it("o responsável pela tarefa exclui — inclusive no papel (designer do cliente)", async () => {
    quem("bruna@exemplo.com", "Bruna Exemplo", "designer");
    expect((await excluir("t1")).status).toBe(200);
    quem("davi@exemplo.com", "Davi Exemplo", "traffic");
    expect((await excluir("t2")).status).toBe(200);
  });

  it("a gestão (manager ou admin) exclui qualquer tarefa", async () => {
    quem("gestora@exemplo.com", "Elisa Exemplo", "manager");
    expect((await excluir("t1")).status).toBe(200);
    quem("dono@exemplo.com", "Fabio Exemplo", null, true);
    expect((await excluir("t2")).status).toBe(200);
  });

  it("antes da migration (sem a tabela da lixeira): exclui como antes e avisa lixeira:false", async () => {
    banco.lixeiraEstado = "ausente";
    quem("carla@exemplo.com", "Carla Exemplo", "social");
    const r = await excluir("t2");
    expect(r).toMatchObject({ status: 200, corpo: { success: true, lixeira: false } });
    expect(banco.tasks.map((t) => t.id)).toEqual(["t1"]);
  });

  it("outro erro da lixeira: não exclui nada", async () => {
    banco.lixeiraEstado = "falha";
    quem("carla@exemplo.com", "Carla Exemplo", "social");
    const r = await excluir("t2");
    expect(r.status).toBe(500);
    expect(banco.tasks.map((t) => t.id)).toEqual(["t1", "t2"]);
  });

  it("tarefa que não existe: 404", async () => {
    quem("gestora@exemplo.com", "Elisa Exemplo", "manager");
    expect((await excluir("nao-existe")).status).toBe(404);
  });
});
