// lib/crm-externo/relatorio.ts — o bloco "ATENDIMENTO E VENDAS" do relatório (semanal, mensal) e do portal.
// Módulo PURO: recebe as métricas do período e do anterior (lib/crm-externo/metricas.ts) e devolve o que o PDF e o
// portal desenham. Os dois usam ESTE módulo — o cliente vê no painel o mesmo número que recebeu no PDF.
//
// Comparação: a MESMA regra do relatório da Meta e do Google (janelaAnterior: mês × mês anterior inteiro; semana ×
// semana anterior). As duas leituras são feitas no CRM, cada uma com a sua janela exata.
//
// Bloco indisponível no período atual NÃO vira zero: some do bloco e volta em `faltando` (o relatório avisa o time).
// Indisponível só no período anterior: o número aparece, sem comparação.
//
// CRM SEM USO ≠ SEMANA RUIM (01/12/2026). Cliente que se cadastrou no CRM e nunca ligou o WhatsApp devolve tudo
// zero — e o PDF dizia "não chegou lead novo e nenhuma venda foi fechada". Leitura que deu certo e voltou SEM
// NENHUMA atividade (no atual e no anterior) é `semUso`: sem folha, sem grade de zeros, aviso para o time.
// Primeiro período depois do cadastro (`inicio`): sem comparação com o histórico importado, e a frase diz de onde
// vêm os números. CRM que nunca registrou venda (`nuncaVendeu`): os números de venda ficam de fora.

import { variacao, tomDaVariacao, type Natureza, type Tom } from "@/components/ui/painel-comparativo-utils";
import { vocabulario, LIMIAR_NEUTRO, type Janela, type Vocabulario } from "@/lib/reports/relatorioCliente";
import { ROTULO_BLOCO, ROTULO_PROVEDOR, type BlocoCrm, type MetricasCrm, type ProvedorCrm } from "./metricas";

export type FormatoCrm = "inteiro" | "dinheiro" | "duracao" | "horas" | "pct";

export interface KpiCrm {
  chave: string;
  rotulo: string;
  valor: number | null;
  anterior: number | null;
  variacaoPct: number | null;
  natureza: Natureza;
  tom: Tom;
  formato: FormatoCrm;
  nota: string | null;
  /** ponte com a foto de hoje, quando o número do período parece contradizer o funil ("1 em aberto hoje · R$ 799,00") */
  ponte?: string | null;
}

export interface RelatorioCrm {
  provedor: ProvedorCrm;
  rotuloProvedor: string;
  janela: Janela;
  anterior: Janela | null;
  vocab: Vocabulario;
  frase: string;
  kpis: KpiCrm[];
  /** primeira resposta pela régua de 5 e 10 minutos — null quando o CRM não mede */
  resposta: { boa: number; atencao: number; estourada: number; p90Seg: number | null } | null;
  /** foto de agora */
  funil: { etapa: string; negocios: number }[] | null;
  abertos: { quantidade: number; valorCentavos: number | null } | null;
  recuperadas: { negocios: number; valorCentavos: number } | null;
  /** blocos que o CRM não respondeu no período (vai para o time, nunca para o cliente como zero) */
  faltando: string[];
  /** nada para mostrar (tudo indisponível, ou CRM sem uso): o bloco não entra no PDF */
  semDados: boolean;
  /** a leitura deu certo e voltou sem nenhuma atividade, no atual e no anterior: o CRM não está sendo usado */
  semUso: boolean;
  /** dia (AAAA-MM-DD) em que o cliente começou a usar o CRM, quando o período atual começa ANTES dele: os números
   * de antes vêm do histórico importado na conexão. null = o período inteiro já é de uso do CRM (ou não se sabe). */
  inicioCrm: string | null;
  /** o CRM nunca registrou venda (do início até o fim do período): vendas, conversão, ciclo e perdidos ficam de fora */
  semVendasRegistradas: boolean;
}

// ── Formatos ─────────────────────────────────────────────────────────────────

const inteiro = (v: number) => Math.round(v).toLocaleString("pt-BR");
const umaCasa = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

/** 45 s · 4 min · 1 h 20 min · 2,5 dias */
export function formatarDuracao(seg: number): string {
  if (seg < 60) return `${Math.max(0, Math.round(seg))} s`;
  const min = Math.round(seg / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), r = min % 60;
  if (h < 24) return r ? `${h} h ${r} min` : `${h} h`;
  return `${umaCasa(seg / 86_400)} dias`;
}

/** 5 h · 2,3 dias */
export function formatarHoras(h: number): string {
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${umaCasa(h)} h`;
  return `${umaCasa(h / 24)} dias`;
}

export function formatarCentavos(c: number): string {
  return (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: c >= 100_000 ? 0 : 2 });
}

export function formatarCrm(v: number | null, f: FormatoCrm): string {
  if (v == null || !Number.isFinite(v)) return "—";
  switch (f) {
    case "inteiro": return inteiro(v);
    case "dinheiro": return formatarCentavos(v);
    case "duracao": return formatarDuracao(v);
    case "horas": return formatarHoras(v);
    case "pct": return `${Math.round(v)}%`;
  }
}

// ── Montagem ─────────────────────────────────────────────────────────────────

function kpi(chave: string, rotulo: string, valor: number | null, anterior: number | null, natureza: Natureza, formato: FormatoCrm, nota: string | null = null): KpiCrm {
  const v = variacao(valor, anterior);
  return { chave, rotulo, valor, anterior, variacaoPct: v, natureza, tom: tomDaVariacao(v, natureza, LIMIAR_NEUTRO), formato, nota };
}

const pctBoa = (m: MetricasCrm) => {
  const f = m.resposta?.faixas;
  const total = f ? f.boa + f.atencao + f.estourada : 0;
  return f && total > 0 ? (f.boa / total) * 100 : null;
};
const pctConv = (m: MetricasCrm) => (m.conversao && m.conversao.leads > 0 ? (m.conversao.convertidos / m.conversao.leads) * 100 : null);

/**
 * A leitura deu certo e não há NENHUMA atividade: nenhum lead, resposta, venda, orçamento, perda, negócio no funil.
 * Bloco indisponível (falhou) NÃO conta como "sem atividade": falha continua falha (docs/ERRO_RECUPERAVEL.md).
 * null em bloco que o CRM não oferece conta como nada.
 */
export function semAtividade(m: MetricasCrm): boolean {
  if (m.indisponivel.length) return false;
  return !m.leads
    && !m.resposta?.respondidas
    && !m.vendas?.quantidade
    && !m.orcamentos?.quantidade
    && !m.perdidos
    && !m.recuperadas?.negocios
    && !m.funil?.some((e) => e.negocios > 0)
    && !m.abertos?.quantidade;
}

const DIA = /^\d{4}-\d{2}-\d{2}$/;
/** "2026-11-24" → "24/11" */
export const diaMes = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

export interface EntradaCrm {
  provedor: ProvedorCrm;
  janela: Janela;
  anterior: Janela | null;
  atual: MetricasCrm;
  /** null = sem comparação (a leitura do anterior falhou ou não foi feita) */
  doAnterior: MetricasCrm | null;
  /** dia (AAAA-MM-DD, São Paulo) em que o cliente começou a usar o CRM — hoje só o Âncora informa */
  inicio?: string | null;
  /** zero venda do início até o fim do período (quem chama confere); sem `inicio`, nunca é true */
  nuncaVendeu?: boolean;
}

export function montarRelatorioCrm(e: EntradaCrm): RelatorioCrm {
  const inicio = e.inicio && DIA.test(e.inicio) ? e.inicio : null;
  const a = e.atual;
  // Período anterior que começa antes do CRM existir é histórico importado: comparar daria "22600% a mais".
  const p = inicio && e.anterior && e.anterior.inicio < inicio ? null : e.doAnterior;
  const ant = p ? e.anterior : null;
  const inicioCrm = inicio && e.janela.inicio < inicio ? inicio : null;
  const semVendas = !!(inicio && e.nuncaVendeu && !a.vendas?.quantidade);
  const semUso = semAtividade(a) && (!p || semAtividade(p));
  const vocab = vocabulario(e.janela, ant);
  const kpis: KpiCrm[] = [];
  const add = (k: KpiCrm | null) => { if (k && k.valor != null) kpis.push(k); };

  add(a.leads != null ? kpi("leads", "Leads", a.leads, p?.leads ?? null, "direta", "inteiro",
    inicioCrm ? `Inclui conversas antigas do WhatsApp, importadas quando o CRM começou (${diaMes(inicioCrm)})` : "Contatos que chegaram no período") : null);
  add(a.resposta ? kpi("resposta", "Tempo de resposta", a.resposta.medianaSeg, p?.resposta?.medianaSeg ?? null, "inversa", "duracao",
    "Mediana da primeira resposta ao lead") : null);
  add(a.resposta ? kpi("resposta_boa", "Respondidos em menos de 5 min", pctBoa(a), p ? pctBoa(p) : null, "direta", "pct") : null);
  // Nunca registrou venda: "Vendas 0 · Vendido R$ 0,00 · Conversão 0%" afirmaria o que o CRM não sabe.
  const v = semVendas ? null : a;
  add(v?.vendas ? kpi("vendas", "Vendas", v.vendas.quantidade, p?.vendas?.quantidade ?? null, "direta", "inteiro") : null);
  add(v?.vendas?.valorCentavos != null ? kpi("faturamento", "Vendido", v.vendas.valorCentavos, p?.vendas?.valorCentavos ?? null, "direta", "dinheiro",
    "Soma das vendas fechadas no período") : null);
  // Orçamentos são do PERÍODO; o funil é a foto de HOJE. Lado a lado, "Orçamentos 0" e "Proposta: 1 negócio"
  // pareciam contradição (o orçamento era de hoje, fora da janela). O card diz as datas e, quando o período deu zero
  // mas há negócio em aberto hoje, faz a ponte — sem trocar o número do período pelo de hoje (01/12/2026).
  const datas = `de ${diaMes(e.janela.inicio)} a ${diaMes(e.janela.fim)}`;
  const orc = a.orcamentos ? kpi("orcamentos", "Orçamentos novos", a.orcamentos.quantidade, p?.orcamentos?.quantidade ?? null, "direta", "inteiro",
    e.provedor === "kommo" ? `Entraram na etapa de orçamento ${datas}` : `Criados ${datas}`) : null;
  if (orc && a.orcamentos!.quantidade === 0 && a.abertos && a.abertos.quantidade > 0) {
    orc.ponte = `${inteiro(a.abertos.quantidade)} em aberto hoje${a.abertos.valorCentavos ? ` · ${formatarCentavos(a.abertos.valorCentavos)}` : ""}`;
  }
  add(orc);
  add(v?.ciclo ? kpi("ciclo", "Ciclo de venda", v.ciclo.medianaHoras, p?.ciclo?.medianaHoras ?? null, "inversa", "horas",
    v.ciclo.contados ? `Mediana de ${v.ciclo.contados} venda${v.ciclo.contados === 1 ? "" : "s"}, do primeiro contato ao fechamento` : null) : null);
  add(v?.conversao ? kpi("conversao", "Conversão", pctConv(v), p ? pctConv(p) : null, "direta", "pct", "Dos leads do período, quantos já compraram") : null);
  add(v?.perdidos != null ? kpi("perdidos", "Perdidos", v.perdidos, p?.perdidos ?? null, "inversa", "inteiro") : null);

  const faltando = a.indisponivel.map((b: BlocoCrm) => ROTULO_BLOCO[b]);
  const f = a.resposta?.faixas;
  const r: RelatorioCrm = {
    provedor: e.provedor,
    rotuloProvedor: ROTULO_PROVEDOR[e.provedor],
    janela: e.janela,
    anterior: ant,
    vocab,
    frase: "",
    kpis,
    resposta: f && f.boa + f.atencao + f.estourada > 0 ? { ...f, p90Seg: a.resposta?.p90Seg ?? null } : null,
    funil: a.funil,
    abertos: a.abertos,
    recuperadas: a.recuperadas && a.recuperadas.negocios > 0 ? a.recuperadas : null,
    faltando,
    semDados: semUso || (kpis.length === 0 && !a.funil?.length),
    semUso,
    inicioCrm,
    semVendasRegistradas: semVendas,
  };
  r.frase = fraseDoCrm(r);
  return r;
}

const pctAbs = (v: number) => `${Math.round(Math.abs(v))}%`;

function comparacao(k: KpiCrm | undefined, vocab: Vocabulario): string {
  if (!k || k.variacaoPct == null || Math.abs(k.variacaoPct) <= LIMIAR_NEUTRO) return "";
  return ` (${pctAbs(k.variacaoPct)} ${k.variacaoPct > 0 ? "a mais" : "a menos"} que ${vocab.referenciaAnterior})`;
}

/** "Na última semana, chegaram 42 leads (12% a mais que na semana anterior), a primeira resposta saiu em 3 min e foram 8 vendas, somando R$ 12.400." */
export function fraseDoCrm(r: RelatorioCrm): string {
  const k = (c: string) => r.kpis.find((x) => x.chave === c);
  const partes: string[] = [];
  const leads = k("leads"), resp = k("resposta"), vendas = k("vendas"), fat = k("faturamento");
  if (leads) partes.push(leads.valor === 0 ? "não chegou lead novo" : `${leads.valor === 1 ? "chegou 1 lead" : `chegaram ${inteiro(leads.valor!)} leads`}${comparacao(leads, r.vocab)}`);
  if (resp) partes.push(`a primeira resposta saiu em ${formatarDuracao(resp.valor!)} (mediana)`);
  if (vendas) {
    const v = vendas.valor!;
    const total = fat && fat.valor! > 0 ? `, somando ${formatarCentavos(fat.valor!)}` : "";
    partes.push(v === 0 ? "nenhuma venda foi fechada" : `${v === 1 ? "foi fechada 1 venda" : `foram fechadas ${inteiro(v)} vendas`}${total}${comparacao(fat ?? vendas, r.vocab)}`);
  }
  if (r.semUso) return `${r.vocab.abertura}, o ${r.rotuloProvedor} não registrou nenhum atendimento.`;
  const extras: string[] = [];
  if (r.inicioCrm) extras.push(`O CRM começou a ser usado em ${diaMes(r.inicioCrm)}; os números de antes vêm do histórico do WhatsApp importado na conexão.`);
  if (r.semVendasRegistradas) extras.push("As vendas aparecem aqui quando começarem a ser registradas no CRM.");
  const fim = extras.length ? ` ${extras.join(" ")}` : "";
  if (!partes.length) return `${r.vocab.abertura}, o ${r.rotuloProvedor} registrou o funil abaixo.${fim}`;
  const ultimo = partes.pop()!;
  return `${r.vocab.abertura}, ${partes.length ? `${partes.join(", ")} e ${ultimo}` : ultimo}.${fim}`;
}
