// lib/cerebro/ficha.ts — o CÉREBRO DO CLIENTE: uma ficha única por cliente, que todo agente lê do mesmo jeito.
//
// POR QUE (modelo nº 1 do plano "Lone OS + IA", 13/12/2026). Cada agente montava o contexto do cliente por
// conta própria, e cada um esquecia uma coisa diferente (mapa de 13/12):
//   - o classificador, a resposta sugerida e o redator de pedido não sabiam o CONTRATO (service_type):
//     podiam falar de anúncio com cliente que só tem social;
//   - o briefing de arte não lia a paleta, a tipografia nem o estilo visual aprendido;
//   - a mensagem de sexta não sabia nem o nicho nem as proibições;
//   - o loadBriefingCombinado punha o texto livre primeiro e cada agente cortava o fim — a regra aprendida
//     e a reunião eram o que caía.
// Aqui o CÓDIGO junta tudo (nada de IA) e o texto para o prompt sai com prioridade fixa: contrato e
// proibições nunca são cortados para caber estratégia.
//
// FORA DA FICHA, DE PROPÓSITO: verba, valores do contrato, Pix, senhas e qualquer número financeiro (regra
// do Roberto: nada financeiro em tela, agente ou grupo). O tipo FichaCliente não tem campo para isso.
//
// Este arquivo é puro (sem banco): lib/cerebro/carregar.ts busca os dados e chama montarFicha.

import { createHash } from "node:crypto";
import { podeFalarDeAnuncio, rotuloServico, temSocial, temTrafego } from "@/lib/clients/servico";
import { normalizarNicho, ROTULO_NICHO } from "@/lib/cs/nicho";

export const FORMATO_FICHA = 1;
/** Sem nenhuma fonte revisada por pessoa (briefing, regra confirmada, reunião) há mais que isto = desatualizada. */
export const DIAS_PARA_DESATUALIZAR = 60;
const DIA = 86_400_000;
/** Texto de formulário que não é dado ("não informado", "a definir", "(sem contato)"). */
const PREENCHIMENTO = /n[aã]o (fornecid|informad|tem|possui)|a definir|sem (contato|endere)|^\(?\s*-?\s*\)?$/i;

// ---------------------------------------------------------------- entrada (o que carregar.ts lê do banco)

export interface DadosDoCliente {
  cliente: {
    id: string; name: string; service_type?: string | null; nicho?: string | null; industry?: string | null;
    endereco_cidade?: string | null; endereco?: string | null; phone?: string | null; company_phone?: string | null;
    instagram_user?: string | null; perfil_conteudo?: string | null;
  };
  briefing?: {
    version?: number | null; created_at?: string | null;
    resumo_estrategico?: string | null; posicionamento?: string | null; contato?: string | null;
    produtos?: string[] | null; publico_alvo?: string[] | null; dores?: string[] | null; desejos?: string[] | null;
    objecoes?: string[] | null; diferenciais?: string[] | null; ganchos?: string[] | null; ctas?: string[] | null;
    tom_voz?: string | null; pessoa_verbal?: string | null; usa_emoji?: boolean | null; usa_giria?: boolean | null;
    palavras_proibidas?: string[] | null; elementos_evitar?: string[] | null; concorrentes_evitar_mencionar?: string[] | null;
    produtos_destaque_atual?: string[] | null; hashtags_padrao?: string[] | null;
    paleta_cores?: unknown; tipografia?: string | null;
  } | null;
  regras?: { texto: string; escopo?: string | null; origem?: string | null; expires_at?: string | null; created_at?: string | null; confirmada_em?: string | null }[];
  produtos?: { nome: string; marca?: string | null; preco?: number | string | null; updated_at?: string | null }[];
  eventos?: { titulo: string; descricao?: string | null; event_date: string }[];
  estiloVisual?: { resumo?: string | null; created_at?: string | null } | null;
  estiloEscrita?: string | null;
  fichaFixa?: string | null;
  reunioes?: { quando: string; decisoes?: string | null; proximos_passos?: string | null; briefing?: string | null; resumo?: string | null }[];
  aprendizados?: { variavel?: string | null; hipotese?: string | null; veredito?: string | null; created_at?: string | null }[];
}

// ---------------------------------------------------------------- a ficha

export interface RegraDaFicha { texto: string; escopo: string; temporaria: boolean }

export interface FichaCliente {
  formato: typeof FORMATO_FICHA;
  clienteId: string;
  nome: string;
  nicho: string | null;
  cidade: string | null;
  instagram: string | null;
  servicos: { rotulo: string; trafego: boolean; social: boolean; podeFalarDeAnuncio: boolean };
  contato: string | null;
  voz: { tom: string | null; pessoa: string | null; emoji: boolean | null; giria: boolean | null; estiloObservado: string | null; observacoes: string | null; hashtags: string[] };
  proibicoes: string[];
  regras: RegraDaFicha[];
  ofertas: { destaque: string[]; produtos: string[]; eventos: { titulo: string; data: string; descricao: string | null }[] };
  estrategia: { resumo: string | null; posicionamento: string | null; produtos: string[]; publico: string[]; dores: string[]; desejos: string[]; objecoes: string[]; diferenciais: string[]; ganchos: string[]; ctas: string[] };
  visual: { paleta: string | null; tipografia: string | null; estilo: string | null };
  reunioes: string[];
  aprendizados: string[];
  fontes: { briefingVersao: number | null; briefingEm: string | null; regrasEm: string | null; reuniaoEm: string | null; estiloVisualEm: string | null };
  /** Data da fonte revisada por pessoa mais recente (briefing, regra confirmada, reunião). */
  revisadaEm: string | null;
  desatualizada: boolean;
  avisos: string[];
}

const limpo = (s: unknown): string | null => {
  if (typeof s !== "string") return null;
  const t = s.replace(/\s+/g, " ").trim();
  return t || null;
};
const lista = (a: unknown, max = 12): string[] =>
  Array.isArray(a) ? [...new Set(a.map(limpo).filter((x): x is string => !!x))].slice(0, max) : [];
const chave = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const maisRecente = (...ds: (string | null | undefined)[]): string | null =>
  ds.filter((d): d is string => !!d && !Number.isNaN(Date.parse(d))).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
const dataBR = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
};

function paletaEmTexto(p: unknown): string | null {
  if (!p) return null;
  if (typeof p === "string") return limpo(p);
  if (Array.isArray(p)) return lista(p.map((x) => (typeof x === "string" ? x : (x as { hex?: string; nome?: string })?.hex ?? (x as { nome?: string })?.nome)), 8).join(", ") || null;
  if (typeof p === "object") {
    const vs = Object.entries(p as Record<string, unknown>).filter(([, v]) => typeof v === "string" && v).map(([k, v]) => `${k} ${v}`);
    return vs.length ? vs.slice(0, 8).join(", ") : null;
  }
  return null;
}

function precoEmTexto(p: number | string | null | undefined): string | null {
  const n = typeof p === "string" ? Number(p.replace(",", ".")) : p;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? `R$ ${n.toFixed(2).replace(".", ",")}` : null;
}

/** Junta os dados do cliente na ficha. Puro: mesma entrada, mesma ficha (o hash depende disso). */
export function montarFicha(d: DadosDoCliente, agora: Date): FichaCliente {
  const c = d.cliente, b = d.briefing ?? null;
  const nichoNorm = normalizarNicho(c.nicho) ?? normalizarNicho(c.industry);
  const hoje = agora.toISOString().slice(0, 10);

  // Regras: só as que valem agora, sem repetição (a mesma regra aprendida duas vezes vira uma).
  const vistas = new Set<string>();
  const regras: RegraDaFicha[] = [];
  for (const r of d.regras ?? []) {
    const texto = limpo(r.texto);
    if (!texto) continue;
    if (r.expires_at && Date.parse(r.expires_at) <= agora.getTime()) continue;
    const k = chave(texto);
    if (vistas.has(k)) continue;
    vistas.add(k);
    regras.push({ texto, escopo: limpo(r.escopo) ?? "sempre", temporaria: !!r.expires_at });
  }

  const proibicoes = [
    ...lista(b?.palavras_proibidas).map((p) => `não usar "${p}"`),
    ...lista(b?.concorrentes_evitar_mencionar).map((p) => `não citar ${p}`),
    ...lista(b?.elementos_evitar).map((p) => `evitar ${p}`),
  ];

  // Briefing com "Contato: (informações de contato não fornecidas)" existe na base (13/12): texto de
  // preenchimento não é contato — cai para o cadastro.
  const contatoBriefing = limpo(b?.contato);
  const contatoValido = contatoBriefing && !PREENCHIMENTO.test(contatoBriefing) && /\d{4}|rua|av\.|avenida|rod\.|rodovia|estrada|km/i.test(contatoBriefing)
    ? contatoBriefing.replace(/^contato:\s*/i, "") : null;
  const contato = contatoValido
    ?? ([limpo(c.endereco), limpo(c.phone ?? c.company_phone) && `Tel: ${limpo(c.phone ?? c.company_phone)}`].filter(Boolean).join(" · ") || null);

  const eventos = (d.eventos ?? [])
    .filter((e) => limpo(e.titulo) && e.event_date && e.event_date.slice(0, 10) >= hoje)
    .sort((a, z) => a.event_date.localeCompare(z.event_date))
    .slice(0, 6)
    .map((e) => ({ titulo: limpo(e.titulo) as string, data: e.event_date.slice(0, 10), descricao: limpo(e.descricao) }));

  const produtos = (d.produtos ?? [])
    .filter((p) => limpo(p.nome))
    .slice(0, 15)
    .map((p) => [limpo(p.nome), limpo(p.marca), precoEmTexto(p.preco)].filter(Boolean).join(" · "));

  const reunioes = (d.reunioes ?? []).slice(0, 4).map((m) => {
    const partes = [
      limpo(m.decisoes) && `decidido: ${limpo(m.decisoes)}`,
      limpo(m.proximos_passos) && `ficou de: ${limpo(m.proximos_passos)}`,
      limpo(m.briefing) && `discutido: ${limpo(m.briefing)}`,
      !m.decisoes && !m.briefing && limpo(m.resumo) && `resumo: ${limpo(m.resumo)}`,
    ].filter(Boolean);
    return partes.length ? `[${dataBR(m.quando)}] ${partes.join(" | ")}` : null;
  }).filter((x): x is string => !!x);

  const aprendizados = (d.aprendizados ?? [])
    .filter((a) => a.veredito === "validada" && limpo(a.hipotese))
    .slice(0, 6)
    .map((a) => (limpo(a.variavel) ? `${limpo(a.variavel)}: ${limpo(a.hipotese)}` : (limpo(a.hipotese) as string)));

  const regrasEm = maisRecente(...(d.regras ?? []).map((r) => r.confirmada_em ?? (r.origem === "manual" ? r.created_at : null)));
  const reuniaoEm = maisRecente(...(d.reunioes ?? []).map((m) => m.quando));
  const briefingEm = b?.created_at ?? null;
  const revisadaEm = maisRecente(briefingEm, regrasEm, reuniaoEm);
  const desatualizada = !revisadaEm || agora.getTime() - Date.parse(revisadaEm) > DIAS_PARA_DESATUALIZAR * DIA;

  const servicos = { rotulo: rotuloServico(c), trafego: temTrafego(c), social: temSocial(c), podeFalarDeAnuncio: podeFalarDeAnuncio(c) };

  const avisos: string[] = [];
  if (!b) avisos.push("sem briefing");
  if (servicos.rotulo === "indefinido") avisos.push("contrato sem tipo de serviço reconhecido");
  if (!contato) avisos.push("sem endereço nem telefone");
  if (!nichoNorm) avisos.push("nicho não reconhecido");
  if (desatualizada) avisos.push(revisadaEm ? `nada revisado por pessoa desde ${dataBR(revisadaEm)}` : "nada revisado por pessoa");

  return {
    formato: FORMATO_FICHA,
    clienteId: c.id,
    nome: limpo(c.name) ?? "cliente",
    nicho: nichoNorm ? ROTULO_NICHO[nichoNorm] : null,
    cidade: limpo(c.endereco_cidade),
    instagram: limpo(c.instagram_user),
    servicos,
    contato,
    voz: {
      tom: limpo(b?.tom_voz), pessoa: limpo(b?.pessoa_verbal), emoji: b?.usa_emoji ?? null, giria: b?.usa_giria ?? null,
      estiloObservado: limpo(d.estiloEscrita), observacoes: limpo(d.fichaFixa), hashtags: lista(b?.hashtags_padrao, 10),
    },
    proibicoes,
    regras,
    ofertas: { destaque: lista(b?.produtos_destaque_atual, 8), produtos, eventos },
    estrategia: {
      resumo: limpo(b?.resumo_estrategico), posicionamento: limpo(b?.posicionamento),
      produtos: lista(b?.produtos), publico: lista(b?.publico_alvo), dores: lista(b?.dores), desejos: lista(b?.desejos),
      objecoes: lista(b?.objecoes), diferenciais: lista(b?.diferenciais), ganchos: lista(b?.ganchos), ctas: lista(b?.ctas),
    },
    visual: { paleta: paletaEmTexto(b?.paleta_cores), tipografia: limpo(b?.tipografia), estilo: limpo(d.estiloVisual?.resumo) },
    reunioes,
    aprendizados,
    fontes: { briefingVersao: b?.version ?? null, briefingEm, regrasEm, reuniaoEm, estiloVisualEm: d.estiloVisual?.created_at ?? null },
    revisadaEm,
    desatualizada,
    avisos,
  };
}

/** Impressão digital do conteúdo: muda só quando algo que o agente lê mudou (versão nova da ficha). */
export function hashDaFicha(f: FichaCliente): string {
  // `desatualizada` e os avisos dependem do relógio: fora do hash, senão toda ficha "mudaria" a cada dia.
  const { desatualizada: _d, avisos: _a, ...conteudo } = f;
  void _d; void _a;
  return createHash("sha256").update(JSON.stringify(conteudo)).digest("hex").slice(0, 32);
}

// ---------------------------------------------------------------- a ficha no prompt

/** Para quem o texto vai. Cada perfil lê só as seções que usa. */
export type PerfilFicha = "pedido" | "cliente" | "conteudo" | "arte" | "trafego";

type Secao = "contrato" | "proibicoes" | "regras" | "contato" | "voz" | "ofertas" | "visual" | "estrategia" | "reunioes" | "aprendizados";

/** Ordem de prioridade: quando não cabe, corta-se de baixo para cima. Contrato e proibições nunca saem. */
const PRIORIDADE: Secao[] = ["contrato", "proibicoes", "regras", "contato", "voz", "ofertas", "visual", "estrategia", "reunioes", "aprendizados"];

const SECOES_DO_PERFIL: Record<PerfilFicha, Secao[]> = {
  pedido: ["contrato", "proibicoes", "regras", "ofertas", "estrategia", "reunioes"],
  cliente: ["contrato", "proibicoes", "regras", "contato", "voz", "ofertas", "estrategia"],
  conteudo: ["contrato", "proibicoes", "regras", "contato", "voz", "ofertas", "estrategia", "reunioes", "aprendizados"],
  arte: ["contrato", "proibicoes", "regras", "contato", "ofertas", "visual", "estrategia"],
  trafego: ["contrato", "proibicoes", "regras", "ofertas", "estrategia", "reunioes", "aprendizados"],
};

/** Escopos de regra que cada perfil obedece ("sempre" vale para todos). */
const ESCOPOS_DO_PERFIL: Record<PerfilFicha, string[] | "todos"> = {
  pedido: "todos",
  cliente: ["sempre", "social", "promocao"],
  conteudo: ["sempre", "social", "promocao", "roteiro"],
  arte: ["sempre", "arte", "promocao"],
  trafego: ["sempre", "trafego", "promocao"],
};

function linhaContrato(f: FichaCliente): string {
  const s = f.servicos;
  if (s.trafego && s.social) return "Contrato: tráfego + social.";
  if (s.trafego) return "Contrato: só tráfego (anúncios). A Lone não faz o conteúdo orgânico deste cliente.";
  if (s.social) return "Contrato: só social. NÃO fale de anúncio, campanha, verba, tráfego ou resultado de mídia paga.";
  return "Contrato: não identificado. NÃO fale de anúncio, campanha, verba ou tráfego.";
}

function blocoDe(sec: Secao, f: FichaCliente, perfil: PerfilFicha): string[] {
  const e = f.estrategia;
  const junta = (rot: string, xs: string[]) => (xs.length ? `${rot}: ${xs.join("; ")}` : null);
  switch (sec) {
    case "contrato": return [linhaContrato(f)];
    case "proibicoes": return f.proibicoes.length ? ["PROIBIDO:", ...f.proibicoes.map((p) => `- ${p}`)] : [];
    case "regras": {
      const escopos = ESCOPOS_DO_PERFIL[perfil];
      const rs = f.regras.filter((r) => escopos === "todos" || escopos.includes(r.escopo));
      return rs.length ? ["REGRAS DESTE CLIENTE (combinadas com ele ou aprovadas pelo time):", ...rs.map((r) => `- ${r.texto}${r.escopo !== "sempre" ? ` (${r.escopo})` : ""}${r.temporaria ? " [temporária]" : ""}`)] : [];
    }
    case "contato": return f.contato ? [`Contato do cliente (endereço/telefone para fechar legenda e arte): ${f.contato}`] : [];
    case "voz": {
      const v = f.voz;
      const partes = [
        v.tom && `tom ${v.tom}`, v.pessoa && `fala em ${v.pessoa}`,
        v.emoji === true ? "usa emoji" : v.emoji === false ? "sem emoji" : null,
        v.giria === true ? "aceita gíria" : v.giria === false ? "sem gíria" : null,
      ].filter(Boolean);
      return [
        partes.length ? `Voz da marca: ${partes.join(", ")}.` : null,
        v.observacoes && `Ficha do social: ${v.observacoes}`,
        v.estiloObservado && `Como o cliente escreve no grupo (calibrar, não imitar): ${v.estiloObservado}`,
        v.hashtags.length && perfil === "conteudo" ? `Hashtags padrão: ${v.hashtags.join(" ")}` : null,
      ].filter((x): x is string => !!x);
    }
    case "ofertas": {
      const o = f.ofertas;
      return [
        o.destaque.length ? `Em destaque agora: ${o.destaque.join("; ")}` : null,
        o.eventos.length ? `Datas combinadas com o cliente: ${o.eventos.map((x) => `${dataBR(x.data)} ${x.titulo}`).join("; ")}` : null,
        o.produtos.length && perfil !== "pedido" ? `Produtos cadastrados: ${o.produtos.join("; ")}` : null,
      ].filter((x): x is string => !!x);
    }
    case "visual": {
      const v = f.visual;
      return [v.paleta && `Paleta: ${v.paleta}`, v.tipografia && `Tipografia: ${v.tipografia}`, v.estilo && `Estilo visual aprendido das artes aprovadas: ${v.estilo}`].filter((x): x is string => !!x);
    }
    case "estrategia": return [
      e.resumo && `Resumo: ${e.resumo}`, e.posicionamento && `Posicionamento: ${e.posicionamento}`,
      // A lista de produtos do briefing costuma ser a mesma do cadastro: só entra se a de ofertas não entrou.
      perfil === "pedido" || !f.ofertas.produtos.length ? junta("Produtos", e.produtos) : null, junta("Público", e.publico), junta("Dores", e.dores), junta("Desejos", e.desejos),
      junta("Objeções", e.objecoes), junta("Diferenciais", e.diferenciais), junta("Ganchos", e.ganchos), junta("CTAs", e.ctas),
    ].filter((x): x is string => !!x);
    case "reunioes": return f.reunioes.length ? ["O QUE SAIU DAS ÚLTIMAS REUNIÕES (mais recente primeiro; vale mais que o briefing quando conflitar):", ...f.reunioes] : [];
    case "aprendizados": return f.aprendizados.length ? ["O que já foi testado e funcionou nos anúncios deste cliente:", ...f.aprendizados.map((a) => `- ${a}`)] : [];
  }
}

/**
 * A ficha como texto de prompt, dentro de `limite` caracteres. Corta de baixo para cima pela PRIORIDADE
 * (aprendizados, reuniões, estratégia… primeiro); contrato e proibições entram sempre, mesmo passando do
 * limite. Diz no fim o que ficou de fora — o agente não deve achar que viu tudo.
 */
export function fichaParaPrompt(f: FichaCliente, perfil: PerfilFicha, limite = 4500): string {
  const secoes = PRIORIDADE.filter((s) => SECOES_DO_PERFIL[perfil].includes(s));
  const cabeca = `FICHA DO CLIENTE: ${f.nome}${f.nicho ? ` · ${f.nicho}` : ""}${f.cidade ? ` · ${f.cidade}` : ""}`;
  const saida: string[] = [cabeca];
  let usado = cabeca.length;
  const fora: Secao[] = [];
  for (const s of secoes) {
    const linhas = blocoDe(s, f, perfil);
    if (!linhas.length) continue;
    const obrigatoria = s === "contrato" || s === "proibicoes";
    const bloco = linhas.join("\n");
    if (obrigatoria || usado + bloco.length + 1 <= limite) {
      saida.push(bloco); usado += bloco.length + 1; continue;
    }
    // Cabe em parte: entra linha a linha até o limite (a lista mais importante fica no começo).
    const cabem: string[] = [];
    for (const l of linhas) {
      if (usado + l.length + 1 > limite) break;
      cabem.push(l); usado += l.length + 1;
    }
    if (cabem.length > (linhas[0].endsWith(":") ? 1 : 0)) saida.push(cabem.join("\n"));
    else usado -= cabem.reduce((n, l) => n + l.length + 1, 0);
    fora.push(s);
  }
  if (fora.length) saida.push(`(ficha cortada para caber: ${fora.join(", ")} incompleto)`);
  // A data entra como informação, sem "pergunte ao time": em 13/12, 46 de 61 fichas passavam de 60 dias (os
  // briefings do onboarding em lote de setembro) — um alerta em quase todo prompt muda o comportamento do
  // agente sem motivo. A lista de desatualizadas vai para a rotina cerebro-fichas, que é onde o social olha.
  if (f.revisadaEm) saida.push(`(ficha revisada por pessoa pela última vez em ${dataBR(f.revisadaEm)})`);
  return saida.join("\n\n");
}
