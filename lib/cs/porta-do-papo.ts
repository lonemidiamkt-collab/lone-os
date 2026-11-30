// lib/cs/porta-do-papo.ts — QUANDO O LONINHO FALA NO GRUPO DO TIME, e quando ele cala.
//
// Roberto (11/09/2026): "o loninho também segue alucinando ainda em algumas conversas". Sete
// respostas em 22 minutos no grupo do time; cinco eram palpite ou filler. Rodrigo mandou um print
// dizendo "Está assim...ainda" e recebeu "pode ser que a atualização não rolou direito", depois
// "pode ser um bug mesmo", depois "pode ser que tá filtrando por responsável" — ninguém perguntou
// nada ao agente, e ele não tem como saber nada disso.
//
// A causa não era o prompt. Era a cadeia no inbound:
//   1. `emConversa` (janela de 5 min depois de uma resposta) contava como "chamado direto";
//   2. "chamado direto" DESLIGAVA os dois freios — o `ignorar` do modelo e o filtro de recibo
//      vazio só funcionavam quando NÃO era chamado direto;
//   3. cada resposta renovava a janela.
// Uma vez chamado pelo nome, por 5 minutos deslizantes o agente era OBRIGADO a responder tudo,
// sem poder ignorar nem calar. O "menos tagarela" já pedido antes tinha sido apertado na entrada
// e reaberto por trás.
//
// A regra aqui é pura e testável com as mensagens reais de hoje.

export interface SinaisDoPapo {
  /** A mensagem chama o agente pelo nome ("Lone", "Loninho"). Só isto abre os freios. */
  chamadoPeloNome: boolean;
  /** Dentro da janela aberta por um chamado pelo nome. Continua o papo, mas com os freios ligados. */
  continuacao: boolean;
  /** Pergunta operacional que o agente sabe responder (pendências, atrasos, entrega…). */
  perguntaOperacional: boolean;
}

export interface VeredictoDoModelo {
  /** O modelo achou que a mensagem não era para ele. */
  ignorar: boolean;
  /** A resposta gerada é só cortesia sem conteúdo ("beleza, tamo junto"). */
  soRecibo: boolean;
  /** O modelo reconheceu uma tarefa como feita e o sistema a marcou. Isso vale confirmar sempre. */
  marcouTarefa: boolean;
}

/** A mensagem merece passar pelo modelo? (antes de gastar a chamada) */
export function deveOuvir(s: SinaisDoPapo): boolean {
  return s.chamadoPeloNome || s.continuacao || s.perguntaOperacional;
}

/**
 * Depois de o modelo responder: manda ou cala?
 *
 * Só o CHAMADO PELO NOME passa por cima do "ignorar" e do recibo vazio — foi a pessoa que pediu.
 * Continuação e pergunta operacional respeitam os dois: se o modelo disse "não era pra mim", cala;
 * se a resposta é "beleza, tamo junto", cala. Marcação de tarefa confirma sempre — é uma escrita
 * no sistema, e escrita sem confirmação é o que faz a pessoa marcar de novo.
 */
export function deveFalar(s: SinaisDoPapo, v: VeredictoDoModelo): boolean {
  if (v.marcouTarefa) return true;
  if (s.chamadoPeloNome) return true;
  if (v.ignorar) return false;
  if (v.soRecibo) return false;
  return true;
}

/**
 * A janela de continuação abre com o nome e NÃO desliza com as respostas do agente. Cinco minutos
 * cabem "e do Pedro?" três vezes; não cabem uma tarde inteira de "tamo junto".
 */
export const JANELA_CONTINUACAO_MS = 5 * 60 * 1000;

export function abreJanela(s: SinaisDoPapo): boolean {
  return s.chamadoPeloNome;
}

// ── FALAR DO LONINHO NÃO É FALAR COM O LONINHO ───────────────────────────────
//
// 30/11/2026, grupo do time, 11:16. Dois colegas combinando um relatório: "beleza, tem mais alguma?
// adiciona o loninho la" → "loninho ja ta la" → "[cliente A] e [cliente B]". Três respostas do
// agente em dois minutos ("Fala, beleza! Nada mais no momento", "Show, [colega]! Tô por aqui", e um
// status que ninguém pediu). O nome estava na frase, mas como ASSUNTO ("adiciona o loninho"), e o
// chamado pelo nome desliga os freios (`deveFalar`) e abre a janela de continuação.
//
// Quem fala COM alguém não põe artigo antes do nome: "Loninho, ..." ou "... loninho?". Quem fala
// DELE diz "o loninho", "do loninho", "pro loninho". O mesmo vale para "a Lone" e para os produtos
// com o nome da casa ("Lone OS", "Lone Academy", "Lone Growth"), que o diagnóstico de 25/11 já
// listou como falso chamado (E1).
//
// Só a decisão do PAPO usa esta régua. Os comandos ("Lone, roteiro pro X") continuam com a de
// sempre: um comando reconhecido é pedido explícito, e mudar a porta deles é outra frente (1-R).

const NOME = /\blon(?:e|inho|ezinho)\b/g;
const ANTES_EM_TERCEIRA_PESSOA = /(?:^|\s)(?:o|a|do|da|no|na|pro|pra|pelo|pela|ao|à|com\s+o|com\s+a|nosso|nossa|o\s+nosso|a\s+nossa|esse|essa|este|esta)\s+$/;
const DEPOIS_PRODUTO = /^\s*(?:os|academy|growth|m[íi]dia|midia)\b/;

/** A mensagem fala COM o agente (e não só DELE)? */
export function chamadoPeloNomeNoPapo(texto: string): boolean {
  const t = (texto || "").toLowerCase();
  for (const m of t.matchAll(NOME)) {
    const i = m.index ?? 0;
    const antes = t.slice(Math.max(0, i - 20), i);
    const depois = t.slice(i + m[0].length, i + m[0].length + 12);
    // Vírgula, "!" ou "?" logo depois é vocativo ("ô loninho, me ajuda", "o loninho?"): é chamado.
    const vocativo = /^\s*[,!?]/.test(depois);
    if (!vocativo && ANTES_EM_TERCEIRA_PESSOA.test(antes)) continue;
    if (DEPOIS_PRODUTO.test(depois)) continue;
    return true;
  }
  return false;
}
