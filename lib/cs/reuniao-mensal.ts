// O CICLO MENSAL DE REUNIÕES — quem já marcou, quem falta, e quando cobrar.
//
// PRA QUE (Roberto, 02/09): "meu time vai fazer reuniões mensais com os clientes. Todo dia quinze
// até o dia vinte e dois, eles têm que marcar a reunião com os clientes… a IA tem que lembrar ele
// de marcar essa reunião, ou já pode oferecer pra marcar. E aí o cliente marcando, ela já coloca
// na agenda desse social media, e lembra ele um dia antes, o horário antes."
//
// DECISÃO DE DESENHO: sem Google Calendar. Ele foi explícito ("não precisa nem colocar a API do
// Google"), e a decisão se sustenta sozinha — o compromisso já vive no banco, o lembrete já sai
// pelo WhatsApp que o time lê o dia inteiro, e uma integração OAuth a mais seria mais uma coisa
// para expirar sem avisar (como o token da Meta já faz).
//
// O CICLO, em quatro estados:
//   1. PENDENTE      — o mês virou e ninguém marcou nada com este cliente.
//   2. PROPOSTA      — alguém (time ou agente) sugeriu um horário; falta o cliente confirmar.
//   3. AGENDADA      — há data e hora combinadas. Entra na agenda e gera lembretes.
//   4. REALIZADA     — aconteceu. O resumo alimenta a ficha do cliente (lib/cs/reuniao.ts).
//
// A janela de agendamento (15 a 22) é sobre MARCAR, não sobre reunir: a reunião pode acontecer
// depois do dia 22. Confundir as duas coisas faria o sistema cobrar quem já marcou para o dia 25.
//
// DOIS RELÓGIOS (05/11/2026). `janelaDoMes` lê o calendário, então recebe o `spNow()`. Todo o resto
// faz conta com instantes (`decidirAcao`, `montarCobranca`, `lembretesDevidos`, `diasUteisEntre`) e
// recebe o relógio REAL, o `new Date()`. O `spNow()` é deslocado 3 horas no container em UTC: passado
// para `lembretesDevidos`, ele fez o lembrete de 1h da reunião das 10:00 sair às 12:00.

import { componentesSP, TZ } from "@/lib/prospeccao/tempo";
import { proximaExecucao } from "@/lib/automacoes/cron";

// Os estados. `ofertada` e `aguardando_social` existem por causa da negociação em três vias que o
// Roberto desenhou: nada entra na agenda de alguém sem essa pessoa ter dito sim.
export type EstadoReuniao =
  | "pendente"            // o mês virou e ninguém marcou nada
  | "ofertada"            // o agente ofereceu horários ao cliente e espera resposta
  | "proposta"            // o cliente disse um horário
  | "aguardando_social"   // falta o responsável dizer se pode
  | "agendada"            // os dois aceitaram
  | "realizada"
  | "cancelada";

export const DIA_ABRE = 15;
export const DIA_FECHA = 22;

/** Máximo de ofertas do agente ao cliente. Roberto: "ele pode tentar marcar duas vezes. Se ele
 *  não conseguir, ele vai lá no grupo equipe e solicita pro social media negociar." */
export const MAX_TENTATIVAS = 2;

/** Dias corridos que o cliente tem para responder a uma oferta antes da próxima tentativa. */
export const ESPERA_CLIENTE_DIAS = 2;

/** Dias ÚTEIS que o social tem para confirmar um horário proposto pelo cliente. */
export const ESPERA_SOCIAL_DIAS_UTEIS = 1;

/** Hora (em SP) em que a oferta do dia sai. Roberto: "pode mandar todo dia oito horas da manhã". */
export const HORA_OFERTA = 8;

const ehFimDeSemana = (d: Date) => d.getDay() === 0 || d.getDay() === 6;

/**
 * O primeiro dia ÚTIL a partir de uma data (inclusive).
 *
 * Roberto: "ele tem que verificar se o dia quinze é um domingo, é um sábado; se for, então ele
 * manda no dia dezoito" — ou seja, a janela abre no dia 15 do calendário, mas a primeira ação
 * acontece no primeiro dia de trabalho. Mandar oferta de reunião no sábado não é só inútil: some
 * no fim de semana e o cliente vê na segunda junto de tudo o mais.
 */
export function primeiroDiaUtil(d: Date): Date {
  const out = new Date(d);
  while (ehFimDeSemana(out)) out.setDate(out.getDate() + 1);
  return out;
}

export interface JanelaCiclo {
  /** "2026-09" — o mês de referência do ciclo. */
  mes: string;
  abre: string;   // YYYY-MM-DD — sempre um dia útil
  fecha: string;  // YYYY-MM-DD — sempre um dia útil
  /** true entre a abertura e o fechamento, e só em dia útil. */
  aberta: boolean;
  /** Dias que faltam para fechar. Negativo = já fechou. */
  diasParaFechar: number;
  /** Por que a abertura mudou, quando mudou — para a mensagem poder explicar. */
  ajuste?: string;
}

const p2 = (n: number) => String(n).padStart(2, "0");

const ymdLocal = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

/**
 * A janela do mês corrente, ajustada para dias úteis.
 *
 * Abre no dia 15 — ou no primeiro dia útil seguinte, se o 15 cair no fim de semana. Fecha no dia
 * 22 — ou no último dia útil ANTES dele, pelo mesmo motivo ao contrário: um prazo que termina no
 * sábado termina, na prática, na sexta.
 */
export function janelaDoMes(agora: Date): JanelaCiclo {
  const ano = agora.getFullYear();
  const mes = agora.getMonth();

  const abreBruto = new Date(ano, mes, DIA_ABRE);
  const abre = primeiroDiaUtil(abreBruto);

  // O fechamento anda para TRÁS: prazo que cai no sábado vence na sexta.
  const fecha = new Date(ano, mes, DIA_FECHA);
  while (ehFimDeSemana(fecha)) fecha.setDate(fecha.getDate() - 1);

  const hoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
  const dentro = hoje >= new Date(abre.getFullYear(), abre.getMonth(), abre.getDate())
    && hoje <= new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate());

  const ajuste = abreBruto.getDate() !== abre.getDate()
    ? `dia ${DIA_ABRE} caiu ${abreBruto.getDay() === 6 ? "sábado" : "domingo"}, começou dia ${abre.getDate()}`
    : undefined;

  return {
    mes: `${ano}-${p2(mes + 1)}`,
    abre: ymdLocal(abre),
    fecha: ymdLocal(fecha),
    // Fim de semana no meio da janela não é dia de trabalho: o agente fica quieto.
    aberta: dentro && !ehFimDeSemana(agora),
    diasParaFechar: Math.round((fecha.getTime() - hoje.getTime()) / 86400000),
    ajuste,
  };
}

export interface ClienteCiclo {
  clientId: string;
  cliente: string;
  responsavel: string | null;
  estado: EstadoReuniao;
  /** Quando está agendada. */
  quando: string | null;
  /** Quando alguém propôs mas o cliente não confirmou. */
  propostoEm: string | null;
  /** Quantas vezes o agente já ofereceu horário a este cliente neste ciclo. */
  tentativas?: number;
  /** Quando a última oferta saiu — conta o prazo de resposta do cliente. */
  ofertadoEm?: string | null;
  /** Quando o horário do cliente foi levado ao social — conta o prazo dele. */
  perguntadoAoSocialEm?: string | null;
  /** Quem deu o último horário. "social" = a contraproposta está com o CLIENTE. */
  propostoLado?: string | null;
}

// ── O QUE FAZER COM CADA CLIENTE, AGORA ──────────────────────────────────

export type Acao =
  | { tipo: "ofertar"; tentativa: number }
  | { tipo: "reofertar"; tentativa: number; diasEsperando: number }
  | { tipo: "passar_pro_social"; motivo: string }
  | { tipo: "cobrar_social"; diasEsperando: number }
  | { tipo: "nada" };

/** O dia de SP de um instante, como número de dias: a diferença entre dois é o calendário. */
const diaSP = (d: Date) => {
  const c = componentesSP(d);
  return Date.UTC(c.ano, c.mes - 1, c.dia) / 86400000;
};

/** Dias de calendário entre dois instantes, em SP. */
export const diasCorridosEntre = (de: Date, ate: Date) => diaSP(ate) - diaSP(de);

/** Dias ÚTEIS entre dois instantes, no calendário de SP. Fim de semana não conta contra ninguém. */
export function diasUteisEntre(de: Date, ate: Date): number {
  let n = 0;
  for (let d = diaSP(de) + 1; d <= diaSP(ate); d++) {
    const semana = new Date(d * 86400000).getUTCDay();
    if (semana !== 0 && semana !== 6) n++;
  }
  return n;
}

/**
 * A decisão, cliente a cliente.
 *
 * Regras que o Roberto definiu:
 *   • o agente oferece no máximo DUAS vezes;
 *   • esgotadas as tentativas, ele "vai lá no grupo equipe e solicita pro social media negociar";
 *   • o cliente tem 2 dias corridos para responder a uma oferta;
 *   • o social tem 1 dia útil para confirmar o horário que o cliente pediu.
 *
 * Só devolve ação em dia útil e dentro da janela — fora disso, o agente não fala com cliente.
 * `agora` é o instante real.
 */
export function decidirAcao(c: ClienteCiclo, janela: JanelaCiclo, agora: Date): Acao {
  if (!janela.aberta) return { tipo: "nada" };

  const tentativas = c.tentativas ?? 0;

  switch (c.estado) {
    case "pendente":
      return { tipo: "ofertar", tentativa: 1 };

    case "ofertada": {
      if (!c.ofertadoEm) return { tipo: "nada" };
      // Dias de calendário, não períodos de 24h: a oferta sai às 8h e pouco e a rodada de dois dias
      // depois às 8h em ponto, que dá 47h59. Contando horas, o "2 dias" do Roberto virava 3.
      const dias = diasCorridosEntre(new Date(c.ofertadoEm), agora);
      if (dias < ESPERA_CLIENTE_DIAS) return { tipo: "nada" };
      // Silêncio depois de duas ofertas não é problema de mensagem — é conversa que precisa de
      // gente. O agente sai do meio em vez de insistir numa terceira.
      if (tentativas >= MAX_TENTATIVAS) {
        return { tipo: "passar_pro_social", motivo: `${tentativas} ofertas sem resposta em ${dias} dias` };
      }
      return { tipo: "reofertar", tentativa: tentativas + 1, diasEsperando: dias };
    }

    case "proposta":
    case "aguardando_social": {
      // O cliente já disse um horário; falta o social confirmar. Aqui a espera é em dias ÚTEIS:
      // cobrar segunda por algo pedido na sexta seria contar o fim de semana contra a pessoa.
      // Com a contraproposta na mesa quem deve resposta é o cliente. Cobrar o social aqui faria ele
      // responder "ok" e fechar um horário que o cliente ainda não aceitou.
      if (c.propostoLado === "social") return { tipo: "nada" };
      const desde = c.perguntadoAoSocialEm ?? c.propostoEm;
      if (!desde) return { tipo: "nada" };
      const uteis = diasUteisEntre(new Date(desde), agora);
      return uteis >= ESPERA_SOCIAL_DIAS_UTEIS
        ? { tipo: "cobrar_social", diasEsperando: uteis }
        : { tipo: "nada" };
    }

    default:
      return { tipo: "nada" };   // agendada, realizada, cancelada
  }
}

export interface CobrancaCiclo {
  /** A quem cobrar. */
  pessoa: string;
  pendentes: string[];
  propostasSemResposta: { cliente: string; diasEsperando: number }[];
  agendadas: number;
  /** Sobe conforme a janela se aproxima do fim: 1 lembrete, 2 cobrança, 3 último dia. */
  intensidade: 1 | 2 | 3;
}

/**
 * O que cobrar de cada pessoa, e com que força.
 *
 * A intensidade sobe com a proximidade do dia 22 — não com o número de pendências. Cobrar forte no
 * dia 15 ensina o time a ignorar; cobrar fraco no dia 22 deixa o mês passar.
 */
export function montarCobranca(clientes: ClienteCiclo[], janela: JanelaCiclo, agora: Date): CobrancaCiclo[] {
  const intensidade: 1 | 2 | 3 = janela.diasParaFechar <= 0 ? 3 : janela.diasParaFechar <= 2 ? 2 : 1;

  const porPessoa = new Map<string, ClienteCiclo[]>();
  for (const c of clientes) {
    const k = c.responsavel?.trim() || "sem responsável";
    (porPessoa.get(k) ?? porPessoa.set(k, []).get(k)!).push(c);
  }

  const out: CobrancaCiclo[] = [];
  for (const [pessoa, cs] of porPessoa) {
    const pendentes = cs.filter((c) => c.estado === "pendente").map((c) => c.cliente);
    const propostas = cs.filter((c) => c.estado === "proposta" && c.propostoEm)
      .map((c) => ({
        cliente: c.cliente,
        diasEsperando: Math.floor((agora.getTime() - new Date(c.propostoEm as string).getTime()) / 86400000),
      }))
      // Proposta feita hoje não é cobrança — o cliente merece um dia para responder.
      .filter((x) => x.diasEsperando >= 1)
      .sort((a, b) => b.diasEsperando - a.diasEsperando);

    if (!pendentes.length && !propostas.length) continue;
    out.push({
      pessoa, pendentes, propostasSemResposta: propostas,
      agendadas: cs.filter((c) => c.estado === "agendada").length,
      intensidade,
    });
  }
  return out.sort((a, b) => b.pendentes.length - a.pendentes.length);
}

/** O texto da cobrança no grupo interno. Muda de tom com a intensidade. */
export function textoCobranca(c: CobrancaCiclo, janela: JanelaCiclo, mencao: string): string {
  const quem = mencao || c.pessoa;
  const l: string[] = [];

  const abertura = c.intensidade === 3
    ? `⏰ ${quem}, hoje é o último dia da janela de agendamento (${janela.fecha.slice(8, 10)}/${janela.fecha.slice(5, 7)}).`
    : c.intensidade === 2
      ? `📅 ${quem}, faltam ${janela.diasParaFechar} dia${janela.diasParaFechar === 1 ? "" : "s"} para fechar a janela das reuniões do mês.`
      : `📅 ${quem}, abriu a janela de marcar as reuniões do mês.`;
  l.push(abertura, "");

  if (c.pendentes.length) {
    l.push(`*${c.pendentes.length} sem reunião marcada:*`);
    l.push(c.pendentes.slice(0, 12).map((x) => `• ${x}`).join("\n"));
    if (c.pendentes.length > 12) l.push(`_…e mais ${c.pendentes.length - 12}_`);
    l.push("");
  }

  if (c.propostasSemResposta.length) {
    l.push(`*Esperando o cliente responder:*`);
    l.push(c.propostasSemResposta.slice(0, 6)
      .map((x) => `• ${x.cliente} — proposto há ${x.diasEsperando} dia${x.diasEsperando === 1 ? "" : "s"}`).join("\n"));
    l.push("");
  }

  if (c.agendadas) l.push(`✅ ${c.agendadas} já marcada${c.agendadas === 1 ? "" : "s"}.`);
  // Prometia "me chama que eu ofereço horário pro cliente" — e esse comando nunca existiu: a frase caía
  // no papo (30/11/2026). Agora aponta o que existe: o registro da reunião combinada.
  l.push("", `_Combinou com o cliente? Me avisa aqui que eu ponho na agenda e nos lembretes: “Lone, reunião do [cliente] quinta 15h”._`);
  return l.join("\n").trim();
}

// ── LEMBRETES ────────────────────────────────────────────────────────────
//
// "lembra ele um dia antes, o horário antes tal, de fazer essa reunião."

export type TipoLembrete = "vespera" | "uma_hora";

export interface Lembrete {
  tipo: TipoLembrete;
  clientId: string;
  cliente: string;
  responsavel: string | null;
  quando: string;
  /** Quanto falta, em minutos, na rodada que disparou. */
  faltamMin: number;
  /** Como dizer o dia na véspera: "amanhã", ou "segunda" quando a véspera útil é a sexta. */
  diaVespera: string;
}

/** Quanto falta, do jeito que se fala. O cron é de hora em hora, e nem toda reunião é em hora cheia. */
export function tempoQueFalta(faltamMin: number): string {
  const m = Math.round(faltamMin / 5) * 5;
  if (m >= 55 && m <= 65) return "uma hora";
  if (m > 65) return `1h${String(m - 60).padStart(2, "0")}`;
  return `${m} minutos`;
}

const diaDaSemana = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", { weekday: "long", timeZone: TZ }).replace("-feira", "");

/**
 * Quais reuniões merecem lembrete AGORA. `agora` é o instante REAL, nunca o `spNow()`.
 *
 * As janelas são estreitas de propósito e o cron roda de hora em hora: um "um dia antes" disparado
 * com 30h de antecedência não é lembrete, é ruído; e disparado com 2h já perdeu a função de dar
 * tempo de se preparar.
 *
 * A janela de 1h tem 60 minutos de largura porque o cron é de hora em hora. Com menos que isso
 * sobra buraco: de 45 a 90, a reunião das 10:40 tinha 100 min na rodada das 9h e 40 na das 10h, e
 * ninguém era lembrado. O limite de baixo garante que lembrete nenhum sai depois do início.
 */
export function lembretesDevidos(
  reunioes: { clientId: string; cliente: string; responsavel: string | null; quando: string; lembrouVespera: boolean; lembrouUmaHora: boolean }[],
  agora: Date,
): Lembrete[] {
  const out: Lembrete[] = [];
  for (const r of reunioes) {
    const t = new Date(r.quando).getTime();
    const faltamMin = (t - agora.getTime()) / 60000;
    // O cron não roda no fim de semana: a véspera da reunião de segunda é a sexta. Sem este ajuste,
    // reunião de segunda nunca recebia o lembrete da véspera.
    const sextaParaSegunda = componentesSP(agora).diaSemana === 5 && componentesSP(new Date(r.quando)).diaSemana === 1;
    const faltamUteis = sextaParaSegunda ? faltamMin - 48 * 60 : faltamMin;
    const base = {
      clientId: r.clientId, cliente: r.cliente, responsavel: r.responsavel, quando: r.quando,
      faltamMin, diaVespera: sextaParaSegunda ? diaDaSemana(r.quando) : "amanhã",
    };

    // Véspera: entre 20h e 28h antes — pega a rodada do dia anterior no mesmo horário.
    if (!r.lembrouVespera && faltamUteis >= 20 * 60 && faltamUteis <= 28 * 60) {
      out.push({ ...base, tipo: "vespera" });
    }
    // Uma hora antes: entre 30 e 90 minutos.
    if (!r.lembrouUmaHora && faltamMin >= 30 && faltamMin <= 90) {
      out.push({ ...base, tipo: "uma_hora" });
    }
  }
  return out;
}

// ── O LEMBRETE QUE SÓ REPETE A CONFIRMAÇÃO ───────────────────────────────
//
// 30/11/2026. Roberto: "o cliente marcou uma reunião para amanhã, ele manda que marcou e, logo
// embaixo, já manda o lembrete". Em produção, cinco vezes em seis semanas (sem nome de cliente):
//   • 22/10 09:57:26 "Reunião confirmada — sexta 23/10 10:15" → 10:00:10 "Lembrete: amanhã…" (2 min);
//   • 29/10 14:32 → 15:00 · 30/11 09:25 → 10:00 (duas reuniões) · 30/11 11:13 → 12:00.
// A conta estava certa (faltavam 20 a 28 horas, é "a véspera"), mas quem acabou de ler "confirmado
// para amanhã" não precisa ler "amanhã tem reunião" meia hora depois. Mensagem que parece repetida
// ensina o grupo a ignorar o Loninho, inclusive o lembrete que importa (o de uma hora antes).
//
// A regra:
//   • VÉSPERA só quando a confirmação saiu num DIA ANTERIOR ao do lembrete (calendário de SP). Se o
//     aviso foi hoje, o "amanhã tem reunião" já foi dito hoje.
//   • UMA HORA ANTES só quando a confirmação saiu há pelo menos 2 horas. Marcou às 12:10 para as
//     14:00? O "começa em uma hora" das 13:00 repetiria o que foi lido há 50 minutos.
// Vale por público: o cliente que não recebeu a confirmação (a pessoa marcou pela tela sem avisar o
// grupo dele) continua recebendo o lembrete — para ele, o lembrete é a primeira notícia.

/**
 * As mensagens que confirmam a marcação no grupo do CLIENTE (cs_outbound.origem): o convite e o
 * remarque da tela de Reuniões, o "📅 Confirmado!" da conversa e o "já está marcada".
 */
export const ORIGENS_CONFIRMACAO_CLIENTE = [
  "reuniao-convite-cliente", "reuniao-remarque-cliente", "cs-reuniao-fechada", "cs-reuniao-ja-marcada",
];

/** O mais recente de vários instantes ISO (nulos e inválidos ignorados). */
export function avisoMaisRecente(datas: (string | null | undefined)[]): string | null {
  let melhor: string | null = null;
  for (const d of datas) {
    if (!d || Number.isNaN(new Date(d).getTime())) continue;
    if (!melhor || new Date(d).getTime() > new Date(melhor).getTime()) melhor = d;
  }
  return melhor;
}

/** Mínimo entre a confirmação e o lembrete de uma hora antes. */
export const MIN_ENTRE_AVISO_E_LEMBRETE_H = 2;

/** Este lembrete só repetiria a confirmação que este público recebeu em `avisadoEm`? */
export function lembreteRepeteAviso(tipo: TipoLembrete, avisadoEm: string | null | undefined, agora: Date): boolean {
  if (!avisadoEm) return false;
  const t = new Date(avisadoEm);
  if (Number.isNaN(t.getTime()) || t.getTime() > agora.getTime()) return false;
  if (tipo === "vespera") return componentesSP(t).ymd === componentesSP(agora).ymd;
  return agora.getTime() - t.getTime() < MIN_ENTRE_AVISO_E_LEMBRETE_H * 3600_000;
}

// ── O QUE O CRON CONSEGUE LEMBRAR (01/12/2026) ──────────────────────────
//
// A auditoria de 01/12 achou a confirmação prometendo "aviso uma hora antes" para reunião que
// nunca recebe esse aviso. O cron dos lembretes roda de hora em hora, das 8h às 17h, de segunda a
// sexta (CRON_LEMBRETES, espelho do crontab do servidor), e a janela da "uma hora" é de 30 a 90
// minutos antes. Então:
//   • reunião das 8:00 às 8:30 → a primeira rodada do dia (8:00) já está a menos de 30 minutos;
//   • reunião depois das 18:30 → a última rodada (17:00) está a mais de 90 minutos;
//   • reunião no sábado ou no domingo → não há rodada nenhuma no dia.
// Escolha: a confirmação deixa de prometer o que não vai sair, em vez de mexer na janela do cron.
// A janela vive no crontab do servidor (fora do código), e abrir o cron às 7h faria a véspera de
// toda reunião cedo chegar ao grupo do cliente às 7h. Para o lembrete passar a sair nesses
// horários, o crontab precisaria ganhar rodadas às 7h e às 18h–19h de Brasília.
//
// Em vez de repetir a conta em outro lugar, a promessa SIMULA as rodadas do cron entre agora e a
// reunião com as mesmas regras do envio (`lembretesDevidos` + `lembreteRepeteAviso`). Se a janela
// ou o crontab mudarem, a promessa acompanha.

/** O crontab dos lembretes de reunião (UTC), igual a ops/crontab-producao.txt e ao registro da Central. */
export const CRON_LEMBRETES = "0 11-20 * * 1-5";

/** O cron começa com atraso de alguns segundos: a promessa só vale se o lembrete sair até 1 min depois da hora. */
const ATRASO_MAX_DO_CRON_MS = 60_000;

/** Quais lembretes vão mesmo sair para uma reunião marcada agora (as duas janelas, nas rodadas reais do cron). */
export function lembretesQueVaoSair(inicioIso: string, agora = new Date(), cron = CRON_LEMBRETES): { vespera: boolean; umaHora: boolean } {
  const out = { vespera: false, umaHora: false };
  const inicio = new Date(inicioIso);
  if (Number.isNaN(inicio.getTime()) || inicio.getTime() <= agora.getTime()) return out;
  const reuniao = {
    clientId: "simulacao", cliente: "", responsavel: null, quando: inicio.toISOString(),
    lembrouVespera: false, lembrouUmaHora: false,
  };
  const avisadoEm = agora.toISOString();
  // A véspera mais distante é a de segunda, lembrada na sexta: até ~76h antes. 4 dias cobrem com folga.
  let cursor = new Date(Math.max(agora.getTime(), inicio.getTime() - 4 * 86400_000));
  for (let voltas = 0; voltas < 200; voltas++) {
    const rodada = proximaExecucao(cron, cursor);
    if (rodada.getTime() >= inicio.getTime()) break;
    // Sai na hora cheia E com o atraso do cron: só conta se as duas pontas lembrarem.
    const sai = (t: Date) => new Set(lembretesDevidos([reuniao], t)
      .filter((l) => !lembreteRepeteAviso(l.tipo, avisadoEm, t))
      .map((l) => l.tipo));
    const naHora = sai(rodada);
    const atrasado = sai(new Date(rodada.getTime() + ATRASO_MAX_DO_CRON_MS));
    if (naHora.has("vespera") && atrasado.has("vespera")) out.vespera = true;
    if (naHora.has("uma_hora") && atrasado.has("uma_hora")) out.umaHora = true;
    cursor = rodada;
  }
  return out;
}

/**
 * O que a confirmação promete, conforme o que vai mesmo sair (`lembretesQueVaoSair`). Antes ela
 * dizia "aviso na véspera e uma hora antes" para uma reunião de amanhã — e a véspera era hoje — e
 * "uma hora antes" para reunião às 8:00, às 19:00 ou no sábado, que o cron nunca lembra.
 */
export function textoAvisosPrevistos(inicioIso: string, agora = new Date()): string {
  const { vespera, umaHora } = lembretesQueVaoSair(inicioIso, agora);
  if (vespera && umaHora) return "Aviso na véspera e uma hora antes.";
  if (vespera) return "Aviso na véspera.";
  return umaHora ? "Aviso uma hora antes." : "";
}

export function textoLembrete(l: Lembrete, quandoExtenso: string, mencao: string): string {
  const quem = mencao || l.responsavel || "";
  return l.tipo === "vespera"
    ? `📅 ${quem} ${l.diaVespera} tem reunião com *${l.cliente}* — ${quandoExtenso}.\n_Quer que eu prepare o briefing? Manda “Lone, prepara a reunião do ${l.cliente}”._`
    : `⏰ ${quem} reunião com *${l.cliente}* em ${tempoQueFalta(l.faltamMin)} (${quandoExtenso}).`;
}
