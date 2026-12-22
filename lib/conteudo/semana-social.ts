// lib/conteudo/semana-social.ts — a SEMANA do social em dados (dez/2026): o que falta postar, por
// cliente e dia, e a fila do que ele faz agora. Puro (tests/conteudo-semana-social.test.ts).
//
// A cadência é a de lib/conteudo/lacunas.ts (posts_goal → posts por semana, seg/sex firmes, qua o
// terceiro). Aqui entra também o dia que já passou: "não teve post" é diferente de "ainda dá tempo".

import {
  diaDaSemana, diasDaCadencia, elegivelParaPauta, postsPorSemana, segundaDaSemana,
  type CardDaPauta, type ClienteDaPauta, type DiaDePost, type Lacuna,
} from "./lacunas";
import { somarDias } from "./no-ar";
import type { Etapa } from "./etapas";
import type { ItemQuadro } from "./quadro";

const ROTULO: Record<DiaDePost, string> = { 1: "segunda", 3: "quarta", 5: "sexta" };
const PRIORIDADE: readonly DiaDePost[] = [1, 5, 3];

export interface DiaDoMapa<C> {
  data: string;
  cards: C[];
  /** Dia de post vazio. `passou`: já não dá para criar a tempo (hoje ou antes). */
  falta: (Lacuna & { passou: boolean }) | null;
}

export interface LinhaDoMapa<C> {
  clientId: string;
  nome: string;
  social: string | null;
  contratados: number;
  planejados: number;
  faltam: number;
  dias: DiaDoMapa<C>[];
}

export interface MapaDaSemana<C> {
  segunda: string;
  linhas: LinhaDoMapa<C>[];
  /** Posts sem card na semana inteira. */
  faltam: number;
  clientesComFalta: number;
  contratados: number;
  /** Dos contratados, quantos têm card (post a mais de um cliente não cobre a falta de outro). */
  cobertos: number;
}

export function mapaDaSemana<C extends CardDaPauta>(args: {
  clientes: readonly ClienteDaPauta[]; cards: readonly C[]; segunda: string; hoje: string;
}): MapaDaSemana<C> {
  const segunda = segundaDaSemana(args.segunda);
  const datas = Array.from({ length: 7 }, (_, i) => somarDias(segunda, i));
  const porCliente = new Map<string, C[]>();
  for (const c of args.cards) {
    const d = c.dueDate?.slice(0, 10);
    if (c.archivedAt || !d || d < datas[0] || d > datas[6]) continue;
    const l = porCliente.get(c.clientId);
    if (l) l.push(c); else porCliente.set(c.clientId, [c]);
  }

  const linhas = args.clientes.filter(elegivelParaPauta).flatMap((c): LinhaDoMapa<C>[] => {
    const contratados = postsPorSemana(c.postsGoal);
    const doCliente = porCliente.get(c.id) ?? [];
    if (!contratados && !doCliente.length) return [];
    const ocupadas = new Set(doCliente.map((k) => k.dueDate!.slice(0, 10)));
    const faltam = Math.max(0, contratados - doCliente.length);
    const grava = c.perfil === "video" || c.perfil === "completo";
    const vazios = PRIORIDADE
      .filter((d) => diasDaCadencia(contratados).includes(d))
      .map((d) => somarDias(segunda, d - 1))
      .filter((d) => !ocupadas.has(d));
    // Dia que ainda dá tempo vem antes do que já passou: é onde a falta se resolve.
    const abertos = [...vazios.filter((d) => d > args.hoje), ...vazios.filter((d) => d <= args.hoje)].slice(0, faltam);
    const dias = datas.map((data): DiaDoMapa<C> => {
      const dia = diaDaSemana(data) as DiaDePost;
      return {
        data,
        cards: doCliente.filter((k) => k.dueDate!.slice(0, 10) === data),
        falta: abertos.includes(data)
          ? { data, dia, rotuloDia: ROTULO[dia], semana: segunda, formatoSugerido: dia === 3 && grava ? "Reels" : "Post", passou: data <= args.hoje }
          : null,
      };
    });
    return [{ clientId: c.id, nome: c.nome, social: c.social?.trim() || null, contratados, planejados: doCliente.length, faltam, dias }];
  }).sort((a, b) => b.faltam - a.faltam || a.nome.localeCompare(b.nome, "pt-BR"));

  const faltam = linhas.reduce((n, l) => n + l.faltam, 0);
  const contratados = linhas.reduce((n, l) => n + l.contratados, 0);
  return { segunda, linhas, faltam, contratados, cobertos: contratados - faltam, clientesComFalta: linhas.filter((l) => l.faltam > 0).length };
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
