// lib/conteudo/producao.ts — A ETAPA DE DESIGN MORA NO CARD. Regras puras (testadas em
// tests/conteudo-producao.test.ts); quem grava é lib/conteudo/producao-server.ts.
//
// POR QUE EXISTE (Leva 5b, D2). "Pedir arte" criava um registro à parte (design_requests) que cada
// tela sincronizava à mão com o card: o botão "A fazer" gravava a demanda e depois o vínculo, a
// reprovação reabria a demanda por outro fetch, o ajuste do cliente reabria por um terceiro
// caminho, e a entrega tinha dois. Eram 834 cards e 873 demandas, quase 1:1 — e daí vinham as
// demandas que "sumiam" e as entregas registradas duas vezes.
//
// Agora o pedido de arte é uma ETAPA do card ("Com o designer"). A tabela design_requests continua
// (muita coisa lê dela), mas quem decide o que muda nela é UMA função: `planejarTransicao`. As
// transições são quatro, mais três de apoio:
//
//   pedir_arte       card → "Com o designer"; pedido na fila (cria, ou reabre se não foi entregue)
//   iniciar          designer pegou: pedido em andamento
//   entregue         pedido concluído; card → "Revisão interna" com designer_delivered_at
//   pedir_alteracao  volta pra "Com o designer": entrega anterior deixa de valer, motivo gravado
//   bloquear / desbloquear   o designer devolve o card por falta de algo (marca dentro da etapa)
//   cancelar_pedido  apaga o pedido aberto e o card volta pra Pauta (gestão sempre; quem pediu, só na fila)
//
// E `planejarMovimento` traduz o ARRASTE no quadro para uma dessas (ou para uma troca simples de
// etapa, quando não há arte envolvida).

import { somarMotivo } from "./motivo-alteracao";
import { etapaDoStatus, estaBloqueado, infoEtapa, statusDaEtapa, type Etapa, type StatusDoCard } from "./etapas";

// ─── O estado que as regras enxergam ─────────────────────────────────────────

export type StatusDoPedido = "queued" | "in_progress" | "done";

export interface CardDesign {
  id: string;
  status: StatusDoCard;
  archivedAt?: string | null;
  dueDate?: string | null;
  designRequestId?: string | null;
  designerDeliveredAt?: string | null;
  alteracaoPendenteEm?: string | null;
  alteracaoMotivo?: string | null;
  columnEnteredAt?: Record<string, string> | null;
  // Só quem grava precisa destes (a arte nova derruba o que veio antes dela).
  statusChangedAt?: string | null;
  socialConfirmedAt?: string | null;
  clientApprovedAt?: string | null;
  scheduledAt?: string | null;
}

export interface PedidoDesign {
  id: string;
  status: StatusDoPedido;
}

/** Onde a arte está, dentro do card. É o que o quadro mostra embaixo do título. */
export type EstadoDesign = "sem_pedido" | "na_fila" | "em_andamento" | "alteracao" | "bloqueado" | "entregue";

export const ROTULO_ESTADO_DESIGN: Record<EstadoDesign, string> = {
  sem_pedido: "Sem pedido de arte",
  na_fila: "Na fila do designer",
  em_andamento: "Designer fazendo",
  alteracao: "Alteração pedida",
  bloqueado: "Devolvido pelo designer",
  entregue: "Arte entregue",
};

export function pedidoAberto(p: PedidoDesign | null | undefined): boolean {
  return !!p && p.status !== "done";
}

export function estadoDoDesign(card: Pick<CardDesign, "status" | "designerDeliveredAt" | "alteracaoPendenteEm">, pedido: PedidoDesign | null | undefined): EstadoDesign {
  if (estaBloqueado(card.status)) return "bloqueado";
  if (card.alteracaoPendenteEm) return "alteracao";
  if (card.designerDeliveredAt) return "entregue";
  if (pedido?.status === "in_progress") return "em_andamento";
  if (pedido?.status === "queued") return "na_fila";
  // Pedido concluído sem a data de entrega no card: legado de antes da operação única de entrega.
  if (pedido?.status === "done") return "entregue";
  return "sem_pedido";
}

/** A arte está devendo trabalho DO DESIGNER (fila, andamento ou alteração). Bloqueado espera o social. */
export function designerDeve(estado: EstadoDesign): boolean {
  return estado === "na_fila" || estado === "em_andamento" || estado === "alteracao";
}

// ─── Transições ──────────────────────────────────────────────────────────────

export type AcaoDesign =
  | { tipo: "pedir_arte" }
  | { tipo: "iniciar" }
  /** arteNova = acabou de entrar uma versão (Entregar arte): o que valia para a anterior cai (D6). */
  | { tipo: "entregue"; quem?: string | null; arteNova?: boolean }
  /** categorias/causa: o que o social marcou na hora (lib/conteudo/ajustes.ts); sem elas, a IA classifica depois. */
  | { tipo: "pedir_alteracao"; motivo: string; quem?: string | null; categorias?: string[]; causa?: string | null }
  | { tipo: "bloquear"; motivo: string; quem?: string | null }
  | { tipo: "desbloquear" }
  /** Desfazer o "pegar": a arte volta para a fila (e sem dono, se o pegar tinha gravado o dono). */
  | { tipo: "soltar" }
  | { tipo: "cancelar_pedido" };

export type TipoAcao = AcaoDesign["tipo"];

export const TIPOS_DE_ACAO: readonly TipoAcao[] = [
  "pedir_arte", "iniciar", "entregue", "pedir_alteracao", "bloquear", "desbloquear", "soltar", "cancelar_pedido",
];

/** O que fazer com o pedido de arte. */
export type MudancaNoPedido =
  | { criar: true; status: "queued" }
  | { status: StatusDoPedido }
  | { apagar: true };

export interface PlanoTransicao {
  /** Colunas de content_cards (snake_case). Vazio = o card não muda. */
  card: Record<string, unknown>;
  pedido: MudancaNoPedido | null;
  /** Nada a fazer (clique repetido, estado já é o pedido). */
  semEfeito: boolean;
}

export type ResultadoPlano =
  | { ok: true; plano: PlanoTransicao }
  | { ok: false; status: 400 | 409; erro: string };

const LIMPA_BLOQUEIO = { blocked_reason: null, blocked_by: null, blocked_at: null } as const;
/** As marcas que só valem enquanto o card está em Agendado / No ar (snake_case, para o banco). */
const MARCAS_DE_AGENDADO = { scheduled_at: null } as const;
const MARCAS_DE_NO_AR = { publish_verified_at: null, publish_verified_by: null } as const;

/** Colunas que põem o card numa etapa (e registram quando entrou nela). */
function entrarEm(card: CardDesign, status: StatusDoCard, agora: string): Record<string, unknown> {
  if (card.status === status) return {};
  return {
    status,
    status_changed_at: agora,
    column_entered_at: { ...(card.columnEnteredAt ?? {}), [status]: agora },
  };
}

function plano(card: Record<string, unknown>, pedido: MudancaNoPedido | null): ResultadoPlano {
  return { ok: true, plano: { card, pedido, semEfeito: Object.keys(card).length === 0 && !pedido } };
}

const recusa = (status: 400 | 409, erro: string): ResultadoPlano => ({ ok: false, status, erro });

/**
 * O que a transição muda no card e no pedido. Não grava nada.
 *
 * `pedido` é o pedido de arte LIGADO ao card (o mais recente), ou null.
 */
export function planejarTransicao(acao: AcaoDesign, card: CardDesign, pedido: PedidoDesign | null, agora: string): ResultadoPlano {
  if (card.archivedAt) return recusa(409, "Card arquivado — desarquive antes de mexer na arte.");
  const etapa = etapaDoStatus(card.status);
  const bloqueado = estaBloqueado(card.status);
  const comDesigner = statusDaEtapa("com_designer");

  switch (acao.tipo) {
    case "pedir_arte": {
      // Já tem pedido aberto: o clique repetido não abre outro. Só garante a etapa.
      if (pedidoAberto(pedido)) {
        const mudaCard = bloqueado ? { ...entrarEm(card, comDesigner, agora), ...LIMPA_BLOQUEIO }
          : etapa !== "com_designer" ? entrarEm(card, comDesigner, agora) : {};
        return plano(mudaCard, null);
      }
      if (pedido?.status === "done" && card.designerDeliveredAt && !card.alteracaoPendenteEm) {
        return recusa(409, "A arte deste card já foi entregue. Para mudar, peça alteração.");
      }
      const cardMuda = { ...entrarEm(card, comDesigner, agora), ...(bloqueado ? LIMPA_BLOQUEIO : {}) };
      // Pedido concluído sem entrega no card (legado): reabre em vez de abrir um segundo.
      return plano(cardMuda, pedido ? { status: "queued" } : { criar: true, status: "queued" });
    }

    case "iniciar": {
      if (!pedido) return recusa(409, "Este card não tem pedido de arte.");
      if (pedido.status === "done") return recusa(409, "Este pedido já foi entregue. Para refazer, peça alteração.");
      const cardMuda = bloqueado ? { ...entrarEm(card, comDesigner, agora), ...LIMPA_BLOQUEIO }
        : etapa === "pauta" ? entrarEm(card, comDesigner, agora) : {};
      return plano(cardMuda, pedido.status === "queued" ? { status: "in_progress" } : null);
    }

    case "entregue": {
      const cardMuda: Record<string, unknown> = {};
      if (!card.designerDeliveredAt) {
        cardMuda.designer_delivered_at = agora;
        if (acao.quem) cardMuda.designer_delivered_by = acao.quem;
      }
      if (card.alteracaoPendenteEm) { cardMuda.alteracao_pendente_em = null; cardMuda.alteracao_motivo = null; }
      // A entrega leva o card pra Revisão interna — só se ele ainda estava antes dela. Card que o
      // time já tinha levado adiante (agendado, com o cliente) não volta.
      if (etapa === "pauta" || etapa === "com_designer") {
        Object.assign(cardMuda, entrarEm(card, statusDaEtapa("revisao"), agora), bloqueado ? LIMPA_BLOQUEIO : {});
      }
      if (acao.arteNova) Object.assign(cardMuda, quedaPelaArteNova(card, agora));
      return plano(cardMuda, pedidoAberto(pedido) ? { status: "done" } : null);
    }

    case "pedir_alteracao": {
      const motivo = acao.motivo.trim();
      if (!motivo) return recusa(400, "Diga o que precisa mudar na arte.");
      const cardMuda: Record<string, unknown> = {
        ...entrarEm(card, comDesigner, agora),
        ...(bloqueado ? LIMPA_BLOQUEIO : {}),
        alteracao_pendente_em: agora,
        // Pedido que chega com outro ainda pendente SOMA (25/11/2026, 2.10): trocar perdia o primeiro.
        alteracao_motivo: somarMotivo({ motivo: card.alteracaoMotivo, em: card.alteracaoPendenteEm }, { motivo, quem: acao.quem, em: agora }),
        // A entrega anterior deixa de valer: sem isso a vigilância parava de cobrar o designer, o
        // portal mostrava a arte velha como "nova" e o Início dizia "arte pronta, falta postar".
        // O histórico das versões fica em creative_deliveries.
        designer_delivered_at: null,
        designer_delivered_by: null,
        social_confirmed_at: null,
        social_confirmed_by: null,
        client_approved_at: null,
        // 24/10/2026 (2.8): voltar pro designer tira as marcas de Agendado/No ar — senão o PDF ao
        // cliente e o portal contavam como publicado um card que voltou a ser refeito.
        ...MARCAS_DE_AGENDADO,
        ...MARCAS_DE_NO_AR,
      };
      const mudaPedido: MudancaNoPedido | null = !pedido ? { criar: true, status: "queued" }
        : pedido.status === "done" ? { status: "in_progress" } : null;
      return plano(cardMuda, mudaPedido);
    }

    case "bloquear": {
      const motivo = acao.motivo.trim();
      if (!motivo) return recusa(400, "Diga o que está faltando para fazer a arte.");
      if (etapa !== "pauta" && etapa !== "com_designer") {
        return recusa(409, "Só dá pra devolver um card que ainda está com o designer.");
      }
      return plano({
        ...entrarEm(card, "blocked", agora),
        blocked_reason: motivo.slice(0, 500),
        blocked_by: acao.quem ?? null,
        blocked_at: agora,
      }, null);
    }

    case "desbloquear": {
      if (!bloqueado) return plano({}, null);
      return plano({ ...entrarEm(card, comDesigner, agora), ...LIMPA_BLOQUEIO }, null);
    }

    case "soltar": {
      if (!pedido) return recusa(409, "Este card não tem pedido de arte.");
      if (pedido.status === "done") return recusa(409, "Esta arte já foi entregue — não dá para devolver à fila.");
      return plano({}, pedido.status === "in_progress" ? { status: "queued" } : null);
    }

    case "cancelar_pedido": {
      if (!pedido) return recusa(409, "Este card não tem pedido de arte.");
      if (pedido.status === "done") return recusa(409, "O pedido já foi entregue — não dá pra cancelar.");
      return plano({
        ...entrarEm(card, statusDaEtapa("pauta"), agora),
        ...LIMPA_BLOQUEIO,
        design_request_id: null,
        alteracao_pendente_em: null,
        alteracao_motivo: null,
      }, { apagar: true });
    }
  }
}

/**
 * D6 (dono, 25/11/2026): trocar arte já conferida ou aprovada derruba conferência e aprovação e volta à Revisão interna.
 * Antes a versão nova herdava o aceite da anterior e ia ao ar sem ninguém ver.
 *
 * Pela DATA, não por "é a primeira vez": cai o que é anterior à entrega gravada. Assim repetir a chamada (rede caiu
 * depois da gravação) refaz o que faltou e não derruba a conferência feita depois. No ar não volta: o post já saiu.
 */
export function quedaPelaArteNova(card: CardDesign, agora: string): Record<string, unknown> {
  const ms = (t?: string | null) => (t ? new Date(t).getTime() : NaN);
  const entrega = ms(card.designerDeliveredAt);
  const etapa = etapaDoStatus(card.status);
  if (Number.isNaN(entrega) || etapa === "no_ar") return {};
  const antes = (t?: string | null) => !!t && !(ms(t) >= entrega);
  const cai: Record<string, unknown> = {};
  if (antes(card.socialConfirmedAt)) Object.assign(cai, { social_confirmed_at: null, social_confirmed_by: null });
  if (antes(card.clientApprovedAt)) cai.client_approved_at = null;
  if (etapa === "com_cliente" || etapa === "agendado") {
    const entrou = card.columnEnteredAt?.[card.status] ?? card.statusChangedAt;
    if (!(ms(entrou) >= entrega)) Object.assign(cai, entrarEm(card, statusDaEtapa("revisao"), agora), MARCAS_DE_AGENDADO);
  }
  return cai;
}

/** Antes de trocar a arte: o que vai cair. null = nada. A tela avisa ANTES do clique (D6). */
export function avisoAntesDeTrocar(card: { status: StatusDoCard; designerDeliveredAt?: string | null; socialConfirmedAt?: string | null; clientApprovedAt?: string | null }): string | null {
  const etapa = etapaDoStatus(card.status);
  if (etapa === "no_ar") return "O post já está no ar: a arte nova fica guardada no card, mas não muda o que foi publicado.";
  const cai = [card.socialConfirmedAt ? "a conferência do social" : null, card.clientApprovedAt ? "a aprovação do cliente" : null].filter(Boolean).join(" e ");
  const volta = etapa === "com_cliente" || etapa === "agendado";
  if (!cai && !volta) return null;
  return [
    cai ? `Entregar uma arte nova derruba ${cai}` : "Entregar uma arte nova",
    volta ? `${cai ? " e" : ""} devolve o card para ${infoEtapa("revisao").rotulo}` : "", ".",
    etapa === "agendado" ? " Se estava programado pelo Lone OS, o post não sai até alguém reconfirmar; se foi no mLabs ou no Business Suite, o social precisa trocar lá." : "",
  ].join("");
}

/** O que a arte nova derrubou, em palavras, para quem entregou e para o social. null = nada. */
export function fraseDaQueda(antes: { status?: unknown; social_confirmed_at?: unknown; client_approved_at?: unknown }, depois: { status?: unknown; social_confirmed_at?: unknown; client_approved_at?: unknown }): string | null {
  const caiu = [
    antes.social_confirmed_at && !depois.social_confirmed_at ? "a conferência do social" : null,
    antes.client_approved_at && !depois.client_approved_at ? "a aprovação do cliente" : null,
  ].filter(Boolean).join(" e ");
  const de = etapaDoStatus(antes.status as string);
  const voltou = (de === "com_cliente" || de === "agendado") && etapaDoStatus(depois.status as string) === "revisao";
  if (!caiu && !voltou) return null;
  const partes = [
    caiu ? `A arte mudou: ${caiu} ${caiu.includes(" e ") ? "deixaram" : "deixou"} de valer.` : "A arte mudou.",
    voltou ? `O card voltou de ${infoEtapa(de).rotulo} para ${infoEtapa("revisao").rotulo}.` : null,
    voltou && de === "agendado" ? "Se a versão anterior estava programada pelo Lone OS, ela não sai até alguém reconfirmar; se foi no mLabs ou no Business Suite, troque ou cancele lá." : null,
  ];
  return partes.filter(Boolean).join(" ");
}

// ─── Quem pode ───────────────────────────────────────────────────────────────

export type PapelProducao = "admin" | "manager" | "traffic" | "social" | "designer" | "comercial";

const QUEM_PODE: Record<TipoAcao, readonly PapelProducao[]> = {
  pedir_arte: ["admin", "manager", "social", "traffic", "designer"],
  iniciar: ["admin", "manager", "designer"],
  entregue: ["admin", "manager", "designer"],
  pedir_alteracao: ["admin", "manager", "social"],
  bloquear: ["admin", "manager", "designer"],
  desbloquear: ["admin", "manager", "social", "designer"],
  soltar: ["admin", "manager", "designer"],
  // Social e tráfego cancelam só o pedido que ninguém começou (ver podeCancelarPedido).
  cancelar_pedido: ["admin", "manager", "social", "traffic"],
};

export function papelPode(papel: string | null | undefined, acao: TipoAcao): boolean {
  return !!papel && (QUEM_PODE[acao] as readonly string[]).includes(papel);
}

const ehGestao = (papel: string | null | undefined) => papel === "admin" || papel === "manager";

/** Conferir, aprovar, recusar, agendar e publicar: social e gestão. Tráfego e designer não (4.12). */
export const podeConferir = (papel: string | null | undefined) => ehGestao(papel) || papel === "social";

/**
 * Quem cancela um pedido de arte, e quando.
 *
 * 24/10/2026 (auditoria de erro recuperável, 2.6): pedir arte por engano não tinha volta para o
 * social — só a gestão cancelava, e o card ficava na fila do designer até alguém da gestão ver.
 * Agora quem pediu (social, tráfego) desfaz sozinho enquanto o pedido está NA FILA: ninguém
 * começou, não há trabalho a perder. Depois que o designer pegou, só a gestão — aí cancelar joga
 * fora o trabalho de outra pessoa.
 */
export function podeCancelarPedido(papel: string | null | undefined, pedido: PedidoDesign | null | undefined): { ok: true } | { ok: false; motivo: string } {
  if (!pedido) return { ok: false, motivo: "Este card não tem pedido de arte." };
  if (pedido.status === "done") return { ok: false, motivo: "O pedido já foi entregue — não dá pra cancelar. Para mudar a arte, peça alteração." };
  if (ehGestao(papel)) return { ok: true };
  if (!papelPode(papel, "cancelar_pedido")) return { ok: false, motivo: "Seu perfil não cancela pedido de arte." };
  if (pedido.status !== "queued") {
    return { ok: false, motivo: "O designer já começou esta arte — agora só a gestão cancela o pedido. Se o pedido mudou, fale com o designer pelo card." };
  }
  return { ok: true };
}

/** Lê a ação que veio no corpo da requisição. null = inválida. */
export function lerAcao(bruto: unknown): AcaoDesign | null {
  if (!bruto || typeof bruto !== "object") return null;
  const a = bruto as Record<string, unknown>;
  const texto = (v: unknown) => (typeof v === "string" ? v : "");
  switch (a.tipo) {
    case "pedir_arte": return { tipo: "pedir_arte" };
    case "iniciar": return { tipo: "iniciar" };
    case "entregue": return { tipo: "entregue" };
    case "pedir_alteracao": {
      const categorias = Array.isArray(a.categorias) ? a.categorias.map(String).slice(0, 8) : [];
      return { tipo: "pedir_alteracao", motivo: texto(a.motivo), ...(categorias.length ? { categorias } : {}), ...(typeof a.causa === "string" ? { causa: a.causa } : {}) };
    }
    case "bloquear": return { tipo: "bloquear", motivo: texto(a.motivo) };
    case "desbloquear": return { tipo: "desbloquear" };
    case "soltar": return { tipo: "soltar" };
    case "cancelar_pedido": return { tipo: "cancelar_pedido" };
    default: return null;
  }
}

// ─── O arraste no quadro ─────────────────────────────────────────────────────

export type Movimento =
  | { tipo: "nada" }
  /** Troca de etapa sem arte envolvida — grava o status direto. */
  | { tipo: "status"; status: StatusDoCard }
  /** Passa pela transição de design (servidor). */
  | { tipo: "design"; acao: AcaoDesign }
  /** Precisa dos arquivos: abre o "Entregar arte". */
  | { tipo: "entregar" }
  /** Precisa do motivo: abre o "Pedir alteração". */
  | { tipo: "alteracao" }
  /** Sem arte entregue indo para Agendado ou No ar: confirma e diz por quê (post sem arte é legítimo). */
  | { tipo: "confirmar_sem_arte"; status: StatusDoCard }
  | { tipo: "recusar"; motivo: string };

/**
 * O que acontece quando alguém arrasta o card para `destino`.
 *
 * O designer mexe só no trecho dele (puxar da Pauta, entregar). O resto do time move livremente,
 * menos onde isso deixaria o pedido de arte mentindo: tirar do designer um pedido aberto, ou passar
 * da etapa de design sem a arte entregue.
 */
export function planejarMovimento(
  card: CardDesign,
  pedido: PedidoDesign | null,
  destino: Etapa,
  papel: string | null | undefined,
): Movimento {
  const origem = etapaDoStatus(card.status);
  if (origem === destino) return { tipo: "nada" };
  if (card.archivedAt) return { tipo: "recusar", motivo: "Card arquivado — desarquive antes de mover." };

  const estado = estadoDoDesign(card, pedido);
  const entregue = estado === "entregue";
  const ordemDestino = infoEtapa(destino).ordem;
  const depoisDoDesign = ordemDestino > infoEtapa("com_designer").ordem;

  if (papel === "designer") {
    if (origem === "pauta" && destino === "com_designer") return { tipo: "design", acao: { tipo: "pedir_arte" } };
    if (origem === "com_designer" && destino === "revisao") {
      return entregue ? { tipo: "status", status: statusDaEtapa("revisao") } : { tipo: "entregar" };
    }
    return { tipo: "recusar", motivo: origem === "com_designer" || origem === "pauta"
      ? "Do designer, o card sai pela entrega da arte — daí em diante quem move é o social."
      : "Daqui em diante quem move é o social. Para refazer a arte, use \"Trocar arte\" no card." };
  }

  // Sair da Revisão para a frente carimba a conferência; do cliente para Agendado, o aceite. É decisão do social.
  if (papel === "traffic" && ordemDestino > infoEtapa("revisao").ordem) {
    return { tipo: "recusar", motivo: "Quem confere a arte, manda ao cliente e agenda é o social." };
  }

  if (destino === "com_designer") {
    if (origem === "pauta") {
      if (!card.dueDate && !pedidoAberto(pedido)) {
        return { tipo: "recusar", motivo: "Falta a data de postagem — é o prazo que o designer e o CS usam. Abra o card e preencha." };
      }
      return { tipo: "design", acao: { tipo: "pedir_arte" } };
    }
    return { tipo: "alteracao" };
  }

  if (origem === "com_designer" && pedidoAberto(pedido) && !entregue) {
    if (destino === "pauta") {
      // Voltar pra Pauta = cancelar o pedido. Na fila, quem pediu desfaz; começado, só a gestão (2.6).
      const pode = podeCancelarPedido(papel, pedido);
      return pode.ok ? { tipo: "design", acao: { tipo: "cancelar_pedido" } } : { tipo: "recusar", motivo: pode.motivo };
    }
    if (depoisDoDesign) {
      return papel === "admin" || papel === "manager"
        ? { tipo: "entregar" }
        : { tipo: "recusar", motivo: "A arte ainda não foi entregue — quem entrega é o designer, pelo \"Entregar arte\"." };
    }
  }

  // 4.7: pular para Agendado ou No ar sem arte pergunta uma vez. De Agendado para No ar já foi perguntado.
  if (!entregue && ordemDestino >= infoEtapa("agendado").ordem && infoEtapa(origem).ordem < infoEtapa("agendado").ordem) {
    return { tipo: "confirmar_sem_arte", status: statusDaEtapa(destino) };
  }

  return { tipo: "status", status: statusDaEtapa(destino) };
}

/** Para onde vai o "Aprovar" (4.4): da revisão, para o cliente; com o cliente, é o aceite dele. null = não é hora. */
export function destinoDaAprovacao(status: string | null | undefined): Etapa | null {
  const e = etapaDoStatus(status);
  return e === "revisao" ? "com_cliente" : e === "com_cliente" ? "agendado" : null;
}

/** A pessoa decidiu olhando ESTA entrega? Arte nova no meio: confere de novo antes (4.6). */
export function mesmaEntrega(vista: string | null | undefined, atual: string | null | undefined): boolean {
  if (!vista || !atual) return !vista === !atual;
  return new Date(vista).getTime() === new Date(atual).getTime();
}

/**
 * A troca de etapa desfaz a aprovação do cliente?
 *
 * 21/10/2026 (auditoria de erro recuperável, 2.4): o agente marcava "Cliente aprovou" e movia para
 * Agendado; quando era a arte errada, o comentário dizia "é só voltar o status" — mas voltar não
 * limpava `client_approved_at` e o selo "Cliente aprovou — pode agendar/postar!" ficava no card.
 *
 * - Antes de "Com o cliente" não existe aprovação possível (o cliente não viu a arte).
 * - Voltar de Agendado/No ar para "Com o cliente" é dizer que a arte espera o cliente de novo.
 *   (Ir PARA a frente até "Com o cliente" não mexe: o portal aprova sem mover o card.)
 */
export function trocaDesfazAprovacao(de: string | null | undefined, para: string | null | undefined): boolean {
  const ordem = (s: string | null | undefined) => infoEtapa(etapaDoStatus(s)).ordem;
  const oPara = ordem(para);
  if (oPara < infoEtapa("com_cliente").ordem) return true;
  return oPara < infoEtapa("agendado").ordem && oPara < ordem(de);
}

/**
 * Campos que acompanham uma troca SIMPLES de etapa (sem arte envolvida), em camelCase para o store.
 * Sair da Revisão interna para a frente é o social dizendo "conferi": marca a arte como confirmada.
 */
export function camposDaTroca(
  card: { status: StatusDoCard; columnEnteredAt?: Record<string, string> | null; socialConfirmedAt?: string | null; scheduledAt?: string | null; publishVerifiedAt?: string | null; designerDeliveredAt?: string | null; clientApprovedAt?: string | null },
  status: StatusDoCard,
  quem: string,
  agora: string,
): Record<string, unknown> {
  const campos: Record<string, unknown> = {
    status,
    statusChangedAt: agora,
    columnEnteredAt: { ...(card.columnEnteredAt ?? {}), [status]: agora },
  };
  const de = etapaDoStatus(card.status), para = etapaDoStatus(status);
  if (estaBloqueado(card.status)) Object.assign(campos, { blockedReason: null, blockedBy: null, blockedAt: null });
  if (de === "revisao" && infoEtapa(para).ordem > infoEtapa("revisao").ordem && card.designerDeliveredAt && !card.socialConfirmedAt) {
    Object.assign(campos, { socialConfirmedAt: agora, socialConfirmedBy: quem });
  }
  if (card.clientApprovedAt && trocaDesfazAprovacao(card.status, status)) campos.clientApprovedAt = null;
  if (para === "agendado" && !card.scheduledAt) campos.scheduledAt = agora;
  if (para === "no_ar" && !card.publishVerifiedAt) Object.assign(campos, { publishVerifiedAt: agora, publishVerifiedBy: quem });
  // 24/10/2026 (auditoria de erro recuperável, 2.8): voltar de etapa deixava "No ar" e "Agendado"
  // marcados — o PDF ao cliente e o portal contavam como publicado um card que tinha voltado para
  // a Revisão. A marca só vale enquanto o card está naquela etapa (ou depois dela).
  const ordemPara = infoEtapa(para).ordem;
  if (card.scheduledAt && ordemPara < infoEtapa("agendado").ordem) campos.scheduledAt = null;
  if (card.publishVerifiedAt && ordemPara < infoEtapa("no_ar").ordem) Object.assign(campos, { publishVerifiedAt: null, publishVerifiedBy: null });
  return campos;
}

/** As mesmas, nas colunas do banco — o servidor é quem carimba (4.4). */
export function colunasDaTroca(card: Record<string, unknown>, status: StatusDoCard, quem: string, agora: string): Record<string, unknown> {
  const campos = camposDaTroca({
    status: card.status as StatusDoCard, columnEnteredAt: card.column_entered_at as Record<string, string> | null,
    socialConfirmedAt: card.social_confirmed_at as string | null, scheduledAt: card.scheduled_at as string | null,
    publishVerifiedAt: card.publish_verified_at as string | null, designerDeliveredAt: card.designer_delivered_at as string | null,
    clientApprovedAt: card.client_approved_at as string | null,
  }, status, quem, agora);
  return Object.fromEntries(Object.entries(campos).map(([k, v]) => [k.replace(/[A-Z]/g, (l) => `_${l.toLowerCase()}`), v]));
}

// ─── O aviso depois de pedir a arte ──────────────────────────────────────────

export interface AvisoDoPedido {
  tom: "sucesso" | "aviso";
  texto: string;
}

/**
 * O que a tela diz depois do "Pedir arte".
 *
 * 24/10/2026 (auditoria de erro recuperável, 2.12): a tela dizia "foi pro designer" mesmo quando o
 * pedido nascia SEM DONO (cliente sem designer na ficha e nenhum designer ativo para receber) — o
 * pedido ficava no quadro "(sem designer)", que ninguém abre. Agora diz que ficou sem designer e o
 * que fazer. Quando o sistema escolheu o dono por histórico ou carga, diz para quem foi.
 */
export function avisoDoPedidoDeArte(p: {
  titulo: string;
  cliente?: string | null;
  semDesigner?: boolean | null;
  designer?: string | null;
  atribuicao?: "carteira" | "historico" | "carga" | null;
}): AvisoDoPedido {
  const t = `"${p.titulo}"`;
  if (p.semDesigner) {
    return {
      tom: "aviso",
      texto: `${t} entrou na etapa do designer, mas ficou SEM DESIGNER — ninguém vai ver na fila. Escolha quem faz: defina o designer na ficha${p.cliente ? ` de ${p.cliente}` : " do cliente"} ou peça para um designer assumir no card.`,
    };
  }
  if (p.designer && (p.atribuicao === "historico" || p.atribuicao === "carga")) {
    const porque = p.atribuicao === "historico" ? "é quem já faz as artes desse cliente" : "está com menos demanda aberta";
    return { tom: "sucesso", texto: `${t} foi pro quadro do ${p.designer}, que ${porque} (o cliente não tem designer na ficha).` };
  }
  return { tom: "sucesso", texto: p.designer ? `${t} foi pro designer (${p.designer}).` : `${t} foi pro designer.` };
}
