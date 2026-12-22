// lib/conteudo/semana-social.ts — a SEMANA do social em dados (dez/2026): o que saiu, o que está
// programado e o que falta programar, por cliente e dia; e a fila do que ele faz agora. Puro
// (tests/conteudo-semana-social.test.ts).
//
// A data do card é o PRAZO DA ARTE, não o dia do post (22/12/2026): contar card como post acusava falta
// em cliente programado para o mês inteiro. Quem responde pelo post é o Instagram (o que já saiu) e o
// que vem: os programados que a Meta lista e, se alguém informar, o "programado até". Sem uma dessas
// respostas, o mapa diz que não sabe.
//
// A cadência é a de lib/conteudo/lacunas.ts (posts_goal → posts por semana; seg/sex firmes, qua o terceiro).

import {
  diaDaSemana, diasDaCadencia, elegivelParaPauta, postsPorSemana, segundaDaSemana,
  type CardDaPauta, type ClienteDaPauta, type DiaDePost, type Lacuna,
} from "./lacunas";
import { estaNoAr, somarDias } from "./no-ar";
import type { Etapa } from "./etapas";
import { chaveDaLegenda } from "./agendados";
import type { AgendadoNoMapa, DadosDaProgramacao, PostNoAr } from "./programacao";
import type { ItemQuadro } from "./quadro";

const ROTULO: Record<DiaDePost, string> = { 1: "segunda", 3: "quarta", 5: "sexta" };

type CardDoMapa = CardDaPauta & { id?: string; status?: string | null; igMediaId?: string | null; caption?: string | null };

export interface DiaDoMapa<C> {
  data: string;
  /** O que saiu no Instagram neste dia; `card` = o card que virou este post, quando está ligado. */
  posts: (PostNoAr & { card: C | null })[];
  /** Programados na Meta para este dia, e os que passaram da hora sem sair no Instagram. */
  agendados: (AgendadoNoMapa & { card: C | null })[];
  /** Cards com prazo de arte neste dia (os que já aparecem como post não se repetem). */
  cards: C[];
  /**
   * programado  dia de post coberto pelo "programado até"
   * falta       dia de post depois do "programado até", sem card na semana para ele
   * nao_saiu    dia de post que passou, com o Instagram lido, e não saiu post
   */
  situacao: "programado" | "falta" | "nao_saiu" | null;
  /** Para criar o card do dia que falta (só dia que ainda vem). */
  lacuna: Lacuna | null;
}

export interface LinhaDoMapa<C> {
  clientId: string;
  nome: string;
  social: string | null;
  contratados: number;
  publicados: number;
  /** O dia mais longe entre o que a Meta lista e o que o social informou. */
  programadoAte: string | null;
  /** Os programados deste cliente vêm da Meta, com a leitura em dia. */
  pelaMeta: boolean;
  /** Dias de post que passaram sem post, com o Instagram lido: o mapa sabe sozinho. */
  naoSairam: number;
  /** Ninguém informou até quando está programado, e a semana ainda tem dia de post pela frente. */
  semInformacao: boolean;
  /** Posts da semana que ninguém programou. Zero quando não há informação: não é "está tudo certo". */
  faltam: number;
  dias: DiaDoMapa<C>[];
}

export interface MapaDaSemana<C> {
  segunda: string;
  linhas: LinhaDoMapa<C>[];
  faltam: number;
  clientesComFalta: number;
  naoSairam: number;
  clientesSemPost: number;
  /** Posts da semana que já estão no ar (até o contratado de cada cliente). */
  noAr: number;
  clientesSemInformacao: number;
  contratados: number;
  /** Dos contratados, quantos saíram ou estão programados. */
  cobertos: number;
}

export function mapaDaSemana<C extends CardDoMapa>(args: {
  clientes: readonly ClienteDaPauta[]; cards: readonly C[]; segunda: string; hoje: string;
  programacao: Pick<DadosDaProgramacao, "porCliente" | "posts" | "lidoAte"> & Partial<Pick<DadosDaProgramacao, "agendados" | "meta">>;
}): MapaDaSemana<C> {
  const { hoje, programacao } = args;
  const segunda = segundaDaSemana(args.segunda);
  const datas = Array.from({ length: 7 }, (_, i) => somarDias(segunda, i));
  const naSemana = (d: string | null | undefined): d is string => !!d && d >= datas[0] && d <= datas[6];
  const agrupar = <T extends { clientId: string }>(xs: readonly T[]) => {
    const m = new Map<string, T[]>();
    for (const x of xs) { const l = m.get(x.clientId); if (l) l.push(x); else m.set(x.clientId, [x]); }
    return m;
  };
  const cardsDe = agrupar(args.cards.filter((c) => !c.archivedAt && naSemana(c.dueDate?.slice(0, 10))));
  const postsDe = agrupar(programacao.posts.filter((p) => naSemana(p.data)));
  const agendadosDe = agrupar(programacao.agendados ?? []);
  const cardDoPost = new Map(args.cards.flatMap((c) => (c.igMediaId ? [[c.igMediaId, c] as const] : [])));
  const cardPorId = new Map(args.cards.flatMap((c) => (c.id ? [[c.id, c] as const] : [])));

  const linhas = args.clientes.filter(elegivelParaPauta).flatMap((c): LinhaDoMapa<C>[] => {
    const contratados = postsPorSemana(c.postsGoal);
    const posts = postsDe.get(c.id) ?? [];
    const idsDosPosts = new Set(posts.map((p) => p.id));
    const todosAgendados = agendadosDe.get(c.id) ?? [];
    const legendas = new Map(todosAgendados.length ? args.cards.flatMap((k) => { const l = k.clientId === c.id && !k.archivedAt ? chaveDaLegenda(k.caption) : null; return l ? [[l, k] as const] : []; }) : []);
    const agendados = todosAgendados.filter((a) => naSemana(a.data)).map((a) => ({ ...a, card: (a.cardId ? cardPorId.get(a.cardId) : undefined) ?? legendas.get(chaveDaLegenda(a.legenda) ?? "") ?? null }));
    const jaProgramados = new Set(agendados.flatMap((a) => (a.card ? [a.card] : [])));
    const cards = (cardsDe.get(c.id) ?? []).filter((k) => (!k.igMediaId || !idsDosPosts.has(k.igMediaId)) && !jaProgramados.has(k));
    if (!contratados && !posts.length && !cards.length && !agendados.length) return [];

    const pelaMeta = !!programacao.meta?.[c.id]?.confiavel;
    const naMeta = agendados.filter((a) => a.estado === "programado");
    const falharam = agendados.filter((a) => a.estado !== "programado");
    const informado = programacao.porCliente[c.id]?.ate ?? null;
    const programadoAte = [informado, ...todosAgendados.filter((a) => a.estado === "programado").map((a) => a.data)].filter((d): d is string => !!d).sort().at(-1) ?? null;
    const lido = programacao.lidoAte[c.id] ?? null;
    // Card que alguém pôs em "No ar" vale como post onde o Instagram não foi lido; os dois podem ser o mesmo post.
    const noAr = (cardsDe.get(c.id) ?? []).filter((k) => estaNoAr(k.status) && k.dueDate!.slice(0, 10) <= hoje).length;
    const publicados = Math.max(posts.length, noAr);

    const diasDePost = diasDaCadencia(contratados).map((d) => somarDias(segunda, d - 1));
    const comPost = new Set([...posts.map((p) => p.data), ...agendados.map((a) => a.data)]);
    const passados = diasDePost.filter((d) => d < hoje);
    const naFrente = diasDePost.filter((d) => d >= hoje && !comPost.has(d));

    // O informado completa o que a Meta não listou, sem passar do contratado. Sem nenhum dos dois, não acusa falta.
    const vagas = Math.max(0, contratados - publicados - naMeta.length);
    const programados = informado ? naFrente.filter((d) => d <= informado).slice(0, vagas) : [];
    const semProgramacao = informado || pelaMeta ? naFrente.filter((d) => !informado || d > informado) : [];
    const faltam = Math.min(semProgramacao.length, vagas - programados.length);

    // Quantos passaram sem post: saiu na terça o que era de segunda não é falta.
    const devidos = Math.max(0, passados.length - publicados - falharam.length);
    const naoSairam = new Set(passados.filter((d) => !comPost.has(d) && !!lido && d <= lido).slice(0, devidos));

    // Arte em andamento depois do "programado até" já é o post daquele espaço: não pede outro card.
    const emAndamento = cards.filter((k) => !estaNoAr(k.status) && k.dueDate!.slice(0, 10) > (informado ?? (pelaMeta ? somarDias(hoje, -1) : "9999")));
    const diasComCard = new Set(emAndamento.map((k) => k.dueDate!.slice(0, 10)));
    const semCard = new Set(semProgramacao.filter((d) => !diasComCard.has(d)).slice(0, Math.max(0, faltam - emAndamento.length)));

    const grava = c.perfil === "video" || c.perfil === "completo";
    const dias = datas.map((data): DiaDoMapa<C> => {
      const dia = diaDaSemana(data) as DiaDePost;
      const situacao = programados.includes(data) ? "programado" : semCard.has(data) ? "falta" : naoSairam.has(data) ? "nao_saiu" : null;
      return {
        data, situacao,
        posts: posts.filter((p) => p.data === data).map((p) => ({ ...p, card: cardDoPost.get(p.id) ?? null })),
        agendados: agendados.filter((a) => a.data === data),
        cards: cards.filter((k) => k.dueDate!.slice(0, 10) === data),
        lacuna: situacao === "falta" && data > hoje
          ? { data, dia, rotuloDia: ROTULO[dia], semana: segunda, formatoSugerido: dia === 3 && grava ? "Reels" : "Post" }
          : null,
      };
    });
    return [{
      clientId: c.id, nome: c.nome, social: c.social?.trim() || null, contratados, publicados, programadoAte, pelaMeta, naoSairam: naoSairam.size + falharam.length,
      semInformacao: !informado && !pelaMeta && naFrente.length > 0 && vagas > 0, faltam, dias,
    }];
  }).sort((a, b) => b.faltam - a.faltam || b.naoSairam - a.naoSairam || Number(b.semInformacao) - Number(a.semInformacao) || a.nome.localeCompare(b.nome, "pt-BR"));

  const somar = (f: (l: LinhaDoMapa<C>) => number) => linhas.reduce((n, l) => n + f(l), 0);
  return {
    segunda, linhas,
    faltam: somar((l) => l.faltam),
    clientesComFalta: linhas.filter((l) => l.faltam > 0).length,
    naoSairam: somar((l) => l.naoSairam),
    clientesSemPost: linhas.filter((l) => l.naoSairam > 0).length,
    noAr: somar((l) => Math.min(l.contratados, l.publicados)),
    clientesSemInformacao: linhas.filter((l) => l.semInformacao).length,
    contratados: somar((l) => l.contratados),
    cobertos: somar((l) => Math.min(l.contratados, l.publicados + l.dias.reduce((n, d) => n + Number(d.situacao === "programado") + d.agendados.filter((a) => a.estado === "programado").length, 0))),
  };
}

/** O título do mapa e do Início: a mesma frase nos dois. Sem data informada, fala do que o Instagram já responde. */
export function resumoDaSemana(m: MapaDaSemana<unknown>): string {
  const cli = (n: number) => `${n} cliente${n > 1 ? "s" : ""}`;
  if (m.faltam > 0) return `Falta programar ${m.faltam} post${m.faltam > 1 ? "s" : ""} em ${cli(m.clientesComFalta)}`;
  if (m.naoSairam > 0) return `${m.naoSairam} post${m.naoSairam > 1 ? "s" : ""} não ${m.naoSairam > 1 ? "saíram" : "saiu"} em ${cli(m.clientesSemPost)}`;
  if (m.clientesSemInformacao > 0) return `${m.noAr} de ${m.contratados} posts da semana no ar`;
  return m.contratados > 0 ? "Semana toda programada" : "Nenhum cliente com post nesta semana";
}

// ─── Parados ─────────────────────────────────────────────────────────────────

export const DIAS_PARADO = 14;

/** Dias inteiros na etapa atual; null quando o sistema não sabe desde quando. */
export function diasNaEtapa(card: { status: string; columnEnteredAt?: Record<string, string> | null; statusChangedAt?: string | null }, agoraMs: number): number | null {
  const t = Date.parse(card.columnEnteredAt?.[card.status] ?? card.statusChangedAt ?? "");
  return Number.isFinite(t) ? Math.max(0, Math.floor((agoraMs - t) / 86_400_000)) : null;
}

/** Parado: 14 dias ou mais na mesma etapa e sem data pela frente. Card adiantado não é card parado. */
export function estaParado(it: ItemQuadro, hoje: string, agoraMs: number): boolean {
  if (it.etapa === "no_ar") return false;
  const dias = diasNaEtapa(it.card, agoraMs);
  if (dias === null || dias < DIAS_PARADO) return false;
  return !it.prazoArte || it.prazoArte < hoje;
}

// ─── A fila do dia ───────────────────────────────────────────────────────────

export type GrupoDaFila = "hoje" | "travados" | "conferir" | "cobrar" | "confirmar";

export interface FilaDoDia { id: GrupoDaFila; itens: ItemQuadro[]; parados: number }

const EM_PRODUCAO: readonly Etapa[] = ["pauta", "com_designer", "revisao", "com_cliente", "agendado"];

/** Em que fila o card cai. Um card, uma fila: o que sai hoje vence o resto. */
export function grupoDaFila(it: ItemQuadro, hoje: string): GrupoDaFila | null {
  if (!EM_PRODUCAO.includes(it.etapa)) return null;
  const data = it.card.dueDate?.slice(0, 10) ?? null;
  if (data === hoje) return "hoje";
  // Devolvido, ou a data do post passou e a arte não saiu: nos dois casos é o social que destrava.
  if (it.estado === "bloqueado" || (it.etapa === "com_designer" && !!it.prazoArte && it.prazoArte < hoje)) return "travados";
  if (it.etapa === "revisao") return "conferir";
  if (it.etapa === "com_cliente") return "cobrar";
  if (it.etapa === "agendado" && !it.card.publishVerifiedAt && (!data || data < hoje)) return "confirmar";
  return null;
}

/** As cinco filas, com o que ainda está vivo na frente e os parados no fim. */
export function filasDoDia(itens: readonly ItemQuadro[], hoje: string, agoraMs: number): FilaDoDia[] {
  const ordem: GrupoDaFila[] = ["hoje", "travados", "conferir", "cobrar", "confirmar"];
  const parado = new Map(itens.map((it) => [it, estaParado(it, hoje, agoraMs)]));
  return ordem.map((id) => {
    const doGrupo = itens.filter((it) => grupoDaFila(it, hoje) === id).sort((a, b) =>
      Number(parado.get(a)) - Number(parado.get(b))
      || (a.card.dueDate ?? "9999").localeCompare(b.card.dueDate ?? "9999")
      || (a.card.dueTime ?? "99").localeCompare(b.card.dueTime ?? "99")
      || a.card.title.localeCompare(b.card.title, "pt-BR"));
    return { id, itens: doGrupo, parados: doGrupo.filter((it) => parado.get(it)).length };
  });
}

/** Cliente do cadastro no formato que a pauta usa. */
export function paraPauta(c: {
  id: string; name: string; nomeFantasia?: string | null; assignedSocial?: string | null; postsGoal?: number | null;
  perfilConteudo?: string | null; serviceType?: string | null; active?: boolean | null; pausedAt?: string | null; draftStatus?: string | null;
}): ClienteDaPauta {
  return {
    id: c.id, nome: c.nomeFantasia || c.name, social: c.assignedSocial, postsGoal: c.postsGoal ?? null, perfil: c.perfilConteudo ?? null,
    serviceType: c.serviceType ?? null, active: c.active ?? null, pausedAt: c.pausedAt ?? null, draftStatus: c.draftStatus ?? null,
  };
}
