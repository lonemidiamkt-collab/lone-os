// lib/cs/evento.ts — detecta quando o CLIENTE menciona uma DATA/EVENTO FUTURO que a equipe precisa
// lembrar (promoção, liquidação, lançamento, evento, data especial com dia marcado). Vira um lembrete
// no calendário do social responsável, com aviso faltando 5 e 2 dias. Provider: MODELO_RAPIDO.
//
// QUEM FAZ A CONTA DO CALENDÁRIO (30/11/2026). Até aqui a IA recebia "HOJE: segunda, 2026-11-16" e
// devolvia a data pronta — e errava o calendário. Em produção (cs_client_events):
//   • segunda 16/11, "Sexta feira 7:30 as 13hs"   → gravou 18/11, uma QUARTA (a sexta era 20/11);
//   • terça 10/11, "Entre sábado e domingo"       → gravou 12/11, uma QUINTA (o sábado era 14/11);
//   • "Black Friday" em seis mensagens            → gravou 25/11 e 26/11 (foi sexta, 27/11).
// Agora a IA só decide SE é evento, dá o título e COPIA o trecho que diz o dia ("sexta feira",
// "dia 23", "Black Friday"). O dia sai de `lerDia`, no calendário de São Paulo. A data que a IA
// sugere só vale quando o código não reconhece o trecho E o número do dia está nele — senão, sem
// dia confiável, não vira evento (perder um lembrete custa menos que lembrar no dia errado).

import { MODELO_RAPIDO } from "@/lib/ai/modelos";
import { chatJson, type OpenAiResult } from "@/lib/ai/openai";
import { componentesSP, somarDias } from "@/lib/prospeccao/tempo";
import { lerDia } from "./parse-horario";

export interface EventoOutput {
  is_evento: boolean;
  titulo: string;      // "Promoção de 15%"
  descricao: string;   // detalhes do que foi dito
  /** O pedaço da mensagem que diz o dia, copiado como está ("sexta feira", "dia 23", "Black Friday"). */
  trecho_data: string;
  data: string;        // YYYY-MM-DD sugerido pela IA (só desempate — ver resolverDataDoEvento)
}

// Pré-filtro barato: só chama a IA se a mensagem CHEIRAR a data/evento (economiza tokens).
const RX_DATA = /\b(dia\s*\d{1,2}|\d{1,2}\/\d{1,2}|promoç|promocao|liquidaç|liquidacao|black\s*friday|lançament|lancament|inaugura|evento|feriado|semana que vem|próxim|proxim|mês que vem|mes que vem|no dia|amanhã|amanha|segunda|terça|terca|quarta|quinta|sexta|sábado|sabado|domingo|janeiro|fevereiro|março|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b/i;
export function pareceTerData(text: string): boolean {
  return RX_DATA.test(text || "");
}

const SCHEMA: Record<string, unknown> = {
  type: "object", additionalProperties: false,
  required: ["is_evento", "titulo", "descricao", "trecho_data", "data"],
  properties: {
    is_evento: { type: "boolean", description: "true SÓ se o cliente citou uma DATA/EVENTO FUTURO concreto (com dia identificável)" },
    titulo: { type: "string", description: "título curto do evento, ex.: 'Promoção de 15%'" },
    descricao: { type: "string", description: "o que o cliente disse, resumido" },
    trecho_data: { type: "string", description: "o trecho EXATO da mensagem que diz o dia, copiado como está (ex.: 'sexta feira', 'dia 23', '12/12', 'Black Friday'). Vazio se não houver." },
    data: { type: "string", description: "data do evento em YYYY-MM-DD, pelo CALENDÁRIO informado. Vazio se não der pra saber o dia." },
  },
};

const SYSTEM = `Você identifica se um cliente de agência MENCIONOU uma DATA ou EVENTO FUTURO que a equipe
precisa LEMBRAR pra preparar conteúdo: promoção, liquidação, lançamento, inauguração, evento, data
especial, campanha com dia marcado.

- Em "trecho_data", COPIE da mensagem, sem mudar nada, as palavras que dizem o dia ("sexta feira",
  "dia 23", "do dia 23 ao dia 28", "12/12", "Black Friday"). É esse trecho que o sistema usa.
- Em "data", use o CALENDÁRIO informado (não calcule dia da semana de cabeça). Com um intervalo,
  a data é o PRIMEIRO dia.
- is_evento=true SÓ com dia identificável e no FUTURO. Se for pedido de arte comum, dúvida, papo,
  reclamação, comprovante/boleto, ou data vaga sem dia ("mês que vem a gente vê"), is_evento=false.
- NÃO invente data. Sem dia claro → is_evento=false, trecho_data e data vazios.
Responda APENAS no JSON do schema.`;

const NOMES_DIA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

/** Os próximos dias já com o dia da semana, calculados aqui — o modelo não faz conta de calendário. */
export function calendarioParaOModelo(agora: Date, dias = 14): string {
  const linhas: string[] = [];
  for (let i = 0; i < dias; i++) {
    const c = componentesSP(somarDias(agora, i));
    const rotulo = i === 0 ? " (hoje)" : i === 1 ? " (amanhã)" : "";
    linhas.push(`${NOMES_DIA[c.diaSemana]} ${c.ymd}${rotulo}`);
  }
  return linhas.join("\n");
}

/**
 * O dia do evento, decidido pelo código. Devolve null quando não há dia confiável ou quando ele
 * não está no futuro.
 */
export function resolverDataDoEvento(
  ev: Pick<EventoOutput, "trecho_data" | "data">,
  agora: Date,
): { ymd: string; fonte: "codigo" | "ia" } | null {
  const hoje = componentesSP(agora).ymd;
  const futuro = (ymd: string) => ymd > hoje;
  const trecho = (ev.trecho_data || "").trim();
  const lido = trecho ? lerDia(trecho, agora, { comemorativas: true }) : null;
  if (lido) return futuro(lido.ymd) ? { ymd: lido.ymd, fonte: "codigo" } : null;
  // O código não reconheceu o trecho. A sugestão da IA só vale se o número do dia está nele
  // ("no próximo 12" → 12): é o mínimo para não gravar um dia que ninguém disse.
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ev.data || "");
  if (!m || !futuro(ev.data)) return null;
  const diaNum = String(parseInt(m[3], 10));
  return new RegExp(`(^|\\D)0?${diaNum}(\\D|$)`).test(trecho) ? { ymd: ev.data, fonte: "ia" } : null;
}

/** `agora` é o instante real (`new Date()`); o calendário é montado no fuso de São Paulo. */
export async function detectarEventoFuturo(text: string, agora: Date = new Date()): Promise<OpenAiResult<EventoOutput>> {
  const c = componentesSP(agora);
  const user = `HOJE: ${NOMES_DIA[c.diaSemana]}, ${c.ymd}\n\nCALENDÁRIO (próximos dias):\n${calendarioParaOModelo(agora)}\n\n`
    + `Mensagem do cliente:\n"${text.slice(0, 800)}"\n\nExtraia o evento futuro (JSON).`;
  return chatJson<EventoOutput>({
    origem: "cs:evento",
    model: MODELO_RAPIDO, schemaName: "cs_evento", schema: SCHEMA,
    maxTokens: 220, temperature: 0.2, system: SYSTEM, user,
  });
}
