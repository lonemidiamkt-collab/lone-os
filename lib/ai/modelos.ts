// lib/ai/modelos.ts — o ÚNICO lugar que diz qual modelo da OpenAI cada tipo de tarefa usa.
//
// POR QUE (Plano Inteligência, leva 1-M, 25/11/2026). A OpenAI marcou o desligamento na API de
// gpt-4o e gpt-4o-mini em 14/01/2027, do gpt-4o-mini-tts em 06/01/2027 e do whisper-1 em 26/02/2027
// (developers.openai.com/api/docs/deprecations — conferir a página antes de trocar). O nome do modelo
// estava escrito arquivo a arquivo (~140 vezes em ~55 arquivos): trocar seria caçar string e esquecer
// alguma, e o agente esquecido pararia de responder no dia do desligamento.
//
// A TROCA (12/12/2026, branch ia/troca-modelos-openai). Substitutos lidos em 12/12 na página de
// desligamentos e na página de cada modelo: gpt-4o e gpt-4o-mini → gpt-6-luna (indicado pela OpenAI);
// gpt-4o-mini-tts → gpt-realtime-2.1-mini; whisper-1 → gpt-transcribe. Para o FORTE ficou o
// gpt-6.1-terra, um degrau acima do luna: é ele que escreve para cliente e lê arte, e ainda custa menos
// que o gpt-4o (US$ 1/5 contra 2,50/10 por 1M). A família 6 é de raciocínio; com `reasoning_effort:
// "none"` (ver limiteDeSaida) ela responde sem gastar o teto de saída pensando — os tetos curtos do
// código (30, 60, 120 tokens) continuam valendo. Conferir com o comparador (lib/ai/comparar.ts) antes
// do deploy. tests/modelos-num-lugar.test.ts quebra se alguém voltar a escrever o nome do modelo fora
// daqui.
//
// FORA DESTE ARQUIVO, DE PROPÓSITO: as tabelas de preço (lib/obs/preco-llm.ts, CUSTO_FIXO em
// lib/obs/llm.ts) — elas precisam conhecer o nome de todo modelo, inclusive os antigos.
// Configuração gravada no banco (ex.: prospecção `modelo_redacao`) também guarda nome de modelo: a
// troca precisa olhar o que está salvo, não só este arquivo.

/** Tarefas curtas e baratas: classificar, extrair, decidir sim/não, resumo curto. */
export const MODELO_RAPIDO = "gpt-6-luna";
/** Texto que vai para pessoa (cliente ou time), visão (ler arte/print), raciocínio mais longo. */
export const MODELO_FORTE = "gpt-6.1-terra";
/** Substituto indicado do gpt-4o-mini-tts (que sai em 06/01/2027). Só funciona na API em tempo real
 *  (WebSocket): lib/avisos/voz-tempo-real.ts. A voz "nova", escolhida em 05/10, não existe lá: vale a
 *  VOZ_TEMPO_REAL_PADRAO ("marin") até alguém gravar outra em agency_settings.voz_avisos. Se a leitura
 *  não bater com a frase, o painel cai na voz do navegador, como já acontecia quando a OpenAI falhava. */
export const MODELO_VOZ_TEMPO_REAL = "gpt-realtime-2.1-mini";
/** Voz dos avisos em áudio. */
export const MODELO_VOZ = MODELO_VOZ_TEMPO_REAL;
/** Transcrição de áudio (WhatsApp, reunião). Arquivo inteiro, não ao vivo (gpt-live-transcribe é o ao vivo). */
export const MODELO_TRANSCRICAO = "gpt-transcribe";
/** Reserva da transcrição enquanto existir (sai em 26/02/2027): se o gpt-transcribe recusar o áudio
 *  (formato, parâmetro), lib/cs/transcribe.ts tenta de novo aqui em vez de deixar o áudio sem leitura.
 *  Depois de 26/02 vira null e a falha aparece como falha, na fila de não lidas. */
export const MODELO_TRANSCRICAO_RESERVA: string | null = new Date() < new Date("2027-02-26T00:00:00-03:00") ? "whisper-1" : null;

/** Arte por IA (edição com referência + logo). gpt-image-1 saiu da API em 23/10/2026; a OpenAI indica
 *  gpt-image-2.5-sunburst ("edição com precisão") ou -flare ("o mais rápido"). Sunburst porque a arte
 *  parte da referência e da logo do cliente. Esta família não aceita `input_fidelity` — não mandar. */
export const MODELO_IMAGEM = "gpt-image-2.5-sunburst";

/**
 * Contrato de parâmetros de saída. As famílias GPT-5, GPT-6 e o3/o4 são de raciocínio: trocaram
 * `max_tokens` por `max_completion_tokens`, recusam o nome antigo ("Unsupported parameter") e não
 * aceitam `temperature` livre. Toda chamada à OpenAI monta o limite por aqui — senão, no dia da troca,
 * o ponto esquecido passa a dar 400 só em produção.
 * Atenção na troca: em modelo de raciocínio o limite conta também os tokens de raciocínio — um teto
 * apertado (500) pode acabar antes da resposta. Conferir no conjunto de teste.
 */
export function usaContratoNovo(modelo: string): boolean {
  return /^(gpt-5|gpt-6|o[34])/.test(String(modelo ?? "").trim().toLowerCase());
}

/** Família que aceita `reasoning_effort: "none"` (página do gpt-6-luna e do gpt-6.1-terra, 12/12/2026). */
export function aceitaSemRaciocinio(modelo: string): boolean {
  return /^gpt-6/.test(String(modelo ?? "").trim().toLowerCase());
}

/**
 * Quanto o modelo pensa antes de responder. Conferido na API em 22/12/2026 para gpt-6-luna e
 * gpt-6.1-terra: aceitam "none", "low" e "medium" ("minimal" é recusado).
 */
export type EsforcoRaciocinio = "none" | "low" | "medium";

/**
 * O limite de saída no contrato de cada modelo. Na família 6 vai junto `reasoning_effort` ("none" por
 * padrão): o teto conta os tokens de raciocínio, e um teto de 60 acabaria antes da resposta ("resposta
 * vazia"). A tarefa que precisa pensar pede isso de propósito, por parâmetro — nunca por padrão — e
 * sobe o teto junto (ver TETO_COM_RACIOCINIO).
 *
 * 22/12/2026 (estudo do Loninho): o parâmetro estava prometido aqui mas não existia — toda chamada da
 * família 6 rodava sem raciocínio, inclusive o classificador e o redator do Loninho, e o modelo novo
 * respondia como um modelo comum.
 */
export function limiteDeSaida(
  modelo: string, maxTokens: number, temperature = 0, esforco: EsforcoRaciocinio = "none",
): { max_tokens: number; temperature: number } | { max_completion_tokens: number; reasoning_effort?: EsforcoRaciocinio } {
  if (!usaContratoNovo(modelo)) return { max_tokens: maxTokens, temperature };
  if (!aceitaSemRaciocinio(modelo)) return { max_completion_tokens: maxTokens };
  const teto = esforco === "none" ? maxTokens : Math.max(maxTokens, TETO_COM_RACIOCINIO[esforco]);
  return { max_completion_tokens: teto, reasoning_effort: esforco };
}

/** Teto mínimo quando há raciocínio: os tokens de pensar contam no limite e acabariam antes da resposta. */
export const TETO_COM_RACIOCINIO: Readonly<Record<Exclude<EsforcoRaciocinio, "none">, number>> = { low: 3000, medium: 6000 };

/** Quando cada modelo em uso sai da API (data do aviso da OpenAI). Mostrado na Central de Agentes. */
export const DESLIGAMENTO_NA_API: Readonly<Record<string, string>> = {
  "gpt-4o-mini": "2027-01-14",
  "gpt-4o": "2027-01-14",
  "gpt-4o-mini-tts": "2027-01-06",
  "whisper-1": "2027-02-26",
  "gpt-5.4-nano": "2027-04-01", // radar-inteligencia (app/api/system/radar-inteligencia/route.ts)
};
