// lib/processos/gavetas.ts — as GAVETAS da biblioteca de processos: uma por setor da Lone.
//
// Pedido do Roberto (18/12/2026): "um lugar onde a gente guarde os processos da empresa e cada setor
// tem acesso àquilo. É como se fossem gavetas: a pessoa clica na gaveta e tem o PDF todo bonitinho".
//
// Gaveta = área do processo (coluna `processes.area`, enum `process_area`). Não é uma segunda
// biblioteca: são os mesmos processos de /processos, agrupados pelo setor que os usa.
//
// Puro de propósito (sem banco): a tela, as rotas, o PDF e o contexto dos agentes leem daqui o nome,
// a ordem e o prefixo do código. QUEM VÊ cada gaveta está em ./permissoes.ts.
//
// `design` e `adm` vieram com a migration 20261218130000_processos_gavetas.sql. Antes dela aplicada,
// as duas gavetas aparecem vazias e criar processo nelas devolve um aviso claro (rota), não erro cru.

export type AreaProcesso = "social" | "design" | "traffic" | "cs" | "comercial" | "adm" | "geral";

export interface Gaveta {
  chave: AreaProcesso;
  /** Nome do setor, como aparece na gaveta e na capa do PDF. */
  rotulo: string;
  /** Nome curto, para selo e filtro. */
  curto: string;
  /** Prefixo do código do processo (SOC-01, DES-02…). */
  prefixo: string;
  /** Uma linha: o que mora nesta gaveta. */
  descricao: string;
}

/** Na ordem em que aparecem na tela (a do próprio setor sobe para o topo — ver permissoes.ts). */
export const GAVETAS: readonly Gaveta[] = [
  { chave: "social", rotulo: "Social Media", curto: "Social", prefixo: "SOC",
    descricao: "Pauta, card, legenda, aprovação e postagem." },
  { chave: "design", rotulo: "Design", curto: "Design", prefixo: "DES",
    descricao: "Pedido de arte, produção, versões e entrega." },
  { chave: "traffic", rotulo: "Tráfego", curto: "Tráfego", prefixo: "TRF",
    descricao: "Campanhas, verba, otimização e relatório." },
  { chave: "cs", rotulo: "CS / Atendimento", curto: "CS", prefixo: "CS",
    descricao: "Onboarding, reunião mensal, grupo do cliente e retenção." },
  { chave: "comercial", rotulo: "Comercial", curto: "Comercial", prefixo: "COM",
    descricao: "Prospecção, proposta, fechamento e passagem para o time." },
  { chave: "adm", rotulo: "Administrativo / Financeiro", curto: "ADM", prefixo: "ADM",
    descricao: "Contratos, cobrança e rotinas da gestão. Só a gestão vê." },
  { chave: "geral", rotulo: "Geral", curto: "Geral", prefixo: "GER",
    descricao: "Regras da casa que valem para todo mundo." },
] as const;

export const AREAS_PROCESSO: AreaProcesso[] = GAVETAS.map((g) => g.chave);

/** As áreas que já existiam antes da migration das gavetas — o banco sem a migration só aceita estas. */
export const AREAS_ORIGINAIS: AreaProcesso[] = ["social", "traffic", "cs", "comercial", "geral"];

export function ehArea(v: unknown): v is AreaProcesso {
  return typeof v === "string" && (AREAS_PROCESSO as string[]).includes(v);
}

export function gaveta(area: string): Gaveta | null {
  return GAVETAS.find((g) => g.chave === area) ?? null;
}

export function rotuloDaArea(area: string): string {
  return gaveta(area)?.rotulo ?? area;
}
