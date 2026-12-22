// lib/cs/ficha-legenda.ts — a FICHA DE LEGENDA de um cliente: como a gente escreve para ele.
//
// Antes (até 22/12/2026) a ficha morava fixa no código (lib/cs/guia-legendas.ts), para 15 clientes, e
// o social não via nem editava. Agora ela mora no cadastro (client_briefings.ficha_legenda + campos do
// briefing) e a fixa do código vira reserva para quem ainda não foi importado.
//
// Regra pura (tests/ficha-legenda.test.ts). Quem lê o banco é lib/cs/ficha-legenda-server.ts.

export interface FichaLegendaCampos {
  voz?: string | null;
  abre?: string | null;
  estrutura?: string[] | null;
  fecho?: string | null;
}

export interface FichaLegenda {
  nome: string;
  /** De onde veio: o cadastro do cliente ou a ficha fixa antiga do código. */
  origem: "cadastro" | "guia-fixo";
  voz?: string | null;
  abre?: string | null;
  estrutura?: string[];
  /** O fecho completo (endereço · telefone · horário). */
  contato?: string | null;
  pessoaVerbal?: string | null;
  usaEmoji?: boolean | null;
  hashtags?: string[];
  palavrasProibidas?: string[];
  /** Regras de escrita do guia que não são do's & don'ts aprendidos. */
  observacoes?: string | null;
  /** O que ainda precisa ser confirmado com o cliente — NUNCA vira fato na legenda. */
  pendencias?: string[];
}

const PESSOA: Record<string, string> = { voce: "você", voces: "vocês", tu: "tu", a_gente: "a gente" };

const lista = (a: unknown): string[] =>
  Array.isArray(a) ? (a as unknown[]).map((x) => String(x ?? "").trim()).filter(Boolean) : [];

/** Lê o jsonb ficha_legenda com tolerância (campo pode vir nulo, string ou objeto parcial). */
export function lerCamposFicha(v: unknown): FichaLegendaCampos {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const o = v as Record<string, unknown>;
  const txt = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);
  return { voz: txt(o.voz), abre: txt(o.abre), estrutura: lista(o.estrutura), fecho: txt(o.fecho) };
}

/** A ficha como texto para o prompt da legenda. */
export function fichaParaPrompt(f: FichaLegenda): string {
  const l: string[] = [`FICHA DE LEGENDA — ${f.nome}`];
  if (f.voz) l.push(`• Voz: ${f.voz}`);
  // É o HÁBITO da conta, não ordem: no teste de 22/12 a IA copiou o "QUER…?" em caixa alta que o
  // próprio guia manda variar.
  if (f.abre) l.push(`• Como a conta costuma abrir (hábito, não regra — se as regras pedem variar, varie): ${f.abre}`);
  if (f.estrutura?.length) l.push(`• Estrutura que usamos: ${f.estrutura.map((p, i) => `${i + 1}. ${p}`).join(" → ")}`);
  if (f.pessoaVerbal) l.push(`• Trata o leitor por: ${PESSOA[f.pessoaVerbal] ?? f.pessoaVerbal}`);
  if (f.usaEmoji === false) l.push(`• Emojis: não usar.`);
  if (f.hashtags?.length) l.push(`• Hashtags da conta (prefira estas): ${f.hashtags.slice(0, 12).join(" ")}`);
  if (f.palavrasProibidas?.length) l.push(`• NUNCA escrever: ${f.palavrasProibidas.join(", ")}`);
  if (f.observacoes) l.push(`• Observações do guia: ${f.observacoes}`);
  l.push(f.contato
    ? `• CONTATO (fechar a legenda com isto, exatamente): ${f.contato}`
    : `• CONTATO: não cadastrado — feche com o convite para chamar pelo link da bio, sem inventar telefone ou endereço.`);
  if (f.pendencias?.length) {
    l.push(`• A CONFIRMAR com o cliente (NÃO use como fato, não escreva estes dados): ${f.pendencias.join(" | ")}`);
  }
  return l.join("\n");
}

/** Exemplos de estilo: imitar o jeito, nunca copiar o texto nem deixar colchete. */
export function modelosParaPrompt(modelos: readonly string[], max = 3): string {
  const usados = modelos.map((m) => m.trim()).filter(Boolean).slice(0, max);
  if (!usados.length) return "";
  return [
    `LEGENDAS DE EXEMPLO APROVADAS (imite o JEITO — tamanho, ritmo, abertura, fecho; NUNCA copie o texto e NUNCA deixe nada entre colchetes):`,
    ...usados.map((m, i) => `--- exemplo ${i + 1} ---\n${m.slice(0, 900)}`),
  ].join("\n");
}

export interface PlanoDoCard {
  pilar?: string | null;
  objetivo?: string | null;
  posicaoFunil?: string | null;
  angulo?: string | null;
  dorAlvo?: string | null;
  porQueAgora?: string | null;
  /** O tema do dia no planejamento do mês, quando houver. */
  temaDoDia?: string | null;
}

/** O que o planejamento diz deste post (por que ele existe). Vazio quando o card não tem plano. */
export function planoParaPrompt(p: PlanoDoCard): string {
  const l = [
    p.temaDoDia && `Tema do dia no planejamento do mês: ${p.temaDoDia}`,
    p.objetivo && `Objetivo do post: ${p.objetivo}`,
    p.pilar && `Pilar: ${p.pilar}`,
    p.posicaoFunil && `Etapa do funil: ${p.posicaoFunil}`,
    p.angulo && `Ângulo: ${p.angulo}`,
    p.dorAlvo && `Dor que ataca: ${p.dorAlvo}`,
    p.porQueAgora && `Por que agora: ${p.porQueAgora}`,
  ].filter(Boolean) as string[];
  return l.length ? `PLANEJAMENTO DESTE POST (use para o ângulo, sem trocar o assunto da arte):\n${l.join("\n")}` : "";
}
