// O PDF do processo montado a partir de um processo INVENTADO (tests/fixtures/processo-inventado.ts).
// Sem banco e sem Chromium: testa a montagem (lib/processos/documento.ts) e o HTML (lib/processos/pdf-html.ts),
// que é tudo o que o renderizador recebe.
import { describe, it, expect } from "vitest";
import { montarDocumento, documentoEmTexto } from "@/lib/processos/documento";
import { htmlDoProcesso, htmlDaGaveta, rodapeProcesso, esc, nomeDeArquivo } from "@/lib/processos/pdf-html";
import { PROCESSO, VERSAO, PASSOS } from "./fixtures/processo-inventado";

describe("montarDocumento — o processo publicado vira documento", () => {
  const d = montarDocumento(PROCESSO, VERSAO, PASSOS);

  it("capa: setor, título, código, versão e data da publicação (fuso de São Paulo)", () => {
    expect(d.setor).toBe("Design");
    expect(d.titulo).toBe("Entregar a arte para aprovação do cliente");
    expect(d.codigo).toBe("DES-01");
    expect(d.versao).toBe("1.2");
    expect(d.data).toBe("10/12/2026");
    expect(d.tipo).toBe("Passo a passo");
  });

  it("passos em ordem e numerados de 1 a N, mesmo vindo embaralhados do banco", () => {
    expect(d.passos.map((s) => s.n)).toEqual([1, 2, 3, 4]);
    expect(d.passos.map((s) => s.titulo)).toEqual([
      "Conferir a arte contra o briefing", "Aprovar internamente", "Enviar ao grupo do cliente", "Mover o card para Aprovação",
    ]);
  });

  it("cada passo tem checklist; a prova entra quando existe", () => {
    expect(d.passos[0].checklist).toEqual(["Passo concluído", "Prova registrada: card marcado como conferido"]);
    expect(d.passos[1].checklist).toEqual(["Passo concluído"]);
    expect(d.passos[3].opcional).toBe(true);
  });

  it("quem faz: os papéis dos passos, sem repetir, com rótulo de gente", () => {
    expect(d.quemFaz).toEqual(["Designer", "Social media"]);
    expect(d.passos[0].quem).toBe("Designer");
  });

  it("prazo do processo e do passo", () => {
    expect(d.prazo).toMatch(/15h/);
    expect(d.passos[0].prazo).toBe("20 min");
    expect(d.passos[1].prazo).toBe("2 h");
    expect(d.passos[3].prazo).toBeNull();
  });

  it("'como saber que ficou pronto' e erros comuns (riscos + exceções)", () => {
    expect(d.pronto).toMatch(/card está em "Aprovação"/);
    expect(d.errosComuns).toHaveLength(2);
    expect(d.errosComuns[0]).toEqual({ erro: "Mandar a arte com o contato antigo do cliente", comoEvitar: "Conferir o contato na ficha antes de exportar." });
    expect(d.errosComuns[1].comoEvitar).toMatch(/Escalar para: gestão/);
  });

  it("campo vazio some (nada de 'a definir'); jsonb nulo não quebra", () => {
    const vazio = montarDocumento(PROCESSO, { version: "1.0", objective: "  ", risks: null, exceptions: "lixo" }, []);
    expect(vazio.objetivo).toBeNull();
    expect(vazio.errosComuns).toEqual([]);
    expect(vazio.passos).toEqual([]);
    expect(vazio.data).toBeNull();
  });
});

describe("htmlDoProcesso — o que vai para o renderizador", () => {
  const d = montarDocumento(PROCESSO, VERSAO, PASSOS);
  const html = htmlDoProcesso(d);

  it("tem capa com logo da Lone em #0d4af5, setor, título, versão e data", () => {
    expect(html).toContain('class="capa"');
    expect(html).toMatch(/<svg[^>]+aria-label="Lone Mídia"/);
    expect(html).toContain("#0d4af5");
    expect(html).toContain("Entregar a arte para aprovação do cliente");
    expect(html).toContain("<dd>1.2</dd>");
    expect(html).toContain("<dd>10/12/2026</dd>");
    expect(html).toContain("<dd>Design</dd>");
  });

  it("tem as seções na ordem: resumo (objetivo, quem faz, prazo) → passos → pronto → erros → checklist rápido", () => {
    const ordem = ["Em resumo", "Objetivo", "Quem faz", "Prazo", "Passo a passo", "Como saber que ficou pronto", "Erros comuns", "Checklist rápido"];
    // Depois da capa (a capa já diz "Passo a passo" como tipo do documento).
    const corpo = html.slice(html.indexOf('class="cab"'));
    const posicoes = ordem.map((t) => corpo.indexOf(t));
    for (const [i, p] of posicoes.entries()) expect(p, ordem[i]).toBeGreaterThan(-1);
    expect([...posicoes].sort((a, b) => a - b)).toEqual(posicoes);
  });

  it("passos numerados, com quadrado de checklist", () => {
    expect(html).toContain('<div class="num">1</div>');
    expect(html).toContain('<div class="num">4</div>');
    expect((html.match(/class="box"/g) ?? []).length).toBeGreaterThanOrEqual(PASSOS.length);
  });

  it("escapa HTML vindo do banco (título com < não vira tag)", () => {
    const h = htmlDoProcesso(montarDocumento({ ...PROCESSO, title: "Teste <script>alert(1)</script>" }, VERSAO, PASSOS));
    expect(h).not.toContain("<script>");
    expect(esc(`a&"<'`)).toBe("a&amp;&quot;&lt;&#39;");
  });

  it("rodapé com versão e 'Página X de Y' do Chromium", () => {
    const r = rodapeProcesso(d);
    expect(r).toContain("DES-01");
    expect(r).toContain("versão 1.2");
    expect(r).toContain('class="pageNumber"');
    expect(r).toContain('class="totalPages"');
  });

  it("o mesmo documento em texto (agentes) traz código, passos e 'pronto quando'", () => {
    const t = documentoEmTexto(d);
    expect(t).toMatch(/^## DES-01 — Entregar a arte/);
    expect(t).toContain("1. Conferir a arte contra o briefing [Designer, 20 min]");
    expect(t).toContain("Pronto quando:");
  });
});

describe("htmlDaGaveta — PDF único com índice", () => {
  const d1 = montarDocumento(PROCESSO, VERSAO, PASSOS);
  const d2 = { ...d1, codigo: "DES-02", titulo: "Organizar o kit da marca" };
  const html = htmlDaGaveta("Design", [d1, d2], "18/12/2026", [{ titulo: "Apostila de tipografia", arquivo: "apostila.pdf" }]);

  it("índice com link para cada processo, e cada processo começa em página nova", () => {
    expect(html).toContain("Índice");
    expect(html).toContain('href="#p-1"');
    expect(html).toContain('href="#p-2"');
    expect(html).toContain('id="p-2"');
    expect((html.match(/class="processo-gaveta"/g) ?? []).length).toBe(2);
  });

  it("lista os PDFs anexados no índice", () => {
    expect(html).toContain("Apostila de tipografia");
  });

  it("nome de arquivo sem acento nem espaço", () => {
    expect(nomeDeArquivo("DES-01 Organização & Ação")).toBe("des-01-organizacao-acao");
  });
});
