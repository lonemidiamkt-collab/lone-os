// tests/cerebro-ficha.test.ts — Cérebro do cliente (13/12/2026): a ficha única que todo agente lê.
//
// Por que estes casos: no mapa de 13/12 o classificador, a resposta sugerida e o redator de pedido não sabiam
// o contrato (podiam falar de anúncio com cliente só de social), e o corte do fim do contexto derrubava as
// regras aprendidas. A ficha tem de garantir contrato e proibições sempre no prompt, regra vencida fora,
// nada financeiro, e avisar quando ninguém revisa a ficha há mais de 60 dias.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fichaParaPrompt, hashDaFicha, montarFicha, type DadosDoCliente } from "@/lib/cerebro/ficha";

const AGORA = new Date("2026-12-13T12:00:00Z");

function dados(extra: Partial<DadosDoCliente> = {}): DadosDoCliente {
  return {
    cliente: { id: "c1", name: "Bruno Tintas", service_type: "assessoria_social", nicho: "Loja de tintas", endereco_cidade: "Araruama", endereco: "RJ-106, 899", phone: "(22) 99822-4630" },
    briefing: {
      version: 3, created_at: "2026-11-20T10:00:00Z",
      resumo_estrategico: "Loja de tintas de bairro, atendimento próximo.",
      tom_voz: "proximo", usa_emoji: true, palavras_proibidas: ["barato"], concorrentes_evitar_mencionar: ["Casa do Pintor"],
      elementos_evitar: ["fundo preto"], produtos_destaque_atual: ["Suvinil 18L"], paleta_cores: ["#0d4af5", "#ffffff"], tipografia: "Montserrat",
      publico_alvo: ["pintores", "donas de casa"], ganchos: ["Pinte o fim de ano"],
    },
    regras: [
      { texto: "Sempre colocar o endereço da loja", escopo: "sempre", origem: "manual", created_at: "2026-10-01T00:00:00Z" },
      { texto: "sempre colocar o endereço da loja!", escopo: "sempre", origem: "aprendido", confirmada_em: "2026-12-01T00:00:00Z" },
      { texto: "Promo de Natal até dia 10", escopo: "promocao", expires_at: "2026-12-10T00:00:00Z" },
      { texto: "Logo sempre no canto inferior", escopo: "arte", origem: "aprendido", confirmada_em: "2026-11-02T00:00:00Z" },
    ],
    produtos: [{ nome: "Suvinil Fosco 18L", marca: "Suvinil", preco: 389.9 }],
    eventos: [{ titulo: "Aniversário da loja", event_date: "2026-12-20" }, { titulo: "Passado", event_date: "2026-12-01" }],
    estiloVisual: { resumo: "Fotos de produto com fundo claro e faixa azul.", created_at: "2026-11-15T00:00:00Z" },
    reunioes: [{ quando: "2026-12-05T15:00:00Z", decisoes: "Focar em tinta para fachada em dezembro" }],
    ...extra,
  };
}

describe("montarFicha", () => {
  it("lê o contrato pelo service_type: só social não pode falar de anúncio", () => {
    const f = montarFicha(dados(), AGORA);
    expect(f.servicos).toEqual({ rotulo: "só social", trafego: false, social: true, podeFalarDeAnuncio: false });
  });

  it("tira regra vencida e regra repetida (a mesma regra aprendida duas vezes vira uma)", () => {
    const f = montarFicha(dados(), AGORA);
    expect(f.regras.map((r) => r.texto)).toEqual(["Sempre colocar o endereço da loja", "Logo sempre no canto inferior"]);
  });

  it("junta proibições do briefing, só datas futuras e nicho normalizado", () => {
    const f = montarFicha(dados(), AGORA);
    expect(f.proibicoes).toEqual(['não usar "barato"', "não citar Casa do Pintor", "evitar fundo preto"]);
    expect(f.ofertas.eventos.map((e) => e.titulo)).toEqual(["Aniversário da loja"]);
    expect(f.nicho).toBe("Construção e materiais");
    expect(f.ofertas.produtos[0]).toBe("Suvinil Fosco 18L · Suvinil · R$ 389,90");
  });

  it("contato cai para o cadastro quando o briefing não tem, ou tem só texto de preenchimento", () => {
    expect(montarFicha(dados(), AGORA).contato).toBe("RJ-106, 899 · Tel: (22) 99822-4630");
    const vazio = dados({ briefing: { ...dados().briefing, contato: "Contato: (informações de contato não fornecidas)" } });
    expect(montarFicha(vazio, AGORA).contato).toBe("RJ-106, 899 · Tel: (22) 99822-4630");
    const bom = dados({ briefing: { ...dados().briefing, contato: "Contato: Av. Brasil, 100 · (22) 2621-0000" } });
    expect(montarFicha(bom, AGORA).contato).toBe("Av. Brasil, 100 · (22) 2621-0000");
  });

  it("revisada pela fonte de pessoa mais recente; desatualizada depois de 60 dias", () => {
    expect(montarFicha(dados(), AGORA).revisadaEm).toBe("2026-12-05T15:00:00Z");
    expect(montarFicha(dados(), AGORA).desatualizada).toBe(false);
    const velha = montarFicha(dados({ reunioes: [], regras: [], briefing: { ...dados().briefing, created_at: "2026-08-01T00:00:00Z" } }), AGORA);
    expect(velha.desatualizada).toBe(true);
    expect(velha.avisos.join(" ")).toContain("desde 01/08/2026");
  });

  it("sem briefing e sem contrato reconhecido: avisa, não inventa", () => {
    const f = montarFicha(dados({ briefing: null, cliente: { id: "c2", name: "X", service_type: null } }), AGORA);
    expect(f.avisos).toEqual(expect.arrayContaining(["sem briefing", "contrato sem tipo de serviço reconhecido"]));
    expect(f.servicos.podeFalarDeAnuncio).toBe(false);
  });

  it("o hash não muda só porque o relógio andou (nem quando a ficha passa a desatualizada)", () => {
    const d = dados();
    expect(hashDaFicha(montarFicha(d, AGORA))).toBe(hashDaFicha(montarFicha(d, new Date("2026-12-14T12:00:00Z"))));
    const velho = dados({ eventos: [], reunioes: [], regras: [] });
    const antes = montarFicha(velho, AGORA), depois = montarFicha(velho, new Date("2027-02-25T00:00:00Z"));
    expect([antes.desatualizada, depois.desatualizada]).toEqual([false, true]);
    expect(hashDaFicha(antes)).toBe(hashDaFicha(depois));
  });
});

describe("fichaParaPrompt", () => {
  it("cliente só de social: o prompt proíbe falar de anúncio", () => {
    const t = fichaParaPrompt(montarFicha(dados(), AGORA), "cliente");
    expect(t).toContain("Contrato: só social. NÃO fale de anúncio");
  });

  it("cada perfil lê as suas seções e os seus escopos de regra", () => {
    const f = montarFicha(dados(), AGORA);
    const arte = fichaParaPrompt(f, "arte");
    expect(arte).toContain("Paleta: #0d4af5, #ffffff");
    expect(arte).toContain("Estilo visual aprendido");
    expect(arte).toContain("Logo sempre no canto inferior");
    const cliente = fichaParaPrompt(f, "cliente");
    expect(cliente).not.toContain("Paleta");
    expect(cliente).not.toContain("Logo sempre no canto inferior");
    expect(fichaParaPrompt(f, "conteudo")).toContain("Focar em tinta para fachada");
  });

  it("no limite apertado corta de baixo para cima, mas contrato e proibições ficam e o corte é dito", () => {
    const t = fichaParaPrompt(montarFicha(dados(), AGORA), "conteudo", 250);
    expect(t).toContain("Contrato: só social");
    expect(t).toContain('não usar "barato"');
    expect(t).not.toContain("Focar em tinta para fachada");
    expect(t).toMatch(/ficha cortada para caber: .*reunioes/);
  });

  it("a data da última revisão entra como informação, sem mandar o agente perguntar", () => {
    const velha = montarFicha(dados({ reunioes: [], regras: [], briefing: { ...dados().briefing, created_at: "2026-08-01T00:00:00Z" } }), AGORA);
    const t = fichaParaPrompt(velha, "pedido");
    expect(t).toContain("revisada por pessoa pela última vez em 01/08/2026");
    expect(t).not.toContain("pergunte");
  });

  it("produtos não aparecem duas vezes (cadastro e briefing)", () => {
    const f = montarFicha(dados({ briefing: { ...dados().briefing, produtos: ["Suvinil Fosco 18L"] } }), AGORA);
    const t = fichaParaPrompt(f, "conteudo");
    expect(t).toContain("Produtos cadastrados");
    expect(t).not.toMatch(/^Produtos: /m);
  });
});

describe("nada financeiro na ficha", () => {
  it("o carregador não lê coluna de verba, pagamento, Pix ou senha", () => {
    const fonte = readFileSync(path.join(__dirname, "../lib/cerebro/carregar.ts"), "utf8");
    for (const c of ["monthly_budget", "daily_budget", "payment_method", "client_pix_key", "password", "next_payment_date", "faturamento_faixa", "capital_social", "google_ads_verba_mensal"]) {
      expect(fonte).not.toContain(c);
    }
    expect(fonte).not.toMatch(/\b(verba|pix|pagamento)\b/i);
  });
});
