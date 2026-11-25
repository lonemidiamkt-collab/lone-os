// lib/clients/equipe-do-servico.ts — que responsável cada serviço pede. UMA regra para Novo cliente,
// Editar cliente, Pendentes e a ficha (eram três cópias que discordavam). Pura: tests/equipe-do-servico.test.ts.
//
// 25/11/2026 (Onda 1.2): no "Novo cliente" a Assessoria de Social não mostrava Designer e gravava vazio por
// cima; no "Editar", cliente só de tráfego não tinha como receber o PRIMEIRO designer. Hoje Designer aparece
// em todo serviço: obrigatório onde a arte faz parte do pacote, opcional nos demais (cliente de tráfego
// também pede criativo).

import { escolherDesigner } from "@/lib/design/atribuicao";
import { temSocial, temTrafego } from "@/lib/clients/servico";
import { mesmaPessoa } from "@/lib/equipe/pessoa";

export type CampoDaEquipe = "assignedTraffic" | "assignedSocial" | "assignedDesigner";
export type Exigencia = "obrigatorio" | "opcional" | "nao_se_aplica";

export const CAMPOS_DA_EQUIPE: readonly { campo: CampoDaEquipe; rotulo: string }[] = [
  { campo: "assignedTraffic", rotulo: "Gestor de Tráfego" },
  { campo: "assignedSocial", rotulo: "Social Media" },
  { campo: "assignedDesigner", rotulo: "Designer" },
] as const;

const DESIGNER_OBRIGATORIO = new Set(["lone_growth", "assessoria_social", "assessoria_design", "trafego_social_site"]);

/** O serviço pede este responsável? Serviço vazio ou desconhecido: só o designer aparece, opcional. */
export function exigencia(servico: string | null | undefined, campo: CampoDaEquipe): Exigencia {
  const s = (servico ?? "").trim().toLowerCase();
  if (campo === "assignedTraffic") return temTrafego({ service_type: s }) ? "obrigatorio" : "nao_se_aplica";
  if (campo === "assignedSocial") {
    if (!temSocial({ service_type: s })) return "nao_se_aplica"; // o banco também limpa (trg_social_so_com_servico)
    return s === "assessoria_design" ? "opcional" : "obrigatorio"; // "Apenas Design" pode ou não ter social
  }
  return DESIGNER_OBRIGATORIO.has(s) ? "obrigatorio" : "opcional";
}

export interface Candidato { name: string; role?: string; unavailable_until?: string | null }
export type ClienteDaCarteira = { active?: boolean; draftStatus?: string | null } & Partial<Record<CampoDaEquipe, string | null>>;

/** Quantos clientes ativos a pessoa já atende neste papel. */
export function carteiraDe(nome: string, campo: CampoDaEquipe, carteira: readonly ClienteDaCarteira[]): number {
  return carteira.filter((c) => c.active !== false && !c.draftStatus && mesmaPessoa(c[campo], nome)).length;
}

/** Quem está com menos clientes (e não está ausente). Antes era o primeiro da lista em ordem alfabética, sempre. */
export function sugerirResponsavel(campo: CampoDaEquipe, candidatos: readonly Candidato[], carteira: readonly ClienteDaCarteira[], agora?: Date): string | null {
  // A lista de tráfego traz os gestores junto; a sugestão é quem tem o papel, se houver.
  const doPapel = campo === "assignedTraffic" ? candidatos.filter((m) => m.role === "traffic") : candidatos;
  const lista = doPapel.length ? doPapel : candidatos;
  return escolherDesigner({
    disponiveis: lista.map((m) => ({ nome: m.name, abertas: carteiraDe(m.name, campo, carteira), indisponivelAte: m.unavailable_until ?? null })),
    agora,
  })?.designer ?? null;
}

export interface CampoResolvido {
  campo: CampoDaEquipe;
  rotulo: string;
  exigencia: Exigencia;
  /** O que vai ser gravado se salvar agora. */
  valor: string;
  /** `valor` veio da sugestão (a pessoa não escolheu e não havia ninguém gravado). */
  sugerido: boolean;
  /** Obrigatório, vazio e com gente para escolher. */
  falta: boolean;
}

/**
 * O estado dos três campos no cadastro. Ordem: o que a pessoa escolheu > o que já estava gravado > sugestão
 * (só onde é obrigatório). Nada se aplica → vazio.
 */
export function resolverEquipe(p: {
  servico: string | null | undefined;
  escolhas: Partial<Record<CampoDaEquipe, string>>;
  gravado?: Partial<Record<CampoDaEquipe, string | null>>;
  candidatos: (campo: CampoDaEquipe) => readonly Candidato[];
  /** null = a carteira não foi lida: sem ela todo mundo teria zero cliente e a "sugestão" seria o alfabeto. */
  carteira: readonly ClienteDaCarteira[] | null;
}): CampoResolvido[] {
  return CAMPOS_DA_EQUIPE.map(({ campo, rotulo }) => {
    const ex = exigencia(p.servico, campo);
    const candidatos = p.candidatos(campo);
    if (ex === "nao_se_aplica") return { campo, rotulo, exigencia: ex, valor: "", sugerido: false, falta: false };
    const escolhido = p.escolhas[campo];
    const gravado = (p.gravado?.[campo] ?? "") || "";
    let valor = escolhido ?? gravado;
    let sugerido = false;
    if (!valor && escolhido === undefined && ex === "obrigatorio" && p.carteira) {
      valor = sugerirResponsavel(campo, candidatos, p.carteira) ?? "";
      sugerido = !!valor;
    }
    return { campo, rotulo, exigencia: ex, valor, sugerido, falta: ex === "obrigatorio" && !valor && candidatos.length > 0 };
  });
}

/** Por que ainda não dá para cadastrar/aprovar. null = pode. */
export function motivoDaEquipe(campos: readonly CampoResolvido[], equipe: { loading?: boolean; erro?: string | null }): string | null {
  const vazios = campos.filter((c) => c.exigencia === "obrigatorio" && !c.valor);
  if (!vazios.length) return null;
  if (equipe.loading) return "Carregando a equipe…";
  if (equipe.erro) return "Não consegui carregar a equipe — tente de novo para escolher o responsável.";
  const faltam = campos.filter((c) => c.falta).map((c) => c.rotulo);
  return faltam.length ? `Falta escolher: ${faltam.join(", ")}.` : null;
}

// ─── Depois de salvar ────────────────────────────────────────────────────────

const COLUNA: Record<CampoDaEquipe, string> = { assignedTraffic: "assigned_traffic", assignedSocial: "assigned_social", assignedDesigner: "assigned_designer" };

/**
 * Confere o que o banco GUARDOU contra o que foi pedido. Devolve os campos que divergem, com o valor real —
 * gatilho do banco pode recusar calado (ex.: social em cliente sem social no contrato).
 */
export function equipeQueNaoFicou(pedido: object, linha: Record<string, unknown> | null | undefined): { campo: CampoDaEquipe; rotulo: string; ficou: string }[] {
  if (!linha) return [];
  const p = pedido as Record<string, unknown>;
  return CAMPOS_DA_EQUIPE.flatMap(({ campo, rotulo }) => {
    if (!(campo in p) || p[campo] === undefined || !(COLUNA[campo] in linha)) return [];
    const pediu = String(p[campo] ?? "").trim();
    const ficou = String(linha[COLUNA[campo]] ?? "").trim();
    return pediu === ficou ? [] : [{ campo, rotulo, ficou }];
  });
}

export function fraseDoQueNaoFicou(d: readonly { rotulo: string; ficou: string }[]): string {
  return `O resto foi salvo, mas ${d.map((x) => `${x.rotulo} ficou "${x.ficou || "ninguém"}"`).join(" e ")}. Confira se o serviço do cliente inclui essa função e salve de novo.`;
}

/** "Designer: Fulano · Social Media: ninguém" — o que mudou na equipe, para a confirmação de salvo. */
export function resumoDaEquipe(mudancas: object): string {
  const m = mudancas as Record<string, unknown>;
  return CAMPOS_DA_EQUIPE.filter(({ campo }) => campo in m && m[campo] !== undefined)
    .map(({ campo, rotulo }) => `${rotulo}: ${String(m[campo] ?? "").trim() || "ninguém"}`).join(" · ");
}

/** A frase embaixo do campo: de onde veio a sugestão, ou por que não há uma. */
export function dicaDoCampo(c: CampoResolvido, carteira: readonly ClienteDaCarteira[] | null): string | null {
  if (c.sugerido && carteira) return `Sugestão: menos clientes hoje (${carteiraDe(c.valor, c.campo, carteira)}). Troque se for outra pessoa.`;
  if (c.exigencia === "opcional") return "Opcional neste serviço.";
  return !carteira && !c.valor ? "A lista de clientes ainda não carregou — sem sugestão, escolha a pessoa." : null;
}
