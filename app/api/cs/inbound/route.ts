export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { conferirSegredoInbound, avisarSegredoNaUrl } from "@/lib/cs/segredo-inbound";
import { autorParaLog, jidParaLog, textoParaLog } from "@/lib/cs/log-seguro";
import { supabaseAdmin } from "@/lib/supabase/server";
import { isOpenAIConfigured } from "@/lib/ai/openai";
import { parseUpsert, isTrivial, isLoneTeam, ehNomeEquipeLone, type EvolutionUpsert } from "@/lib/cs/ingest";
import { classifyBlock, type ClassifierContext } from "@/lib/cs/classifier";
import { csSendGroupText as csSendRaw, csSendGroupDocument, csFetchMediaBase64, csFindGroupByName } from "@/lib/cs/notify";
import type { CsSendMeta } from "@/lib/cs/notify";
import { ehSoRecibo } from "@/lib/cs/recibo";
import { deveOuvir, deveFalar, abreJanela, chamadoPeloNomeNoPapo, type SinaisDoPapo } from "@/lib/cs/porta-do-papo";
import {
  lerRegistroDeReuniao, textoReuniaoRegistrada, textoRegistroSemHorario, textoRegistroSemCliente,
  textoRegistroHorarioInvalido, textoJaTemReuniao, afirmaQueRegistrou, RESPOSTA_NAO_REGISTREI,
} from "@/lib/cs/registro-reuniao-time";
import { ehPalpiteSobreSistema, ehFillerComNome, RESPOSTA_SEM_VISAO_DO_PAINEL } from "@/lib/cs/palpite";
import { proporRegra, decidirRegra, decidirRegras, parseDecisaoLote, textoDoLote } from "@/lib/cs/regras-propostas";
import { parseDecisaoRevisao, decidirRevisao, textoDaDecisao } from "@/lib/cs/regras-revisao";
import { podeAgir, numerosDaEquipe } from "@/lib/cs/autoridade";
import { textoSemAutoridade, type AcaoDoTime } from "@/lib/cs/autoridade-comandos";
import { marcarTarefaPeloAviso, lembrarMensagem, ehCitacaoDeTarefa, responderCitacaoDeTarefa, type ResultadoAviso } from "@/lib/tarefas/auto-marcar-server";
import { respostaPrometeMarcar, textoNaoAchei, textoSemPermissao } from "@/lib/tarefas/auto-marcar";
import { comExecucao, definirAtor, anotar } from "@/lib/obs/correlacao";
import { loninhoPodeLer } from "@/lib/agentes/loninho-server";
import { clienteAtivoDoGrupo, textoDoOuvinte } from "@/lib/cs/ouvinte";
import { ehDm, tratarDmProspeccao } from "@/lib/prospeccao/inbound";
import { ehGrupoVendas, tratarGrupoVendas } from "@/lib/crm/assistente-server";
import { ehPedidoPrioridades, formatarTop } from "@/lib/priority/comando";
import { ehAprovacaoDeProposta, ehRecusaDeProposta } from "@/lib/traffic/brief-segunda";
import type { Recomendacao } from "@/lib/priority/tipos";

// ── TODA saída deste arquivo passa a ser ETIQUETADA ─────────────────────────
//
// Medido em 02/09: das 527 mensagens da última semana, **80 estavam gravadas com origem
// "desconhecida"** — e todas as 80 saíam daqui. Eram 110 chamadas de csSendGroupText no inbound e
// nenhuma passava `meta`.
//
// Isso custava duas coisas, e a segunda é a cara:
//   1. Rastreabilidade: o canal que mais fala com o time era o único que não dava pra medir nem
//      cortar por tipo — justamente o que o Roberto pede quando reclama do volume.
//   2. O PORTÃO. `csSendGroupText` só consulta o porta-voz quando recebe `meta.fatos`. Sem meta,
//      o "já falei isso hoje" nunca rodava aqui. O freio contra repetição existia e não pegava no
//      canal mais falante do sistema.
//
// Sombrear o import resolve as 110 de uma vez e mantém o override: quem quiser declarar origem
// própria ou `fatos` continua passando meta normalmente.
function destinoDoJid(jid: string): "interno" | "cliente" {
  // Deriva em vez de fixar: hoje 100% da saída do inbound vai para grupo interno (medido), mas um
  // rótulo chutado é pior que nenhum — no dia em que ele responder ao cliente, o portão precisa
  // saber. Os JIDs internos vêm do ambiente, os mesmos que os crons usam.
  const internos = [
    process.env.CS_INTERNAL_GROUP_JID, process.env.CS_TEAM_GROUP_JID, process.env.CS_ADM_GROUP_JID,
    process.env.CS_TRAFFIC_GROUP_JID, process.env.CS_CADASTRO_GROUP_JID,
    process.env.CS_PILOT_GROUP_JID, process.env.CS_TEST_GROUP_JID,
  ].filter(Boolean) as string[];
  return internos.includes(jid) ? "interno" : "cliente";
}

function csSendGroupText(
  jid: string, text: string, quotedMsgId?: string, meta?: CsSendMeta, mencionados?: string[],
) {
  return csSendRaw(jid, text, quotedMsgId, { origem: "inbound", destino: destinoDoJid(jid), ...(meta ?? {}) }, mencionados);
}
import { ouvirAudio } from "@/lib/cs/transcribe";
import {
  rotuloMotivoAudio, tentarDeNovo, textoAudioDoTime, textoOnboardingAudio, textoAudioSemFila,
  midiaParaGuardar, passoOnboardingDaReleitura, deveResponderAudioDoTime,
} from "@/lib/cs/audio-nao-lido";
import { describeImage } from "@/lib/cs/vision";
import {
  ehOnboardingTrigger, parseOnboardingTrigger, onboardingWelcome, onboardingQuestion,
  onboardingDone, estruturarBriefing, ONBOARDING_TOTAL, type BriefingEstruturado,
} from "@/lib/cs/onboarding";
import { tipoToArea, resolveResponsavel } from "@/lib/cs/routing";
import { gerarBriefing, formatBriefing } from "@/lib/cs/briefing";
import { verificarDemanda, A2_TRUST_FROM } from "@/lib/cs/verifier";
import { interpretarResposta } from "@/lib/cs/interpreter";
import { detectarAprovacao } from "@/lib/cs/aprovacao";
import { sugerirResposta } from "@/lib/cs/resposta";
import { sincronizarBriefingAprendido } from "@/lib/cs/briefing-sync";
import { conversarComEquipe } from "@/lib/cs/conversa";
import { analisarSentimentoCliente } from "@/lib/cs/sentimento";
import { decidirAlerta } from "@/lib/cs/portao-satisfacao";
import { detectarEventoFuturo, pareceTerData, resolverDataDoEvento } from "@/lib/cs/evento";
import { montarSnapshotCS } from "@/lib/cs/snapshot";
import { ehPerguntaProLone, ehVisaoGeralDemandas } from "@/lib/cs/intent";
import { gerarRoteiros, formatRoteiro, extrairPreferenciaRoteiro } from "@/lib/cs/criativo";
import { revisarComoCS, textoDoVeredito, liberado } from "@/lib/cs/revisor";
import {
  guardarPendente, criarCardsDoPlano, pediuParaCriar, planoCitado, planosPendentes, reservarPlano,
  registrarCardsDoPlano, marcarMensagensDoPlano, planoDosCardsCitados, arquivarCardsDoPlano,
} from "@/lib/cs/plano-em-cards";
import {
  decidirPedidoDoPlano, textoCiteOPlano, textoCardsAbertos, textoPerguntaCriar, pediuDesfazer, textoCalendarioPronto,
} from "@/lib/cs/plano-confirmacao";
import { planejarPeriodo, executarPlano, datasDoPeriodo } from "@/lib/cs/motor";
import { calendarioPdfHtml } from "@/lib/cs/calendario-pdf";
import { proximaPergunta, registrarEnvio, capturarResposta, temCheckinAguardando, textoParaEnvio } from "@/lib/cs/checkin";
import { tratarRespostaNps } from "@/lib/cs/nps-server";
import { gerarCobrancaPendencias } from "@/lib/cs/cobranca";
import { montarJornada } from "@/lib/cs/jornada";
import { montarPrepReuniao, pontosPraReuniao, resumirReuniao, formatResumoReuniao, extrairNotasReuniao } from "@/lib/cs/reuniao";
import { roteirosPdfHtml, loadLoneLogo } from "@/lib/cs/roteiro-pdf";
import { htmlToPdf } from "@/lib/traffic/renderPdf";
import { spNow, ymd } from "@/lib/cs/vigilancia";
import type { ContextoDaConversa } from "@/lib/cs/agendar-reuniao";
import { loadBriefingForClient, loadRoteiroPrefs, loadBriefingCombinado } from "@/lib/cs/load-briefing";
import { ehComandoAusencia, parseAusencia, escolherMembroAusente, type MembroEquipe } from "@/lib/cs/ausencia";
import { fetchClientCsRules } from "@/lib/supabase/queries";
import { confirmarDemanda } from "@/lib/cs/confirmar-demanda-server";
import { textoFalhaConfirmacao, textoPautaParcial } from "@/lib/cs/confirmar-demanda";
import { marcarAprovacaoDoCliente, voltouDoCliente } from "@/lib/cs/marcar-aprovacao";
import { escolherCardAprovado, textoAprovacaoAmbigua } from "@/lib/cs/aprovacao-cliente";
import { clientePeloNome, textoAprovacaoGrupoCompartilhado } from "@/lib/cs/aprovacao-grupo-compartilhado";
import { clienteDaAprovacaoNoGrupo } from "@/lib/cs/aprovacao-grupo-compartilhado-server";
import { juntarNomes } from "@/lib/whatsapp/grupo-compartilhado";
import { chaveCobrancaPendencias } from "@/lib/cs/envio-cliente";
import { notaLeituraAtrasada } from "@/lib/cs/nao-lidas";
import { ETAPAS_DE_APROVACAO, infoEtapa, rotuloCompleto, statusDaEtapa, statusDasEtapas, statusNaEtapa, type StatusDoCard } from "@/lib/conteudo/etapas";
import { executarTransicao, moverCard, trocarEtapa } from "@/lib/conteudo/producao-server";
import { gerarPautaSemanal, datasProximaSemana, formatPauta } from "@/lib/cs/pauta";
import { proximasDatas, formatDataCurta, tagsDoNicho, dataEncaixa } from "@/lib/cs/datas";
import type { CsDemandType } from "@/lib/cs/taxonomy";

// Janela de coalescência (debounce): mensagens do mesmo autor+grupo dentro desta janela
// enriquecem a demanda pendente em vez de criar/postar uma nova (evita spam de rajada).
// 30 min (decisão S10: ≤30min + mesmo tópico = ajuste) — 90s perdia o caso real de cliente que
// manda o complemento minutos depois ("apagar o link" → 24 min → "eliminar a imagem").
const COALESCE_WINDOW_S = 1800;

// Webhook INBOUND do Agente CS — `messages.upsert` da Evolution (monitor[IA]). Suggest-only:
// A0 filtra → A1 classifica → A3 redige o briefing (regras do cliente) → posta a sugestão no
// grupo interno NOMEANDO o responsável (assigned_*). Card só nasce no "ok <código>".

const CLIENT_COLS =
  "id, name, nome_fantasia, nicho, campaign_briefing, fixed_briefing, assigned_social, assigned_designer, assigned_traffic, agente_ativo";

function authorized(req: NextRequest): boolean {
  // Só o header x-cs-secret, comparado em tempo constante (lib/cs/segredo-inbound.ts). A URL (?secret=)
  // deixou de valer em 03/12/2026; quem ainda mandar assim é recusado e deixa aviso no log.
  const c = conferirSegredoInbound(req.headers, process.env.CS_INBOUND_SECRET);
  if (!c.ok && req.nextUrl.searchParams.has("secret")) avisarSegredoNaUrl();
  return c.ok;
}

const splitEnv = (v?: string) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

// NOMES da equipe Lone (Julio, Roberto, Carlos…) pro A1 saber quem NÃO é cliente — o classifier
// recebia equipeJids (JIDs de WhatsApp, ilegíveis pro LLM). Puxa de team_members (fonte de verdade),
// cacheado 10 min (raramente muda; não vale um SELECT por mensagem). Fallback: CS_TEAM_NAMES do env.
let _nomesEquipeCache: { nomes: string[]; at: number } | null = null;
async function nomesEquipeLone(): Promise<string[]> {
  if (_nomesEquipeCache && Date.now() - _nomesEquipeCache.at < 10 * 60 * 1000) return _nomesEquipeCache.nomes;
  let nomes: string[] = [];
  try {
    const { data } = await supabaseAdmin.from("team_members").select("name").or("is_active.is.null,is_active.eq.true");
    nomes = (data ?? []).map((m) => (m.name as string || "").trim()).filter(Boolean);
  } catch { /* best-effort */ }
  if (!nomes.length) nomes = splitEnv(process.env.CS_TEAM_NAMES);
  _nomesEquipeCache = { nomes, at: Date.now() };
  return nomes;
}
const pilotGroupAllowlist = () => splitEnv(process.env.CS_PILOT_GROUP_JIDS);
const internalGroupJid = () => process.env.CS_INTERNAL_GROUP_JID || null; // grupo de ARTES (produção/cobranças/lembretes)
// Grupo de TRÁFEGO (anúncios/estratégia — onde está o Julio). Se não configurado, cai no de artes.
const trafficGroupJid = () => process.env.CS_TRAFFIC_GROUP_JID || internalGroupJid();
// Grupos INTERNOS de comando (artes + tráfego): onde o time responde ok/não/ajustar e dá comandos.
// Ambos são "internos" (não classificam demanda de cliente).
const isInternalCmdGroup = (jid: string) => jid === internalGroupJid() || jid === trafficGroupJid();
// Grupo EQUIPE: papo descontraído (a Lone é "parte do time" — bom dia, piada, técnica quando precisa).
// Conversa sim; comandos de demanda (ok/não) não. Não classifica demanda de cliente.
const teamGroupJid = () => process.env.CS_TEAM_GROUP_JID || null;
const isTeamGroup = (jid: string) => !!teamGroupJid() && jid === teamGroupJid();
// Grupo de CADASTRO: onde o agente avisa cliente novo e oferece gerar o contrato.
const cadastroGroupJid = () => process.env.CS_CADASTRO_GROUP_JID || null;
const isCadastroGroup = (jid: string) => !!cadastroGroupJid() && jid === cadastroGroupJid();
// Onde a Lone NÃO trata mensagem como pedido de cliente (grupos internos + equipe + cadastro).
const isNaoClassifica = (jid: string) => isInternalCmdGroup(jid) || isTeamGroup(jid) || isCadastroGroup(jid);
// Grupos SANDBOX (fase de teste): ali o agente trata mensagem da EQUIPE como se fosse pedido de
// cliente (ignora o filtro de equipe) e CLASSIFICA demanda mesmo sendo o grupo interno — pra o time
// testar o fluxo inteiro (inclusive imagem) num grupo só. Vazio em produção real.
const testGroupJids = () => splitEnv(process.env.CS_TEST_GROUP_JIDS);
const ehSandbox = (jid: string) => testGroupJids().includes(jid);

type ClientRow = Record<string, unknown>;
const nomeOf = (c?: ClientRow | null) =>
  ((c?.nome_fantasia as string) || (c?.name as string) || "Cliente");

// Briefing do cliente pros prompts: FIXO (marca — regras duráveis) + CAMPANHA (o mês). O `||`
// antigo descartava o fixed_briefing inteiro sempre que havia campaign_briefing — A1/A3 perdiam
// "nunca usar vermelho / tom formal" etc. Slice defensivo por bloco (tokens do mini).
const briefingCompleto = (c?: ClientRow | null): string | undefined => {
  const fixo = ((c?.fixed_briefing as string) || "").trim();
  const camp = ((c?.campaign_briefing as string) || "").trim();
  return [
    fixo && `FIXO (marca, sempre vale): ${fixo.slice(0, 1500)}`,
    camp && `CAMPANHA ATUAL: ${camp.slice(0, 1500)}`,
  ].filter(Boolean).join("\n\n") || undefined;
};

// T7: variações pra confirmação/descarte não parecerem script. T9: descarte admite aprendizado.
const pick = <T,>(a: T[]): T => a[Math.floor(Math.random() * a.length)];
function ackCriado(resumo: string, resp?: string | null): string {
  return pick([
    `Fechou! Criei o card *${resumo}*${resp ? ` pro ${resp}` : ""}.`,
    `Show, *${resumo}* já tá no Kanban${resp ? ` com o ${resp}` : ""}.`,
    `Combinado — mandei *${resumo}* pra produção.`,
    `Beleza, *${resumo}* criado${resp ? ` pro ${resp}` : ""}. Tamo junto.`,
    `Pronto, subi o card *${resumo}*.`,
  ]);
}
function ackDescartado(resumo: string): string {
  return pick([
    `Beleza, tirei *${resumo}* da fila — você cuida então. Anotei pra não confundir esse tipo de novo.`,
    `Tranquilo, deixo *${resumo}* de fora. Vou ficar esperto pra não te chamar à toa.`,
    `Fechou, descartei *${resumo}*. Valeu o toque — assim eu aprendo.`,
  ]);
}

// Sem código nas mensagens: a equipe RESPONDE (reply) a sugestão com "ok"/"não". Código vira
// opcional só por legado/hábito.
function parseDecision(text: string): { acao: "confirmar" | "descartar"; codigo?: string } | null {
  // Tolera pontuação/variantes ("Ok!", "okay", "sim.", "confirmado"). Código é hex de 4 chars
  // (randomBytes(2)) — antes [a-z0-9]{3,8} pegava "ok pode" como código "pode" (nunca casava).
  const m = text.trim().match(/^(ok|okay|sim|confirmar|confirma|confirmado|nao|não|descartar|descarta|descartado)(?:\s+([a-f0-9]{4}))?[\s!.,;…]*$/i);
  if (!m) return null;
  const acao = /^(ok|okay|sim|confirm)/i.test(m[1]) ? "confirmar" : "descartar";
  return { acao, codigo: m[2]?.toLowerCase() };
}

// "ajustar <o que mudar>" — refina o briefing antes de criar o card (anexa VERBATIM, não re-gera).
function parseAjuste(text: string): { instrucao: string } | null {
  const m = text.trim().match(/^(ajustar|ajusta|ajuste)\s+([\s\S]+)$/i);
  if (!m) return null;
  return { instrucao: m[2].trim() };
}

// Heurística: a mensagem parece um PEDIDO NOVO (não uma resposta à demanda pendente)? Se sim e
// não for reply, não chama o interpretador — manda direto pro fluxo de classificação (nova demanda).
function pareceNovoPedido(text: string): boolean {
  const t = text.toLowerCase();
  return /\bcliente\b.*\b(pediu|solicit|quer|querem|precisa|mandou|pedindo)\b/.test(t)
    || /^\s*(preciso|precisamos|quero|queremos|faz|fazer|cria|criar|monta|montar|manda|fa[çc]a)\b.*\b(arte|post|an[úu]ncio|story|stories|panfleto|banner|card|pe[çc]a|cria[çc][aã]o|flyer|reels|v[íi]deo)/.test(t)
    || /\b(nova arte|outra arte|novo pedido|nova demanda|outra demanda|nova pe[çc]a)\b/.test(t);
}

// ── Agente "Lone": pedido de ROTEIRO no grupo. Dispara só quando CHAMAM o Lone + falam de roteiro
// (evita falso-positivo, já que "Lone" aparece muito em conversa). Ex.: "Lone, faz um roteiro pro Império".
/**
 * O TIME CHAMA ELE DE "LONINHO". A regra era `\blone\b`, que exige a palavra terminar ali —
 * em "loninho" vem "i" depois, então NÃO casava e o agente ficava mudo.
 *
 * Casos reais que se perderam assim:
 *   27/07 12:01  "loninho faz planejamento da semana para o portuga pneus"  → sem resposta
 *   14/07        "loninho, voce ta vendo as atualizacoes do lone os?"       → sem resposta
 *
 * Aceita: lone, loninho, lonezinho, lone cs. Continua ignorando "Lone Mídia" (o nome da agência,
 * que aparece em conversa normal e não é chamada pro agente).
 */
const CHAMA_AGENTE = /\blon(e|inho|ezinho)\b/;
function chamaOAgente(t: string): boolean {
  return CHAMA_AGENTE.test(t) && !/\blone\s*m[íi]dia\b/.test(t);
}

function ehPedidoRoteiro(text: string): boolean {
  const t = text.toLowerCase();
  if (!chamaOAgente(t)) return false;
  if (/\b(roteiro|roteiros|vsl|script)\b/.test(t)) return true; // inequívoco
  // "anúncio/criativo" só é ROTEIRO com verbo de GERAÇÃO e sem contexto de mover/status de card
  // (evita "Lone, marca o criativo do X como pronto" ser sequestrado pelo handler de roteiro).
  if (!/\b(an[úu]ncio|anuncio|criativo)\b/.test(t)) return false;
  const geracao = /\b(faz|fazer|gera|gerar|monta|montar|cria|criar|escreve|escrever|quero|preciso)\b/.test(t);
  const moverStatus = /\b(marca|marcar|move|mover|pronto|feito|aprovad|publicad|produ[çc][ãa]o|aprova[çc][ãa]o|coluna|status|board)\b/.test(t);
  return geracao && !moverStatus;
}

// "Lone, monta/faz o calendário [mensal/semanal] do X" → gera o calendário estratégico e manda o PDF.
function ehPedidoCalendario(text: string): boolean {
  const t = text.toLowerCase();
  if (!chamaOAgente(t)) return false;
  return /\b(calend[áa]rio|planejamento)\b/.test(t) && /\b(monta|montar|faz|fazer|gera|gerar|cria|criar|prepara|preparar|manda|mandar)\b/.test(t);
}
const rotuloModo = (m: "semana" | "quinzena" | "mes") =>
  m === "mes" ? "mensal" : m === "quinzena" ? "quinzenal" : "da semana";

function modoCalendario(text: string): "semana" | "quinzena" | "mes" {
  const t = text.toLowerCase();
  // Quinzena ANTES de mês: "planejamento quinzenal do mês que vem" é quinzena, não mês.
  if (/\b(quinzen[aal]|quinzenal|15\s*dias|duas semanas|2 semanas)\b/.test(t)) return "quinzena";
  return /\b(m[êe]s|mensal|do m[êe]s|pr[óo]ximo m[êe]s)\b/.test(t) ? "mes" : "semana";
}
// "Lone, faz o check-in do X" → pergunta de negócio (time ou cliente). "pro cliente" = grupo dele.
function ehPedidoCheckin(text: string): boolean {
  const t = text.toLowerCase();
  if (!chamaOAgente(t)) return false;
  return /\bcheck[\s-]?in\b/.test(t) && /\b(faz|fazer|manda|mandar|inicia|iniciar|pergunta|perguntar|roda|rodar|abre|abrir)\b/.test(t);
}
function checkinProCliente(text: string): boolean {
  return /\b(pro cliente|ao cliente|no grupo dele|no grupo do cliente|pro grupo do cliente|direto pro cliente|pergunta pro cliente)\b/.test(text.toLowerCase());
}
// "Lone, cobra as pendências do X" → cobra o cliente (com impacto) sobre o que ele deve (na ficha).
function ehPedidoCobranca(text: string): boolean {
  const t = text.toLowerCase();
  if (!chamaOAgente(t)) return false;
  return /\b(cobra|cobrar|cobran[çc]a)\b/.test(t) && /\b(pend[êe]ncia|pendencias|pend[êe]ncias)\b/.test(t);
}
// "Lone, o X já mandou as fotos" / "pode tirar a pendência do X" → dá BAIXA numa pendência do cliente.
// Human-gated de propósito: dar baixa sozinho (adivinhando pela mensagem do cliente) arriscaria
// apagar pendência ainda aberta. Aqui alguém do time confirma que chegou.
function ehBaixaPendencia(text: string): boolean {
  const t = text.toLowerCase();
  if (!chamaOAgente(t)) return false;
  return /\b(pend[êe]ncia|pendencias|pend[êe]ncias)\b/.test(t)
    && /\b(tira|tirar|remove|remover|baixa|dar baixa|resolvid|entregou|mandou|ja (mandou|enviou|entregou)|chegou|recebi)\b/.test(t);
}

// "Lone, prepara a reunião do X" → briefing do estado do cliente + pontos pra puxar (grupo interno).
function ehPedidoPrepReuniao(text: string): boolean {
  const t = text.toLowerCase();
  if (!chamaOAgente(t)) return false;
  return /\b(reuni[ãa]o|reuniao|call|meeting)\b/.test(t) && /\b(prepar|prep|briefing|monta|montar|antes d)/.test(t);
}
// "Lone, resumo da reunião do X: <notas>" → IA extrai decisões/ações/pendências e ALIMENTA a ficha.
function ehPedidoResumoReuniao(text: string): boolean {
  const t = text.toLowerCase();
  if (!chamaOAgente(t)) return false;
  return /\b(reuni[ãa]o|reuniao|call|meeting)\b/.test(t) && /\b(resumo|resumir|resume|ata|registra|anota)\b/.test(t);
}

// Follow-up de ajuste num roteiro recém-enviado ("ajusta o gancho", "mais curto", "refaz o CTA").
// NÃO exige "lone" (a equipe responde direto ao "me diz o que ajustar"). Só vale se houver roteiro recente.
function ehAjusteRoteiro(text: string): boolean {
  const t = text.toLowerCase();
  return /\b(refaz|refazer|refa[çc]a|ajusta|ajustar|ajuste|muda|mudar|troca|trocar|encurta|encurtar|melhora|melhorar|reescreve|reescrever)\b/.test(t)
    || /\b(mais|menos)\s+(curto|longo|forte|direto|formal|informal|leve|emocional|agressivo)\b/.test(t)
    || /\boutro\s+(gancho|cta|[âa]ngulo|angulo|produto|tom)\b/.test(t);
}

const normNome = (s: string) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Palavras genéricas do nome que não identificam o cliente (não casar só por elas).
const STOP_NOME = new Set([
  "solar", "energia", "material", "materiais", "construcao", "construcoes", "pisos", "piso",
  "moveis", "loja", "lojas", "ltda", "comercio", "distribuidora", "grupo", "store", "shop",
  "oficial", "centro", "casa", "ribeiro", "bazar",
  // Palavras GENÉRICAS do dia a dia da agência que também aparecem em NOME de cliente
  // (ex.: "Farmácia - Arte em Manipulação") — não podem identificar cliente, senão qualquer
  // pedido com "arte"/"post"/"vídeo" vaza pro cliente errado. Erro crítico observado 08/jul.
  "arte", "artes", "post", "posts", "video", "videos", "design", "studio", "estudio",
  "midia", "social", "marketing", "digital", "agencia", "cartaz", "banner", "promocao",
  "promocoes", "criativo", "conteudo", "reels", "stories", "story", "feed", "anuncio",
  "anuncios", "panfleto", "flyer",
]);

// Pergunta de STATUS ao Lone ("Lone, sabe me dizer se a demanda do Léo Carros foi feita?").
// Sem isso o agente ficava MUDO: a pergunta não casa com nenhum comando e caía no skip do
// grupo interno — a pessoa mandava "?" e nada. Resposta determinística, sem IA.
function ehPerguntaStatus(text: string): boolean {
  const t = text.toLowerCase();
  if (!chamaOAgente(t)) return false;
  return /\b(status|andamento|cad[êe]|foi feit[ao]|j[áa] foi|j[áa] fez|j[áa] saiu|j[áa] criou|j[áa] criaram|como (t[áa]|est[áa])|sabe (me )?dizer|ficou pront[oa]|t[áa] pront[oa]|entregue|entregaram|entregou)\b/.test(t);
}


// Comando de MOVER um card ("Lone, marca a arte do X como pronta / manda pro social / põe em
// produção / agenda"). Retorna o status-alvo + se marca a ENTREGA do designer. null = não é mover.
// Exige verbo + alvo (card/arte) + status claro — sem status, NÃO age (evita mexer no card errado).
function ehComandoMoverCard(text: string): { status: string; delivered: boolean } | null {
  const t = text.toLowerCase();
  if (!chamaOAgente(t)) return null;
  const verbo = /\b(marca|marque|move|mover|manda|mande|passa|passe|p[õo]e|poe|coloca|coloque|bota|finaliza|conclui)\b/.test(t);
  const alvo = /\b(card|arte|post|criativo|pe[çc]a|demanda)\b/.test(t);
  if (!verbo || !alvo) return null;
  if (/\bpront[oa]|entregue|finaliz|termin|feit[oa]|conclu[ií]/.test(t)) return { status: statusDaEtapa("revisao"), delivered: true };
  if (/\bprodu[çc][ãa]o|produzir|produzindo|designer/.test(t)) return { status: statusDaEtapa("com_designer"), delivered: false };
  if (/\bsocial|aprova[çc][ãa]o|revis/.test(t)) return { status: statusDaEtapa("revisao"), delivered: false };
  if (/\bagend/.test(t)) return { status: statusDaEtapa("agendado"), delivered: false };
  if (/\bpublic|postad|postou|postar|no ar\b/.test(t)) return { status: statusDaEtapa("no_ar"), delivered: false };
  return null;
}

// Raio-X do cliente ("Lone, me dá um raio-x do Contele" / "resumo do X" / "panorama da X").
// Resumo completo do cliente (demandas, produção, entregas, reclamação, atividade). Determinístico.
function ehPedidoRaioX(text: string): boolean {
  const t = text.toLowerCase();
  if (!chamaOAgente(t)) return false;
  return /\b(raio-?x|panorama|resum[oã]|me (fala|conta|resume) (sobre|do|da)|como (anda|vai|est[áa] indo))\b/.test(t);
}

// A equipe está FALANDO com a Lone? (menciona "lone" e não é só o nome "Lone Mídia"). Fallback
// conversacional: se ninguém dos comandos casou, ela responde no tom da casa em vez de ficar muda.
function ehFalaComAgente(text: string): boolean {
  const t = (text || "").toLowerCase();
  return chamaOAgente(t);
}

// Continuidade de conversa: quem a Lone respondeu e quando (memória do PROCESSO — o app é 1 container
// long-running; some no deploy, ok). Numa conversa em andamento, o follow-up ("e do Pedro?") é
// respondido mesmo sem "Lone" nem palavra operacional. Janela curta pra não virar tagarela.
const conversaAtiva = new Map<string, number>(); // `${groupJid}|${authorJid}` → epoch ms do último papo
const JANELA_CONVERSA_MS = 5 * 60 * 1000;
const chaveConversa = (g: string, a?: string | null) => `${g}|${a || ""}`;
function emConversa(groupJid: string, authorJid?: string | null): boolean {
  const t = conversaAtiva.get(chaveConversa(groupJid, authorJid));
  return !!t && Date.now() - t < JANELA_CONVERSA_MS;
}

// ── MEMÓRIA CURTA + ANTI-FRAGMENTAÇÃO do papo (processo Node persistente; some no deploy, ok) ──
// O container roda um processo só, então Map em memória sobrevive entre requests. A resposta sai
// pela Evolution (não pela resposta HTTP), então dá pra DEBOUNCE: espera a rajada de balões parar
// e responde UMA vez, com as últimas mensagens do grupo como memória (não repete, não perde o fio).
type HistItem = { quem: string; texto: string; at: number };
const histGrupo = new Map<string, HistItem[]>(); // groupJid → últimas mensagens (equipe + Lone)
const HIST_MAX = 12;
function pushHist(jid: string, quem: string, texto: string) {
  const arr = histGrupo.get(jid) ?? [];
  arr.push({ quem, texto: texto.slice(0, 300), at: Date.now() });
  while (arr.length > HIST_MAX) arr.shift();
  histGrupo.set(jid, arr);
}
function histTexto(jid: string): string {
  const arr = histGrupo.get(jid) ?? [];
  return arr.slice(-6).map((m) => `${m.quem}: ${m.texto}`).join("\n");
}
// Debounce por (grupo+autor): acumula os balões picados e só processa quando o autor para de digitar.
type PendPapo = { timer: ReturnType<typeof setTimeout>; partes: string[] };
const pendPapo = new Map<string, PendPapo>();
const PAPO_DEBOUNCE_MS = 2600;

// 25/10/2026 (11.1): grupo da equipe → quando foi o último "não consegui ouvir esse áudio". Com a IA fora,
// todo áudio do time falharia — uma resposta a cada 30 min por grupo basta (lib/cs/audio-nao-lido.ts).
const audioDoTimeRespondido = new Map<string, number>();

// 25/10/2026 (11.11): baixas de pendência dadas pelo WhatsApp, pelo id da mensagem "✅ Baixa dada" — o
// "desfaz" citando ela devolve as pendências. Em memória por 24h: depois disso (ou se o painel reiniciar),
// a volta é pela ficha de relacionamento em /saude.
type Pendencia = { item: string; desde?: string; impacto?: string };
const baixasRecentes = new Map<string, { clientId: string; cliente: string; baixadas: Pendencia[]; em: number }>();
function guardarBaixa(msgId: string, b: { clientId: string; cliente: string; baixadas: Pendencia[] }) {
  const limite = Date.now() - 24 * 3600_000;
  for (const [k, v] of baixasRecentes) if (v.em < limite) baixasRecentes.delete(k);
  baixasRecentes.set(msgId, { ...b, em: Date.now() });
}

// ── TERMÔMETRO DE SATISFAÇÃO ── lê a mensagem do CLIENTE e, se houver insatisfação/risco de churn,
// avisa o time (grupo Equipe) pra agir cedo. Cooldown por cliente pra não spammar. Fire-and-forget.
const satisfacaoCooldown = new Map<string, number>(); // clientId → epoch ms do último alerta
const SATISFACAO_COOLDOWN_MS = 6 * 60 * 60 * 1000;     // 6h por cliente
async function checarSatisfacao(
  client: { id: string; name?: string | null; nome_fantasia?: string | null; assigned_social?: string | null },
  mensagem: string,
  /** Grupo de mais de um cliente sem dizer de qual (B11): avisa com os nomes do grupo e não grava no cadastro. */
  opcoes?: { nomeDoGrupo?: string },
) {
  const semCadastro = !!opcoes?.nomeDoGrupo;
  try {
    if (!isOpenAIConfigured() || !mensagem || mensagem.trim().length < 6) return;
    const last = satisfacaoCooldown.get(client.id);
    if (last && Date.now() - last < SATISFACAO_COOLDOWN_MS) return; // já alertei esse cliente há pouco
    const r = await analisarSentimentoCliente(mensagem);
    if (!r.ok || !r.data) return;
    const s = r.data;

    // PERSISTE o sentimento — inclusive o POSITIVO. Antes o resultado só virava mensagem no grupo:
    // não havia histórico ("o Contele reclamou quantas vezes em 90 dias?"), o elogio era computado e
    // jogado fora, e o agente NUNCA mexia em attention_level — então um cliente visivelmente bravo no
    // WhatsApp seguia verde na ficha da Jornada (que deriva "percebe valor" desse campo).
    // Reusa mood_entries, o mesmo caminho que o feedback manual da plataforma já usa.
    // PORTÃO (10/09/2026): o que o modelo achou passa por lib/cs/portao-satisfacao antes de virar
    // barulho. Auditoria dos 66 alertas de jul→set: ~50 eram falso-positivo — elogio ao funcionário
    // dele, crítica de arte, número de campanha, gíria. O portão só DESLIGA alerta, nunca liga.
    const porta = decidirAlerta(s, mensagem);
    const alerta = porta.alerta;

    // O mood segue o portão, não o modelo cru: mood_entries alimenta negativeMoodRecent no risco de
    // churn (lib/health/compute.ts). Gravar "frustrated" por um "Movimento parado" é o mesmo erro
    // aparecendo no score em vez de no grupo.
    const mood = porta.churn ? "angry" : (alerta && s.sentimento === "negativo") ? "frustrated"
      : s.sentimento === "positivo" ? "happy" : "neutral";
    if (!semCadastro) void supabaseAdmin.from("mood_entries").insert({
      client_id: client.id, mood,
      note: `🤖 (agente, do WhatsApp) "${mensagem.slice(0, 200)}" — ${s.motivo}`
        + (porta.veto ? ` [não alertado: ${porta.veto}, sobre=${s.sobre}]` : ""),
      recorded_by: "🤖 Agente CS",
      date: ymd(spNow()),
    }).then(() => {}, () => {});

    if (porta.veto) {
      console.log(`[CS/inbound] termômetro VETADO (${porta.veto}) sobre=${s.sobre} risco=${s.risco} — (${textoParaLog(mensagem)})`);
    }

    // Sinal grave sobe o nível de atenção do cliente (só ESCALA, nunca abaixa sozinho — quem melhora
    // o cliente é o time, e o rebaixamento fica com o humano).
    if (alerta && !semCadastro) {
      const novo = porta.churn ? "critical" : "high";
      void supabaseAdmin.from("clients")
        .update({ attention_level: novo }).eq("id", client.id)
        .in("attention_level", novo === "critical" ? ["low", "medium", "high"] : ["low", "medium"])
        .then(() => {}, () => {});
    }

    if (!alerta) return;
    satisfacaoCooldown.set(client.id, Date.now());
    const nome = opcoes?.nomeDoGrupo ? `${opcoes.nomeDoGrupo} (grupo de mais de um cliente — confira de qual)` : (client.nome_fantasia || client.name || "Cliente");
    // Menção de verdade quando há número cadastrado; primeiro nome sem arroba quando não há. Um
    // "@" que não notifica é pior que nenhum: dá a impressão de que a pessoa foi avisada.
    const { mencionar } = await import("@/lib/cs/mencao");
    const m = await mencionar(client.assigned_social as string).catch(() => ({ trecho: "", jids: [], notifica: false }));
    const social = m.trecho ? `${m.trecho} ` : "";
    const nivel = porta.churn ? "🚨 *Risco de o cliente sair*" : s.risco === "alto" ? "🔴 *Cliente insatisfeito*" : "🟠 *Atenção com o cliente*";
    const dest = teamGroupJid() || internalGroupJid();
    if (dest) {
      const aviso = `${nivel} — *${nome}*\n${social}O cliente falou algo que parece insatisfação:\n"${mensagem.slice(0, 180)}"\n\n_Por quê: ${s.motivo}_\nDá uma olhada no grupo dele antes que aperte. 🙏`;
      await csSendGroupText(dest, aviso, undefined, undefined, m.jids).catch(() => {});
    }
    await supabaseAdmin.from("notifications").insert({
      type: "content",
      title: `${porta.churn ? "🚨 Risco de churn" : "⚠️ Cliente pode estar insatisfeito"} — ${nome}`,
      body: `"${mensagem.slice(0, 140)}" — ${s.motivo}`,
      client_id: semCadastro ? null : client.id,
    }).then(() => {}, () => {});
    console.log(`[CS/inbound] termômetro: ${nome} sentimento=${s.sentimento} risco=${s.risco} sobre=${s.sobre} churn=${porta.churn}`);
  } catch (e) {
    console.error("[CS/inbound] checarSatisfacao erro:", e);
  }
}

// Auto-marcação de TAREFA quando alguém avisa no grupo que concluiu: lib/tarefas/auto-marcar-server.ts (25/10/2026,
// auditoria 13.1 — antes o nome do cliente bastava para fechar a tarefa de outra pessoa).

// Time postou uma IMAGEM no grupo do cliente (provável arte entregue/postada fora do botão) → avança
// o card do cliente automaticamente. CONSERVADOR: só age se houver EXATAMENTE UM card candidato (arte
// já entregue pelo designer, ainda parado em produção/aprovação) — assim nunca marca o card errado.
async function autoAvancarPorArteNoGrupo(groupJid: string, autorNome?: string | null) {
  try {
    // Grupo de mais de um cliente (B11, 01/12/2026): a foto não diz de qual cliente é a arte — não
    // avança nada. (O maybeSingle já falhava com duas linhas; agora a regra está escrita.)
    const { data: clis } = await supabaseAdmin
      .from("clients").select("id, name, nome_fantasia").eq("whatsapp_group_jid", groupJid).limit(2);
    if (!clis || clis.length !== 1) return;
    const cli = clis[0];
    const há4dias = new Date(Date.now() - 4 * 86400000).toISOString();
    const { data: cards } = await supabaseAdmin
      .from("content_cards").select("id, title, status")
      .eq("client_id", cli.id as string)
      .not("designer_delivered_at", "is", null)
      .gte("designer_delivered_at", há4dias) // só entrega RECENTE — não avança card velho por foto solta
      .in("status", statusDasEtapas("com_designer", "revisao"))
      .is("archived_at", null);
    if (!cards || cards.length !== 1) return; // 0 ou vários → não arrisca marcar o errado
    const card = cards[0];
    const quem = autorNome || "CS";
    const r = await trocarEtapa(card.id as string, statusDaEtapa("com_cliente"), {
      quem, soDe: ["com_designer", "revisao"], visto: { status: card.status as string },
      extras: (c, agora) => (c.social_confirmed_at ? {} : { social_confirmed_at: agora, social_confirmed_by: quem }),
    });
    if (!r.ok) { console.error(`[CS/inbound] auto-avançar card ${card.id}: ${r.erro}`); return; }
    if (r.semEfeito) return;
    await supabaseAdmin.from("card_comments").insert({
      card_id: card.id as string, author: "🤖 CS", role: "system",
      text: `➡️ Vi a arte no grupo do cliente → movi *${card.title as string}* pra *${infoEtapa("com_cliente").rotulo}* automaticamente. Se não era essa, é só voltar o status.`,
    }).then(() => {}, () => {});
    console.log(`[CS/inbound] auto-avancei card por arte no grupo do cliente: "${card.title}"`);
  } catch (e) {
    console.error("[CS/inbound] autoAvancarPorArteNoGrupo erro:", e);
  }
}

/**
 * "Aprovado" num grupo de MAIS DE UM cliente sem dizer de qual (auditoria 01/12/2026, B11).
 *
 * Não marca card nenhum: olha as artes esperando aprovação de TODOS os clientes do grupo e, se o
 * cliente aprovou mesmo, avisa a equipe que o grupo tem mais de um cliente e a aprovação precisa ser
 * confirmada à mão. Sem arte esperando, não gasta IA nem avisa. Devolve o marcador da aprovação
 * (a mensagem não coalesce numa demanda) ou null.
 */
async function aprovacaoEmGrupoCompartilhado(texto: string, clientes: ClientRow[]): Promise<string | null> {
  const ids = clientes.map((k) => k.id as string).filter(Boolean);
  if (!ids.length) return null;
  const nomes = clientes.map(nomeOf);
  const desde15 = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { data: aprovouRecem } = await supabaseAdmin.from("content_cards").select("id")
    .in("client_id", ids).gte("client_approved_at", desde15).limit(1);
  if (aprovouRecem?.length) return null;

  const { data: cand, error: eCand } = await supabaseAdmin.from("content_cards")
    .select("id, client_id, title, status, designer_delivered_at, client_approved_at, archived_at, created_at, column_entered_at")
    .in("client_id", ids).is("client_approved_at", null).is("archived_at", null)
    .in("status", statusDasEtapas("com_designer", "revisao", "com_cliente"))
    .order("created_at", { ascending: false }).limit(400);
  const nomePorId = new Map(clientes.map((k) => [k.id as string, nomeOf(k)]));
  const esperando: { title: string; cliente: string }[] = [];
  for (const id of ids) {
    const escolha = escolherCardAprovado((cand ?? []).filter((k) => k.client_id === id).map((k) => ({
      id: k.id as string, title: (k.title as string) || "", status: k.status as string,
      designerDeliveredAt: (k.designer_delivered_at as string) ?? null,
      clientApprovedAt: (k.client_approved_at as string) ?? null,
      archivedAt: (k.archived_at as string) ?? null, createdAt: (k.created_at as string) ?? null,
      voltouDoCliente: voltouDoCliente(k.status as string, k.column_entered_at as Record<string, string> | null, new Date()),
    })), new Date());
    const cards = escolha.tipo === "marcar" ? [escolha.card] : escolha.tipo === "perguntar" ? escolha.cards : [];
    for (const k of cards) esperando.push({ title: k.title, cliente: nomePorId.get(id) ?? "Cliente" });
  }
  // Não li ≠ não há arte esperando: na dúvida, confere se foi aprovação e avisa.
  if (!esperando.length && !eCand) return null;

  const ap = await detectarAprovacao(texto, `uma das artes de ${juntarNomes(nomes)}`);
  if (!ap.ok || !ap.data?.aprovou) return null;

  const jid = internalGroupJid();
  if (jid) {
    // Um aviso por rajada: "aprovado" + "pode postar" não viram duas mensagens.
    const desde30 = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    const { data: jaAvisou } = await supabaseAdmin.from("cs_outbound").select("id")
      .in("client_id", ids).eq("origem", "cs-aprovacao-grupo-compartilhado").eq("enviado", true)
      .gte("created_at", desde30).limit(1);
    if (!jaAvisou?.length) {
      const { mencionar } = await import("@/lib/cs/mencao");
      const sociais = [...new Set(clientes.map((k) => ((k.assigned_social as string) || "").trim()).filter(Boolean))];
      const mencoes = await Promise.all(sociais.map((n) => mencionar(n).catch(() => ({ trecho: "", jids: [] as string[] }))));
      const trecho = mencoes.map((m) => m.trecho).filter(Boolean).join(" ");
      const aviso = eCand
        ? `⚠️ Chegou um "aprovado" no grupo de *${juntarNomes(nomes)}* (grupo de mais de um cliente), e não consegui ler os cards. Não marquei nenhum — confirma qual arte foi e marca à mão.`
        : textoAprovacaoGrupoCompartilhado(nomes, esperando);
      await csSendGroupText(jid, `${trecho ? `${trecho} ` : ""}${aviso}`, undefined,
        { origem: "cs-aprovacao-grupo-compartilhado", destino: "interno", clientId: ids[0] }, mencoes.flatMap((m) => m.jids));
    }
  }
  console.log(`[CS/inbound] aprovação no grupo de ${juntarNomes(nomes)} sem dizer de qual cliente — não marquei, avisei a equipe`);
  return "grupo_compartilhado";
}

// 21/10/2026 (auditoria 5.1): a resposta do social só vale CITANDO a pergunta do agente. O id da
// pergunta fica na reunião para casar pelo id; sem a migration 20261021130000 a coluna não existe e
// a citação casa pelo texto citado (o webhook entrega os dois) — por isso a falha aqui só avisa.
async function guardarIdPerguntaReuniao(meetingId: string, msgId: string): Promise<void> {
  const { error } = await supabaseAdmin.from("meetings").update({ msg_id_pergunta_social: msgId }).eq("id", meetingId);
  if (error) console.warn("[CS/inbound] msg_id_pergunta_social não gravado (migration 20261021130000?):", error.message);
}

/**
 * Os dois lados concordaram: a reunião entra na agenda e nos lembretes.
 *
 * Fecha por dois caminhos: o social dá "ok" no horário do cliente, ou o cliente aceita a
 * contraproposta do social. Confere a agenda de novo antes, e só diz "fechado" se gravou.
 */
async function fecharReuniaoCombinada(p: {
  reu: Record<string, unknown>; cliente: string; iso: string; confirmadoPor: string;
  grupoEquipe: string; respondeA?: string;
}): Promise<{ fechou: boolean; conflito?: string }> {
  const { reu, cliente: nomeCli, iso, confirmadoPor, grupoEquipe, respondeA } = p;
  const { textoFechado, textoPedeLink } = await import("@/lib/cs/agendar-reuniao");
  const { porExtenso } = await import("@/lib/cs/parse-horario");
  const { mencionar } = await import("@/lib/cs/mencao");
  const fimIso = new Date(new Date(iso).getTime() + 3600_000).toISOString();

  // ── CONFERE DE NOVO ANTES DE FECHAR ────────────────────────────────
  //
  // Entre o agente propor e o social responder passaram horas ou dias, e nesse intervalo a
  // própria pessoa pode ter marcado outra coisa pela tela. Confirmar sem reconferir é como
  // se cria reunião dupla — o tipo de erro que só aparece na hora da chamada.
  const { conflitoDoResponsavel, textoConflito } = await import("@/lib/cs/conflito-reuniao");
  const conf = await conflitoDoResponsavel((reu.responsavel as string) || null, iso, fimIso, reu.id as string);
  if (conf) {
    const mc = await mencionar((reu.responsavel as string) || null).catch(() => ({ trecho: "", jids: [] as string[] }));
    const rConf = await csSendGroupText(grupoEquipe, textoConflito(nomeCli, porExtenso(iso), conf, mc.trecho), respondeA,
      { origem: "cs-reuniao-conflito", destino: "interno" }, mc.jids);
    // O aviso de conflito pede outro horário: a resposta a ELE também vale (5.1).
    if (rConf.ok && rConf.id) await guardarIdPerguntaReuniao(reu.id as string, rConf.id);
    console.log(`[CS/inbound] conflito: ${nomeCli} ${iso} choca com ${conf.cliente}`);
    return { fechou: false, conflito: conf.cliente };
  }

  const { atualizarReuniao, SEM_LEMBRETES } = await import("@/lib/cs/reuniao-ciclo-server");
  const gravou = await atualizarReuniao(reu.id as string, {
    estado: "agendada", start_at: iso, end_at: fimIso,
    confirmado_em: new Date().toISOString(),
    confirmado_por: confirmadoPor,
    // Lembrete de outro horário não vale para este: sem limpar, reunião remarcada ficava sem aviso.
    ...SEM_LEMBRETES,
  });
  if (!gravou.id) {
    // O cliente NÃO recebe "Confirmado!" de uma reunião que não entrou na agenda.
    console.error("[CS/inbound] fechar reunião:", gravou.erro);
    await csSendGroupText(grupoEquipe,
      `⚠️ Não consegui gravar a reunião da *${nomeCli}* em *${porExtenso(iso)}* (${gravou.erro}). Não mandei nada pro cliente. Marca pela aba Reuniões?`,
      respondeA, { origem: "cs-reuniao-falha", destino: "interno" });
    return { fechou: false };
  }

  // A FICHA DO CLIENTE PRECISA SABER. `client_journey.proxima_reuniao` existia e só era
  // preenchida pelo RESUMO — depois da reunião ter acontecido. Ou seja: a ficha sabia da
  // última reunião e nunca da próxima, que é justamente a informação que serve para
  // preparar. Quem lê a jornada (/jornada, raio-x, preparo) passa a ver o compromisso.
  await supabaseAdmin.from("client_journey")
    .upsert({ client_id: reu.client_id as string, proxima_reuniao: iso }, { onConflict: "client_id" })
    .then(() => {}, (e) => console.error("[CS/inbound] jornada proxima_reuniao:", e));

  const quandoTxt = porExtenso(iso);
  // Sem link gravado, o "fechado" já vem com o pedido: é a única mensagem que a equipe lê
  // sobre esta reunião hoje, e pedir depois seria uma notificação a mais pelo mesmo assunto.
  const linkJa = (reu.link_reuniao as string) || null;
  const { textoAvisosPrevistos } = await import("@/lib/cs/reuniao-mensal");
  let fechado = textoFechado(nomeCli, quandoTxt, textoAvisosPrevistos(iso));
  if (!linkJa) {
    const mm = await mencionar((reu.responsavel as string) || null).catch(() => ({ trecho: "", jids: [] as string[] }));
    fechado += textoPedeLink(mm.trecho);
  }
  const rFechado = await csSendGroupText(grupoEquipe, fechado, respondeA,
    { origem: "cs-reuniao-fechada", destino: "interno" });
  // O link colado depois precisa CITAR este pedido (5.1) — guarda o id para casar.
  if (!linkJa && rFechado.ok && rFechado.id) {
    void supabaseAdmin.from("meetings").update({ msg_id_pedido_link: rFechado.id }).eq("id", reu.id as string)
      .then(({ error }) => { if (error) console.warn("[CS/inbound] msg_id_pedido_link (migration 20261021130000?):", error.message); });
  }
  // E o cliente precisa saber que está confirmado — ele ficou esperando desde a proposta.
  if (reu.group_jid) {
    await csSendGroupText(reu.group_jid as string,
      `📅 Confirmado! Nossa reunião fica *${quandoTxt}* — online, uns 30 minutinhos.${linkJa ? `\n🔗 ${linkJa}` : ""} Até lá! 👋`, undefined,
      { origem: "cs-reuniao-fechada", destino: "cliente", clientId: reu.client_id as string });
  }
  console.log(`[CS/inbound] reunião ${nomeCli} confirmada → ${iso}`);
  return { fechou: true };
}

// Processa o papo (após o debounce): responde UMA vez, com memória curta do grupo. Roda fora do
// ciclo do webhook (o reply sai pela Evolution), então nunca segura a resposta HTTP.
async function responderPapo(p: {
  groupJid: string; authorJid?: string | null; authorName?: string | null;
  quotedMsgId?: string | null; texto: string; sinais: SinaisDoPapo; descontraido: boolean;
  /** Remetente com papel operacional. Sem isso, "fiz a tarefa" não marca nada — é nível C. */
  podeAgir: boolean;
  /** Nome do remetente na Gestão da Equipe (pelo número) e id da mensagem: dizem de quem é a tarefa avisada. */
  autorEquipe?: string | null; naoConferiAutor?: boolean; messageId?: string | null;
}) {
  try {
    // MEMÓRIA = o que o GRUPO disse nas últimas horas, do banco (30/11/2026 — lib/cs/historico-grupo):
    // inclui a conversa entre colegas que não chamou o agente e sobrevive ao deploy. A memória do
    // processo fica só de reserva, para quando o banco não responde.
    const { carregarHistoricoDoGrupo } = await import("@/lib/cs/historico-grupo");
    const historico = (await carregarHistoricoDoGrupo(p.groupJid, { atual: p.texto, autorAtual: p.authorName ?? null }))
      ?? histTexto(p.groupJid);
    pushHist(p.groupJid, p.authorName || "Alguém", p.texto);
    const snap = await montarSnapshotCS();
    const conv = await conversarComEquipe({
      mensagem: p.texto, autor: p.authorName || "", contexto: snap.texto,
      descontraido: p.descontraido, historico: historico || undefined,
    });
    // Avisaram que uma tarefa foi feita? Marca no sistema (fecha o loop da cobrança). 25/10/2026 (13.1): só a tarefa
    // de quem avisou, ou a que o aviso cita; empate pergunta; a resposta sempre diz o título e o dono.
    const refTarefa = conv.ok ? conv.data?.tarefa_feita ?? null : null;
    const aviso: ResultadoAviso | null = refTarefa && p.podeAgir
      ? await marcarTarefaPeloAviso({ autor: p.autorEquipe ?? null, referencia: refTarefa, mensagem: p.texto, msgId: p.messageId })
      : null;
    let resp0 = (conv.ok && conv.data?.resposta) ? conv.data.resposta : "Opa! Tô por aqui 👋 me chama que eu ajudo.";
    // PALPITE SOBRE O SISTEMA NUNCA SAI. "pode ser um bug", "verifica se tá atualizado", "pode ser
    // que tá filtrando" — o agente não vê o painel e não tem como saber. Chamado pelo nome recebe
    // a frase honesta; sem nome, vira recibo e cala. Regra em código porque o prompt já proibia e
    // hoje (11/09) saiu quatro vezes seguidas.
    const palpite = ehPalpiteSobreSistema(resp0);
    if (palpite) {
      console.log(`[CS/inbound] palpite barrado: "${resp0.slice(0, 60)}"`);
      resp0 = RESPOSTA_SEM_VISAO_DO_PAINEL;
    }
    // O "Vou marcar como feita ✅" da IA só sai com a marcação de verdade: o texto da tarefa (título, dono, como
    // desfazer) toma o lugar dele. Sem tarefa que bata, ou sem permissão, a promessa cai — e a explicação só sai
    // quando chamaram o agente pelo nome (avisar a cada "terminei" seria ruído).
    let resp = resp0;
    let calarPromessa = false;
    if (aviso && aviso.tipo !== "nada") {
      resp = respostaPrometeMarcar(resp0) ? aviso.texto : `${resp0}\n\n${aviso.texto}`;
    } else if (refTarefa && respostaPrometeMarcar(resp0)) {
      const porque = p.podeAgir ? textoNaoAchei(refTarefa) : textoSemPermissao(!!p.naoConferiAutor);
      if (p.sinais.chamadoPeloNome) resp = porque;
      else calarPromessa = true;
    }
    if (calarPromessa) {
      pushHist(p.groupJid, "Você (Lone)", "(calei: tarefa avisada não foi marcada)");
      console.log(`[CS/inbound] calei a promessa de marcar tarefa (${p.podeAgir ? "sem tarefa que bata" : "sem autoridade"}): (${textoParaLog(p.texto)})`);
      return;
    }
    // "ANOTEI" SEM TER ANOTADO NÃO SAI (30/11/2026). Caso real (25/11): "Reunião do [cliente] dia 25 às
    // 14:30 tá anotada 📅" — nada gravado. O papo não grava nada; só o "ensino" (regra proposta) e a
    // tarefa marcada são escritas de verdade, e elas têm a própria confirmação.
    const escreveuDeVerdade = !!(conv.ok && conv.data?.ensino?.cliente && conv.data?.ensino?.regra) || (!!aviso && aviso.tipo !== "nada");
    if (!escreveuDeVerdade && afirmaQueRegistrou(resp)) {
      console.log(`[CS/inbound] "anotei" sem gravação barrado: "${resp.slice(0, 60)}"`);
      if (!p.sinais.chamadoPeloNome) {
        pushHist(p.groupJid, "Você (Lone)", "(calei: diria que anotei algo que não gravei)");
        return;
      }
      resp = RESPOSTA_NAO_REGISTREI;
    }
    // Manda ou cala? Só o chamado pelo nome passa por cima do "ignorar" e do recibo vazio.
    const veredicto = {
      ignorar: !!(conv.ok && conv.data?.ignorar === true),
      // Recibo: o detector antigo (curto, sem nome) OU o novo (abertura + nome + fecho de cortesia)
      // OU um palpite que foi trocado pela frase honesta sem ninguém ter chamado pelo nome.
      soRecibo: ehSoRecibo(resp) || ehFillerComNome(resp) || (palpite && !p.sinais.chamadoPeloNome),
      marcouTarefa: !!aviso && aviso.tipo !== "nada",
    };
    if (!deveFalar(p.sinais, veredicto)) {
      const motivo = veredicto.ignorar ? "não era pra Lone" : "era só recibo";
      pushHist(p.groupJid, "Você (Lone)", `(calei: ${motivo})`);
      console.log(`[CS/inbound] calei (${motivo}): (${textoParaLog(p.texto)})`);
      return;
    }
    const enviada = await csSendGroupText(p.groupJid, resp, p.quotedMsgId || undefined);
    if (aviso) lembrarMensagem(enviada.id, aviso); // "reabre" / o número citando esta mensagem acham a tarefa
    pushHist(p.groupJid, "Você (Lone)", resp);      // lembra o que ELA disse → não repete
    // A janela de continuação abre com o NOME e não desliza com a resposta do agente. Era o
    // deslizar que fazia a conversa não acabar nunca.
    if (abreJanela(p.sinais)) conversaAtiva.set(chaveConversa(p.groupJid, p.authorJid), Date.now());
    const ensino = conv.ok ? conv.data?.ensino : null;
    if (ensino?.cliente && ensino?.regra) {
      const alvo = await resolveClientePorNome(ensino.cliente);
      if (alvo) {
        // FASE 0A: regra permanente pede ok. Temporária continua automática com expiração.
        const r = await proporRegra({
          clientId: alvo.id, clienteNome: alvo.nome, texto: ensino.regra, escopo: "sempre",
          sourceMessage: p.texto, author: p.authorName || p.authorJid || null, groupJid: p.groupJid,
        });
        if (r.tipo === "temporaria_ativa") await sincronizarBriefingAprendido(alvo.id);
        console.log(`[CS/inbound] regra (${alvo.nome}) → ${r.tipo}: ${ensino.regra.slice(0, 60)}`);
      }
    }
    console.log(`[CS/inbound] conversa (debounced) com ${p.authorName ? autorParaLog(p.authorName, null) : "equipe"}: (${textoParaLog(p.texto)})`);
  } catch (e) {
    console.error("[CS/inbound] responderPapo erro:", e);
  }
}

// Radar de datas ("Lone, que datas vêm aí?" / "datas comemorativas do mês"). Determinístico.
function ehPerguntaDatas(text: string): boolean {
  const t = (text || "").toLowerCase();
  if (!chamaOAgente(t)) return false;
  return /(datas? comemorativ|que datas|datas (da semana|do m[eê]s|chegando|vindo|v[eê]m)|pr[oó]ximas? datas|calend[aá]rio de datas|alguma data (boa|chegando|vindo|a[ií]))/.test(t);
}

// Ideias de post ("Lone, me dá ideias de post pro Contele" / "o que postar na Farmácia?").
function ehPedidoIdeias(text: string): boolean {
  const t = (text || "").toLowerCase();
  if (!chamaOAgente(t)) return false;
  return /(ideias? (de|pra|para) (post|conte[uú]do)|me d[aá] (uma[s]? )?ideia|inspira[çc][aã]o|sugest([aã]o|[oõ]es) de (post|conte[uú]do)|o que postar)/.test(t);
}

// Equipe pedindo pra CRIAR uma demanda ("Lone, cria uma demanda na [cliente] sobre X").
// Roda DEPOIS do roteiro (roteiro tem precedência em "anúncio/criativo").
function ehPedidoCriarDemanda(text: string): boolean {
  const t = text.toLowerCase();
  if (!chamaOAgente(t)) return false;
  const acao = /\b(cria|criar|crie|cadastra|cadastrar|abre|abrir|abra|monta|montar|adiciona|adicionar|coloca|colocar|registra|registrar|lan[çc]a|lan[çc]ar)\b/.test(t);
  const obj = /\b(demanda|demandas|card|cards|pedido|tarefa|pe[çc]a|cria[çc][aã]o|arte|post|story|stories|panfleto|banner|reels|v[íi]deo)\b/.test(t);
  return acao && obj;
}
// Assunto da demanda = o que vem depois de "sobre" (ou a mensagem toda como contexto).
function extrairAssunto(text: string): string {
  const m = text.match(/\bsobre\s+(.+)$/i);
  return (m?.[1] || text).trim().slice(0, 140);
}

// Preposições/artigos que NÃO distinguem cliente (evita "em"/"de" casarem palavra do nome).
const PREP_NOME = new Set(["em", "de", "da", "do", "das", "dos", "e", "a", "o", "as", "os", "no", "na", "com", "para", "pra", "pro", "por"]);

// Acha o cliente citado na mensagem por PALAVRA INTEIRA (não substring — "vida" não casa
// "atividade", "wt" não casa no meio de outra palavra). Pontua por nº de palavras distintivas do
// nome que aparecem como PALAVRA no texto (tolerando singular/plural). Retorna null se NENHUM casar
// OU se houver EMPATE no topo entre 2 clientes (ambíguo → o chamador pergunta "de qual cliente?",
// melhor que chutar o errado — era a raiz do vazamento WT→Farmácia).
async function resolveClientePorNome(text: string): Promise<{ id: string; nome: string; nicho?: string } | null> {
  const { data: clients } = await supabaseAdmin
    .from("clients").select("id, name, nome_fantasia, nicho, industry").or("active.is.null,active.eq.true");
  const palavras = new Set(normNome(text).split(/\s+/).filter(Boolean));
  const casa = (w: string) =>
    palavras.has(w) || (w.endsWith("s") && palavras.has(w.slice(0, -1))) || palavras.has(w + "s");
  const scored: { id: string; nome: string; nicho?: string; score: number; chars: number }[] = [];
  for (const c of clients ?? []) {
    const nome = (c.nome_fantasia as string) || (c.name as string) || "";
    const words = normNome(nome).split(/\s+/).filter((w) => w.length >= 2 && !STOP_NOME.has(w) && !PREP_NOME.has(w));
    let score = 0, chars = 0;
    for (const w of words) if (casa(w)) { score++; chars += w.length; }
    if (score > 0) scored.push({ id: c.id as string, nome, nicho: (c.nicho as string) || (c.industry as string) || undefined, score, chars });
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score || b.chars - a.chars);
  // Empate no topo (mesmo nº de palavras) → ambíguo: pergunta em vez de arriscar o cliente errado.
  if (scored.length > 1 && scored[1].score === scored[0].score) return null;
  const top = scored[0];
  return { id: top.id, nome: top.nome, nicho: top.nicho };
}

// Monta a demanda a partir do PEDIDO da equipe (texto livre) + cliente já resolvido: roda o A3,
// insere a demanda pendente e posta o "NOVO PEDIDO" no grupo. Reusado pelo comando direto e pela
// conclusão do "aguardando_cliente" (quando o time responde o nome depois). Retorna null se falhou.
async function montarDemandaComando(
  c: Record<string, unknown>, requestText: string, quem: string, messageId: string | undefined, groupJid: string,
): Promise<{ titulo: string; cliente: string } | null> {
  const clienteNome = nomeOf(c);
  const clienteBriefing = await loadBriefingCombinado(c.id as string, briefingCompleto(c));
  const csRules = await fetchClientCsRules(c.id as string);
  const regrasFmt = csRules.filter((rr) => rr.escopo !== "roteiro").map((rr) => `${rr.texto} (${rr.escopo})`);
  const assunto = extrairAssunto(requestText);
  const tipo: CsDemandType = "arte_nova";
  const a3 = await gerarBriefing({
    clienteNome, clienteNicho: c.nicho as string, clienteBriefing, regras: regrasFmt,
    tipo, urgencia: "media", resumo: assunto, mensagemOriginal: requestText,
  });
  const briefingTxt = a3.ok && a3.data ? formatBriefing(a3.data) : `${assunto}\nPedido da equipe: "${requestText}"`;
  const titulo = a3.ok && a3.data ? a3.data.titulo : assunto;
  const responsavel = resolveResponsavel(tipoToArea(tipo), {
    assigned_social: c.assigned_social as string, assigned_designer: c.assigned_designer as string, assigned_traffic: c.assigned_traffic as string,
  });
  const codigo = randomBytes(2).toString("hex");
  const { data: novaDem, error: insErr } = await supabaseAdmin.from("cs_demandas").insert({
    codigo, group_jid: groupJid, client_id: c.id as string, cliente_nome: clienteNome,
    author: quem, message_id: messageId, message_text: requestText,
    tipo, urgencia: "media", confianca: 1, resumo: titulo, briefing: briefingTxt, responsavel, status: "pendente",
  }).select("id").single();
  if (insErr || !novaDem) {
    console.error("[CS/inbound] montarDemandaComando:", insErr?.message);
    await csSendGroupText(groupJid, `Eita, não consegui montar a demanda do *${clienteNome}* agora 😕 tenta de novo?`);
    return null;
  }
  const a3d = a3.ok ? a3.data : null;
  const txt = `🆕 *NOVO PEDIDO — ${clienteNome}*\n👤 ${responsavel}${quem ? ` · pedido por ${quem}` : ""}\n\n📩 Pedido:\n*${titulo}*\n\n${a3d ? `📋 ${a3d.briefing.trim()}\n_${a3d.formato_sugerido} · prazo ${a3d.prazo_sugerido}_` : `📋 _"${requestText}"_`}\n\n👉 Responde aqui: *ok* (crio o card) · *não* (deixa pra lá) · *ajustar*`;
  const rsug = await csSendGroupText(groupJid, txt);
  if (rsug.ok && rsug.id) await supabaseAdmin.from("cs_demandas").update({ msg_id_sugestao: rsug.id }).eq("id", novaDem.id);
  console.log(`[CS/inbound] demanda montada → ${clienteNome}: ${titulo} (${codigo})`);
  return { titulo, cliente: clienteNome };
}

// Acha a demanda alvo da resposta — SEM chute: 1) reply na sugestão (se já foi decidida, sinaliza
// pro handler AVISAR em vez de agir — reply que não casa com sugestão nenhuma é conversa, não
// comando); 2) código (legado); 3) sem reply/código, só quando existe EXATAMENTE 1 pendente
// recente (<2h). O fallback antigo ("última pendente global") confirmava a demanda ERRADA quando
// havia 2+ pendentes ou no retry do webhook — card criado que ninguém aprovou.
interface AlvoDemanda {
  demanda: Record<string, unknown> | null;
  jaDecidida?: Record<string, unknown> | null;
  ambiguas?: number;
  candidatas?: Record<string, unknown>[];
}
async function acharDemanda(quotedMsgId?: string, codigo?: string): Promise<AlvoDemanda> {
  if (quotedMsgId) {
    const { data } = await supabaseAdmin.from("cs_demandas").select("*")
      .eq("msg_id_sugestao", quotedMsgId).eq("status", "pendente").maybeSingle();
    if (data) return { demanda: data };
    const { data: dec } = await supabaseAdmin.from("cs_demandas").select("*")
      .eq("msg_id_sugestao", quotedMsgId).neq("status", "pendente")
      .order("decided_at", { ascending: false }).limit(1).maybeSingle();
    return { demanda: null, jaDecidida: dec ?? null };
  }
  if (codigo) {
    const { data } = await supabaseAdmin.from("cs_demandas").select("*").eq("codigo", codigo).eq("status", "pendente").maybeSingle();
    return { demanda: data ?? null };
  }
  const desde = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  const { data: pend } = await supabaseAdmin.from("cs_demandas").select("*")
    .eq("status", "pendente").gte("created_at", desde)
    .order("created_at", { ascending: false }).limit(5);
  if (pend && pend.length === 1) return { demanda: pend[0] };
  return { demanda: null, ambiguas: pend?.length ?? 0, candidatas: pend ?? [] };
}

// Reencontra a demanda PENDENTE citada num reply pelo TEXTO citado — usado quando o id do quote NÃO
// bate com o msg_id_sugestao (o COMPLEMENTO reposta e sobrescreve o id, ou o formato do id difere
// entre envio e reply). Corrige o "dei ok num reply e ele ignorou". O texto citado tem
// "NOVO PEDIDO — {cliente}" / "COMPLEMENTO — {cliente}" + o resumo.
async function acharDemandaPorTexto(quotedText: string): Promise<Record<string, unknown> | null> {
  const q = quotedText.toLowerCase();
  const { data: pend } = await supabaseAdmin.from("cs_demandas").select("*")
    .eq("status", "pendente").order("created_at", { ascending: false }).limit(40);
  if (!pend?.length) return null;
  // 1) o RESUMO da demanda aparece no texto citado (sinal forte e específico).
  const porResumo = pend.filter((d) => {
    const r = ((d.resumo as string) || "").trim().toLowerCase();
    return r.length >= 6 && q.includes(r);
  });
  if (porResumo.length) return porResumo[0];
  // 2) senão, o cliente_nome aparece E é o ÚNICO pendente desse cliente (evita ambiguidade).
  const porCliente = pend.filter((d) => {
    const cn = ((d.cliente_nome as string) || "").trim().toLowerCase();
    return cn.length >= 4 && q.includes(cn);
  });
  if (porCliente.length === 1) return porCliente[0];
  return null;
}

// ─── Desambiguação humana: quando há VÁRIOS pedidos abertos, em vez de "responde na mensagem"
// (seco/robótico), o agente LISTA por nome e aceita número / nome / "todas". ───
function listarPendentes(cands: Record<string, unknown>[]): string {
  const linhas = cands.slice(0, 5)
    .map((d, i) => `*${i + 1})* ${(d.resumo as string) || (d.message_text as string) || "pedido"} _(${(d.cliente_nome as string) || "cliente"})_`)
    .join("\n");
  return `Tenho *${cands.length}* pedidos abertos aqui:\n${linhas}\n\nResponde o *número*, o *nome*, ou *todas* — que eu já crio o card certinho. 😉`;
}

// Retorna as demandas escolhidas na mensagem: "todas"/"as duas" → todas; "1"/"1 e 2" → índices;
// nome (palavra ≥4 chars que aparece no resumo/cliente) → as que casam; null se não deu pra saber.
function selecionarDemandas(text: string, cands: Record<string, unknown>[]): Record<string, unknown>[] | "todas" | null {
  const t = text.trim().toLowerCase();
  if (/\b(todas|todos|as\s+duas|os\s+dois|ambas|ambos|as\s+2|os\s+2|tudo)\b/.test(t)) return "todas";
  const nums = [...new Set((t.match(/\b[1-9]\b/g) || []).map(Number))].filter((n) => n >= 1 && n <= cands.length);
  if (nums.length) return nums.map((n) => cands[n - 1]);
  const STOP = new Set(["card", "cria", "criar", "crie", "arte", "post", "pra", "para", "com", "que", "esse", "essa", "isso", "aquele", "aquela", "pedido", "cliente", "fazer", "faz", "manda", "pode", "quero", "esses", "essas"]);
  const palavras = t.split(/[\s,.!?]+/).filter((w) => w.length >= 4 && !STOP.has(w));
  if (palavras.length) {
    const hits = cands.filter((d) => {
      const alvo = `${(d.resumo as string) || ""} ${(d.cliente_nome as string) || ""}`.toLowerCase();
      return palavras.some((w) => alvo.includes(w));
    });
    if (hits.length) return hits;
  }
  return null;
}

// A mensagem parece uma CONFIRMAÇÃO livre (sem ser o "ok" exato do parseDecision)?
function ehConfirmacaoLivre(text: string): boolean {
  if (parseDecision(text)?.acao === "confirmar") return true;
  const t = text.trim().toLowerCase();
  return /\b(pode criar|cria(r)? o card|crie o card|cria esse|cria isso|pode fazer|manda ver|t[aá] certo|est[aá] tudo certo|tudo certo|fechou|pode mandar|aprovad[oa]|pode ir)\b/.test(t);
}

// A mensagem parece SÓ uma seleção (pós-listagem): "1", "1 e 2", "as duas", "todas".
function pareceSelecao(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (/^\s*[1-9]([\s,e]+[1-9])*\s*$/.test(t)) return true;
  return /\b(todas|todos|as\s+duas|os\s+dois|ambas|ambos|as\s+2|os\s+2)\b/.test(t);
}

// Onboarding: acha o cliente pelo nome ou cria um mínimo (clients só exige `name`), linkando o grupo.
// Match RÍGIDO (mín. 4 chars + proporção de tamanho): substring crua fazia "Casa Nova" casar com
// "Nova" e REPONTAVA o grupo do cliente antigo — contaminação silenciosa de demandas/relatórios.
async function ensureClienteOnboarding(nome: string, groupJid: string): Promise<{ id: string; nome: string } | null> {
  const t = (nome || "").trim();
  if (t) {
    const { data: all } = await supabaseAdmin.from("clients").select("id, name, nome_fantasia, whatsapp_group_jid").or("active.is.null,active.eq.true");
    const nt = normNome(t);
    const casa = (x: string) => x.length >= 4 && nt.length >= 4 &&
      (x === nt || ((x.includes(nt) || nt.includes(x)) && Math.min(x.length, nt.length) / Math.max(x.length, nt.length) >= 0.5));
    const hit = (all ?? []).find((c) => casa(normNome((c.name as string) || "")) || casa(normNome((c.nome_fantasia as string) || "")));
    if (hit) {
      const jidAtual = (hit.whatsapp_group_jid as string) || null;
      if (jidAtual && jidAtual !== groupJid) {
        // Homônimo JÁ mapeado em outro grupo — NÃO repontar (derrubaria o mapeamento do antigo).
        // Provavelmente é cliente novo de nome parecido → cria novo.
        console.warn(`[CS/onboarding] "${t}" casa com cliente já mapeado em outro grupo — criando cliente novo`);
      } else {
        await supabaseAdmin.from("clients").update({ whatsapp_group_jid: groupJid }).eq("id", hit.id);
        return { id: hit.id as string, nome: (hit.nome_fantasia as string) || (hit.name as string) };
      }
    }
  }
  const { data: novo, error } = await supabaseAdmin
    .from("clients").insert({ name: t || "Novo cliente", whatsapp_group_jid: groupJid, status: "onboarding" })
    .select("id, name").maybeSingle();
  if (error || !novo) { console.error("[CS/onboarding] criar cliente:", error?.message); return null; }
  // Cliente novo pelo grupo: já nasce com o link do portal. O aviso vai ao grupo INTERNO de cadastro,
  // nunca a este grupo (lib/portal/link-automatico.ts).
  void import("@/lib/portal/link-automatico")
    .then((m) => m.dispararLinkDoPortal(novo.id as string, "grupo_whatsapp"))
    .catch((e) => console.error("[CS/onboarding] link do portal:", e));
  return { id: novo.id as string, nome: novo.name as string };
}

// Salva o briefing do onboarding como nova versão CURRENT em client_briefings.
async function salvarBriefingOnboarding(clientId: string, est: BriefingEstruturado): Promise<boolean> {
  const { data: maxv } = await supabaseAdmin
    .from("client_briefings").select("version").eq("client_id", clientId).order("version", { ascending: false }).limit(1).maybeSingle();
  const version = ((maxv?.version as number) ?? 0) + 1;
  await supabaseAdmin.from("client_briefings").update({ is_current: false }).eq("client_id", clientId).eq("is_current", true);
  const { error } = await supabaseAdmin.from("client_briefings").insert({
    client_id: clientId, version, is_current: true,
    resumo_estrategico: est.resumo_estrategico, contato: est.contato, posicionamento: est.posicionamento,
    produtos: est.produtos, produtos_destaque_atual: est.produtos_destaque_atual,
    publico_alvo: est.publico_alvo, dores: est.dores, tom_voz: est.tom_voz,
    observacoes_estrategicas: est.observacoes_estrategicas,
    palavras_proibidas: est.palavras_proibidas, concorrentes_evitar_mencionar: est.concorrentes_evitar_mencionar,
    ganchos: est.ganchos, ctas: est.ctas,
  });
  if (error) { console.error("[CS/onboarding] salvar briefing:", error.message); return false; }
  return true;
}

// ehFatoTemporario mudou para lib/cs/regras-propostas.ts (Fase 0A).

// Pra cobrança/status: acha entre os cards recentes do cliente o mais relacionado ao tema
// (>=2 palavras distintivas em comum com o título). Evita cobrar algo já entregue.
async function acharCardRelacionado(
  clientId: string, topic: string,
): Promise<{ id: string; title: string; status: string; social_media: string | null; designer_delivered_at: string | null; ambiguo: boolean } | null> {
  const { data: cards } = await supabaseAdmin
    .from("content_cards").select("id, title, status, social_media, designer_delivered_at")
    .eq("client_id", clientId).is("archived_at", null)
    .order("created_at", { ascending: false }).limit(25);
  if (!cards || !cards.length) return null;
  const tw = normNome(topic).split(/\s+/).filter((w) => w.length >= 4);
  if (!tw.length) return null;
  const scored = cards
    .map((card) => ({ c: card, score: tw.filter((w) => normNome((card.title as string) || "").includes(w)).length }))
    .filter((s) => s.score >= 2)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return null;
  const best = scored[0];
  // Ambíguo: 2+ cards com o MESMO score máximo (não dá pra saber qual arte é) → o chamador pergunta.
  const ambiguo = scored.length > 1 && scored[1].score === best.score;
  return {
    id: (best.c.id as string),
    title: (best.c.title as string) || "arte",
    status: (best.c.status as string) || "—",
    social_media: (best.c.social_media as string) || null,
    designer_delivered_at: (best.c.designer_delivered_at as string) || null,
    ambiguo,
  };
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  // Uma execução por mensagem recebida: tudo que ela toca (OpenAI, banco, WhatsApp) responde pelo
  // mesmo id, e no fim vira uma linha em agent_runs com custo e desfecho (lib/obs/correlacao.ts).
  return comExecucao({ origem: "inbound", ator: "agente" }, () => processarInbound(req));
}

async function processarInbound(req: NextRequest) {
  const payload = (await req.json().catch(() => null)) as EvolutionUpsert | null;
  if (!payload) return NextResponse.json({ ok: true, skip: "corpo inválido" });

  // ─── DM (não é grupo): é o Piloto SDR. O prospect responde no privado do mesmo número; o
  // parseUpsert abaixo descartaria. Só entra quem já é prospect — DM de desconhecido é ignorada lá.
  if (ehDm(payload)) {
    // SDR DESLIGADO (17/10/2026, decisão do Roberto): a Rafaela não responde mais prospect. Só volta
    // com PROSPECCAO_SDR=on no ambiente. A mensagem continua no celular do número; ninguém responde
    // automático por ele.
    if (process.env.PROSPECCAO_SDR !== "on") return NextResponse.json({ ok: true, skip: "SDR desligado" });
    definirAtor("sdr");
    try {
      return NextResponse.json(await tratarDmProspeccao(payload));
    } catch (err) {
      // 200 mesmo assim: a Evolution reenviaria o webhook e a mensagem já foi reclamada.
      const erro = err instanceof Error ? err.message : String(err);
      console.error("[prospeccao/inbound] falhou:", erro);
      return NextResponse.json({ ok: true, erro });
    }
  }

  const msg = parseUpsert(payload);
  if (!msg) return NextResponse.json({ ok: true, skip: "não é mensagem de grupo com texto" });
  if (msg.fromMe) return NextResponse.json({ ok: true, skip: "própria mensagem" });

  // ─── INTERRUPTOR GERAL (25/10/2026): desligado na Central de Agentes, o Loninho não lê nada dos
  // grupos — cliente, time e vendas. Vem antes do claim e de qualquer IA: nada é gasto nem respondido.
  // A releitura da fila de não lidas recebe "não classificou" e a mensagem continua na fila.
  const portao = await loninhoPodeLer();
  if (!portao.ler) {
    console.log(`[CS/inbound] ${portao.motivo} — ignorada (grupo=${jidParaLog(msg.groupJid)})`);
    anotar(portao.motivo);
    return req.headers.get("x-cs-releitura") === "1"
      ? NextResponse.json({ ok: true, classified: false, reason: portao.motivo })
      : NextResponse.json({ ok: true, skip: portao.motivo });
  }
  // Quem é da equipe vem de team_members (a mesma fonte da autoridade), não mais só do .env.
  const equipeJids = await numerosDaEquipe();

  // Cap defensivo: texto gigante (colado/encaminhado) viraria milhares de tokens em cada estágio.
  if (msg.text.length > 4000) msg.text = msg.text.slice(0, 4000);

  // ─── RELEITURA (21/10/2026, auditoria 5.10): a rotina cs-nao-lidas manda de volta, com este
  // cabeçalho, a mensagem de cliente que a IA não conseguiu ler na primeira vez. O que já aconteceu
  // na primeira passada (claim, corpus, onboarding, NPS, "última fala do cliente", captura de
  // check-in) não se repete, e nada é dito ao cliente fora de hora. Só chega aqui quem passou pelo
  // segredo do webhook (POST → authorized). ───
  const releitura = req.headers.get("x-cs-releitura") === "1";

  // ─── Claim ATÔMICO por message_id: a Evolution reenvia o webhook enquanto os handlers lentos
  // (IA, 5-20s) ainda rodam — o check-then-insert antigo deixava passar duplicata (2 sugestões,
  // 2 cards, tokens 2x). Insert-first: o reenvio conflita no PK (23505) e morre aqui, antes de
  // gastar 1 token. Fail-open se a tabela não existir (migration 058 ainda não aplicada). ───
  if (msg.messageId && !releitura) {
    const { error: claimErr } = await supabaseAdmin
      .from("cs_processed_messages")
      .insert({ message_id: msg.messageId, group_jid: msg.groupJid });
    if (claimErr?.code === "23505") return NextResponse.json({ ok: true, skip: "message_id já processado (claim)" });
    if (claimErr) console.warn("[CS/inbound] claim indisponível (migration 058?):", claimErr.message);
  }

  // ─── GRUPO DE VENDAS (out/2026): o Loninho marca, registra e consulta follow-up do comercial
  // (lib/crm/assistente-server.ts). Sai daqui antes de tudo: não é grupo de cliente, não vai para o
  // corpus de estilo nem vira demanda, e só os sócios mandam. ───
  if (ehGrupoVendas(msg.groupJid)) {
    definirAtor("comercial");
    try {
      return NextResponse.json(await tratarGrupoVendas(msg, payload.data ?? {}));
    } catch (err) {
      const erro = err instanceof Error ? err.message : String(err);
      console.error("[crm-assistente] falhou:", erro);
      return NextResponse.json({ ok: true, erro }); // 200: a Evolution reenviaria e a mensagem já foi reclamada
    }
  }

  // ─── MODO OUVINTE (18/12/2026, decisão do dono): grupo de cliente ATIVO fora da allowlist do piloto
  // é lido para contexto e nada mais (lib/cs/ouvinte.ts). Aqui só se descobre o cliente — o mapa
  // grupo → cliente fica 60 s em cache — para o corpus gravar o cliente certo; quem sai cedo é o
  // portão da allowlist, mais abaixo. Grupo da allowlist e grupo nosso nem consultam: nada muda neles.
  const foraDaAllowlist = (() => {
    const allowCedo = pilotGroupAllowlist();
    const nosso = isInternalCmdGroup(msg.groupJid) || isTeamGroup(msg.groupJid) || isCadastroGroup(msg.groupJid);
    return !nosso && allowCedo.length > 0 && !allowCedo.includes(msg.groupJid);
  })();
  const clienteOuvinte = foraDaAllowlist && !releitura ? await clienteAtivoDoGrupo(msg.groupJid) : null;

  // ─── Corpus de estilo (passo 1 do aprendizado de estilo do CS) ───
  // Guarda uma amostra das mensagens de texto dos grupos pra depois a IA aprender o TOM de cada
  // grupo/cliente e do time da Lone. Fire-and-forget (não bloqueia o webhook). RLS ligado: só o
  // service_role lê (conversa de cliente é sensível). Retenção/poda vem numa próxima etapa.
  // ORDEM IMPORTA: este insert rodava aqui e SÓ aqui — antes da transcrição do áudio (~linha 890) e
  // da descrição da imagem. Como `msg.text` está vazio nesses casos, NOTA DE VOZ NUNCA ENTRAVA NO
  // CORPUS: cliente que fala por áudio ficava invisível pro aprendizado de estilo e de briefing (que
  // exigem volume mínimo de mensagens), e a transcrição — paga — era descartada se não virasse
  // demanda. Agora é uma função chamada nos 3 momentos, com guarda pra não duplicar.
  let corpusGravado = releitura; // na releitura a mensagem já entrou no corpus da primeira vez
  const gravarNoCorpus = (texto: string) => {
    if (corpusGravado || !texto || texto.trim().length < 3) return;
    corpusGravado = true;
    void supabaseAdmin.from("cs_message_corpus").insert({
      group_jid: msg.groupJid,
      is_team: isLoneTeam(msg.authorJid, equipeJids),
      author_jid: msg.authorJid ?? null,
      author_name: msg.authorName ?? null,
      text: texto.slice(0, 2000),
      // Ouvinte: o cliente ativo vai explícito (o trigger corpus_resolve_client pegaria o mais antigo
      // do grupo, mesmo inativo). Nos demais grupos o insert segue como sempre foi.
      ...(clienteOuvinte ? { client_id: clienteOuvinte } : {}),
    }).then(() => {}, () => {});
  };
  // Ouvinte guarda áudio e imagem só como marcador ("[áudio]", "[imagem]"): sem transcrever nem descrever.
  gravarNoCorpus(clienteOuvinte ? textoDoOuvinte(msg) : msg.text);

  try {
  // Diagnóstico (fase de piloto): toda mensagem REALMENTE recebida do webhook fica visível no log —
  // grupo, autor, se é imagem/áudio. Sem isso, mensagem descartada (allowlist/equipe) sumia sem
  // rastro e a gente ficava adivinhando se o webhook entregou.
  const naAllow = pilotGroupAllowlist();
  // 01/12/2026 (auditoria): sem o texto da mensagem e com o telefone mascarado (lib/cs/log-seguro.ts).
  console.log(`[CS/inbound] recv grupo=${jidParaLog(msg.groupJid)}${naAllow.length && !naAllow.includes(msg.groupJid) ? "(fora-allowlist)" : ""} autor="${autorParaLog(msg.authorName, msg.authorJid)}"${msg.isImage ? " [img]" : ""}${msg.isAudio ? " [audio]" : ""} texto=${textoParaLog(msg.text)}`);

  // ─── Onboarding em andamento neste grupo? A mensagem do cliente é uma RESPOSTA do onboarding. ───
  // Vem ANTES da allowlist: o grupo do cliente novo pode ainda não estar na allowlist.
  // 25/10/2026 (11.1): a releitura de um ÁUDIO de onboarding também passa aqui — só se a sessão ainda
  // estiver no mesmo passo de quando o áudio chegou (senão o time já resolveu e a resposta é velha).
  const passoReleitura = releitura ? passoOnboardingDaReleitura(payload) : null;
  if (!releitura || passoReleitura !== null) {
    const { data: sessLida } = await supabaseAdmin
      .from("cs_onboarding_sessions").select("*").eq("group_jid", msg.groupJid).eq("status", "coletando").maybeSingle();
    const sess = sessLida && (!releitura || (sessLida.step as number) === passoReleitura) ? sessLida : null;
    if (releitura && !sess) return NextResponse.json({ ok: true, skip: "onboarding já andou desde o áudio" });
    // Resposta de onboarding por NOTA DE VOZ (comum em briefing longo): transcreve AQUI — o bloco
    // geral de transcrição roda depois da allowlist, e grupo em onboarding pode nem estar nela.
    // 25/10/2026 (11.1): áudio que não dá pra ouvir não trava mais calado — vai para a fila de não
    // lidas (a rotina tenta de novo e segue o onboarding sozinha) e o time é avisado NA HORA.
    if (sess && msg.isAudio && !msg.text && !isLoneTeam(msg.authorJid, equipeJids)) {
      const ouvido = await ouvirAudio(payload.data ?? {});
      if (ouvido.ok) msg.text = ouvido.texto;
      else {
        const motivo = rotuloMotivoAudio(ouvido.motivo, ouvido.detalhe);
        console.warn(`[CS/inbound] 🎤 áudio do onboarding não ouvido (${sess.cliente_nome}): ${motivo} — ${ouvido.detalhe}`);
        if (releitura) return NextResponse.json({ ok: true, classified: false, reason: `áudio: ${motivo}`, soEsta: ouvido.motivo === "midia" });
        const cliente = (sess.cliente_nome as string) || "cliente";
        const { guardarNaoLida } = await import("@/lib/cs/nao-lidas-server");
        const guardado = await guardarNaoLida({
          messageId: msg.messageId, groupJid: msg.groupJid, clientId: (sess.client_id as string) ?? null, clienteNome: cliente,
          authorJid: msg.authorJid, authorName: msg.authorName, texto: "", recebidaEmSeg: msg.timestamp, erro: motivo,
          audio: { midia: midiaParaGuardar(payload.data, (sess.step as number) ?? 0), desistir: !tentarDeNovo(ouvido.motivo), avisado: true },
        });
        const internoOnb = internalGroupJid();
        if (internoOnb) {
          await csSendGroupText(internoOnb, textoOnboardingAudio({
            cliente, passo: (sess.step as number) ?? 0, total: ONBOARDING_TOTAL, motivo: ouvido.motivo, detalhe: ouvido.detalhe, guardado,
          }), undefined, { origem: "onboarding-audio", destino: "interno" });
        }
        return NextResponse.json({ ok: true, onboarding: "audio_nao_ouvido", motivo: ouvido.motivo, guardada: guardado });
      }
    }
    if (sess && !isLoneTeam(msg.authorJid, equipeJids) && !isTrivial(msg.text)) {
      const cliente = (sess.cliente_nome as string) || "cliente";
      const answers = ((sess.answers as Array<{ pergunta: string; resposta: string }>) ?? []);
      const step = (sess.step as number) ?? 0;
      answers.push({ pergunta: onboardingQuestion(step, cliente), resposta: msg.text });
      const next = step + 1;
      if (next < ONBOARDING_TOTAL) {
        await supabaseAdmin.from("cs_onboarding_sessions").update({ step: next, answers, updated_at: new Date().toISOString() }).eq("id", sess.id);
        await csSendGroupText(msg.groupJid, onboardingQuestion(next, cliente));
        return NextResponse.json({ ok: true, onboarding: "pergunta", step: next });
      }
      // Última resposta → agradece, estrutura e salva o briefing, avisa a equipe.
      await csSendGroupText(msg.groupJid, onboardingDone());
      let salvou = false;
      const est = await estruturarBriefing(cliente, answers);
      if (est.ok && est.data && sess.client_id) salvou = await salvarBriefingOnboarding(sess.client_id as string, est.data);
      await supabaseAdmin.from("cs_onboarding_sessions").update({ status: "concluido", answers, updated_at: new Date().toISOString() }).eq("id", sess.id);
      const internalFim = internalGroupJid();
      if (internalFim) await csSendGroupText(internalFim, `✅ Onboarding da *${cliente}* concluído!${salvou ? " Montei o briefing — revisa a ficha do cliente. O Lone Criativo já consegue gerar roteiro. 🎬" : " (não consegui salvar o briefing automático — confere os dados.)"}`);
      console.log(`[CS/inbound] onboarding concluído → ${cliente} (briefing salvo=${salvou})`);
      return NextResponse.json({ ok: true, onboarding: "concluido", cliente });
    }
    // Releitura de áudio do onboarding que não virou resposta (áudio sem fala): nada mais a fazer com ele.
    if (releitura) return NextResponse.json({ ok: true, skip: "áudio do onboarding sem resposta" });
  }

  // ─── NPS pós-reunião (lib/cs/nps-server.ts). Estreito: só age quando há pesquisa pendente PARA
  // ESTE GRUPO e a mensagem do cliente é a nota (0 a 10) ou o "o que faria virar 10". Vem antes da
  // allowlist pelo mesmo motivo do onboarding: a pergunta vai ao grupo do cliente, que pode não
  // estar nela. E antes do isTrivial, que descartaria um "9" (1 caractere). Só a nota → para aqui;
  // nota com pedido junto, ou o motivo → grava e segue o fluxo normal. ───
  if (msg.text && !releitura && !isLoneTeam(msg.authorJid, equipeJids)) {
    const nps = await tratarRespostaNps({
      groupJid: msg.groupJid, texto: msg.text, messageId: msg.messageId,
      citadaId: msg.quotedMsgId ?? null, autor: msg.authorName || msg.authorJid || null,
    });
    if (nps.consumir) return NextResponse.json({ ok: true, nps: nps.estado, nota: nps.nota });
  }

  // A ALLOWLIST É SOBRE GRUPO DE CLIENTE, NÃO SOBRE OS NOSSOS. Ela existe pra limitar em quais
  // grupos de CLIENTE o piloto atua. Grupo interno (artes, tráfego, equipe, cadastro) é canal
  // próprio do agente e não deveria depender dela — o de cadastro nasceu hoje, ficou fora da
  // lista, e o comando de contrato morria em "fora da allowlist" sem nenhum sinal.
  const allow = pilotGroupAllowlist();
  const grupoNosso = isInternalCmdGroup(msg.groupJid) || isTeamGroup(msg.groupJid) || isCadastroGroup(msg.groupJid);
  if (!grupoNosso && allow.length > 0 && !allow.includes(msg.groupJid)) {
    // Ouvinte: a mensagem já está no corpus (gravarNoCorpus acima, com o cliente). Sai sem responder,
    // sem card, sem IA, sem comando — nada do que vem abaixo roda (tests/cs-ouvinte.test.ts).
    if (clienteOuvinte) {
      console.log(`[CS/inbound] ouvinte grupo=${jidParaLog(msg.groupJid)} cliente=${clienteOuvinte}`);
      anotar("ouvinte: só contexto");
      return NextResponse.json({ ok: true, skip: "ouvinte: só contexto" });
    }
    return NextResponse.json({ ok: true, skip: "fora da allowlist do piloto" });
  }
  // AUTORIDADE PELO REMETENTE (Fase 0A). Até aqui, estar no grupo interno bastava para executar
  // comando. Agora o número precisa estar em team_members com papel operacional. Chamar "Lone" é
  // intenção, não credencial. Leitura (A/B) continua livre; ação (C+) exige `podeAgirC`.
  const autoridade = await podeAgir(msg.authorJid, "C");
  if (autoridade.autor) definirAtor(autoridade.autor.nome, autoridade.autor.papel);
  const podeAgirC = grupoNosso && autoridade.ok;
  if (grupoNosso && !autoridade.ok && msg.text) {
    console.log(`[CS/inbound] remetente sem autoridade para ação (${autorParaLog(msg.authorName, msg.authorJid)}) — só leitura`);
  }
  // 25/10/2026 (onda 5): comando de AÇÃO pedido por quem não tem autoridade recebe uma frase com o porquê
  // (lib/cs/autoridade-comandos.ts) e nada é feito. Antes férias, onboarding, mover card, ajustar pedido,
  // link da reunião e contrato rodavam para qualquer número que estivesse no grupo.
  const recusarSemAutoridade = async (acao: AcaoDoTime, resposta: Record<string, unknown>) => {
    await csSendGroupText(msg.groupJid, textoSemAutoridade(acao, { naoConferi: autoridade.naoConferi }), msg.messageId,
      { origem: "sem-autoridade", destino: "interno" });
    console.log(`[CS/inbound] ${acao} recusado: ${autorParaLog(msg.authorName, msg.authorJid)} sem autoridade${autoridade.naoConferi ? " (lista da equipe não carregou)" : ""}`);
    return NextResponse.json({ ok: true, ...resposta, autoridade: autoridade.naoConferi ? "nao_conferida" : "sem_autoridade" });
  };

  // ─── Nota de voz: baixa o áudio (Evolution) e TRANSCREVE (Whisper) → segue o fluxo com o texto.
  // Sem isso o agente é cego pra demanda mandada por áudio (muito comum no WhatsApp do cliente). ───
  // 25/10/2026 (auditoria 11.1): áudio que não dá pra ouvir (IA desligada ou sem crédito, mídia que não
  // baixa, longo demais) não some mais com "ok, skip". Do CLIENTE → fila de não lidas com o motivo (a
  // rotina cs-nao-lidas tenta de novo e avisa o time). Do TIME num grupo nosso → resposta na hora,
  // "não ouvi, manda por escrito". Do time no grupo do cliente → segue ignorado, como o texto dele.
  if (msg.isAudio && !msg.text) {
    // Nome do cliente (por grupo) viesa a grafia do Whisper — evita errar nome próprio na demanda.
    const { data: clisAud } = await supabaseAdmin
      .from("clients").select("id, name, nome_fantasia, nicho, agente_ativo").eq("whatsapp_group_jid", msg.groupJid).limit(10);
    // Grupo de mais de um cliente (B11): o áudio não é atribuído a um deles no escuro.
    const variosAud = (clisAud?.length ?? 0) > 1;
    const cliAud = clisAud?.find((k) => k.agente_ativo !== false) ?? clisAud?.[0] ?? null;
    const nomeAud = cliAud ? (variosAud ? juntarNomes((clisAud ?? []).map(nomeOf)) : nomeOf(cliAud)) : null;
    const ctxAud = cliAud ? [nomeAud, cliAud.nicho as string].filter(Boolean).join(", ") : undefined;
    const ouvido = await ouvirAudio(payload.data ?? {}, ctxAud);
    if (!ouvido.ok) {
      const motivo = rotuloMotivoAudio(ouvido.motivo, ouvido.detalhe);
      console.warn(`[CS/inbound] 🎤 áudio não ouvido (${autorParaLog(msg.authorName, msg.authorJid)} em ${jidParaLog(msg.groupJid)}): ${motivo} — ${ouvido.detalhe}`);
      // Releitura: continua na fila, a rotina tenta de novo na próxima rodada.
      // `soEsta`: mídia que não baixa é problema DESTA mensagem — a rotina segue para as outras em vez de parar.
      if (releitura) return NextResponse.json({ ok: true, classified: false, reason: `áudio: ${motivo}`, soEsta: ouvido.motivo === "midia" });
      if (grupoNosso) {
        // Pedido do time por áudio: quem falou está ali — responde uma vez (a cada 30 min por grupo).
        if (deveResponderAudioDoTime(audioDoTimeRespondido.get(msg.groupJid), Date.now())) {
          audioDoTimeRespondido.set(msg.groupJid, Date.now());
          await csSendGroupText(msg.groupJid, textoAudioDoTime(ouvido.motivo, ouvido.detalhe), msg.messageId, { origem: "audio-nao-ouvido", destino: "interno" });
        }
        return NextResponse.json({ ok: true, skip: "áudio do time não ouvido", motivo: ouvido.motivo });
      }
      const doTime = isLoneTeam(msg.authorJid, equipeJids) || ehNomeEquipeLone(msg.authorName);
      if (doTime || !cliAud || cliAud.agente_ativo === false) {
        return NextResponse.json({ ok: true, skip: "áudio não ouvido (não é pedido de cliente)", motivo: ouvido.motivo });
      }
      const { guardarNaoLida } = await import("@/lib/cs/nao-lidas-server");
      const guardado = await guardarNaoLida({
        messageId: msg.messageId, groupJid: msg.groupJid, clientId: variosAud ? null : ((cliAud.id as string) ?? null), clienteNome: nomeAud,
        authorJid: msg.authorJid, authorName: msg.authorName, texto: "", recebidaEmSeg: msg.timestamp, erro: motivo,
        audio: { midia: midiaParaGuardar(payload.data), desistir: !tentarDeNovo(ouvido.motivo) },
      });
      if (!guardado) {
        // Nem a fila guardou: o time fica sabendo agora, para o áudio não sumir.
        const internoAud = internalGroupJid();
        if (internoAud) await csSendGroupText(internoAud, textoAudioSemFila(nomeAud || "cliente", ouvido.motivo, ouvido.detalhe), undefined, { origem: "audio-nao-ouvido", destino: "interno" });
      }
      return NextResponse.json({ ok: true, skip: "áudio não ouvido", motivo: ouvido.motivo, guardada: guardado });
    }
    msg.text = ouvido.texto;
    if (!msg.text) return NextResponse.json({ ok: true, skip: "áudio sem fala" });
    console.log(`[CS/inbound] 🎤 áudio transcrito (${autorParaLog(msg.authorName, null)}): (${textoParaLog(msg.text)})`);
    // Releitura que ouviu: a fila passa a guardar o texto (se a classificação falhar, não paga o Whisper de novo).
    if (releitura) {
      const textoOuvido = msg.text;
      void import("@/lib/cs/nao-lidas-server").then((m) => m.trocarAudioPorTexto(msg.messageId, textoOuvido), () => {});
    }
    gravarNoCorpus(msg.text); // a fala do cliente entra no aprendizado igual a uma mensagem escrita
  }

  // ─── "reabre" (ou o número da opção) citando a confirmação/pergunta de TAREFA do agente (25/10/2026, 13.1). Vem
  // antes da demanda citada: o fallback por texto da demanda casaria o cliente que aparece na confirmação. ───
  if (msg.quotedMsgId && msg.text && (isInternalCmdGroup(msg.groupJid) || isTeamGroup(msg.groupJid))
    && ehCitacaoDeTarefa({ texto: msg.text, quotedMsgId: msg.quotedMsgId, quotedText: msg.quotedText })) {
    if (!podeAgirC) {
      await csSendGroupText(msg.groupJid, textoSemPermissao(autoridade.naoConferi), msg.messageId, { origem: "tarefa-sem-autoridade", destino: "interno" });
      return NextResponse.json({ ok: true, tarefa: "sem_autoridade" });
    }
    const r = await responderCitacaoDeTarefa({
      texto: msg.text, quotedMsgId: msg.quotedMsgId, quotedText: msg.quotedText,
      autor: autoridade.autor?.nome ?? null, msgId: msg.messageId,
    });
    if (r && r.tipo !== "nada") {
      const enviada = await csSendGroupText(msg.groupJid, r.texto, msg.messageId, { origem: "tarefa-citada", destino: "interno" });
      if (r.tipo === "marcou") lembrarMensagem(enviada.id, r);
      return NextResponse.json({ ok: r.tipo !== "falhou", tarefa: r.tipo });
    }
  }

  // ─── Reply direto numa SUGESTÃO do agente? Então é resposta de DEMANDA (ok/não/ajustar/
  // linguagem natural) — nunca roteiro/comando. Sem esta guarda, "ajustar <instrução>" era
  // sequestrado pelo handler de ajuste de roteiro (ehAjusteRoteiro casa ajusta/muda/troca em
  // qualquer posição) e o ajuste da demanda se perdia em silêncio. ───
  let demandaDaSugestao: Record<string, unknown> | null = null;
  // A demanda casou pelo ID da mensagem citada (sinal exato), não pelo texto citado (aproximado)?
  let sugestaoPeloId = false;
  if (msg.quotedMsgId && isInternalCmdGroup(msg.groupJid)) {
    const { data } = await supabaseAdmin.from("cs_demandas").select("*")
      .eq("msg_id_sugestao", msg.quotedMsgId).order("created_at", { ascending: false }).limit(1).maybeSingle();
    demandaDaSugestao = data ?? null;
    sugestaoPeloId = !!data;
  }
  // Fallback por TEXTO citado: o id do quote MUITAS vezes não bate (COMPLEMENTO troca o
  // msg_id_sugestao; ou o id de envio difere do stanzaId do reply). Reencontra a demanda pendente
  // pelo cliente/resumo citado — corrige "dei ok num reply de ontem e ele ignorou".
  if (!demandaDaSugestao && msg.quotedText && isInternalCmdGroup(msg.groupJid)) {
    demandaDaSugestao = await acharDemandaPorTexto(msg.quotedText);
  }

  // ─── RESPOSTA DO SOCIAL À REUNIÃO PROPOSTA PELO CLIENTE ──────────────────
  //
  // Roberto: "se o social mídia pedir outro horário, ele manda ao cliente e negocia, e depois
  // avisa ao social mídia o horário."
  //
  // 21/10/2026 (auditoria de erro recuperável, 5.1). Este bloco rodava ANTES de tudo e, com UMA
  // reunião esperando, qualquer "ok/sim/👍" do grupo interno — de qualquer pessoa, sobre qualquer
  // assunto, até o "ok" que aprova card — a confirmava, e o cliente recebia "📅 Confirmado!".
  // Agora só age quando a mensagem CITA a pergunta do agente sobre aquela reunião (pelo id gravado
  // em meetings.msg_id_pergunta_social ou pelo texto citado) e quem responde é o responsável ou a
  // gestão. Vem depois de achar a demanda citada: reply exato numa sugestão nunca é sobre reunião.
  // Citou a pergunta da reunião, a resposta é CONSUMIDA aqui: o fallback por texto da demanda
  // (acharDemandaPorTexto) casaria a demanda pendente do mesmo cliente.
  if (isInternalCmdGroup(msg.groupJid) && msg.text && msg.quotedMsgId && !sugestaoPeloId) {
    const ar = await import("@/lib/cs/agendar-reuniao");
    const { data: esperando } = await supabaseAdmin
      .from("meetings")
      .select("*, clients(name, nome_fantasia)")
      .eq("estado", "aguardando_social")
      // Sem filtrar por tipo: a reunião marcada à mão pela tela também chega aqui quando o cliente
      // pede para mudar o horário.
      .order("perguntado_social_em", { ascending: false })
      .limit(20);
    const candidatas = (esperando ?? []).map((r) => {
      const cli = r.clients as unknown as { name?: string; nome_fantasia?: string } | null;
      return { r, cliente: cli?.nome_fantasia || cli?.name || "o cliente", msgId: (r.msg_id_pergunta_social as string) || null };
    });
    const citada = ar.acharCitada(candidatas, msg.quotedMsgId, msg.quotedText, ar.citaPerguntaDaReuniao);
    if (citada.tipo === "varias") {
      await csSendGroupText(msg.groupJid,
        `Essa resposta é de qual reunião? Tenho ${citada.itens.map((x) => `*${x.cliente}*`).join(" e ")} esperando. Responde na pergunta mais recente da que você quer. Não mandei nada pro cliente.`,
        msg.messageId, { origem: "cs-reuniao-ambigua", destino: "interno" });
      return NextResponse.json({ ok: true, reuniao: "ambigua" });
    }
    if (citada.tipo === "uma") {
      const reu = citada.item.r;
      const nomeCli = citada.item.cliente;
      const { lerRespostaSocial, textoFechado, textoContraproposta } = ar;
      const { porExtenso } = await import("@/lib/cs/parse-horario");
      if (!ar.podeResponderPelaReuniao(autoridade.autor, (reu.responsavel as string) || null)) {
        await csSendGroupText(msg.groupJid, ar.textoSemAutoridadeReuniao(nomeCli, (reu.responsavel as string) || null),
          msg.messageId, { origem: "cs-reuniao-sem-autoridade", destino: "interno" });
        return NextResponse.json({ ok: true, reuniao: "sem_autoridade", cliente: nomeCli });
      }
      // O horário proposto entra como referência: "pode ser 16h?" só vira contraproposta
      // quando se sabe de qual DIA se está falando.
      const resp = lerRespostaSocial(msg.text, new Date(), (reu.horario_proposto as string) || undefined);

      if (resp.tipo === "aceita" && reu.horario_proposto) {
        const iso = reu.horario_proposto as string;
        const f = await fecharReuniaoCombinada({
          reu, cliente: nomeCli, iso,
          confirmadoPor: autoridade.autor?.nome || msg.authorName || "social",
          grupoEquipe: msg.groupJid, respondeA: msg.messageId,
        });
        if (f.conflito) return NextResponse.json({ ok: true, reuniao_conflito: f.conflito, cliente: nomeCli });
        return NextResponse.json({ ok: true, reuniao_confirmada: f.fechou ? iso : null, cliente: nomeCli });
      }

      if (resp.tipo === "contraproposta") {
        const rodadas = Number(reu.rodadas_negociacao ?? 0) + 1;
        // Duas rodadas e o agente sai do meio: ping-pong no grupo é o oposto de reduzir ruído.
        if (rodadas > 2) {
          await supabaseAdmin.from("meetings")
            .update({ estado: "pendente", entregue_ao_social_em: new Date().toISOString() })
            .eq("id", reu.id as string);
          await csSendGroupText(msg.groupJid,
            `🤝 Já fomos e voltamos duas vezes com a *${nomeCli}*. Fecha direto com ele e me avisa o dia e a hora que eu marco.`,
            msg.messageId, { origem: "cs-reuniao-entrega", destino: "interno" });
          return NextResponse.json({ ok: true, reuniao_entregue: nomeCli });
        }

        await supabaseAdmin.from("meetings").update({
          horario_proposto: resp.iso, proposto_lado: "social", proposto_em: new Date().toISOString(),
          rodadas_negociacao: rodadas, perguntado_social_em: new Date().toISOString(),
        }).eq("id", reu.id as string);

        if (reu.group_jid) {
          await csSendGroupText(reu.group_jid as string, textoContraproposta(porExtenso(resp.iso)), undefined,
            { origem: "cs-reuniao-contraproposta", destino: "cliente", clientId: reu.client_id as string });
        }
        await csSendGroupText(msg.groupJid, `👍 Levei *${porExtenso(resp.iso)}* pra ${nomeCli}. Te aviso a resposta.`,
          msg.messageId, { origem: "cs-reuniao-contraproposta", destino: "interno" });
        console.log(`[CS/inbound] contraproposta do social p/ ${nomeCli}: ${resp.iso}`);
        return NextResponse.json({ ok: true, contraproposta: resp.iso, cliente: nomeCli });
      }

      // Citou a pergunta mas não aceitou nem deu horário: responde em vez de deixar a mensagem cair
      // num handler de demanda (ou no silêncio).
      await csSendGroupText(msg.groupJid,
        resp.tipo === "recusa" ? ar.textoRecusaSemHorario(nomeCli) : ar.textoRespostaReuniaoNaoEntendida(nomeCli),
        msg.messageId, { origem: "cs-reuniao-nao-entendi", destino: "interno" });
      return NextResponse.json({ ok: true, reuniao: resp.tipo === "recusa" ? "recusa_sem_horario" : "nao_entendi", cliente: nomeCli });
    }
  }

  // ─── O LINK DA CHAMADA COLADO NO GRUPO DA EQUIPE ──────────────────────────
  //
  // O agente pede o link ao fechar a reunião. Quando ele aparece, guarda e leva ao cliente — que
  // antes recebia "confirmado, online" e nenhum endereço.
  // 21/10/2026 (auditoria 5.1): qualquer link de Meet colado ia para o cliente da ÚNICA reunião sem
  // link — o link de outra conversa virava convite para o cliente. Agora o link precisa CITAR o
  // pedido do agente (a mensagem "📅 Fechado!"), pelo id gravado em meetings.msg_id_pedido_link ou
  // pelo texto citado. Sem citar, o agente diz como fazer em vez de adivinhar.
  if (isInternalCmdGroup(msg.groupJid) && msg.text && !sugestaoPeloId) {
    const ar = await import("@/lib/cs/agendar-reuniao");
    const link = ar.acharLinkChamada(msg.text);
    if (link) {
      // Só as que estão marcadas, ainda vão acontecer e não têm link.
      const { data: semLink } = await supabaseAdmin
        .from("meetings")
        .select("*, clients(name, nome_fantasia)")
        .eq("estado", "agendada")
        .is("link_reuniao", null)
        .gte("start_at", new Date().toISOString())
        .order("start_at", { ascending: true })
        .limit(20);
      const candidatas = (semLink ?? []).map((r) => {
        const c = r.clients as unknown as { name?: string; nome_fantasia?: string } | null;
        return { r, cliente: c?.nome_fantasia || c?.name || "o cliente", msgId: (r.msg_id_pedido_link as string) || null };
      });
      const citada = msg.quotedMsgId
        ? ar.acharCitada(candidatas, msg.quotedMsgId, msg.quotedText, ar.citaPedidoDeLink)
        : { tipo: "nenhuma" as const };

      if (citada.tipo === "uma") {
        const r = citada.item.r;
        const nome = citada.item.cliente;
        // AUTORIDADE (25/10/2026): o link vai para o grupo do cliente — quem não é da equipe não manda nada a ele.
        if (!podeAgirC) return recusarSemAutoridade("link_reuniao", { reuniao_link: "sem_autoridade", cliente: nome });
        const { error: errLink } = await supabaseAdmin.from("meetings").update({ link_reuniao: link }).eq("id", r.id as string);
        if (errLink) {
          await csSendGroupText(msg.groupJid, `Não consegui guardar o link da *${nome}* (${errLink.message}) — não mandei pro cliente. Cola de novo daqui a pouco?`,
            msg.messageId, { origem: "cs-reuniao-link", destino: "interno" });
          return NextResponse.json({ ok: true, reuniao_link: "erro", cliente: nome });
        }
        let foiProCliente = true;
        if (r.group_jid) {
          const { porExtenso } = await import("@/lib/cs/parse-horario");
          const envio = await csSendGroupText(r.group_jid as string,
            `🔗 Aqui o link da nossa reunião de *${porExtenso(r.start_at as string)}*:\n${link}`,
            undefined, { origem: "cs-reuniao-link", destino: "cliente", clientId: r.client_id as string });
          foiProCliente = envio.ok;
        }
        await csSendGroupText(msg.groupJid,
          foiProCliente
            ? ar.textoLinkRecebido(nome)
            : `🔗 Guardei o link da *${nome}* (vai nos lembretes), mas *não consegui mandar no grupo do cliente* agora — manda lá à mão?`,
          msg.messageId, { origem: "cs-reuniao-link", destino: "interno" });
        console.log(`[CS/inbound] link da reunião ${nome} guardado (cliente avisado=${foiProCliente})`);
        return NextResponse.json({ ok: true, reuniao_link: nome, enviado: foiProCliente });
      }
      if (citada.tipo === "varias" || candidatas.length) {
        const nomes = citada.tipo === "varias" ? citada.itens.map((x) => x.cliente) : candidatas.map((x) => x.cliente);
        await csSendGroupText(msg.groupJid, ar.textoLinkSemCitacao(nomes), msg.messageId,
          { origem: "cs-reuniao-link", destino: "interno" });
        return NextResponse.json({ ok: true, reuniao_link: citada.tipo === "varias" ? "ambiguo" : "sem_citacao" });
      }
      // Nenhuma reunião esperando link: é link de outra conversa — segue o fluxo normal.
    }
  }

  // ─── "ok" NA PRÉVIA DE UMA MENSAGEM PRO CLIENTE (cobrança / check-in "pro cliente") ───
  // 21/10/2026 (auditoria 5.7): o pedido ao Loninho mandava direto no grupo do cliente. Agora ele
  // mostra a prévia (cliente + texto) e só manda com o "ok" CITANDO a prévia (lib/cs/envio-cliente).
  // Citou a prévia, a resposta é consumida aqui — "ok" ou "não", nunca vira decisão de demanda.
  // Vale em todo grupo nosso: o comando que gera a prévia também vale no grupo da equipe.
  if (grupoNosso && msg.text && msg.quotedMsgId && !sugestaoPeloId) {
    const { acharEnvioCitado, executarEnvioAoCliente, cancelarEnvioAoCliente } = await import("@/lib/cs/envio-cliente-server");
    const envio = await acharEnvioCitado(msg.groupJid, msg.quotedMsgId, msg.quotedText);
    if (envio) {
      const { lerDecisaoEnvio, RESPOSTA } = await import("@/lib/cs/envio-cliente");
      const responder = (texto: string) => csSendGroupText(msg.groupJid, texto, msg.messageId,
        { origem: "envio-cliente-decisao", destino: "interno", clientId: envio.client_id });
      const decisao = lerDecisaoEnvio(msg.text);
      if (envio.status !== "aguardando") {
        await responder(RESPOSTA.jaDecidida(envio.cliente_nome, envio.status));
        return NextResponse.json({ ok: true, envio_cliente: "ja_decidido", status: envio.status });
      }
      if (!decisao) {
        await responder(RESPOSTA.naoEntendi());
        return NextResponse.json({ ok: true, envio_cliente: "nao_entendi" });
      }
      if (!podeAgirC) {
        await responder(RESPOSTA.semAutoridade());
        return NextResponse.json({ ok: true, envio_cliente: "sem_autoridade" });
      }
      const quemDecide = autoridade.autor?.nome || msg.authorName || "equipe";
      if (decisao === "cancelar") {
        const cancelou = await cancelarEnvioAoCliente(envio, quemDecide);
        await responder(cancelou ? RESPOSTA.cancelado(envio.cliente_nome) : RESPOSTA.jaDecidida(envio.cliente_nome, "decidido"));
        return NextResponse.json({ ok: true, envio_cliente: cancelou ? "cancelado" : "ja_decidido" });
      }
      const r = await executarEnvioAoCliente(envio, quemDecide);
      const texto = r.tipo === "enviado" ? RESPOSTA.enviado(envio.tipo, envio.cliente_nome)
        : r.tipo === "falhou" ? RESPOSTA.falhou(envio.cliente_nome, r.erro)
        : r.tipo === "incerto" ? RESPOSTA.incerto(envio.cliente_nome)
        : r.tipo === "nao_conferiu" ? RESPOSTA.naoConferiu(r.erro)
        : r.tipo === "vencida" ? RESPOSTA.vencida(envio.cliente_nome)
        : r.tipo === "ja_enviado_hoje" ? RESPOSTA.jaEnviadoHoje(envio.cliente_nome)
        : r.tipo === "checkin_aberto" ? RESPOSTA.checkinAberto(envio.cliente_nome)
        : RESPOSTA.jaDecidida(envio.cliente_nome, "decidido");
      await responder(texto);
      console.log(`[CS/inbound] envio ao cliente ${envio.cliente_nome} (${envio.tipo}) → ${r.tipo} por ${quemDecide}`);
      return NextResponse.json({ ok: true, envio_cliente: r.tipo, cliente: envio.cliente_nome });
    }
  }

  // ─── PEDIDOS DO LONINHO (lib/loninho/pedidos): "Loninho, me manda os clientes que precisam da minha
  // atenção hoje" / "quem foi bem essa semana?" / "diagnóstico do tráfego" / "me manda o manual".
  // Vem ANTES do PDF genérico abaixo, que engolia "manda em PDF" sem texto e respondia "manda o
  // texto junto". Só grupo nosso e só quem está cadastrado no time: o relatório tem dado de outros
  // clientes e nunca pode sair num grupo de cliente. Texto ou áudio (o áudio já foi transcrito acima).
  if (grupoNosso && autoridade.autor && !demandaDaSugestao) {
    const { lerPedidoDoTime } = await import("@/lib/loninho/pedidos/detectar");
    const pedidoTime = lerPedidoDoTime(msg.text);
    if (pedidoTime) {
      const { atenderPedido } = await import("@/lib/loninho/pedidos/atender");
      await atenderPedido(pedidoTime, { groupJid: msg.groupJid, autor: { nome: autoridade.autor.nome, papel: autoridade.autor.papel } });
      console.log(`[CS/inbound] pedido do time: ${pedidoTime.id} (${pedidoTime.escopo}/${pedidoTime.foco}) por ${autoridade.autor.nome}`);
      return NextResponse.json({ ok: true, acao: `pedido_${pedidoTime.id}` });
    }
  }

  // ─── "loninho, transforma esse roteiro em pdf pro varejão" ───
  // Vem cedo porque a mensagem carrega um TEXTO GRANDE com nome de cliente dentro. Se caísse no
  // classificador de demanda, o roteiro inteiro viraria briefing de arte.
  if (isInternalCmdGroup(msg.groupJid) || isTeamGroup(msg.groupJid) || isCadastroGroup(msg.groupJid)) {
    const { lerPedidoPdf } = await import("@/lib/cs/pedido-pdf");
    const pedidoPdf = lerPedidoPdf(msg.text);

    // "cria um roteiro pro WT Shopping COM ESSAS INFORMAÇÕES" não é diagramação — o roteiro ainda
    // NÃO EXISTE, o que veio junto é matéria-prima. Diagramar isso devolvia o texto cru do jeito
    // que chegou ("1 bloco"), como se fosse a peça pronta. Deixa seguir pro fluxo de roteiro, que
    // lê o briefing do cliente, escreve, revisa e também entrega em PDF.
    //
    // A CONDIÇÃO TEM QUE SER A MESMA DO `pedeRot` LÁ EMBAIXO. Quando eram diferentes (aqui só o
    // modo, lá também o grupo), o pedido do Roberto no grupo da EQUIPE caiu no vão: este handler
    // desistiu de diagramar e o fluxo de roteiro não o alcançava — sobrou o papo respondendo
    // "Anotado! vou criar" sem criar nada. Só solta o pedido pra quem de fato vai atendê-lo.
    const vaiEscreverRoteiro = pedidoPdf.modo === "criar" && grupoNosso && ehPedidoRoteiro(msg.text);

    if (pedidoPdf.quer && !vaiEscreverRoteiro) {
      // 25/10/2026 (11.10): "cria uma proposta/briefing/pauta" não é diagramação — eu não escrevo isso
      // do zero, e o texto cru sairia rotulado como peça pronta. Diz o que existe em vez de fingir.
      const { pedidoParaEscrever, textoNaoEscrevo } = await import("@/lib/cs/pedido-pdf");
      const tipoParaEscrever = pedidoParaEscrever(msg.text);
      if (tipoParaEscrever) {
        await csSendGroupText(msg.groupJid, textoNaoEscrevo(tipoParaEscrever), msg.messageId, { origem: "pdf-nao-escrevo", destino: "interno" });
        return NextResponse.json({ ok: true, acao: "pdf_nao_escrevo", tipo: tipoParaEscrever });
      }
      if (pedidoPdf.conteudo.length < 30) {
        await csSendGroupText(msg.groupJid,
          "Manda o texto junto (ou logo abaixo) que eu monto o PDF. Só com o pedido eu faria um documento de uma linha.",
          undefined, { origem: "pdf-sem-texto", destino: "interno" });
        return NextResponse.json({ ok: true, acao: "pdf_sem_texto" });
      }

      const { acharClientePorNome } = await import("@/lib/cs/achar-cliente");
      const alvoCli = await acharClientePorNome(msg.text);
      const nomeCliente = alvoCli?.nome ?? "Lone Mídia";

      await csSendGroupText(msg.groupJid, `Montando o ${pedidoPdf.tipo.toLowerCase()} do *${nomeCliente}*…`,
        undefined, { origem: "pdf-gerando", destino: "interno" });

      const { lerBlocos, blocosPdfHtml } = await import("@/lib/cs/texto-para-pdf");
      const { loadLoneLogo } = await import("@/lib/cs/roteiro-pdf");
      const { htmlToPdf } = await import("@/lib/traffic/renderPdf");
      const { csSendGroupDocument } = await import("@/lib/cs/notify");

      const blocos = lerBlocos(pedidoPdf.conteudo);
      const agora = spNow();
      const dataLabel = `${String(agora.getDate()).padStart(2, "0")}/${String(agora.getMonth() + 1).padStart(2, "0")}/${agora.getFullYear()}`;
      const logoPdf = await loadLoneLogo().catch(() => "");
      const arquivo = await htmlToPdf(blocosPdfHtml(nomeCliente, blocos, logoPdf, dataLabel, pedidoPdf.tipo));

      if (!arquivo.ok || !arquivo.buffer) {
        await csSendGroupText(msg.groupJid, `Não consegui gerar o PDF: ${arquivo.error ?? "erro"}`,
          undefined, { origem: "pdf-erro", destino: "interno" });
        return NextResponse.json({ ok: true, acao: "pdf_erro" });
      }

      const nomeArq = `${pedidoPdf.tipo.toLowerCase().replace(/[^a-z]+/g, "-")}-${nomeCliente.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.pdf`;
      const envPdf = await csSendGroupDocument(msg.groupJid, arquivo.buffer.toString("base64"), nomeArq,
        `📄 *${pedidoPdf.tipo} — ${nomeCliente}*\n${blocos.length} ${blocos.length === 1 ? "bloco" : "blocos"} · ${dataLabel}`);
      // 25/10/2026 (11.9): o resultado do envio era ignorado — o "Montando…" ficava sem PDF e sem aviso.
      if (!envPdf.ok) {
        console.error(`[CS/inbound] pdf diagramado (${nomeCliente}) não saiu:`, envPdf.error);
        await csSendGroupText(msg.groupJid, envPdf.incerto
          ? `O WhatsApp não confirmou o envio do PDF do *${nomeCliente}* — pode ter chegado. Se não chegou, me pede de novo.`
          : `Montei o PDF do *${nomeCliente}*, mas não consegui mandar aqui (${(envPdf.error ?? "erro").slice(0, 80)}). Me pede de novo em alguns minutos.`,
          undefined, { origem: "pdf-erro", destino: "interno" });
        return NextResponse.json({ ok: true, acao: "pdf_nao_enviado", incerto: !!envPdf.incerto });
      }
      return NextResponse.json({ ok: true, acao: "pdf", cliente: nomeCliente, blocos: blocos.length });
    }
  }

  // ─── CONTRATO no grupo de cadastro: "gera o contrato: 2500, 12 meses, dia 10" ───
  // Vem cedo porque a frase tem números e nomes de cliente — se cair no classificador de demanda
  // vira card de arte. Só vale no grupo de CADASTRO, que é onde a oferta foi feita.
  if (isCadastroGroup(msg.groupJid)) {
    const { lerPedido, trouxeOsNumeros, extrairNumeros } = await import("@/lib/contracts/pedido-contrato");
    const { ofertaPendente, parcialPendente, registrarParcial, limparParcial, mesclarParcial } =
      await import("@/lib/contracts/oferta");
    const pedidoCru = lerPedido(msg.text);
    // Depois da oferta, "1797, dia 10" é frase completa — não precisa repetir a palavra contrato.
    const respondendoOferta = !pedidoCru.querContrato && trouxeOsNumeros(msg.text);

    // COMPLETANDO o que ficou faltando. O agente perguntou "falta o dia de vencimento", a resposta
    // foi "vencimento dia 24" — que sozinha não tem valor nem a palavra contrato, então era lida
    // como pedido novo e incompleto, e ele repetia a pergunta pra sempre (24/08).
    const parcial = await parcialPendente(msg.groupJid);
    const numerosAgora = extrairNumeros(msg.text);
    const trouxeAlgumNumero = numerosAgora.valorMensal !== undefined
      || numerosAgora.diaPagamento !== undefined || numerosAgora.duracaoMeses !== undefined;
    const completandoContrato = !!parcial && !pedidoCru.querContrato && trouxeAlgumNumero;

    // "montou?", "e aí?", "saiu?" com contrato pendente: responde o que falta em vez de ignorar.
    if (parcial && !trouxeAlgumNumero && !pedidoCru.querContrato
        && /^\s*(mont(ou|aste)|saiu|e a[íi]|ficou pronto|cad[êe]|gerou)\s*\??\s*$/i.test(msg.text.trim())) {
      const faltam = [
        parcial.valorMensal === undefined ? "valor mensal" : null,
        parcial.diaPagamento === undefined ? "dia de vencimento" : null,
      ].filter(Boolean);
      await csSendGroupText(msg.groupJid,
        faltam.length
          ? `Ainda não — pra fechar o contrato do *${parcial.cliente}* falta: *${faltam.join(", ")}*.`
          : `Tô montando o contrato do *${parcial.cliente}*, já mando aqui.`,
        undefined, { origem: "contrato-status", destino: "interno" });
      return NextResponse.json({ ok: true, acao: "contrato_status", faltando: faltam });
    }

    // Junta o que já se sabia com o que veio agora, e recalcula o que falta em cima do conjunto.
    const juntos = mesclarParcial(parcial, numerosAgora);
    const faltandoAgora = [
      juntos.valorMensal === undefined ? "valor mensal" : null,
      juntos.diaPagamento === undefined ? "dia de vencimento" : null,
      pedidoCru.modalidade === "determinado" && juntos.duracaoMeses === undefined ? "prazo (em meses)" : null,
    ].filter(Boolean) as string[];
    const pedido = { ...pedidoCru, ...juntos, faltando: faltandoAgora };

    if (pedido.querContrato || respondendoOferta || completandoContrato) {
      // AUTORIDADE (25/10/2026): o contrato leva CPF/CNPJ e endereço do cliente — só quem é da equipe gera.
      if (!podeAgirC) return recusarSemAutoridade("contrato", { acao: "contrato_sem_autoridade" });
      const { acharClientePorNome } = await import("@/lib/cs/achar-cliente");
      // Nome citado manda. Sem nome, herda o cliente da oferta que o agente acabou de fazer ali —
      // quem responde uma pergunta não repete o assunto.
      const citado = await acharClientePorNome(msg.text);
      // Ordem: nome citado > contrato que já estava sendo montado > oferta recente do agente.
      const daOferta = citado ? null : await ofertaPendente(msg.groupJid);
      const alvo = citado
        ?? (parcial ? { id: parcial.clientId, nome: parcial.cliente } : null)
        ?? (daOferta ? { id: daOferta.clientId, nome: daOferta.cliente } : null);
      if (!alvo) {
        await csSendGroupText(msg.groupJid,
          "De qual cliente é esse contrato? Me diz o nome que eu monto — ex: _\"gera o contrato do Bruno Tintas: 2500, dia 10\"_.",
          undefined, { origem: "contrato-falta-cliente", destino: "interno" });
        return NextResponse.json({ ok: true, acao: "contrato_sem_cliente" });
      }
      // O valor vendido no Comercial entra sozinho (28/10/2026): com venda ligada, o grupo só diz o vencimento.
      let valorDoComercial = false;
      if (pedido.valorMensal === undefined) {
        const { valorDaVenda } = await import("@/lib/contracts/valor-da-venda");
        const venda = await valorDaVenda(alvo.id);
        if (venda) {
          pedido.valorMensal = venda.mensal;
          pedido.faltando = pedido.faltando.filter((f) => f !== "valor mensal");
          valorDoComercial = true;
        }
      }
      if (pedido.faltando.length) {
        // NÃO CHUTA NÚMERO DE CONTRATO. Pede o que falta e mostra o que já entendeu.
        const entendi = [
          pedido.valorMensal ? `valor ${pedido.valorMensal.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}` : null,
          pedido.duracaoMeses ? `${pedido.duracaoMeses} meses` : null,
          pedido.diaPagamento ? `dia ${pedido.diaPagamento}` : null,
        ].filter(Boolean).join(" · ");
        // GUARDA o que já entendeu: sem isto a próxima resposta ("dia 24") recomeça do zero.
        await registrarParcial(msg.groupJid, alvo.id, alvo.nome, {
          valorMensal: pedido.valorMensal, duracaoMeses: pedido.duracaoMeses, diaPagamento: pedido.diaPagamento,
          dataInicio: pedido.dataInicio,
        });
        await csSendGroupText(msg.groupJid,
          `Pra montar o contrato do *${alvo.nome}* ainda falta: *${pedido.faltando.join(", ")}*.`
          + (entendi ? `\n_Já entendi: ${entendi}._` : ""),
          undefined, { origem: "contrato-falta-dado", destino: "interno" });
        return NextResponse.json({ ok: true, acao: "contrato_incompleto", faltando: pedido.faltando });
      }

      await limparParcial(msg.groupJid); // assunto fechado — o que estava pendente não vale mais
      await csSendGroupText(msg.groupJid,
        citado
          ? `Montando o contrato do *${alvo.nome}*…`
          : `Montando o contrato do *${alvo.nome}* (o do cadastro que avisei aqui) — se for outro cliente, me diz.`,
        undefined, { origem: "contrato-gerando", destino: "interno" });

      // Chama a biblioteca DIRETO. Um fetch pra própria rota bateria em 401: ela exige gestão
      // logada, e aqui quem fala é o webhook do WhatsApp — não há sessão pra apresentar.
      const { montarContratoHtml } = await import("@/lib/contracts/contratoPdf");
      const { htmlToPdf } = await import("@/lib/traffic/renderPdf");
      const { csSendGroupDocument } = await import("@/lib/cs/notify");

      const montado = await montarContratoHtml(alvo.id, {
        valorMensal: pedido.valorMensal!, diaPagamento: pedido.diaPagamento!,
        duracaoMeses: pedido.duracaoMeses, modalidade: pedido.modalidade, dataInicio: pedido.dataInicio,
      });
      if (!montado.ok || !montado.html) {
        await csSendGroupText(msg.groupJid,
          montado.faltando?.length
            ? `Não consigo gerar o contrato do *${alvo.nome}* ainda: falta no cadastro *${montado.faltando.join(", ")}*.`
            : `Não consegui montar: ${montado.erro ?? "erro"}`,
          undefined, { origem: "contrato-incompleto", destino: "interno" });
        return NextResponse.json({ ok: true, acao: "contrato_faltando", faltando: montado.faltando });
      }

      const pdf = await htmlToPdf(montado.html);
      if (!pdf.ok || !pdf.buffer) {
        await csSendGroupText(msg.groupJid, `Não consegui gerar o PDF: ${pdf.error ?? "erro"}`,
          undefined, { origem: "contrato-erro", destino: "interno" });
        return NextResponse.json({ ok: true, acao: "contrato_erro_pdf" });
      }

      // O contrato fica no Lone OS (28/10/2026): ficha › Contratos, de onde sai para assinatura na D4Sign.
      const { registrarContratoDoGrupo } = await import("@/lib/contracts/registrar-do-grupo");
      const registro = await registrarContratoDoGrupo({
        clientId: alvo.id, pdf: pdf.buffer, valorMensal: pedido.valorMensal!, diaPagamento: pedido.diaPagamento!,
        modalidade: pedido.modalidade, duracaoMeses: pedido.duracaoMeses, dataInicio: pedido.dataInicio,
        autor: autoridade.autor?.nome ? `${autoridade.autor.nome} (grupo de cadastro)` : "grupo de cadastro",
      });
      if (!registro.ok) console.error("[inbound] contrato do grupo não registrado:", registro.erro);

      // Sem o valor na legenda: número financeiro da agência não vai em mensagem de grupo (o valor está no PDF).
      const legenda = `📄 *Contrato — ${montado.cliente}*\n`
        + (valorDoComercial ? "Valor: o combinado no Comercial · " : "")
        + `${pedido.modalidade === "ciclos" ? "ciclos de 3 meses (renovação automática)" : `${pedido.duracaoMeses} meses, sem renovação`} · `
        + `vencimento dia ${pedido.diaPagamento}\n\n`
        + `_Confira o valor e os dados no PDF antes de mandar pro cliente._\n`
        + (registro.ok
          ? `_Ficou na ficha › Contratos (V${registro.version}). Quando o cliente concordar, use *Enviar para assinatura* lá: vai para o e-mail dele pela D4Sign._`
          : `_Não consegui guardar na ficha (${registro.erro}) — gere de novo ou pela aba Contratos._`)
        + (await import("@/lib/contracts/validacao")).avisosDaAuditoria(montado.achados);
      const envPdf = await csSendGroupDocument(msg.groupJid, pdf.buffer.toString("base64"), montado.nomeArquivo!, legenda);
      if (!envPdf.ok) {
        // O PDF que não sai não pode sumir calado: quem pediu fica esperando no grupo.
        await csSendGroupText(msg.groupJid, `Montei o contrato do *${montado.cliente}*, mas o PDF não saiu no WhatsApp (${envPdf.error ?? "erro"}). Pede de novo em alguns minutos ou baixe em Contratos.`,
          undefined, { origem: "contrato-erro", destino: "interno" });
        return NextResponse.json({ ok: false, acao: "contrato_pdf_nao_saiu", erro: envPdf.error });
      }
      return NextResponse.json({ ok: true, acao: "contrato", cliente: alvo.nome });
    }
  }

  // ─── "desfaz" citando a mensagem dos cards abertos de um plano: arquiva esses cards ───
  // 25/10/2026 (11.2): abrir os N cards de um plano é uma ação grande; quem abriu errado desfaz sozinho.
  if (msg.quotedMsgId && grupoNosso && pediuDesfazer(msg.text)) {
    const feito = await planoDosCardsCitados(msg.groupJid, msg.quotedMsgId);
    if (feito) {
      if (!podeAgirC) return recusarSemAutoridade("cards_do_plano", { plano_desfazer: "sem_autoridade" });
      if (feito.desfeitoEm) {
        await csSendGroupText(msg.groupJid, `Esses cards do *${feito.clienteNome}* já foram arquivados. 👍`, msg.messageId, { origem: "plano-desfazer", destino: "interno" });
        return NextResponse.json({ ok: true, plano_desfazer: "ja_desfeito" });
      }
      const r = await arquivarCardsDoPlano(feito.jobId, feito.cardIds, autoridade.autor?.nome ?? msg.authorName ?? null);
      await csSendGroupText(msg.groupJid, r.ok
        ? `↩️ Arquivei ${r.arquivados} card(s) do plano do *${feito.clienteNome}*.${r.arquivados < feito.cardIds.length ? ` (${feito.cardIds.length - r.arquivados} já tinham saído do board.)` : ""}`
        : `Não consegui arquivar os cards do *${feito.clienteNome}* (${r.erro}) — continuam no board. Tenta de novo ou arquiva por lá.`,
        msg.messageId, { origem: "plano-desfazer", destino: "interno" });
      return NextResponse.json({ ok: true, plano_desfazer: r.ok ? r.arquivados : "erro" });
    }
  }

  // ─── "cria" depois de um plano: transforma o planejamento em cards ───
  // Vem ANTES do handler de calendário pra "cria" não ser lido como pedido de novo calendário.
  // 25/10/2026 (auditoria 11.2): só vale CITANDO a mensagem do plano (lib/cs/plano-confirmacao.ts). Antes um
  // "ok" solto — dado para confirmar uma demanda — abria os cards do plano mais novo do grupo, e a demanda
  // ficava sem confirmar. Agora: "ok" solto segue para a demanda; pedido explícito sem citar recebe a
  // instrução; com a citação, o plano é reservado ANTES de criar ("ok" + "cria" não duplicam).
  // Só nos grupos nossos: plano só nasce de pedido do time, e "ok" de cliente não deve custar consulta.
  if (!demandaDaSugestao && grupoNosso && pediuParaCriar(msg.text)) {
    const citado = await planoCitado(msg.groupJid, msg.quotedMsgId);
    const pendentes = citado ? [] : await planosPendentes(msg.groupJid);
    const decisao = decidirPedidoDoPlano({ texto: msg.text, citouPlano: !!citado, temPlanoPendente: pendentes.length > 0 });
    if (decisao !== "seguir" && !podeAgirC) return recusarSemAutoridade("cards_do_plano", { plano_em_cards: "sem_autoridade" });
    if (decisao === "pedir_citacao") {
      await csSendGroupText(msg.groupJid, textoCiteOPlano(pendentes), msg.messageId, { origem: "plano-citar", destino: "interno" });
      return NextResponse.json({ ok: true, plano_em_cards: "pedir_citacao" });
    }
    if (decisao === "criar" && citado) {
      if (citado.jaAberto || !(await reservarPlano(citado.jobId))) {
        await csSendGroupText(msg.groupJid, `Os cards do *${citado.clienteNome}* já foram abertos (ou estão sendo abertos agora). Não abri de novo. 👍`, msg.messageId, { origem: "plano-em-cards", destino: "interno" });
        return NextResponse.json({ ok: true, plano_em_cards: "ja_aberto" });
      }
      await csSendGroupText(msg.groupJid, `Fechou! Abrindo os cards do *${citado.clienteNome}*…`, undefined, { origem: "plano-em-cards", destino: "interno" });
      const res = await criarCardsDoPlano(citado);
      const conf = await csSendGroupText(msg.groupJid, textoCardsAbertos(res, citado.clienteNome), msg.messageId, { origem: "plano-em-cards", destino: "interno" });
      await registrarCardsDoPlano(citado.jobId, res.cardIds, conf.ok ? conf.id : null, autoridade.autor?.nome ?? msg.authorName ?? null);
      return NextResponse.json({ ok: true, plano_em_cards: res.criados, cliente: citado.clienteNome });
    }
    // "ok" solto (ou sem plano pendente): segue o fluxo normal — é resposta de demanda.
  }

  // ─── Agente "Lone": pedido de CALENDÁRIO ("Lone, monta o calendário mensal do X") ───
  // Gera o calendário estratégico e manda o PDF no grupo. Geração é longa → ack + background.
  if (!demandaDaSugestao && podeAgirC && ehPedidoCalendario(msg.text)) {
    const quemCal = msg.authorName || "";
    if (!isOpenAIConfigured()) {
      await csSendGroupText(msg.groupJid, "Tô sem acesso à IA agora pra montar o calendário 😕 já já volto.");
      return NextResponse.json({ ok: true, calendario: "sem_ia" });
    }
    const alvo = await resolveClientePorNome(msg.text);
    if (!alvo) {
      await csSendGroupText(msg.groupJid, "Bora! 📅 De qual cliente é o calendário? Me diz o nome que eu já monto.");
      return NextResponse.json({ ok: true, calendario: "sem_cliente" });
    }
    const modo = modoCalendario(msg.text);
    await csSendGroupText(msg.groupJid, `Fechou${quemCal ? `, ${quemCal}` : ""}! 📅 Montando o calendário ${rotuloModo(modo)} do *${alvo.nome}*… leva ~1 min, já te mando o PDF. 😉`);
    void (async () => {
      try {
        const { periodo, datas } = datasDoPeriodo(modo);
        const r = await planejarPeriodo(alvo.id, periodo, datas);
        if (!r.ok || !r.plano || !r.nome) {
          await csSendGroupText(msg.groupJid, `Eita, não consegui montar o calendário do *${alvo.nome}* agora 😕 ${r.error ? `(${r.error}) ` : ""}me chama de novo daqui a pouco?`);
          return;
        }
        const pecas = await executarPlano(r.nome, r.plano.diagnostico, r.plano.decisoes);

        // PERSISTE o planejamento. Antes o comando do WhatsApp gerava diagnóstico + objetivo + mix de
        // pilares + peça a peça (caro em IA) e mandava só o PDF: NADA ia pro banco, enquanto a mesma
        // função pela plataforma grava em content_period_plans. O planejamento do mês existia apenas
        // como arquivo num grupo — e a mensagem de erro ainda mandava "abrir em Planejamento", onde
        // não estava. Agora os dois caminhos gravam no mesmo lugar.
        // 25/10/2026 (11.9): "ficou salvo" só quando o upsert deu certo — antes o erro era engolido.
        const obj = r.plano.objetivo;
        let planejamentoSalvo = false;
        if (obj && periodo) {
          const { error: errPlano } = await supabaseAdmin.from("content_period_plans").upsert({
            client_id: alvo.id, periodo,
            objetivo_principal: obj.objetivoPrincipal, narrativa: obj.narrativa,
            mix_pilares: obj.mixPilares, diagnostico_snapshot: r.plano.diagnostico ?? null,
          }, { onConflict: "client_id,periodo" });
          planejamentoSalvo = !errPlano;
          if (errPlano) console.error(`[CS/inbound] calendário ${alvo.nome}: planejamento não salvo:`, errPlano.message);
        }

        // O LONINHO REVISA o plano antes de mostrar — mesmo papel que faz no roteiro.
        const revPlano = await revisarComoCS({
          peca: pecas.map((x) => `${x.data} — ${x.titulo}: ${x.objetivo_peca ?? ""}`).join("\n"),
          tipo: "planejamento", cliente: alvo.nome, pedido: msg.text,
          briefing: r.plano.objetivo ? `Objetivo do período: ${r.plano.objetivo.objetivoPrincipal}` : undefined,
        });

        // 25/10/2026 (11.9): o PDF sai PRIMEIRO, com a legenda; se não chegou (ou não deu pra saber), a
        // lista das peças vai em texto. Antes o "📅 Pronto!" saía antes e o resultado do PDF era ignorado.
        const pdf = await htmlToPdf(calendarioPdfHtml({ cliente: r.nome, nicho: alvo.nicho, periodo, modo, pecas }));
        const ressalva = liberado(revPlano) ? "" : textoDoVeredito(revPlano, alvo.nome);
        const base = { cliente: alvo.nome, rotuloModo: rotuloModo(modo), pecas, salvo: planejamentoSalvo, ressalva };
        let envioPdf: "enviado" | "falhou" | "incerto" | "nao_gerou" = "nao_gerou";
        if (pdf.ok && pdf.buffer) {
          const env = await csSendGroupDocument(msg.groupJid, pdf.buffer.toString("base64"), `Calendario ${alvo.nome} - ${periodo}.pdf`,
            textoCalendarioPronto({ ...base, pdf: "enviado" }));
          envioPdf = env.ok ? "enviado" : env.incerto ? "incerto" : "falhou";
          if (!env.ok) console.error(`[CS/inbound] calendário ${alvo.nome}: PDF não saiu:`, env.error);
        }
        const pronto = envioPdf === "enviado" ? null : await csSendGroupText(msg.groupJid, textoCalendarioPronto({ ...base, pdf: envioPdf }));

        // FECHA O CICLO. Antes o plano morria como PDF no grupo: 7 gerados na vida, ZERO cards.
        // Continua human-gate — ele pergunta, não abre sozinho; e o "cria" tem que CITAR a pergunta (11.2).
        const jobId = await guardarPendente(msg.groupJid, {
          clientId: alvo.id, clienteNome: r.nome, periodo,
          decisoes: r.plano.decisoes, pecas,
        });
        if (jobId) {
          const pergunta = await csSendGroupText(msg.groupJid, textoPerguntaCriar(r.plano.decisoes.length));
          await marcarMensagensDoPlano(jobId, { msgIdPergunta: pergunta.ok ? pergunta.id : null, msgIdPronto: pronto?.ok ? pronto.id : null });
        } else {
          await csSendGroupText(msg.groupJid, `Não consegui guardar o plano do *${alvo.nome}* pra abrir os cards por aqui — monta os cards pelo Planejamento da plataforma.`);
        }
      } catch {
        await csSendGroupText(msg.groupJid, `Deu ruim ao montar o calendário do *${alvo.nome}* 😕 tenta de novo?`);
      }
    })();
    return NextResponse.json({ ok: true, calendario: "montando", cliente: alvo.nome });
  }

  // ─── Brief de segunda: "pode" em resposta à proposta → cria a demanda de variação (nível C:
  // exige membro do time com papel operacional; a proposta fica em traffic_briefs). ───
  if (msg.quotedMsgId && grupoNosso && podeAgirC && (ehAprovacaoDeProposta(msg.text) || ehRecusaDeProposta(msg.text))) {
    const { data: brief } = await supabaseAdmin.from("traffic_briefs").select("id, proposta, estado").eq("msg_id", msg.quotedMsgId).maybeSingle();
    if (brief) {
      if (brief.estado !== "aberto") {
        await csSendGroupText(msg.groupJid, `Essa proposta já foi ${brief.estado === "aprovado" ? "aprovada" : "encerrada"}. 👍`, msg.messageId);
        return NextResponse.json({ ok: true, brief: "ja_decidido" });
      }
      const quem = autoridade.autor?.nome ?? msg.authorName ?? "gestor";
      if (ehRecusaDeProposta(msg.text)) {
        await supabaseAdmin.from("traffic_briefs").update({ estado: "recusado", decidido_por: quem, decidido_em: new Date().toISOString() }).eq("id", brief.id);
        await csSendGroupText(msg.groupJid, "Fechado, deixo quieta. Se mudar de ideia, o botão está em Tráfego › Saúde dos Criativos. 👍", msg.messageId);
        return NextResponse.json({ ok: true, brief: "recusado" });
      }
      const prop = brief.proposta as { adId: string; cliente: string; adName: string; variacao: { nome: string; muda: string; mantem: string; testa: string } } | null;
      if (!prop) { await csSendGroupText(msg.groupJid, "Essa semana não tinha proposta pronta — nada a criar.", msg.messageId); return NextResponse.json({ ok: true, brief: "sem_proposta" }); }
      const { executarReplicacao } = await import("@/lib/traffic/replicar-executar");
      const r = await executarReplicacao({ adId: prop.adId, variacao: prop.variacao, pedidoPor: quem });
      if (!r.ok) {
        await csSendGroupText(msg.groupJid, r.status === 409 ? `Já existe uma demanda aberta testando essa variável do ${prop.cliente} — não criei outra.` : `Não consegui criar: ${r.erro}`, msg.messageId);
        return NextResponse.json({ ok: true, brief: "falhou", erro: r.erro });
      }
      await supabaseAdmin.from("traffic_briefs").update({ estado: "aprovado", decidido_por: quem, decidido_em: new Date().toISOString() }).eq("id", brief.id);
      await csSendGroupText(msg.groupJid, `✅ Demanda criada${r.designer ? ` para *${r.designer}*` : " (cliente sem designer — cai em \"sem designer\")"}: *${r.titulo}* — ${prop.cliente}, prazo ${r.prazo.split("-").reverse().join("/")}. Referência e briefing travado já anexados.`, msg.messageId);
      return NextResponse.json({ ok: true, brief: "aprovado", demandaId: r.demandaId });
    }
  }

  // ─── Agente "Lone": "o que preciso fazer hoje?" (Fase 1) — top 5 da PESSOA, do feed de
  // recomendações. Nível A (só leitura), mas exige saber quem pergunta: cliente no grupo dele
  // não tem "suas prioridades". Gestor/admin pode pedir "da equipe". ───
  // Só em grupo NOSSO: a lista tem nome de outros clientes — jamais no grupo de um cliente.
  if (!demandaDaSugestao && grupoNosso && autoridade.autor && ehPedidoPrioridades(msg.text)) {
    const { feed } = await import("@/lib/priority/repo");
    const daEquipe = /\b(da|de|do) (equipe|time|todo mundo|geral)\b/i.test(msg.text) && (autoridade.autor.papel === "admin" || autoridade.autor.papel === "manager");
    const itens = await feed({ papel: autoridade.autor.papel, nome: autoridade.autor.nome, admin: autoridade.autor.papel === "admin", escopo: daEquipe ? "todos" : "meu", limite: 5 })
      .catch((e: unknown) => { console.error("[CS/inbound] feed de prioridades:", e instanceof Error ? e.message : e); return null; });
    if (!itens) { await csSendGroupText(msg.groupJid, "Não consegui puxar o feed agora 😕 tenta de novo em um minuto."); return NextResponse.json({ ok: true, prioridades: "erro" }); }
    const recs = itens.map((r) => ({ cliente: r.cliente as string, fato: (r.fato as string[]) ?? [], recomendacao: r.recomendacao as string, exposicaoRs: (r.exposicao_rs as number | null) ?? null, fonte: r.fonte as Recomendacao["fonte"] }));
    await csSendGroupText(msg.groupJid, formatarTop(recs, autoridade.autor.nome, daEquipe ? "da equipe" : "suas"), msg.messageId, { origem: "prioridades", destino: "interno" });
    return NextResponse.json({ ok: true, prioridades: recs.length, escopo: daEquipe ? "todos" : "meu" });
  }

  // ─── Agente "Lone": CHECK-IN do cliente ("Lone, faz o check-in do X" | "…pro cliente") ───
  // Pergunta 1 coisa de negócio (progressiva). Pro TIME (grupo interno) ou pro CLIENTE (grupo dele).
  if (!demandaDaSugestao && podeAgirC && ehPedidoCheckin(msg.text)) {
    const alvo = await resolveClientePorNome(msg.text);
    if (!alvo) { await csSendGroupText(msg.groupJid, "Bora! 📋 Check-in de qual cliente? Me diz o nome."); return NextResponse.json({ ok: true, checkin: "sem_cliente" }); }
    const p = await proximaPergunta(alvo.id);
    if (checkinProCliente(msg.text)) {
      const { data: cli } = await supabaseAdmin.from("clients").select("whatsapp_group_jid").eq("id", alvo.id).maybeSingle();
      const gj = (cli?.whatsapp_group_jid as string) || null;
      if (!gj) { await csSendGroupText(msg.groupJid, `O *${alvo.nome}* não tem grupo de WhatsApp mapeado — não consigo perguntar direto pro cliente. Quer que eu pergunte pro time?`); return NextResponse.json({ ok: true, checkin: "sem_grupo" }); }
      // 21/10/2026 (auditoria 5.7): não manda mais direto. O cliente é achado por nome aproximado —
      // a prévia mostra QUEM recebe e O QUE vai; só sai com o "ok" citando a prévia.
      const { temCheckinAguardando } = await import("@/lib/cs/checkin");
      const { RESPOSTA } = await import("@/lib/cs/envio-cliente");
      if (await temCheckinAguardando(alvo.id, "cliente")) {
        await csSendGroupText(msg.groupJid, RESPOSTA.checkinAberto(alvo.nome));
        return NextResponse.json({ ok: true, checkin: "ja_aguardando", cliente: alvo.nome });
      }
      const { prepararEnvioAoCliente } = await import("@/lib/cs/envio-cliente-server");
      const prep = await prepararEnvioAoCliente({
        tipo: "checkin", clientId: alvo.id, clienteNome: alvo.nome, grupoCliente: gj, grupoInterno: msg.groupJid,
        texto: textoParaEnvio(p, "cliente", alvo.nome), dados: { pergunta: p },
        pedidoPor: autoridade.autor?.nome || msg.authorName || msg.authorJid || null,
      });
      if (!prep.ok) {
        await csSendGroupText(msg.groupJid, `Não consegui preparar o check-in pro *${alvo.nome}* (${prep.erro}) — *não mandei nada* pro cliente. Tenta de novo daqui a pouco?`);
        return NextResponse.json({ ok: true, checkin: "erro_previa", erro: prep.erro });
      }
      return NextResponse.json({ ok: true, checkin: "previa", cliente: alvo.nome });
    }
    await csSendGroupText(msg.groupJid, textoParaEnvio(p, "time", alvo.nome));
    await registrarEnvio(alvo.id, "time", p, msg.groupJid);
    return NextResponse.json({ ok: true, checkin: "time", cliente: alvo.nome });
  }

  // ─── Agente "Lone": BAIXA de pendência ("Lone, o X já mandou as fotos") ───
  // Nada nunca REMOVIA de pendencias_cliente: a lista só crescia (merge aditivo no resumo de
  // reunião), então o raio-x mostrava "o cliente deve: fotos" eternamente e a cobrança pedia de novo
  // algo já entregue — na cara do cliente.
  // 25/10/2026 (auditoria 11.11): só a pendência que a mensagem nomeia sai (lib/cs/baixa-pendencia.ts);
  // duas empatadas → pergunta; a leitura e a gravação são conferidas; e tem "desfaz" citando a confirmação.
  if (msg.quotedMsgId && grupoNosso && pediuDesfazer(msg.text) && baixasRecentes.has(msg.quotedMsgId)) {
    const b = baixasRecentes.get(msg.quotedMsgId)!;
    if (!podeAgirC) return recusarSemAutoridade("baixa_pendencia", { baixa_desfazer: "sem_autoridade" });
    const { data: jrAtual, error: errAtual } = await supabaseAdmin.from("client_journey").select("pendencias_cliente").eq("client_id", b.clientId).maybeSingle();
    if (errAtual) {
      await csSendGroupText(msg.groupJid, `Não consegui ler as pendências do *${b.cliente}* agora — não mudei nada. Tenta de novo?`, msg.messageId, { origem: "baixa-pendencia", destino: "interno" });
      return NextResponse.json({ ok: true, baixa_desfazer: "erro_leitura" });
    }
    const { devolverPendencias } = await import("@/lib/cs/baixa-pendencia");
    const lista = devolverPendencias((jrAtual?.pendencias_cliente as Pendencia[]) || [], b.baixadas);
    const { error: errVolta } = await supabaseAdmin.from("client_journey").upsert({
      client_id: b.clientId, pendencias_cliente: lista, updated_by: msg.authorName || "equipe", updated_at: new Date().toISOString(),
    }, { onConflict: "client_id" });
    if (errVolta) {
      await csSendGroupText(msg.groupJid, `Não consegui devolver as pendências do *${b.cliente}* (${errVolta.message}) — confere na ficha de relacionamento.`, msg.messageId, { origem: "baixa-pendencia", destino: "interno" });
      return NextResponse.json({ ok: true, baixa_desfazer: "erro_gravacao" });
    }
    baixasRecentes.delete(msg.quotedMsgId);
    await csSendGroupText(msg.groupJid, `↩️ Voltei para as pendências do *${b.cliente}*: ${b.baixadas.map((p) => `*${p.item}*`).join(", ")}.`, msg.messageId, { origem: "baixa-pendencia", destino: "interno" });
    return NextResponse.json({ ok: true, baixa_desfazer: b.baixadas.length });
  }
  if (!demandaDaSugestao && grupoNosso && !podeAgirC && ehBaixaPendencia(msg.text)) {
    return recusarSemAutoridade("baixa_pendencia", { baixa: "sem_autoridade" });
  }
  if (!demandaDaSugestao && podeAgirC && ehBaixaPendencia(msg.text)) {
    const alvo = await resolveClientePorNome(msg.text);
    if (!alvo) { await csSendGroupText(msg.groupJid, "Dar baixa na pendência de qual cliente? Me diz o nome."); return NextResponse.json({ ok: true, baixa: "sem_cliente" }); }
    const { data: jr, error: errJr } = await supabaseAdmin.from("client_journey").select("pendencias_cliente").eq("client_id", alvo.id).maybeSingle();
    // Leitura que falha não é "sem pendência": diz que não conseguiu e não mexe em nada.
    if (errJr) {
      await csSendGroupText(msg.groupJid, `Não consegui ler as pendências do *${alvo.nome}* agora — não tirei nada. Tenta de novo em um minuto?`, msg.messageId, { origem: "baixa-pendencia", destino: "interno" });
      return NextResponse.json({ ok: true, baixa: "erro_leitura" });
    }
    const pend = (jr?.pendencias_cliente as Pendencia[]) || [];
    if (!pend.length) { await csSendGroupText(msg.groupJid, `O *${alvo.nome}* não tem pendência registrada. 👍`); return NextResponse.json({ ok: true, baixa: "sem_pendencia" }); }

    const { escolherPendencia, textoQualPendencia, textoBaixaDada } = await import("@/lib/cs/baixa-pendencia");
    const escolha = escolherPendencia(msg.text, pend, alvo.nome);
    if (escolha.tipo === "nenhuma" || escolha.tipo === "varias") {
      await csSendGroupText(msg.groupJid, textoQualPendencia(alvo.nome, escolha.tipo === "varias" ? escolha.candidatas : [], pend), msg.messageId, { origem: "baixa-pendencia", destino: "interno" });
      return NextResponse.json({ ok: true, baixa: "ambiguo" });
    }
    const baixar = escolha.tipo === "todas" ? pend : [escolha.pendencia];
    const restantes = pend.filter((p) => !baixar.includes(p));
    const { error: errBaixa } = await supabaseAdmin.from("client_journey").upsert({
      client_id: alvo.id, pendencias_cliente: restantes,
      updated_by: msg.authorName || "equipe", updated_at: new Date().toISOString(),
    }, { onConflict: "client_id" });
    if (errBaixa) {
      await csSendGroupText(msg.groupJid, `Não consegui dar baixa nas pendências do *${alvo.nome}* (${errBaixa.message}) — continuam lá. Tenta de novo?`, msg.messageId, { origem: "baixa-pendencia", destino: "interno" });
      return NextResponse.json({ ok: true, baixa: "erro_gravacao" });
    }
    const conf = await csSendGroupText(msg.groupJid, textoBaixaDada(alvo.nome, baixar, restantes), msg.messageId, { origem: "baixa-pendencia", destino: "interno" });
    if (conf.ok && conf.id) guardarBaixa(conf.id, { clientId: alvo.id, cliente: alvo.nome, baixadas: baixar });
    console.log(`[CS] baixa de pendência: ${alvo.nome} -${baixar.length}`);
    return NextResponse.json({ ok: true, baixa: baixar.length });
  }

  // ─── Agente "Lone": COBRANÇA de pendências do cliente ("Lone, cobra as pendências do X") ───
  // Lê as pendências do cliente (ficha Jornada) e gera cobrança COM IMPACTO. Draft no interno, ou
  // "…pro cliente": prévia no interno e envio no grupo dele só com o "ok" citado (21/10/2026, 5.7).
  // Não cobra pagamento (SEM financeiro).
  if (!demandaDaSugestao && podeAgirC && ehPedidoCobranca(msg.text)) {
    const alvo = await resolveClientePorNome(msg.text);
    if (!alvo) { await csSendGroupText(msg.groupJid, "Cobrar as pendências de qual cliente? Me diz o nome."); return NextResponse.json({ ok: true, cobranca: "sem_cliente" }); }
    const { data: jr } = await supabaseAdmin.from("client_journey").select("pendencias_cliente").eq("client_id", alvo.id).maybeSingle();
    const pend = (jr?.pendencias_cliente as { item: string; impacto?: string }[]) || [];
    if (!pend.length) { await csSendGroupText(msg.groupJid, `Não tem pendência do *${alvo.nome}* registrada. Cadastra as pendências dele na ficha (*Jornada CS*) que eu cobro com o impacto.`); return NextResponse.json({ ok: true, cobranca: "sem_pendencia" }); }
    // "…pro cliente": a chave do dia é CONSULTADA antes de gastar IA (antes era gravada e nunca lida —
    // dava pra cobrar o mesmo cliente 3× no mesmo dia). Confere de novo na hora de mandar.
    const proCliente = checkinProCliente(msg.text);
    const chaveCobranca = chaveCobrancaPendencias(alvo.id, ymd(spNow()));
    if (proCliente) {
      const { cobrancaJaFeita } = await import("@/lib/cs/envio-cliente-server");
      if (await cobrancaJaFeita(chaveCobranca) === "sim") {
        const { RESPOSTA } = await import("@/lib/cs/envio-cliente");
        await csSendGroupText(msg.groupJid, RESPOSTA.jaEnviadoHoje(alvo.nome));
        return NextResponse.json({ ok: true, cobranca: "ja_cobrado_hoje", cliente: alvo.nome });
      }
    }
    if (!isOpenAIConfigured()) { await csSendGroupText(msg.groupJid, "Tô sem IA agora pra escrever a cobrança 😕 já já volto."); return NextResponse.json({ ok: true, cobranca: "sem_ia" }); }
    const r = await gerarCobrancaPendencias(alvo.nome, alvo.nicho, pend);
    if (!r.ok || !r.data) { await csSendGroupText(msg.groupJid, `Não consegui montar a cobrança do *${alvo.nome}* agora 😕 tenta de novo?`); return NextResponse.json({ ok: true, cobranca: "erro" }); }
    if (proCliente) {
      const { data: cli } = await supabaseAdmin.from("clients").select("whatsapp_group_jid").eq("id", alvo.id).maybeSingle();
      const gj = (cli?.whatsapp_group_jid as string) || null;
      if (!gj) { await csSendGroupText(msg.groupJid, `O *${alvo.nome}* não tem grupo mapeado — segue o texto pra você mandar:\n\n${r.data.mensagem}`); return NextResponse.json({ ok: true, cobranca: "sem_grupo" }); }
      // 21/10/2026 (auditoria 5.7): o texto é da IA e o cliente vem de nome aproximado — nada sai
      // sem prévia. O envio (com a chave reservada e o resultado conferido) acontece no "ok" citado.
      const { prepararEnvioAoCliente } = await import("@/lib/cs/envio-cliente-server");
      const prep = await prepararEnvioAoCliente({
        tipo: "cobranca_pendencias", clientId: alvo.id, clienteNome: alvo.nome, grupoCliente: gj,
        grupoInterno: msg.groupJid, texto: r.data.mensagem, chave: chaveCobranca,
        pedidoPor: autoridade.autor?.nome || msg.authorName || msg.authorJid || null,
      });
      if (!prep.ok) {
        await csSendGroupText(msg.groupJid, `Não consegui preparar o envio pro *${alvo.nome}* (${prep.erro}) — *não mandei nada*. Segue o texto pra você mandar se quiser:\n\n${r.data.mensagem}`);
        return NextResponse.json({ ok: true, cobranca: "erro_previa", erro: prep.erro });
      }
      return NextResponse.json({ ok: true, cobranca: "previa", cliente: alvo.nome });
    } else {
      await csSendGroupText(msg.groupJid, `📋 *Cobrança de pendências — ${alvo.nome}* (revisa e manda, ou fala _"Lone, cobra as pendências do ${alvo.nome} pro cliente"_):\n\n${r.data.mensagem}`);
    }
    return NextResponse.json({ ok: true, cobranca: alvo.nome });
  }

  // ─── Agente "Lone": o TIME AVISA QUE MARCOU A REUNIÃO ("Lone, reunião do X quinta 15h") ───
  // 30/11/2026 (lib/cs/registro-reuniao-time): antes não havia comando — a frase caía no papo, que
  // respondia "tá anotada 📅" sem gravar nada (25/11). Grava com o dia do parser (SP), confere a
  // agenda do responsável, e responde com "hoje/amanhã" + dia da semana para o erro de data aparecer.
  // Antes do RESUMO de propósito: "Lone, anota a reunião do X amanhã 10h" não é ata.
  const pedidoRegistro = !demandaDaSugestao && podeAgirC ? lerRegistroDeReuniao(msg.text, new Date()) : null;
  if (pedidoRegistro) {
    const alvo = await resolveClientePorNome(msg.text);
    if (pedidoRegistro.tipo === "falta_horario") {
      await csSendGroupText(msg.groupJid, textoRegistroSemHorario(alvo?.nome), msg.messageId, { origem: "cs-reuniao-registro", destino: "interno" });
      return NextResponse.json({ ok: true, registro_reuniao: "sem_horario" });
    }
    if (pedidoRegistro.tipo === "horario_invalido") {
      await csSendGroupText(msg.groupJid, textoRegistroHorarioInvalido(pedidoRegistro.motivo), msg.messageId, { origem: "cs-reuniao-registro", destino: "interno" });
      return NextResponse.json({ ok: true, registro_reuniao: "horario_invalido" });
    }
    if (!alvo) {
      await csSendGroupText(msg.groupJid, textoRegistroSemCliente(), msg.messageId, { origem: "cs-reuniao-registro", destino: "interno" });
      return NextResponse.json({ ok: true, registro_reuniao: "sem_cliente" });
    }
    const iso = pedidoRegistro.iso;
    const fimIso = new Date(new Date(iso).getTime() + 3600_000).toISOString();
    const { reuniaoAtivaDoCliente, atualizarReuniao, SEM_LEMBRETES } = await import("@/lib/cs/reuniao-ciclo-server");
    const ativa = await reuniaoAtivaDoCliente(alvo.id);
    if (ativa?.estado === "agendada") {
      // Mesma hora: já está. Outra hora: não cria a segunda nem muda sozinho — mudar é pela tela.
      await csSendGroupText(msg.groupJid, textoJaTemReuniao(alvo.nome, ativa.start_at), msg.messageId, { origem: "cs-reuniao-registro", destino: "interno" });
      return NextResponse.json({ ok: true, registro_reuniao: "ja_tem", reuniaoId: ativa.id });
    }
    const { data: cliReg } = await supabaseAdmin.from("clients").select("assigned_social").eq("id", alvo.id).maybeSingle();
    const quemMarcou = autoridade.autor?.nome || msg.authorName || "equipe";
    const responsavel = (cliReg?.assigned_social as string) || quemMarcou;
    const { conflitoDoResponsavel } = await import("@/lib/cs/conflito-reuniao");
    const conf = await conflitoDoResponsavel(responsavel, iso, fimIso);
    if (conf) {
      const { porExtenso } = await import("@/lib/cs/parse-horario");
      await csSendGroupText(msg.groupJid,
        `⚠️ Não anotei: *${responsavel}* já tem reunião com *${conf.cliente}* em *${porExtenso(iso)}*. Confere o horário e me manda de novo.`,
        msg.messageId, { origem: "cs-reuniao-registro", destino: "interno" });
      return NextResponse.json({ ok: true, registro_reuniao: "conflito" });
    }
    const agoraIso = new Date().toISOString();
    const campos = {
      estado: "agendada", start_at: iso, end_at: fimIso, responsavel,
      confirmado_em: agoraIso, confirmado_por: quemMarcou, ...SEM_LEMBRETES,
    };
    // A reunião do ciclo do mês em negociação (oferta, proposta) é ESTA: fechar nela para o agente
    // parar de oferecer horário a quem já marcou. Senão, uma reunião nova, como a tela faz.
    const { janelaDoMes, textoAvisosPrevistos } = await import("@/lib/cs/reuniao-mensal");
    const { data: doCiclo } = await supabaseAdmin.from("meetings").select("id")
      .eq("client_id", alvo.id).eq("meeting_type", "mensal").eq("mes_referencia", janelaDoMes(spNow()).mes)
      .in("estado", ["pendente", "ofertada", "proposta", "aguardando_social"]).is("deleted_at", null)
      .limit(1).maybeSingle();
    let reuniaoId: string | null = null;
    let erroReg: string | null = null;
    if (doCiclo?.id) {
      const g = await atualizarReuniao(doCiclo.id as string, { ...campos, horario_proposto: null, proposto_lado: null });
      reuniaoId = g.id; erroReg = g.erro;
    } else {
      const { data: nova, error } = await supabaseAdmin.from("meetings").insert({
        client_id: alvo.id, title: `Reunião — ${alvo.nome}`, meeting_type: "alinhamento", location: "Online",
        status: "scheduled", created_by: quemMarcou, convidado_por: quemMarcou, ...campos,
      }).select("id").single();
      reuniaoId = (nova?.id as string) ?? null;
      erroReg = error ? (/duplicate key|uniq_meeting_cliente_inicio/i.test(error.message) ? "já existe uma reunião desse cliente nesse horário" : error.message) : null;
    }
    if (!reuniaoId) {
      // Falha aparece como falha: nada de "anotei".
      await csSendGroupText(msg.groupJid, `⚠️ Não consegui anotar a reunião da *${alvo.nome}* (${erroReg ?? "erro ao gravar"}). Marca pela aba Reuniões?`,
        msg.messageId, { origem: "cs-reuniao-registro", destino: "interno" });
      return NextResponse.json({ ok: true, registro_reuniao: "falhou", erro: erroReg });
    }
    await supabaseAdmin.from("client_journey")
      .upsert({ client_id: alvo.id, proxima_reuniao: iso }, { onConflict: "client_id" })
      .then(() => {}, () => {});
    await csSendGroupText(msg.groupJid, textoReuniaoRegistrada(alvo.nome, iso, responsavel, textoAvisosPrevistos(iso)),
      msg.messageId, { origem: "cs-reuniao-registro", destino: "interno", clientId: alvo.id });
    console.log(`[CS/inbound] reunião registrada pelo time: ${alvo.nome} → ${iso} (${quemMarcou})`);
    return NextResponse.json({ ok: true, registro_reuniao: "anotada", reuniaoId, cliente: alvo.nome });
  }

  // ─── Agente "Lone": PREPARO de reunião ("Lone, prepara a reunião do X") ───
  // Briefing do estado do cliente (risco consolidado + atrasos + pendências + valor) + pontos pra puxar.
  if (!demandaDaSugestao && podeAgirC && ehPedidoPrepReuniao(msg.text)) {
    const alvo = await resolveClientePorNome(msg.text);
    if (!alvo) { await csSendGroupText(msg.groupJid, "📅 Preparar a reunião de qual cliente? Me diz o nome."); return NextResponse.json({ ok: true, prep_reuniao: "sem_cliente" }); }
    const ficha = (await montarJornada()).find((f) => f.clientId === alvo.id);
    if (!ficha) { await csSendGroupText(msg.groupJid, `Não achei a ficha do *${alvo.nome}* pra preparar 😕`); return NextResponse.json({ ok: true, prep_reuniao: "sem_ficha" }); }
    const contexto = [
      `Estado: ${ficha.estado}${ficha.risco.motivos.length ? ` (${ficha.risco.motivos.join("; ")})` : ""}`,
      ficha.diasSemFalar != null ? `Sem falar há ${ficha.diasSemFalar} dia(s)` : "",
      !ficha.percebeValor ? "Sinais de que não percebe valor" : "Participa/engaja bem",
      ficha.cardsAtrasados ? `${ficha.cardsAtrasados} entrega(s) nossa(s) atrasada(s)` : "",
      ficha.pendenciasCliente.length ? `Pendências do cliente: ${ficha.pendenciasCliente.map((p) => p.item).join(", ")}` : "",
      ficha.notas ? `Notas da ficha: ${ficha.notas.slice(0, 500)}` : "",
    ].filter(Boolean).join("\n");
    const pontos = await pontosPraReuniao(alvo.nome, alvo.nicho, contexto);
    await csSendGroupText(msg.groupJid, montarPrepReuniao(ficha, pontos));
    return NextResponse.json({ ok: true, prep_reuniao: alvo.nome });
  }

  // ─── Agente "Lone": RESUMO de reunião ("Lone, resumo da reunião do X: <notas>") ───
  // A IA extrai decisões/ações/pendências das notas e ALIMENTA a ficha (ultima_reuniao, proxima_acao,
  // pendencias_cliente, proxima_reuniao, notas). Fecha o loop da reunião.
  if (!demandaDaSugestao && podeAgirC && ehPedidoResumoReuniao(msg.text)) {
    const alvo = await resolveClientePorNome(msg.text);
    if (!alvo) { await csSendGroupText(msg.groupJid, "📝 Resumo da reunião de qual cliente? Fala _\"Lone, resumo da reunião do X: <suas notas>\"_."); return NextResponse.json({ ok: true, resumo_reuniao: "sem_cliente" }); }
    const notas = extrairNotasReuniao(msg.text);
    if (notas.length < 15) { await csSendGroupText(msg.groupJid, `Manda as notas da reunião do *${alvo.nome}* depois dos dois-pontos, ex.: _"Lone, resumo da reunião do ${alvo.nome}: cliente pediu mais reels, ficou de mandar fotos até sexta..."_`); return NextResponse.json({ ok: true, resumo_reuniao: "sem_notas" }); }
    if (!isOpenAIConfigured()) { await csSendGroupText(msg.groupJid, "Tô sem IA agora pra resumir a reunião 😕 já volto."); return NextResponse.json({ ok: true, resumo_reuniao: "sem_ia" }); }
    const r = await resumirReuniao(alvo.nome, alvo.nicho, notas);
    if (!r.ok || !r.data) { await csSendGroupText(msg.groupJid, `Não consegui resumir a reunião do *${alvo.nome}* agora 😕 tenta de novo?`); return NextResponse.json({ ok: true, resumo_reuniao: "erro" }); }
    const res = r.data;
    const hojeISO = spNow().toISOString().slice(0, 10);
    // Alimenta a ficha: mescla pendências (dedup por item), seta 1ª próxima ação, marca a reunião e anexa nota.
    const { data: jr } = await supabaseAdmin.from("client_journey").select("pendencias_cliente, notas").eq("client_id", alvo.id).maybeSingle();
    const pendAtuais = (jr?.pendencias_cliente as { item: string; impacto?: string }[]) || [];
    const vistos = new Set(pendAtuais.map((p) => p.item.trim().toLowerCase()));
    const pendNovas = res.pendencias_cliente
      .filter((p) => p.item?.trim() && !vistos.has(p.item.trim().toLowerCase()))
      .map((p) => ({ item: p.item.trim(), desde: hojeISO, impacto: p.impacto || undefined }));
    const primeira = res.proximas_acoes[0];
    const notaReuniao = `📅 Reunião ${hojeISO}: ${res.resumo.trim()}`;
    const notasFicha = jr?.notas ? `${jr.notas}\n\n${notaReuniao}` : notaReuniao;
    await supabaseAdmin.from("client_journey").upsert({
      client_id: alvo.id,
      ultima_reuniao: hojeISO,
      ...(res.proxima_reuniao ? { proxima_reuniao: res.proxima_reuniao } : {}),
      ...(primeira ? { proxima_acao: primeira.acao, proxima_acao_responsavel: primeira.responsavel || null, proxima_acao_prazo: primeira.prazo || null } : {}),
      pendencias_cliente: [...pendAtuais, ...pendNovas],
      notas: notasFicha,
      updated_by: "📝 resumo de reunião",
      updated_at: new Date().toISOString(),
    }, { onConflict: "client_id" });
    await csSendGroupText(msg.groupJid, formatResumoReuniao(alvo.nome, res));
    return NextResponse.json({ ok: true, resumo_reuniao: alvo.nome, pendencias_novas: pendNovas.length });
  }

  // ─── Agente "Lone": pedido de ROTEIRO no grupo interno ("Lone, faz um roteiro pro [cliente]") ───
  // Reconhece o pedido, acha o cliente, lê o briefing e devolve os roteiros. Se faltar briefing, pede.
  // Cada pedido vira corpus (cs_roteiro_pedidos) p/ ir aprendendo o estilo de cada cliente.
  // Vale em TODOS os nossos grupos (artes, tráfego, equipe, cadastro) — não só nos de comando.
  // O Roberto pede roteiro no grupo da EQUIPE, e ali o pedido não era atendido: caía no papo, que
  // respondia "Anotado! vou criar e te aviso" e não criava nada. `ehPedidoRoteiro` já exige chamar
  // o agente pelo nome, então ampliar aqui não sequestra conversa solta.
  const pedeRot = !demandaDaSugestao && grupoNosso && ehPedidoRoteiro(msg.text);
  // "ajusta/muda/troca…" só é ajuste de ROTEIRO se EXISTE roteiro recente (30 min). Checar ANTES
  // de reivindicar a mensagem: sem contexto, o fluxo segue (antes: return silencioso que engolia
  // respostas de demanda e poluía o corpus cs_roteiro_pedidos).
  let roteiroRecente: { clientId: string; nome: string; pedido: string } | null = null;
  // Veto: "ajusta/muda" que fala de ARTE/CARD/LOGO/DESIGNER ou REATRIBUI pra alguém ("muda pro
  // Pedro") é ajuste de DEMANDA, não de roteiro — não pode ser sequestrado como ajuste de roteiro.
  const pareceOpDeDemanda = /\b(arte|artes|card|cards|design|designer|demanda|logo|banner|panfleto|flyer)\b/i.test(msg.text)
    || /\b(pro|pra|para\s+[oa])\s+[A-ZÀ-Ú]/.test(msg.text);
  if (!demandaDaSugestao && !pedeRot && !pareceOpDeDemanda && isInternalCmdGroup(msg.groupJid) && ehAjusteRoteiro(msg.text)) {
    const desde30 = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    const { data: ult } = await supabaseAdmin.from("cs_roteiro_pedidos")
      .select("client_id, cliente_nome, pedido").not("client_id", "is", null).gte("created_at", desde30)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (ult?.client_id) {
      roteiroRecente = { clientId: ult.client_id as string, nome: ult.cliente_nome as string, pedido: (ult.pedido as string) || "—" };
    }
  }
  const ajusteRot = roteiroRecente != null;
  if (pedeRot || ajusteRot) {
    if (!isOpenAIConfigured()) {
      await csSendGroupText(msg.groupJid, "Tô sem acesso à IA agora pra montar roteiro 😕 já já volto.");
      return NextResponse.json({ ok: true, roteiro: "sem_ia" });
    }
    const quem = msg.authorName || "";
    // Dedup atômico: o roteiro leva ~15s e a Evolution reenvia o webhook. Inserir o message_id
    // (unique) AGORA "trava" o pedido — o reenvio conflita (23505) e não regenera nem reposta.
    let pedidoId: string | null = null;
    if (msg.messageId) {
      const { data: claim, error: claimErr } = await supabaseAdmin
        .from("cs_roteiro_pedidos")
        .insert({ message_id: msg.messageId, pedido: msg.text, solicitante: quem || msg.authorJid })
        .select("id").maybeSingle();
      if (claimErr?.code === "23505") return NextResponse.json({ ok: true, roteiro: "dedup" });
      pedidoId = claim?.id ?? null; // outro erro → segue sem corpus (best-effort)
    }
    let alvo = pedeRot ? await resolveClientePorNome(msg.text) : null;
    let pedidoRoteiro = msg.text;
    if (!alvo && roteiroRecente) {
      // Follow-up de ajuste: o roteiro recente (já validado lá em cima) é o contexto.
      alvo = { id: roteiroRecente.clientId, nome: roteiroRecente.nome, nicho: undefined };
      pedidoRoteiro = `O roteiro anterior era sobre: ${roteiroRecente.pedido}. A equipe pediu este AJUSTE: ${msg.text}`;
    }
    if (!alvo) {
      await csSendGroupText(msg.groupJid, "Bora! 🎬 De qual cliente é o roteiro? Me diz o nome que eu já monto.");
      return NextResponse.json({ ok: true, roteiro: "sem_cliente" });
    }
    const { briefing, temBriefing } = await loadBriefingForClient({ clientId: alvo.id, nome: alvo.nome, nicho: alvo.nicho });
    const preferencias = await loadRoteiroPrefs(alvo.id); // estilo já aprendido deste cliente

    // A equipe costuma colar a informação junto do pedido ("o pet passa por exame pré-operatório…").
    // Esse texto é a BASE FACTUAL do roteiro: vai separado do pedido pra IA saber que ali estão os
    // fatos que ela não pode inventar — o briefing continua mandando no tom, no público e na CTA.
    let contextoRoteiro: string | undefined;
    if (pedeRot) {
      const { lerPedidoPdf: lerCtx } = await import("@/lib/cs/pedido-pdf");
      const ctx = lerCtx(msg.text);
      if (ctx.modo === "criar" && ctx.conteudo.length >= 60) {
        contextoRoteiro = ctx.conteudo;
        // Sem isto o contexto inteiro iria DUAS vezes no prompt (como pedido e como base factual).
        pedidoRoteiro = msg.text.split("\n").filter((l) => !ctx.conteudo.includes(l.trim()) || !l.trim()).join(" ").trim() || msg.text;
      }
    }

    const r = await gerarRoteiros({ briefing, pedido: pedidoRoteiro, preferencias, contexto: contextoRoteiro });
    if (!r.ok || !r.data) {
      await csSendGroupText(msg.groupJid, `Eita, não consegui montar o roteiro do *${alvo.nome}* agora 😕 me chama de novo daqui a pouco?`);
      return NextResponse.json({ ok: true, roteiro: "erro", cliente: alvo.nome });
    }
    if (pedidoId) await supabaseAdmin.from("cs_roteiro_pedidos")
      .update({ client_id: alvo.id, cliente_nome: alvo.nome, roteiros: r.data.roteiros, scorecard: r.data.roteiros[0]?.scorecard ?? null }).eq("id", pedidoId);
    if (r.data.precisa_briefing) {
      const perg = r.data.perguntas.length ? "\n" + r.data.perguntas.map((p) => `• ${p}`).join("\n") : "";
      await csSendGroupText(msg.groupJid, `Pra fazer um roteiro afiado do *${alvo.nome}* eu preciso de um pouco mais:${perg}\n\nMe passa isso (ou preenche o briefing dele na plataforma) que eu mando na hora. 🙌`);
      return NextResponse.json({ ok: true, roteiro: "precisa_briefing", cliente: alvo.nome });
    }
    const versoes = r.data.roteiros.slice(0, 2);

    // ── O LONINHO REVISA ANTES DE MANDAR ────────────────────────────────────
    // O executor (gerarRoteiros) produziu; quem decide se serve pra ESTE cliente é o CS.
    // "ajustar"/"refazer" não seguram a entrega — o time recebe a peça COM a ressalva e decide.
    // Segurar o roteiro esperando refação deixaria a pessoa sem nada, e ela pediu agora.
    const revisao = await revisarComoCS({
      peca: versoes.map((v, i) => formatRoteiro(v, alvo.nome, i + 1)).join("\n\n"),
      tipo: "roteiro", cliente: alvo.nome, pedido: pedidoRoteiro, historico: preferencias,
      // O briefing é estruturado; o revisor lê texto. Serializa em vez de despejar JSON cru,
      // que a IA leria pior.
      briefing: [
        briefing.nicho && `Nicho: ${briefing.nicho}`,
        briefing.resumoEstrategico && `Resumo: ${briefing.resumoEstrategico}`,
        briefing.produtos?.length && `Vende: ${briefing.produtos.join(", ")}`,
        briefing.publicoAlvo?.length && `Público: ${briefing.publicoAlvo.join(", ")}`,
        briefing.posicionamento && `Posicionamento: ${briefing.posicionamento}`,
        briefing.dores?.length && `Dores: ${briefing.dores.join("; ")}`,
        briefing.tomVoz && `Tom de voz: ${briefing.tomVoz}`,
        briefing.palavrasProibidas?.length && `NÃO usar: ${briefing.palavrasProibidas.join(", ")}`,
      ].filter(Boolean).join("\n"),
    });

    const obs = temBriefing ? "" : " _(ainda sem briefing salvo — fiz no meu melhor, vale revisar)_";
    const now = spNow();
    const dataLabel = `${String(now.getDate()).padStart(2, "0")}/${String(now.getMonth() + 1).padStart(2, "0")}`;
    const logo = await loadLoneLogo();
    const pdf = await htmlToPdf(roteirosPdfHtml(alvo.nome, versoes, logo, dataLabel));
    const prontoPraCliente = liberado(revisao);
    // 25/10/2026 (11.5): revisor que caiu NÃO vira "revisei e tá pronto pro cliente".
    const chamada = prontoPraCliente
      ? `🎬 Bora${quem ? `, ${quem}` : ""}! Montei ${versoes.length > 1 ? `${versoes.length} versões` : "1 versão"} de roteiro pro *${alvo.nome}*${obs} — revisei aqui e tá pronto pro cliente:`
      : revisao.veredito === "nao_revisado"
        ? `🎬 Montei ${versoes.length > 1 ? `${versoes.length} versões` : "1 versão"} de roteiro pro *${alvo.nome}*${obs}, mas *não consegui revisar* (a IA de revisão falhou) — confere antes de mandar pro cliente:`
        : `🎬 Montei o roteiro do *${alvo.nome}*${obs}, mas *revisei e não liberaria como está*:\n${textoDoVeredito(revisao, alvo.nome)}\n\nSegue pra você julgar:`;
    await csSendGroupText(msg.groupJid, chamada);
    // 25/10/2026 (11.9): o envio do PDF é conferido. Antes "tá pronto pro cliente:" saía e o PDF podia não
    // chegar, sem ninguém saber. Falhou → segue em texto; incerto → diz que pode ter chegado.
    let pdfChegou = false;
    if (pdf.ok && pdf.buffer) {
      const env = await csSendGroupDocument(msg.groupJid, pdf.buffer.toString("base64"), `Roteiro ${alvo.nome} - ${dataLabel}.pdf`);
      pdfChegou = env.ok;
      if (!env.ok) {
        console.error(`[CS/inbound] roteiro ${alvo.nome}: PDF não saiu:`, env.error);
        await csSendGroupText(msg.groupJid, env.incerto
          ? "_O WhatsApp não confirmou o envio do PDF (pode ter chegado). Segue também em texto:_"
          : "_Não consegui mandar o PDF. Segue em texto:_");
      }
    }
    if (!pdfChegou) {
      // Fallback: PDF falhou (no render ou no envio) → manda em texto pra não deixar o time sem nada.
      for (const [i, rot] of versoes.entries()) await csSendGroupText(msg.groupJid, formatRoteiro(rot, alvo.nome, i + 1));
    }
    await csSendGroupText(msg.groupJid, "Me diz o que ajustar (gancho, CTA, mais curto, outro produto…) que eu refaço — assim eu vou pegando o estilo de cada cliente. 😉");
    // Loop de aprendizado: mina uma preferência DURÁVEL de estilo da mensagem e guarda (dedup p/ texto).
    const pref = await extrairPreferenciaRoteiro(msg.text);
    if (pref) {
      // FASE 0A: preferência de roteiro é regra permanente → proposta, pede ok.
      const r = await proporRegra({
        clientId: alvo.id, clienteNome: alvo.nome, texto: pref, escopo: "roteiro",
        sourceMessage: msg.text, author: quem || msg.authorJid || null, groupJid: msg.groupJid,
      });
      console.log(`[CS/inbound] preferência de roteiro (${alvo.nome}) → ${r.tipo}: ${pref}`);
    }
    console.log(`[CS/inbound] roteiro on-demand → ${alvo.nome} (${r.data.roteiros.length} versões) p/ ${quem}`);
    return NextResponse.json({ ok: true, roteiro: "ok", cliente: alvo.nome, n: r.data.roteiros.length });
  }

  // ─── Agente "Lone": RAIO-X do cliente ("Lone, me dá um raio-x do Contele") ───
  // Resumo completo pro gestor/social bater o olho: demandas, produção, entregas, reclamação,
  // atividade e regras aprendidas. Determinístico (sem IA).
  if (!demandaDaSugestao && isInternalCmdGroup(msg.groupJid) && ehPedidoRaioX(msg.text)) {
    const alvo = await resolveClientePorNome(msg.text);
    if (!alvo) {
      await csSendGroupText(msg.groupJid, "De qual cliente é o raio-x? Me diz o nome. 😉");
      conversaAtiva.set(chaveConversa(msg.groupJid, msg.authorJid), Date.now());
      return NextResponse.json({ ok: true, raiox: "sem_cliente" });
    }
    const d30 = new Date(Date.now() - 30 * 86400000).toISOString();
    const d7 = new Date(Date.now() - 7 * 86400000).toISOString();
    const [cliRow, dems, cards, ultReclam, regras] = await Promise.all([
      supabaseAdmin.from("clients").select("assigned_social, last_client_msg_at, fixed_briefing").eq("id", alvo.id).maybeSingle(),
      supabaseAdmin.from("cs_demandas").select("status").eq("client_id", alvo.id).gte("created_at", d30),
      supabaseAdmin.from("content_cards").select("status, designer_delivered_at, client_approved_at").eq("client_id", alvo.id).is("archived_at", null),
      supabaseAdmin.from("cs_demandas").select("resumo, created_at").eq("client_id", alvo.id).eq("tipo", "reclamacao").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabaseAdmin.from("cs_client_rules").select("id", { count: "exact", head: true }).eq("client_id", alvo.id).eq("ativo", true),
    ]);
    const demArr = dems.data ?? [];
    const pend = demArr.filter((x) => x.status === "pendente").length;
    const conf = demArr.filter((x) => x.status === "confirmada").length;
    const cardArr = cards.data ?? [];
    const emProd = cardArr.filter((k) => statusNaEtapa(k.status as string, "com_designer")).length;
    const entregues7 = cardArr.filter((k) => k.designer_delivered_at && (k.designer_delivered_at as string) >= d7).length;
    const aguardando = cardArr.filter((k) => statusNaEtapa(k.status as string, ...ETAPAS_DE_APROVACAO)).length;
    const publicados = cardArr.filter((k) => statusNaEtapa(k.status as string, "no_ar")).length;
    const lastMsg = cliRow.data?.last_client_msg_at as string | undefined;
    const diasQuieto = lastMsg ? Math.floor((Date.now() - new Date(lastMsg).getTime()) / 86400000) : null;
    const temBriefing = !!(cliRow.data?.fixed_briefing as string)?.trim();
    const social = (cliRow.data?.assigned_social as string) || "—";

    // Instagram (do cache, 7d) — resultado REAL no raio-x. Best-effort (nem todo cliente tem).
    const { data: igSnapRow } = await supabaseAdmin.from("client_ig_snapshots")
      .select("data").eq("client_id", alvo.id).eq("period_kind", "7d").maybeSingle();
    const igD = igSnapRow?.data as { conta?: { username?: string; seguidores?: number | null }; resumo?: { alcance?: number | null; seguidoresGanhos?: number | null; engajamento?: number | null; postsNoPeriodo?: number | null }; fonte?: string } | undefined;
    let igLinha = "";
    if (igD?.conta) {
      const nfIg = (n?: number | null) => (n == null ? "—" : n.toLocaleString("pt-BR"));
      const parts = [`${nfIg(igD.conta.seguidores)} seguidores`];
      if (igD.fonte !== "publico") {
        if (igD.resumo?.seguidoresGanhos != null) parts.push(`${igD.resumo.seguidoresGanhos >= 0 ? "+" : ""}${nfIg(igD.resumo.seguidoresGanhos)}/sem`);
        if (igD.resumo?.alcance != null) parts.push(`alcance ${nfIg(igD.resumo.alcance)}`);
      }
      parts.push(`engaj. ${nfIg(igD.resumo?.engajamento)}`, `${nfIg(igD.resumo?.postsNoPeriodo)} posts (7d)`);
      igLinha = `📸 *Instagram* @${igD.conta.username || ""}: ${parts.join(" · ")}`;
    }

    const linhas = [
      `📊 *Raio-X — ${alvo.nome}*`,
      `👤 Social: ${social}${temBriefing ? " · briefing ✅" : " · *sem briefing* ⚠️"}`,
      ``,
      `*Últimos 30 dias:* ${demArr.length} demanda${demArr.length !== 1 ? "s" : ""}${pend ? ` · ${pend} pendente${pend > 1 ? "s" : ""}` : ""}${conf ? ` · ${conf} confirmada${conf > 1 ? "s" : ""}` : ""}`,
      `*Produção agora:* ${emProd} com o designer · ${aguardando} em revisão ou com o cliente`,
      `*Entregas (7d):* ${entregues7} · *No ar:* ${publicados}`,
      igLinha,
      diasQuieto == null ? `*Atividade:* sem registro de mensagem do cliente ainda` : `*Última fala do cliente:* há ${diasQuieto} dia${diasQuieto !== 1 ? "s" : ""}${diasQuieto >= 7 ? " ⚠️ (esfriando)" : ""}`,
      (regras.count ?? 0) > 0 ? `*Regras aprendidas:* ${regras.count}` : "",
      ultReclam.data ? `\n🔴 *Última reclamação:* ${ultReclam.data.resumo} (${new Date(ultReclam.data.created_at as string).toLocaleDateString("pt-BR")})` : "",
    ].filter(Boolean);
    await csSendGroupText(msg.groupJid, linhas.join("\n"));
    console.log(`[CS/inbound] raio-x → ${alvo.nome}`);
    return NextResponse.json({ ok: true, raiox: "ok", cliente: alvo.nome });
  }

  // ─── Agente "Lone": pergunta de STATUS ("Lone, a demanda do Léo Carros foi feita?") ───
  // Acha o cliente + a demanda/card mais relacionados e reporta o estágio REAL. Determinístico.
  if (!demandaDaSugestao && isInternalCmdGroup(msg.groupJid) && ehPerguntaStatus(msg.text)) {
    const alvoSt = await resolveClientePorNome(msg.text);
    // Sem cliente resolvido: se for VISÃO GERAL ("as demandas de hoje", "de todos"), NÃO pergunta
    // "de qual cliente?" — deixa cair no conversacional abaixo, que dá o panorama (snapshot). Só
    // pede o nome quando é status de UM cliente com o nome faltando ("lone, a arte já saiu?").
    if (!alvoSt && !ehVisaoGeralDemandas(msg.text)) {
      await csSendGroupText(msg.groupJid, "De qual cliente? Me diz o nome que eu já te digo o status. 😉");
      conversaAtiva.set(chaveConversa(msg.groupJid, msg.authorJid), Date.now()); // pro "do Contele" seguir
      return NextResponse.json({ ok: true, status_cmd: "sem_cliente" });
    }
    if (alvoSt) {
    const { data: dems } = await supabaseAdmin
      .from("cs_demandas").select("resumo, status, content_card_id, responsavel, created_at")
      .eq("client_id", alvoSt.id).order("created_at", { ascending: false }).limit(8);
    // Prefere a demanda que casa com o TEMA da pergunta; senão, a mais recente.
    const twSt = normNome(msg.text).split(/\s+/).filter((w) => w.length >= 4 && !STOP_NOME.has(w));
    const dem = (dems ?? []).find((d) => {
      const r = normNome((d.resumo as string) || "");
      return twSt.filter((w) => r.includes(w)).length >= 2;
    }) ?? (dems ?? [])[0];
    if (!dem) {
      await csSendGroupText(msg.groupJid, `Não achei nenhuma demanda registrada da *${alvoSt.nome}* por aqui. 🤔`);
      return NextResponse.json({ ok: true, status_cmd: "sem_demanda" });
    }
    let respostaSt: string;
    if (dem.status === "pendente") {
      respostaSt = `A *${dem.resumo}* da *${alvoSt.nome}* ainda tá pendente esperando um ok/não (aqui ou no painel do Agente Lone).`;
    } else if (dem.status === "descartada") {
      respostaSt = `A *${dem.resumo}* da *${alvoSt.nome}* foi descartada — não virou card.`;
    } else if (dem.content_card_id) {
      const { data: cardSt } = await supabaseAdmin
        .from("content_cards")
        .select("title, status, designer_delivered_at, client_approved_at, due_date")
        .eq("id", dem.content_card_id as string).maybeSingle();
      if (cardSt) {
        const etapa = cardSt.client_approved_at
          ? "APROVADA pelo cliente 🎉 (falta agendar)"
          : cardSt.designer_delivered_at
          ? "com a arte ENTREGUE pelo designer — aguardando revisão/agendamento"
          : `na etapa *${rotuloCompleto(cardSt.status as string)}*`;
        const prazo = cardSt.due_date ? ` · prazo ${new Date(`${cardSt.due_date}T12:00:00`).toLocaleDateString("pt-BR")}` : "";
        respostaSt = `Criei sim! O card *${cardSt.title}* da *${alvoSt.nome}* tá ${etapa}${dem.responsavel ? ` — responsável: ${dem.responsavel}` : ""}${prazo}.`;
      } else {
        respostaSt = `A *${dem.resumo}* foi confirmada, mas não achei mais o card (pode ter sido apagado) — vale conferir no board.`;
      }
    } else {
      respostaSt = `A *${dem.resumo}* consta confirmada, mas sem card vinculado — vale conferir no board.`;
    }
    await csSendGroupText(msg.groupJid, respostaSt);
    console.log(`[CS/inbound] status → ${alvoSt.nome}: ${dem.resumo} (${dem.status})`);
    return NextResponse.json({ ok: true, status_cmd: "ok", cliente: alvoSt.nome });
    } // fim do if (alvoSt) — se não resolveu cliente e é visão geral, cai no conversacional abaixo
  }

  // ─── Agente "Lone": equipe pede pra CRIAR uma demanda ("Lone, cria uma demanda na [cliente] sobre X").
  // SUGERE (mesmo formato da demanda de cliente) e espera "ok" pra criar o card. ───
  // Guarda: "Lone, cria umas ideias de post pro X" tem verbo de criação + "post", mas é pedido de
  // IDEIAS (handler abaixo), não de abrir uma demanda. Deixa passar pro handler de ideias.
  // ─── Conclusão de "aguardando_cliente": o time pediu "cria a demanda" mas eu não sabia de qual
  // cliente; guardei o pedido e perguntei o nome. A PRÓXIMA msg da mesma pessoa que resolver um
  // cliente completa a demanda usando o TEXTO ORIGINAL guardado (não a resposta do nome). ───
  // Guarda: só completa se a resposta for CURTA (o nome do cliente — ex.: "WT Shopping", "a da wt").
  // Sem isso, qualquer papo posterior que mencione um cliente por acaso completava a demanda errada.
  const respostaCurtaAg = msg.text.trim().split(/\s+/).length <= 6;
  if (isInternalCmdGroup(msg.groupJid) && !demandaDaSugestao && isOpenAIConfigured()
      && !ehPedidoCriarDemanda(msg.text) && !isTrivial(msg.text) && respostaCurtaAg) {
    const quemAg = msg.authorName || msg.authorJid;
    const desdeAg = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    const { data: ag } = await supabaseAdmin.from("cs_demandas").select("*")
      .eq("group_jid", msg.groupJid).eq("author", quemAg).eq("status", "aguardando_cliente")
      .gte("created_at", desdeAg).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (ag) {
      const alvoAg = await resolveClientePorNome(msg.text);
      if (alvoAg) {
        const { data: cAg } = await supabaseAdmin.from("clients").select(CLIENT_COLS).eq("id", alvoAg.id).maybeSingle();
        if (cAg) {
          const r = await montarDemandaComando(cAg, (ag.message_text as string) || msg.text, quemAg, msg.messageId, msg.groupJid);
          if (r) await supabaseAdmin.from("cs_demandas").delete().eq("id", ag.id as string);
          return NextResponse.json({ ok: true, demanda_cmd: r ? "completada" : "erro", cliente: r?.cliente });
        }
      }
      // Ainda não deu pra saber o cliente pelo nome — não trava; deixa a msg seguir o fluxo normal.
    }
  }

  if (!demandaDaSugestao && isInternalCmdGroup(msg.groupJid) && ehPedidoCriarDemanda(msg.text) && !ehPedidoIdeias(msg.text)) {
    if (!isOpenAIConfigured()) {
      await csSendGroupText(msg.groupJid, "Tô sem acesso à IA agora pra montar a demanda 😕");
      return NextResponse.json({ ok: true, demanda_cmd: "sem_ia" });
    }
    // Dedup do reenvio do webhook (a sugestão demora alguns segundos).
    if (msg.messageId) {
      const { data: ja } = await supabaseAdmin.from("cs_demandas").select("id").eq("message_id", msg.messageId).limit(1).maybeSingle();
      if (ja) return NextResponse.json({ ok: true, demanda_cmd: "dedup" });
    }
    const quem = msg.authorName || msg.authorJid;
    const alvo = await resolveClientePorNome(msg.text);
    if (!alvo) {
      // Não sei o cliente ainda — GUARDA o pedido (texto original) como "aguardando_cliente" e
      // pergunta. A próxima msg da pessoa que resolver um cliente completa a demanda (bloco acima).
      // Só um "aguardando_cliente" por autor/grupo: limpa os anteriores (evita acúmulo e evita que
      // uma resposta de nome complete um rascunho velho que a pessoa já abandonou).
      await supabaseAdmin.from("cs_demandas").delete()
        .eq("group_jid", msg.groupJid).eq("author", quem).eq("status", "aguardando_cliente");
      await supabaseAdmin.from("cs_demandas").insert({
        codigo: randomBytes(2).toString("hex"), group_jid: msg.groupJid, author: quem,
        message_id: msg.messageId, message_text: msg.text, tipo: "arte_nova", urgencia: "media",
        confianca: 0, resumo: "(aguardando cliente)", status: "aguardando_cliente",
      });
      await csSendGroupText(msg.groupJid, "Pode deixar! 📝 De qual cliente é a demanda? Me diz o nome que eu monto.");
      return NextResponse.json({ ok: true, demanda_cmd: "aguardando_cliente" });
    }
    const { data: c } = await supabaseAdmin.from("clients").select(CLIENT_COLS).eq("id", alvo.id).maybeSingle();
    if (!c) return NextResponse.json({ ok: true, demanda_cmd: "cliente_sumiu" });
    const clienteNome = nomeOf(c);
    // "cria a demanda que a X pediu" (REFERÊNCIA curta, sem conteúdo colado) → em vez de inventar um
    // genérico, uso o que EU JÁ PEGUEI do grupo da X (as demandas pendentes que classifiquei). Se veio
    // conteúdo colado (msg longa), monto a partir dele.
    // "REFERÊNCIA" (usar pedidos capturados do grupo) vs "CONTEÚDO COLADO" (montar do texto): não dá
    // pra decidir só por tamanho — "cria a demanda que o Complexo Vida pediu lá no grupo, obrigado"
    // é longo mas é referência. É referência se cita o cliente PEDINDO (pediu/mandou/solicitou/quer)
    // e NÃO traz um bloco colado (sem quebra de linha e curto). Senão, é conteúdo pra montar.
    const ehReferencia = /\b(pediu|pediram|mandou|mandaram|solicit\w*|falou|quer|queria|pedido)\b/i.test(msg.text)
      && !msg.text.includes("\n") && msg.text.trim().length < 200;
    const temConteudoColado = !ehReferencia && msg.text.trim().length >= 80;
    if (!temConteudoColado) {
      const d7 = new Date(Date.now() - 2 * 864e5).toISOString(); // 2 dias: pega o que a X pediu recente, sem confirmar pendente velho
      const { data: jaPend } = await supabaseAdmin.from("cs_demandas")
        .select("*")
        .eq("client_id", c.id as string).eq("status", "pendente")
        .gte("created_at", d7).order("created_at", { ascending: false }).limit(6);
      if (jaPend && jaPend.length > 0) {
        // AUTORIDADE (24/10/2026): criar os cards dos pedidos capturados é confirmar demanda — mesma regra do "ok".
        if (!podeAgirC) {
          await csSendGroupText(msg.groupJid, `Achei ${jaPend.length} pedido(s) da *${clienteNome}*, mas só quem é da equipe (com o WhatsApp cadastrado na Gestão da Equipe) cria card por aqui. Não criei nada.`);
          return NextResponse.json({ ok: true, demanda_cmd: "sem_autoridade", cliente: clienteNome });
        }
        // 21/10/2026 (auditoria 5.9): só vira "confirmada" a demanda cujo card nasceu; a que falhou
        // continua pendente e aparece aqui com o motivo.
        const criados: string[] = [];
        const falharam: string[] = [];
        for (const d of jaPend) {
          const rc = await confirmarDemanda({ ...d, cliente_nome: d.cliente_nome || clienteNome }, { quem });
          if (rc.ok) criados.push((d.resumo as string) || "card");
          else falharam.push(`${(d.resumo as string) || "pedido"} (${rc.erro})`);
        }
        const partes = [
          criados.length
            ? `Boa! A *${clienteNome}* tinha ${jaPend.length} pedido(s) que peguei do grupo — criei ${criados.length === 1 ? "o card" : `os ${criados.length} cards`}:\n${criados.map((x) => `• ${x}`).join("\n")}`
            : `A *${clienteNome}* tinha ${jaPend.length} pedido(s) que peguei do grupo, mas *não consegui criar nenhum card*.`,
          falharam.length ? `❌ Não criei (continua aberto — responde *ok* na sugestão pra tentar de novo):\n${falharam.map((x) => `• ${x}`).join("\n")}` : "",
          criados.length ? "Se algum não era pra criar, me fala que eu arquivo. 🚀" : "",
        ].filter(Boolean);
        await csSendGroupText(msg.groupJid, partes.join("\n\n"));
        console.log(`[CS/inbound] comando "que a X pediu" → criou ${criados.length}, falhou ${falharam.length} (${clienteNome})`);
        return NextResponse.json({ ok: true, demanda_cmd: "criou_capturadas", cliente: clienteNome, cards: criados.length, falhas: falharam.length });
      }
      await csSendGroupText(msg.groupJid, `Não achei nenhum pedido aberto da *${clienteNome}* que eu tenha pego do grupo. Me cola aqui o que ela pediu que eu monto certinho. 😉`);
      return NextResponse.json({ ok: true, demanda_cmd: "sem_pedido_capturado", cliente: clienteNome });
    }
    const r = await montarDemandaComando(c, msg.text, quem, msg.messageId, msg.groupJid);
    return NextResponse.json({ ok: true, demanda_cmd: r ? "sugerida" : "erro", cliente: r?.cliente, titulo: r?.titulo });
  }

  // ─── Agente "Lone": MOVER um card por comando ("Lone, marca a arte do X como pronta / manda pro
  // social / põe em produção"). Fecha o loop operacional no WhatsApp. Confirma QUAL card moveu e
  // convida a corrigir (reduz risco de mover o errado). Casa o tema da msg; senão, o card mais recente. ───
  const cmdMover = (!demandaDaSugestao && isInternalCmdGroup(msg.groupJid)) ? ehComandoMoverCard(msg.text) : null;
  if (cmdMover) {
    // AUTORIDADE (25/10/2026): mover card é ação no quadro (nível C) — a mesma porta do "ok" que cria o card.
    if (!podeAgirC) return recusarSemAutoridade("mover_card", { mover_card: "sem_autoridade" });
    const alvoM = await resolveClientePorNome(msg.text);
    if (!alvoM) {
      await csSendGroupText(msg.groupJid, "De qual cliente é o card? Me diz o nome que eu movo. 😉");
      conversaAtiva.set(chaveConversa(msg.groupJid, msg.authorJid), Date.now());
      return NextResponse.json({ ok: true, mover_card: "sem_cliente" });
    }
    const { data: cardsM } = await supabaseAdmin.from("content_cards")
      .select("id, title, status, designer_delivered_at")
      .eq("client_id", alvoM.id).is("archived_at", null).neq("status", statusDaEtapa("no_ar"))
      .order("updated_at", { ascending: false }).limit(6);
    if (!cardsM || cardsM.length === 0) {
      await csSendGroupText(msg.groupJid, `Não achei card ativo da *${alvoM.nome}* pra mover 🤔 (pode já estar publicado/arquivado).`);
      return NextResponse.json({ ok: true, mover_card: "sem_card" });
    }
    const twM = normNome(msg.text).split(/\s+/).filter((w) => w.length >= 4 && !STOP_NOME.has(w));
    const cardM = cardsM.find((k) => {
      const tt = normNome((k.title as string) || "");
      return twM.filter((w) => tt.includes(w)).length >= 2;
    }) ?? cardsM[0];
    // A arte e o pedido de design andam pela transição de design (lib/conteudo/producao-server.ts):
    // "pronta" = entrega (fecha o pedido e leva o card pra revisão); "pro designer" = pedir arte.
    // O resto é troca simples de etapa.
    const quemM = msg.authorName || "CS";
    let erroM: string | null = null;
    if (cmdMover.delivered) {
      const r = await executarTransicao(cardM.id as string, { tipo: "entregue", quem: null }, { quem: quemM });
      if (!r.ok) erroM = r.erro;
    } else if (cmdMover.status === statusDaEtapa("com_designer")) {
      const r = await executarTransicao(cardM.id as string, { tipo: "pedir_arte" }, { quem: quemM });
      if (!r.ok) erroM = r.erro;
    } else {
      // A mesma regra, carimbos e trava da tela. Sem arte, só com "sem arte" dito na frase (4.7).
      const r = await moverCard(cardM.id as string, cmdMover.status as StatusDoCard, {
        quem: quemM, papel: "manager", visto: { status: cardM.status as string },
        semArteMotivo: /\bsem arte\b/i.test(msg.text) ? `pedido no WhatsApp por ${quemM}` : null,
      });
      if (!r.ok) erroM = r.precisa === "sem_arte" ? `${r.erro} Se é isso mesmo, repita dizendo "sem arte".` : r.erro;
    }
    if (erroM) {
      await csSendGroupText(msg.groupJid, `Não consegui mover *${cardM.title}*: ${erroM}`);
      return NextResponse.json({ ok: true, mover_card: "recusado", erro: erroM });
    }
    const label = rotuloCompleto(cmdMover.status);
    await csSendGroupText(msg.groupJid, `✅ Movi *${cardM.title}* da *${alvoM.nome}* pra *${label}*${cmdMover.delivered ? " (arte marcada como entregue)" : ""}.\nSe não era esse card, me fala que eu volto. 👍`);
    console.log(`[CS/inbound] mover card ${cardM.id} → ${cmdMover.status} (${alvoM.nome})`);
    return NextResponse.json({ ok: true, mover_card: "ok", cliente: alvoM.nome, card: cardM.title as string, status: cmdMover.status });
  }

  // ─── Onboarding: equipe avisa "Lone, entrou um novo cliente X no grupo Y" → o Lone CONDUZ lá. ───
  if (isInternalCmdGroup(msg.groupJid) && ehOnboardingTrigger(msg.text)) {
    // AUTORIDADE (25/10/2026): o onboarding cria o cliente, liga o grupo e fala com ele — a mesma porta do "ok".
    if (!podeAgirC) return recusarSemAutoridade("onboarding", { onboarding: "sem_autoridade" });
    if (!isOpenAIConfigured()) {
      await csSendGroupText(msg.groupJid, "Tô sem IA agora pra conduzir o onboarding 😕");
      return NextResponse.json({ ok: true, onboarding: "sem_ia" });
    }
    const { cliente, grupo } = await parseOnboardingTrigger(msg.text);
    if (!grupo) {
      await csSendGroupText(msg.groupJid, `Pra eu conduzir, me diz o *nome do grupo* do cliente (e o nome do cliente). Ex.: _"Lone, entrou o cliente Padaria do João no grupo Padaria João x Lone"_. 😉`);
      return NextResponse.json({ ok: true, onboarding: "sem_grupo" });
    }
    const found = await csFindGroupByName(grupo);
    if (!found.jid) {
      await csSendGroupText(msg.groupJid, `Não achei o grupo "${grupo}" entre os que eu participo 🤔 me adiciona nesse grupo e confere o nome que aí eu começo.`);
      return NextResponse.json({ ok: true, onboarding: "grupo_nao_encontrado" });
    }
    const grupoJid = found.jid;
    const { data: jaSess } = await supabaseAdmin
      .from("cs_onboarding_sessions").select("id").eq("group_jid", grupoJid).eq("status", "coletando").maybeSingle();
    if (jaSess) {
      await csSendGroupText(msg.groupJid, `Já tem um onboarding rolando no grupo "${found.subject}". 😉`);
      return NextResponse.json({ ok: true, onboarding: "ja_ativo" });
    }
    const cli = await ensureClienteOnboarding(cliente || found.subject || "", grupoJid);
    const nomeCli = cli?.nome || cliente || "cliente";
    const { error: errSess } = await supabaseAdmin.from("cs_onboarding_sessions").insert({
      client_id: cli?.id ?? null, cliente_nome: nomeCli, group_jid: grupoJid, status: "coletando",
      step: 0, answers: [], iniciado_por: autoridade.autor?.nome || msg.authorName || msg.authorJid,
    });
    // 25/10/2026: sem a sessão gravada as respostas do cliente não seriam guardadas — não dá as boas-vindas.
    if (errSess) {
      await csSendGroupText(msg.groupJid, `Não consegui abrir o onboarding da *${nomeCli}* (${errSess.message}) — não mandei nada no grupo dele. Tenta de novo em um minuto.`);
      return NextResponse.json({ ok: false, onboarding: "erro_sessao", erro: errSess.message });
    }
    await csSendGroupText(grupoJid, onboardingWelcome(nomeCli));
    await csSendGroupText(msg.groupJid, `🚪 Beleza! Comecei o onboarding da *${nomeCli}* no grupo "${found.subject}". Conduzo por lá e te aviso quando terminar. 🙌`);
    console.log(`[CS/inbound] onboarding iniciado → ${nomeCli} no grupo ${found.subject}`);
    return NextResponse.json({ ok: true, onboarding: "iniciado", cliente: nomeCli, grupo: found.subject });
  }

  // ─── Férias/ausência: "Lone, o Rodrigo está de férias até dia 15" / "Lone, o Carlos voltou" ───
  if (isInternalCmdGroup(msg.groupJid) && ehComandoAusencia(msg.text)) {
    // AUTORIDADE (25/10/2026): marcar alguém fora muda para quem as demandas vão — a mesma porta do "ok".
    if (!podeAgirC) return recusarSemAutoridade("ausencia", { ausencia: "sem_autoridade" });
    if (!isOpenAIConfigured()) {
      await csSendGroupText(msg.groupJid, "Tô sem IA agora pra anotar isso 😕");
      return NextResponse.json({ ok: true, ausencia: "sem_ia" });
    }
    const hoje = spNow().toISOString().slice(0, 10);
    const { nome, disponivel, ate, falhou } = await parseAusencia(msg.text, hoje);
    if (falhou) {
      await csSendGroupText(msg.groupJid, "Não consegui ler o pedido agora (a IA não respondeu) — não anotei nada. Manda de novo daqui a pouco?");
      return NextResponse.json({ ok: false, ausencia: "ia_falhou" });
    }
    if (!nome) {
      await csSendGroupText(msg.groupJid, "De quem? Me diz o nome — ex.: _\"Lone, o Rodrigo está de férias até dia 20\"_.");
      return NextResponse.json({ ok: true, ausencia: "sem_nome" });
    }
    // 25/10/2026 (onda 5): quem é a pessoa sai de lib/cs/ausencia (escolherMembroAusente) — antes o 1º `ilike`
    // vencia e podia marcar outra pessoa; erro de leitura ou de gravação virava "não achei" / "✅ Anotado".
    const { data: membros, error: errMembros } = await supabaseAdmin
      .from("team_members").select("id, name").eq("is_active", true).ilike("name", `%${nome}%`).limit(10);
    if (errMembros) {
      await csSendGroupText(msg.groupJid, `Não consegui ler a equipe agora (${errMembros.message}) — não anotei nada. Tenta de novo em um minuto.`);
      return NextResponse.json({ ok: false, ausencia: "erro_leitura", erro: errMembros.message });
    }
    const escolha = escolherMembroAusente(nome, (membros ?? []) as MembroEquipe[]);
    if (escolha.tipo === "varios") {
      await csSendGroupText(msg.groupJid, `Tem mais de uma pessoa com esse nome: ${escolha.nomes.map((n) => `*${n}*`).join(", ")}. Qual delas? Manda com o sobrenome. Não anotei nada.`);
      return NextResponse.json({ ok: true, ausencia: "ambiguo", nomes: escolha.nomes });
    }
    if (escolha.tipo === "nenhum") {
      await csSendGroupText(msg.groupJid, `Não achei "${nome}" na equipe 🤔 confere o nome?`);
      return NextResponse.json({ ok: true, ausencia: "membro_nao_encontrado" });
    }
    const membro = escolha.membro;
    const novoAte = disponivel ? null : (ate ? new Date(`${ate}T23:59:59-03:00`).toISOString() : new Date(Date.now() + 30 * 864e5).toISOString());
    const { error: errAus } = await supabaseAdmin.from("team_members").update({ unavailable_until: novoAte }).eq("id", membro.id);
    if (errAus) {
      await csSendGroupText(msg.groupJid, `Não consegui anotar ${disponivel ? "a volta" : "a ausência"} de *${membro.name}* (${errAus.message}). Nada mudou — tenta de novo em um minuto.`);
      return NextResponse.json({ ok: false, ausencia: "erro_gravacao", erro: errAus.message });
    }
    await csSendGroupText(msg.groupJid, disponivel
      ? `✅ Anotado: *${membro.name}* tá de volta! Volto a rotear demanda pra ele. 🙌`
      : `✅ Anotado: *${membro.name}* tá fora${ate ? ` até ${new Date(`${ate}T12:00:00`).toLocaleDateString("pt-BR")}` : ""}. Nas demandas dele eu aviso pra alguém cobrir. 👍`);
    console.log(`[CS/inbound] ausência → ${membro.name} ${disponivel ? "voltou" : `fora até ${novoAte}`}`);
    return NextResponse.json({ ok: true, ausencia: disponivel ? "voltou" : "fora", membro: membro.name });
  }

  // ─── Desambiguação: 2+ pedidos abertos + confirmação/seleção SEM reply → cria os escolhidos ou
  // LISTA por nome (fim do "responde na mensagem" seco). Só age com 2+ pendentes; o caso de 1
  // pendente e os replies citados seguem pelo fluxo robusto abaixo (evita card duplicado no retry). ─
  // AUTORIDADE (24/10/2026): escolher "1"/"todas" cria card — exige a mesma autoridade do "ok <código>" (podeAgirC).
  // Antes qualquer pessoa no grupo interno (cliente adicionado por engano, número fora da equipe) criava os cards.
  if (isInternalCmdGroup(msg.groupJid) && podeAgirC && !demandaDaSugestao && (ehConfirmacaoLivre(msg.text) || pareceSelecao(msg.text))) {
    const desdeAmb = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const { data: pend } = await supabaseAdmin.from("cs_demandas").select("*")
      .eq("status", "pendente").gte("created_at", desdeAmb)
      .order("created_at", { ascending: false }).limit(5);
    if (pend && pend.length >= 2) {
      const sel = selecionarDemandas(msg.text, pend);
      const escolhidas = sel === "todas" ? pend : (Array.isArray(sel) ? sel : []);
      if (escolhidas.length) {
        const decidedBy = msg.authorName || msg.authorJid;
        // 21/10/2026 (auditoria 5.9): "confirmada" só com card; sem cliente, nada de cliente de teste.
        const criados: string[] = [];
        const falharam: string[] = [];
        for (const d of escolhidas) {
          const rc = await confirmarDemanda(d, { quem: decidedBy });
          if (rc.ok) criados.push((d.resumo as string) || "card");
          else falharam.push(`*${(d.resumo as string) || "pedido"}* (${rc.motivo === "sem_cliente" ? "sem cliente vinculado" : rc.erro})`);
        }
        const okTxt = criados.length === 1
          ? ackCriado(criados[0], null)
          : criados.length ? `Fechou! Criei ${criados.length} cards: ${criados.map((r) => `*${r}*`).join(", ")}. 🚀` : "";
        const falhaTxt = falharam.length
          ? `❌ Não consegui criar: ${falharam.join(", ")}. ${falharam.length === 1 ? "Continua aberto" : "Continuam abertos"} — responde *ok* na sugestão pra tentar de novo, ou *não* pra descartar.`
          : "";
        await csSendGroupText(msg.groupJid, [okTxt, falhaTxt].filter(Boolean).join("\n\n"));
        console.log(`[CS/inbound] multi-confirm → ${criados.length} cards, ${falharam.length} falha(s)`);
        return NextResponse.json({ ok: true, decision: "multi_confirmada", cards: criados.length, falhas: falharam.length });
      }
      if (ehConfirmacaoLivre(msg.text)) {
        await csSendGroupText(msg.groupJid, listarPendentes(pend));
        return NextResponse.json({ ok: true, decision: "listou_pendentes" });
      }
    }
  }

  // ─── Revisão das regras ativas (13/12/2026): "ok a1b2" desliga, "não a1b2" mantém, "volta a1b2" religa ───
  // Vem antes das regras novas e das demandas: os códigos são únicos entre as três filas, e um código que não
  // é de revisão devolve "nao_achei" e segue para os leitores de baixo. Leitura que falha também segue (e fica
  // no log) — a não ser no "volta", que só existe aqui e por isso precisa dizer que não conseguiu.
  const revisaoRegras = parseDecisaoRevisao(msg.text);
  if (revisaoRegras && isInternalCmdGroup(msg.groupJid) && podeAgirC) {
    const r = await decidirRevisao({
      ...revisaoRegras, quotedMsgId: msg.quotedMsgId,
      quem: msg.authorName || msg.authorJid || null, papel: autoridade.autor?.papel ?? null,
    }).catch((e) => ({ tipo: "erro" as const, erro: e instanceof Error ? e.message : String(e) }));
    if (r.tipo === "sem_autoridade") {
      await csSendGroupText(msg.groupJid, `Desligar ou religar regra de cliente é com gestor ou admin. Chama o Julio ou o Roberto pra dar o ok. 😉`, msg.quotedMsgId || undefined);
      return NextResponse.json({ ok: true, revisao: "sem_autoridade" });
    }
    if (r.tipo === "decididas") {
      await csSendGroupText(msg.groupJid, textoDaDecisao(r), msg.quotedMsgId || undefined);
      return NextResponse.json({ ok: true, revisao: r.acao, quantas: r.itens.length, falhas: r.falhas.length });
    }
    if (r.tipo === "erro") {
      console.error(`[CS/inbound] revisão de regras: ${r.erro}`);
      if (revisaoRegras.acao === "religar") {
        await csSendGroupText(msg.groupJid, `Não consegui religar agora (${r.erro.slice(0, 80)}). Nada mudou; tenta de novo em instantes.`, msg.quotedMsgId || undefined);
        return NextResponse.json({ ok: false, revisao: "erro" });
      }
    }
    if (r.tipo === "nao_achei" && revisaoRegras.acao === "religar") {
      await csSendGroupText(msg.groupJid, `Não achei regra desligada com ${revisaoRegras.todas ? "esse pedido" : `o código ${revisaoRegras.codigos.join(", ")}`}. O "volta" é um código por vez, o da lista da revisão.`, msg.quotedMsgId || undefined);
      return NextResponse.json({ ok: true, revisao: "nao_achei" });
    }
  }

  // ─── Regras em lote (26/10/2026): "ok a1b2 c3d4", "não a1b2 c3d4", "ok todas" citando o resumo ───
  // Vem antes do leitor de um código só, que não aceita vários códigos. Só regra: demanda segue no fluxo de baixo.
  const loteRegras = parseDecisaoLote(msg.text);
  if (loteRegras && isInternalCmdGroup(msg.groupJid) && podeAgirC) {
    const r = await decidirRegras({
      ...loteRegras, quotedMsgId: msg.quotedMsgId,
      quem: msg.authorName || msg.authorJid || null, papel: autoridade.autor?.papel ?? null,
    }).catch((e) => ({ tipo: "erro" as const, erro: e instanceof Error ? e.message : String(e) }));
    if (r.tipo === "sem_autoridade") {
      await csSendGroupText(msg.groupJid, `Salvar regra é com gestor ou admin. Chama o Julio ou o Roberto pra dar o ok. 😉`, msg.quotedMsgId || undefined);
      return NextResponse.json({ ok: true, regras: "sem_autoridade" });
    }
    if (r.tipo === "decididas") {
      await csSendGroupText(msg.groupJid, textoDoLote(r), msg.quotedMsgId || undefined);
      return NextResponse.json({ ok: true, regras: r.acao, quantas: r.regras.length });
    }
    if (r.tipo === "erro") {
      await csSendGroupText(msg.groupJid, `Não consegui decidir essas regras agora (${r.erro.slice(0, 80)}). Nada mudou; tenta de novo em instantes.`, msg.quotedMsgId || undefined);
      return NextResponse.json({ ok: false, regras: "erro" });
    }
    if (loteRegras.todas) {
      await csSendGroupText(msg.groupJid, `Para salvar todas, responde *ok todas* na mensagem do resumo das regras.`, msg.quotedMsgId || undefined);
      return NextResponse.json({ ok: true, regras: "nao_achei" });
    }
    // Códigos que não são de regra: segue (podem ser de demandas — o fluxo de baixo responde).
  }

  // ─── Decisão humana (grupo interno): RESPONDA a sugestão com "ok" (cria) ou "não" (descarta) ───
  const decision = parseDecision(msg.text);
  // Confirmar demanda ou regra é ação (nível C): precisa de remetente do time, não só do grupo.
  if (decision && isInternalCmdGroup(msg.groupJid) && podeAgirC) {
    // Primeiro: é resposta a uma REGRA proposta? (código próprio ou reply na pergunta)
    const regra = await decidirRegra({
      acao: decision.acao, codigo: decision.codigo, quotedMsgId: msg.quotedMsgId,
      quem: msg.authorName || msg.authorJid || null, papel: autoridade.autor?.papel ?? null,
    });
    if (regra.tipo === "varias") {
      await csSendGroupText(msg.groupJid,
        `Essa mensagem tem ${regra.total} regras. Para salvar todas, responde *ok todas*; ou *ok a1b2 c3d4* só com os códigos que quiser.`,
        msg.quotedMsgId || undefined);
      return NextResponse.json({ ok: true, regra: "varias", total: regra.total });
    }
    if (regra.tipo === "sem_autoridade") {
      // Designer/social/tráfego podem descartar, não ativar: ativar muda o agente para aquele cliente
      // daqui em diante — é decisão de gestor. Diz quem pode, em vez de calar.
      await csSendGroupText(msg.groupJid,
        `Essa regra para *${regra.cliente}* só quem é gestor ou admin pode salvar. Chama o Julio ou o Roberto pra dar o ok. 😉`,
        msg.quotedMsgId || undefined);
      return NextResponse.json({ ok: true, regra: "sem_autoridade", nivelExigido: regra.nivelExigido });
    }
    if (regra.tipo === "ativada" || regra.tipo === "descartada") {
      if (regra.tipo === "ativada") await sincronizarBriefingAprendido(regra.clientId);
      await csSendGroupText(msg.groupJid,
        regra.tipo === "ativada"
          ? `✅ Regra salva para *${regra.cliente}*: _${regra.texto}_`
          : `👍 Descartei — não vira regra para *${regra.cliente}*.`,
        msg.quotedMsgId || undefined);
      return NextResponse.json({ ok: true, regra: regra.tipo });
    }
    if (regra.tipo === "ja_decidida") {
      await csSendGroupText(msg.groupJid, `Essa regra eu já tinha ${regra.estado === "ativa" ? "salvado" : "descartado"} 😉`, msg.quotedMsgId || undefined);
      return NextResponse.json({ ok: true, regra: "ja_decidida" });
    }
    const alvoDec: AlvoDemanda = demandaDaSugestao
      ? (demandaDaSugestao.status === "pendente"
          ? { demanda: demandaDaSugestao }
          : { demanda: null, jaDecidida: demandaDaSugestao })
      : await acharDemanda(msg.quotedMsgId, decision.codigo);
    const d = alvoDec.demanda;
    if (!d) {
      // Reply numa sugestão JÁ decidida (retry do webhook / segundo "ok") → avisa, não re-age.
      if (alvoDec.jaDecidida) {
        const jd = alvoDec.jaDecidida;
        await csSendGroupText(msg.groupJid,
          jd.status === "confirmada"
            ? `Essa eu já tinha criado o card (*${jd.resumo}*) 😉`
            : `Essa eu já tinha descartado (*${jd.resumo}*) 😉`,
          (jd.msg_id_sugestao as string) || undefined);
        return NextResponse.json({ ok: true, decision: "ja_decidida" });
      }
      if ((alvoDec.ambiguas ?? 0) >= 2) {
        await csSendGroupText(msg.groupJid, `Tem mais de uma sugestão aberta — responde *na mensagem* da que você quer, que aí não tem erro. 😉`);
        return NextResponse.json({ ok: true, decision: "ambigua" });
      }
      // "ok"/"não" solto sem pendente recente = papo da equipe → silêncio (responder "não achei"
      // a todo "ok" viraria spam). Só ajuda se a pessoa citou um código explícito.
      if (decision.codigo) {
        await csSendGroupText(msg.groupJid, `❓ Não achei essa sugestão pendente — responde *na própria mensagem* do agente que aí eu sei qual é. 😉`);
      }
      return NextResponse.json({ ok: true, decision: "not_found" });
    }
    const decidedBy = msg.authorName || msg.authorJid;
    const sug = (d.msg_id_sugestao as string) || undefined; // threading: responde a sugestão
    if (decision.acao === "descartar") {
      await supabaseAdmin.from("cs_demandas").update({ status: "descartada", decided_at: new Date().toISOString(), decided_by: decidedBy }).eq("id", d.id);
      await csSendGroupText(msg.groupJid, ackDescartado(d.resumo as string), sug);
      return NextResponse.json({ ok: true, decision: "descartada" });
    }
    // 21/10/2026 (auditoria 5.9): a demanda só vira "confirmada" quando o card nasce. Antes ela era
    // marcada mesmo com o card falhando — o "ok" seguinte dava "essa eu já tinha criado" e o pedido
    // sumia. Sem cliente, recusa (não cai mais no cliente de teste). Pauta cria um card por item.
    const ehPauta = d.tipo === "pauta_semanal";
    const rc = await confirmarDemanda(d, {
      quem: decidedBy,
      notaPauta: ehPauta ? (((d.briefing as string) || "").split("---").slice(1).join(" ").replace(/✏️/g, "").trim() || null) : null,
    });
    if (!rc.ok) {
      await csSendGroupText(msg.groupJid, textoFalhaConfirmacao((d.resumo as string) || "pedido", rc.motivo, rc.erro), sug);
      return NextResponse.json({ ok: true, decision: "nao_confirmada", motivo: rc.motivo, erro: rc.erro });
    }
    if (ehPauta) {
      await csSendGroupText(msg.groupJid,
        `Fechou! Criei os ${rc.criados} cards da pauta da *${d.cliente_nome}* no board, já com as datas. 📅${textoPautaParcial(rc.criados, rc.total, rc.falhas)}`, sug);
      console.log(`[CS/inbound] pauta ${d.codigo} confirmada → ${rc.criados}/${rc.total} cards`);
      return NextResponse.json({ ok: true, decision: "pauta_confirmada", cards: rc.criados });
    }
    await csSendGroupText(msg.groupJid, ackCriado(d.resumo as string, d.responsavel as string | null), sug);
    console.log(`[CS/inbound] demanda ${d.codigo} confirmada → card ${rc.cardId}`);
    return NextResponse.json({ ok: true, decision: "confirmada", cardId: rc.cardId });
  }

  // ─── Ajuste humano: RESPONDA a sugestão com "ajustar <o que mudar>" → enriquece o briefing ───
  const ajuste = parseAjuste(msg.text);
  if (ajuste && isInternalCmdGroup(msg.groupJid)) {
    const alvoAj: AlvoDemanda = demandaDaSugestao
      ? (demandaDaSugestao.status === "pendente"
          ? { demanda: demandaDaSugestao }
          : { demanda: null, jaDecidida: demandaDaSugestao })
      : await acharDemanda(msg.quotedMsgId);
    const d = alvoAj.demanda;
    if (!d) {
      if (alvoAj.jaDecidida) {
        await csSendGroupText(msg.groupJid,
          `Essa já foi decidida (*${alvoAj.jaDecidida.resumo}*) — se precisar mudar algo, edita o card na plataforma. 😉`,
          (alvoAj.jaDecidida.msg_id_sugestao as string) || undefined);
        return NextResponse.json({ ok: true, ajuste: "ja_decidida" });
      }
      if ((alvoAj.ambiguas ?? 0) >= 2) {
        await csSendGroupText(msg.groupJid, `Tem mais de uma sugestão aberta — responde *na mensagem* da que você quer ajustar. 😉`);
        return NextResponse.json({ ok: true, ajuste: "ambigua" });
      }
      if (!msg.quotedMsgId) {
        await csSendGroupText(msg.groupJid, `❓ Não achei a sugestão pra ajustar — responde *na própria mensagem* do agente. 😉`);
      }
      return NextResponse.json({ ok: true, ajuste: "not_found" });
    }
    // AUTORIDADE (25/10/2026): ajustar muda o briefing do pedido que vira card — mesma porta do "ok" e do "não".
    if (!podeAgirC) return recusarSemAutoridade("ajustar_pedido", { ajuste: "sem_autoridade" });
    const quem = msg.authorName || msg.authorJid;
    const sugAj = (d.msg_id_sugestao as string) || undefined; // threading
    const novoBriefing = `${(d.briefing as string) || (d.message_text as string)}\n\n---\n✏️ Ajuste (${quem}): ${ajuste.instrucao}`;
    await supabaseAdmin.from("cs_demandas").update({ briefing: novoBriefing }).eq("id", d.id);
    const r = await csSendGroupText(msg.groupJid,
      `✏️ Anotei o ajuste em *${d.resumo}*:\n\n${novoBriefing}\n\nResponde *ok* aqui que eu crio o card já com o ajuste.`, sugAj);
    if (r.ok && r.id) await supabaseAdmin.from("cs_demandas").update({ msg_id_sugestao: r.id }).eq("id", d.id);
    console.log(`[CS/inbound] demanda ${d.codigo} ajustada por ${quem}`);
    return NextResponse.json({ ok: true, ajuste: "ok" });
  }

  // ─── Resposta NATURAL da equipe (não foi keyword): interpreta a intenção com IA ───
  // Ex.: "coloca que a entrega é 8h-17h, pode criar" → entende = confirmar + complemento, cria o
  // card e responde no tom da Lone. Só dispara se há demanda pendente RECENTE (ou um reply).
  // Só interpreta como resposta natural se for um REPLY à PRÓPRIA sugestão do agente (quotedMsgId
  // casa com msg_id_sugestao). Sem isso, coordenação da equipe no grupo virava "confirmação" à toa
  // (alucinada). O "ok/não/ajustar" explícito (parseDecision/parseAjuste) segue funcionando sem reply.
  // NÃO gateia por !isTrivial: uma confirmação trivial ("beleza", "show", "Ok!") respondendo (reply)
  // a uma sugestão DEVE ser interpretada — antes o isTrivial engolia e o card nunca era criado.
  // AUTORIDADE (24/10/2026): a resposta livre confirma ou descarta demanda — exige a mesma autoridade do "ok".
  if (isInternalCmdGroup(msg.groupJid) && podeAgirC && isOpenAIConfigured() && (msg.quotedMsgId || ehConfirmacaoLivre(msg.text))) {
    let alvo = demandaDaSugestao?.status === "pendente" ? demandaDaSugestao : null;
    // Sem reply, mas a mensagem parece confirmação ("cria o card", "pode criar", "tá certo"):
    // interpreta se houver EXATAMENTE 1 demanda pendente recente (com 2+ o bloco de desambiguação
    // acima já cuidou; com 0 não há o que confirmar). O próprio interpretador filtra papo à toa
    // (devolve "ignorar"), então não vira confirmação alucinada.
    if (!alvo && !msg.quotedMsgId) {
      const desde1 = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
      const { data: p1 } = await supabaseAdmin.from("cs_demandas").select("*")
        .eq("status", "pendente").gte("created_at", desde1)
        .order("created_at", { ascending: false }).limit(2);
      if (p1 && p1.length === 1) alvo = p1[0];
    }
    if (alvo) {
      const interp = await interpretarResposta({
        clienteNome: (alvo.cliente_nome as string) || "Cliente",
        resumo: (alvo.resumo as string) || (alvo.message_text as string) || "",
        briefing: (alvo.briefing as string) || "",
        mensagemEquipe: msg.text,
        responsavel: (alvo.responsavel as string) || msg.authorName || "",
      });
      if (interp.ok && interp.data && interp.data.acao !== "ignorar") {
        const i = interp.data;
        const quem = msg.authorName || msg.authorJid;
        const sug = (alvo.msg_id_sugestao as string) || undefined; // threading: responde a sugestão
        let briefingFinal = (alvo.briefing as string) || (alvo.message_text as string) || "";
        if (i.complemento) {
          briefingFinal = `${briefingFinal}\n\n---\n✏️ ${quem}: ${i.complemento}`.trim();
          await supabaseAdmin.from("cs_demandas").update({ briefing: briefingFinal }).eq("id", alvo.id);
        }
        // Memória do cliente: fato durável → vira REGRA estruturada (do's & don'ts), não texto
        // solto no fixed_briefing (que o A3 ignora quando há campaign_briefing). Dedup pelo texto.
        if (i.aprendizado && alvo.client_id) {
          // FASE 0A: regra permanente pede ok; a pergunta vai pro grupo INTERNO, não pro do cliente.
          const r = await proporRegra({
            clientId: alvo.client_id as string, clienteNome: alvo.cliente_nome as string, texto: i.aprendizado,
            escopo: "sempre", sourceMessage: msg.text, author: quem, groupJid: internalGroupJid(),
          });
          if (r.tipo !== "ja_existe") {
            console.log(`[CS/inbound] regra sobre ${alvo.cliente_nome} → ${r.tipo}: ${i.aprendizado.slice(0, 60)}`);
            await sincronizarBriefingAprendido(alvo.client_id as string); // enriquece o briefing visível
          }
        }
        if (i.acao === "descartar") {
          const MOTIVOS = ["nao_e_demanda", "equipe_resolve", "cliente_desistiu"];
          const motivo = MOTIVOS.includes(i.motivo_descarte as string) ? i.motivo_descarte : null;
          await supabaseAdmin.from("cs_demandas").update({ status: "descartada", decided_at: new Date().toISOString(), decided_by: quem, motivo_descarte: motivo }).eq("id", alvo.id);
          await csSendGroupText(msg.groupJid, i.resposta, sug);
          return NextResponse.json({ ok: true, interp: "descartada" });
        }
        if (i.acao === "confirmar") {
          const tituloFinal = (i.titulo as string) || (alvo.resumo as string) || (alvo.message_text as string);
          // 21/10/2026 (auditoria 5.9): "confirmada" só com card, e a resposta da IA ("criei!") só
          // sai quando o card nasceu — antes ela saía mesmo com o card falhando.
          const rc = await confirmarDemanda(alvo, {
            quem, titulo: tituloFinal, briefing: briefingFinal, notaPauta: i.complemento || null,
            gravar: { resumo: tituloFinal },
          });
          if (!rc.ok) {
            await csSendGroupText(msg.groupJid, textoFalhaConfirmacao(tituloFinal || "pedido", rc.motivo, rc.erro), sug);
            return NextResponse.json({ ok: true, interp: "nao_confirmada", motivo: rc.motivo, erro: rc.erro });
          }
          await csSendGroupText(msg.groupJid, `${i.resposta}${textoPautaParcial(rc.criados, rc.total, rc.falhas)}`, sug);
          console.log(`[CS/inbound] interp ${alvo.codigo} → confirmada, card ${rc.cardId}`);
          return NextResponse.json({ ok: true, interp: "confirmada", cardId: rc.cardId });
        }
        // ajustar → segue pendente; manda o ack (a IA já frasou "anotei, e aí?")
        const r = await csSendGroupText(msg.groupJid, i.resposta, sug);
        if (r.ok && r.id) await supabaseAdmin.from("cs_demandas").update({ msg_id_sugestao: r.id }).eq("id", alvo.id);
        return NextResponse.json({ ok: true, interp: "ajustada" });
      }
    }
  }

  // ─── Agente "Lone": radar de DATAS ("Lone, que datas vêm aí?") — 30 dias × carteira. Determinístico. ───
  if (!demandaDaSugestao && isInternalCmdGroup(msg.groupJid) && ehPerguntaDatas(msg.text)) {
    const prox = proximasDatas(spNow(), 30);
    if (prox.length === 0) {
      await csSendGroupText(msg.groupJid, "Os próximos 30 dias tão sem data comemorativa relevante no meu radar. 😌");
      return NextResponse.json({ ok: true, datas: 0 });
    }
    const { data: cls } = await supabaseAdmin
      .from("clients").select("name, nome_fantasia, nicho, industry, assigned_social")
      .or("active.is.null,active.eq.true").not("assigned_social", "is", null).not("name", "ilike", "%(teste)%");
    const carteira = (cls ?? []).map((c) => ({
      nome: (c.nome_fantasia as string) || (c.name as string) || "Cliente",
      tags: tagsDoNicho((c.nicho as string) || (c.industry as string)),
    }));
    const linhas = prox.slice(0, 10).map((d) => {
      const enc = carteira.filter((c) => dataEncaixa(d, c.tags));
      const quem = d.tags.includes("geral")
        ? "todo mundo"
        : `${enc.slice(0, 3).map((c) => c.nome).join(", ")}${enc.length > 3 ? ` +${enc.length - 3}` : ""}`;
      return `• ${formatDataCurta(d)}${enc.length ? ` · encaixa: ${quem}` : ""}`;
    });
    await csSendGroupText(msg.groupJid, [`📅 *Próximas datas (30 dias):*`, ``, ...linhas, ``, `Quer ideias pra alguma? "Lone, ideias de post pro [cliente]" 😉`].join("\n"));
    console.log(`[CS/inbound] datas → ${prox.length} datas listadas`);
    return NextResponse.json({ ok: true, datas: prox.length });
  }

  // ─── Agente "Lone": IDEIAS de post ("Lone, me dá ideias de post pro Contele") ───
  // Banco de ideias na hora: briefing + histórico (não repete) + datas chegando. Reusa o motor da pauta.
  if (!demandaDaSugestao && isInternalCmdGroup(msg.groupJid) && ehPedidoIdeias(msg.text) && isOpenAIConfigured()) {
    const alvo = await resolveClientePorNome(msg.text);
    if (!alvo) {
      await csSendGroupText(msg.groupJid, "Pra qual cliente? Me fala o nome que eu mando as ideias. 😉");
      conversaAtiva.set(chaveConversa(msg.groupJid, msg.authorJid), Date.now());
      return NextResponse.json({ ok: true, ideias: "sem_cliente" });
    }
    const [{ data: cliRow }, { data: hist }] = await Promise.all([
      supabaseAdmin.from("clients").select("fixed_briefing, campaign_briefing").eq("id", alvo.id).maybeSingle(),
      supabaseAdmin.from("content_cards").select("title").eq("client_id", alvo.id).is("archived_at", null).order("created_at", { ascending: false }).limit(10),
    ]);
    const briefingCli = await loadBriefingCombinado(alvo.id, (cliRow?.fixed_briefing as string) || (cliRow?.campaign_briefing as string));
    const regrasCli = (await fetchClientCsRules(alvo.id)).filter((rr) => rr.escopo !== "roteiro").map((rr) => rr.texto);
    const datasOferecidas = datasProximaSemana(spNow()).datas;
    const rIde = await gerarPautaSemanal({
      clienteNome: alvo.nome, clienteNicho: alvo.nicho,
      briefing: briefingCli, regras: regrasCli,
      historicoTitulos: (hist ?? []).map((h) => (h.title as string) || "").filter(Boolean),
      datas: datasOferecidas,
    });
    // Guarda igual à cs-pauta: o modelo não pode inventar dia fora dos oferecidos.
    const itensIde = (rIde.ok && rIde.data ? rIde.data.itens : []).filter((i) => datasOferecidas.includes(i.dia));
    if (!rIde.ok || itensIde.length === 0) {
      await csSendGroupText(msg.groupJid, `Não consegui montar ideias pro *${alvo.nome}* agora${briefingCli ? "" : " — ele tá sem briefing; preenche na plataforma que melhora MUITO"}. 😕`);
      return NextResponse.json({ ok: true, ideias: "falhou", erro: rIde.error });
    }
    const datasCli = proximasDatas(spNow(), 21).filter((d) => dataEncaixa(d, tagsDoNicho(alvo.nicho)));
    const extra = datasCli.length ? `\n\n📅 E vem aí: ${datasCli.slice(0, 2).map((d) => formatDataCurta(d)).join(" · ")} — boa deixa!` : "";
    await csSendGroupText(msg.groupJid, `💡 *Ideias de post — ${alvo.nome}:*\n\n${formatPauta(itensIde)}${extra}\n\nCurtiu alguma? "Lone, cria uma demanda na ${alvo.nome} sobre [ideia]" que eu já abro o card. 😉`);
    console.log(`[CS/inbound] ideias → ${alvo.nome} (${itensIde.length})`);
    return NextResponse.json({ ok: true, ideias: itensIde.length, cliente: alvo.nome });
  }

  // ─── Enriquecimento no grupo INTERNO: o time mandou um comando/áudio que JÁ virou demanda (ex.:
  // "Lone, cria a arte que o Mercadão pediu") e LOGO DEPOIS mandou o CONTEÚDO (produtos, texto, o
  // pedido completo). Esse follow-up deve COMPLETAR a demanda pendente — antes caía no "grupo sem
  // cliente" e se perdia, então a demanda ficava só com o áudio. Gate apertado: grupo interno,
  // conteúdo real, 1 pendente recente do MESMO autor, e não é pergunta/papo com a Lone nem comando. ───
  if (isInternalCmdGroup(msg.groupJid) && !demandaDaSugestao && isOpenAIConfigured()
      && !isTrivial(msg.text) && msg.text.trim().length >= 15
      && !ehPedidoCriarDemanda(msg.text) && !ehFalaComAgente(msg.text) && !ehPerguntaProLone(msg.text)) {
    const quemEnr = msg.authorName || msg.authorJid;
    const desdeEnr = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    const { data: pendEnr } = await supabaseAdmin.from("cs_demandas").select("*")
      .eq("group_jid", msg.groupJid).eq("author", quemEnr).eq("status", "pendente")
      .gte("created_at", desdeEnr).order("created_at", { ascending: false }).limit(2);
    if (pendEnr && pendEnr.length === 1) {
      const d = pendEnr[0];
      const combinado = `${(d.message_text as string) || ""}\n${msg.text}`.trim();
      let briefingNovo = `${(d.briefing as string) || ""}\n\n---\n✏️ ${quemEnr} complementou: ${msg.text}`.trim();
      let resumoNovo = (d.resumo as string) || msg.text.slice(0, 60);
      const { data: cEnr } = d.client_id
        ? await supabaseAdmin.from("clients").select(CLIENT_COLS).eq("id", d.client_id as string).maybeSingle()
        : { data: null };
      if (cEnr) {
        const clienteBriefing = await loadBriefingCombinado(cEnr.id as string, briefingCompleto(cEnr));
        const csRules = await fetchClientCsRules(cEnr.id as string);
        const regras = csRules.filter((r) => r.escopo !== "roteiro").map((r) => `${r.texto} (${r.escopo})`);
        const a3 = await gerarBriefing({
          clienteNome: nomeOf(cEnr), clienteNicho: cEnr.nicho as string, clienteBriefing, regras,
          tipo: (d.tipo as CsDemandType) || "arte_nova", urgencia: (d.urgencia as string) || "media",
          resumo: (d.resumo as string) || msg.text.slice(0, 80), mensagemOriginal: combinado,
        });
        if (a3.ok && a3.data) { briefingNovo = formatBriefing(a3.data); resumoNovo = a3.data.titulo; }
      }
      const mudou = resumoNovo.trim().toLowerCase() !== ((d.resumo as string) || "").trim().toLowerCase();
      await supabaseAdmin.from("cs_demandas").update({ message_text: combinado, briefing: briefingNovo, resumo: resumoNovo }).eq("id", d.id);
      if (mudou || briefingNovo.length > ((d.briefing as string) || "").length + 20) {
        const r = await csSendGroupText(msg.groupJid,
          `🔁 *COMPLEMENTO — ${d.cliente_nome}*\n\n📩 Completei o pedido com o que você mandou agora:\n*${resumoNovo}*\n\n👉 Vale o mesmo: *ok* · *não* · *ajustar*`,
          (d.msg_id_sugestao as string) || undefined,
          { origem: "cs-pedido-complemento", destino: "interno", prioridade: "decisao", codigo: d.codigo as string });
        if (r.ok && r.id) await supabaseAdmin.from("cs_demandas").update({ msg_id_sugestao: r.id }).eq("id", d.id);
      }
      console.log(`[CS/inbound] enriqueci demanda interna ${d.codigo} com follow-up (${textoParaLog(msg.text)})`);
      return NextResponse.json({ ok: true, enriquecida: d.codigo as string });
    }
  }

  // ─── A Lone CONVERSA com a equipe (fallback, DEPOIS de todos os comandos). Gatilho ABERTO: além de
  // "Lone…" e das perguntas operacionais, dispara em QUALQUER pergunta no grupo interno — e o próprio
  // MODELO decide se era pra ele (campo "ignorar") pra não virar tagarela. Chamado direto → sempre responde. ───
  // DOIS SINAIS, NÃO UM (11/09/2026). Antes `chamadoDireto` era "nome OU janela de conversa", e era
  // ele que desligava o `ignorar` do modelo e o filtro de recibo dentro do responderPapo. Resultado:
  // uma vez chamado pelo nome, por 5 minutos deslizantes o agente era OBRIGADO a responder tudo —
  // "Está assim...ainda" virou "pode ser que a atualização não rolou direito". Agora só o NOME abre
  // os freios; a continuação passa pelo modelo com os freios ligados. Regra em lib/cs/porta-do-papo.
  const sinais = {
    // "adiciona o loninho lá" fala DELE, não com ele (30/11/2026) — ver chamadoPeloNomeNoPapo.
    chamadoPeloNome: chamadoPeloNomeNoPapo(msg.text),
    continuacao: emConversa(msg.groupJid, msg.authorJid),
    perguntaOperacional: ehPerguntaProLone(msg.text),
  };
  const noGrupoEquipe = isTeamGroup(msg.groupJid);
  const querPapo = (isInternalCmdGroup(msg.groupJid) || noGrupoEquipe) && !isTrivial(msg.text) && isOpenAIConfigured();
  const dispara = querPapo && deveOuvir(sinais);
  if (dispara) {
    // ANTI-FRAGMENTAÇÃO: acumula os balões picados do mesmo autor e só responde quando ele para de
    // digitar (evita responder 2x a "raio x da me" + "Mr"). A resposta usa a MEMÓRIA curta do grupo.
    const chave = chaveConversa(msg.groupJid, msg.authorJid);
    const prev = pendPapo.get(chave);
    if (prev) { clearTimeout(prev.timer); prev.partes.push(msg.text); }
    const partes = prev ? prev.partes : [msg.text];
    const alvoPapo = {
      groupJid: msg.groupJid, authorJid: msg.authorJid, authorName: msg.authorName,
      quotedMsgId: msg.quotedMsgId, sinais, descontraido: noGrupoEquipe, podeAgir: podeAgirC,
      autorEquipe: autoridade.autor?.nome ?? null, naoConferiAutor: autoridade.naoConferi, messageId: msg.messageId,
    };
    const timer = setTimeout(() => {
      pendPapo.delete(chave);
      void responderPapo({ ...alvoPapo, texto: partes.join(". ").slice(0, 800) });
    }, PAPO_DEBOUNCE_MS);
    pendPapo.set(chave, { timer, partes });
    return NextResponse.json({ ok: true, conversa: "debounce" });
  }

  // ─── Mensagem de cliente: A0 → A1 → A3 → sugere ───
  // SANDBOX de teste: no grupo de teste, a msg da equipe É tratada como pedido (pra testar o fluxo).
  const sandbox = ehSandbox(msg.groupJid);
  if (!sandbox && (isLoneTeam(msg.authorJid, equipeJids) || ehNomeEquipeLone(msg.authorName))) {
    // O time postou algo no grupo do cliente. Se for IMAGEM, PODE ser a arte sendo enviada. Antes de
    // avançar o card, DESCREVE a imagem (visão) — só avança se for conteúdo real (não meme/print/
    // comprovante) e houver UM card entregue RECENTEMENTE (guarda contra avanço cego — VIS-3).
    if (msg.isImage && isOpenAIConfigured()) {
      void (async () => {
        const media = await csFetchMediaBase64(payload.data ?? {});
        if (!media.base64 || media.base64.length > 8_000_000) return;
        const v = await describeImage(media.base64, media.mimetype);
        if (v.descricao) await autoAvancarPorArteNoGrupo(msg.groupJid, msg.authorName);
      })();
    }
    // O TIME RESPONDEU: fecha a pendência aberta daquele cliente. "Bom dia" não conta — quem
    // responde uma pergunta diz alguma coisa. Sem isto o alerta cobraria resposta já dada.
    if (msg.text?.trim()) {
      void (async () => {
        try {
          // Todos os clientes do grupo (B11, 01/12/2026): num grupo de dois cadastros o limit(1) pegava
          // qualquer um, e a pendência aberta no outro seguia cobrando resposta já dada no mesmo grupo.
          const { data: cls } = await supabaseAdmin.from("clients")
            .select("id").eq("whatsapp_group_jid", msg.groupJid).limit(10);
          if (!cls?.length) return;
          const { fecharPorResposta } = await import("@/lib/cs/requests");
          let n = 0;
          for (const cl of cls) {
            n += await fecharPorResposta({
              clientId: cl.id as string, texto: msg.text,
              messageId: msg.messageId, autor: msg.authorName ?? undefined,
            });
          }
          if (n) console.log(`[CS/requests] time respondeu — ${n} pendência(s) fechada(s)`);
        } catch (err) { console.error("[CS/requests] fechar falhou:", String(err)); }
      })();
    }
    return NextResponse.json({ ok: true, skip: "autor = equipe Lone" });
  }
  // O grupo INTERNO é coordenação da equipe — nada aqui é demanda de cliente (já passou pelos
  // handlers internos: decisão/roteiro/comando/onboarding/interpretação). Evita "alucinada".
  // Exceção: grupo sandbox classifica mesmo sendo o interno (é o modo de teste do fluxo completo).
  if (isNaoClassifica(msg.groupJid) && !sandbox) return NextResponse.json({ ok: true, skip: "grupo interno/equipe — não classifica demanda" });

  // ─── Imagem: DESCREVE (visão gpt-4o-mini, detail low) e enriquece o texto → segue pro A1 como
  // qualquer demanda. Chega aqui foto de cliente (ou de qualquer um, no grupo sandbox), então a
  // visão só roda no que vai mesmo ser classificado. Foto irrelevante (meme/pessoal) sem legenda →
  // descrição null → cai no isTrivial abaixo e é descartada. ───
  if (msg.isImage && isOpenAIConfigured()) {
    const media = await csFetchMediaBase64(payload.data ?? {});
    if (media.base64 && media.base64.length <= 8_000_000) {
      const v = await describeImage(media.base64, media.mimetype);
      if (v.descricao) {
        msg.text = msg.text
          ? `${msg.text}\n[Imagem que o cliente enviou: ${v.descricao}]`
          : `[Imagem que o cliente enviou: ${v.descricao}]`;
        console.log(`[CS/inbound] 🖼️ imagem descrita (${autorParaLog(msg.authorName, null)}): (${textoParaLog(v.descricao)})`);
      } else if (!msg.text) {
        // Visão não leu a foto. Se o cliente JÁ tem demanda pendente recente (rajada de fotos), não
        // deixa cair: entra como mais um item do card. Fora de rajada, segue trivial (é descartada).
        const desdeRaj = new Date(Date.now() - COALESCE_WINDOW_S * 1000).toISOString();
        const { data: pRaj } = await supabaseAdmin.from("cs_demandas").select("id")
          .eq("group_jid", msg.groupJid).eq("author", msg.authorName || msg.authorJid).eq("status", "pendente")
          .gte("created_at", desdeRaj).limit(1);
        if (pRaj && pRaj.length > 0) {
          msg.text = "[Imagem que o cliente enviou: mais um produto — conferir os detalhes na própria foto]";
          console.log(`[CS/inbound] 🖼️ imagem sem leitura, mas em rajada → anexa ao card do ${msg.authorName || "?"}`);
        }
      }
    } else if (media.base64) {
      console.warn("[CS/inbound] imagem muito grande — skip visão");
    }
    // O que a visão leu na foto do cliente também alimenta o aprendizado (antes só sobrevivia se
    // virasse demanda; foto sem legenda não deixava rastro nenhum).
    gravarNoCorpus(msg.text);
  }

  if (isTrivial(msg.text)) return NextResponse.json({ ok: true, skip: "trivial" });

  // Dedup: a Evolution reenvia `messages.upsert`. Se este message_id já gerou demanda, ignora.
  if (msg.messageId) {
    const { data: jaProcessada } = await supabaseAdmin
      .from("cs_demandas").select("id").eq("message_id", msg.messageId).limit(1).maybeSingle();
    if (jaProcessada) return NextResponse.json({ ok: true, skip: "message_id já processado (dedup)" });
  }

  // Ordem fixa: num grupo de mais de um cliente, `clients[0]` deixa de ser sorteio do banco (B11).
  let { data: clients } = await supabaseAdmin.from("clients").select(CLIENT_COLS).eq("whatsapp_group_jid", msg.groupJid)
    .order("created_at", { ascending: true });
  const isTestGroup = (!clients || clients.length === 0) && allow.includes(msg.groupJid);
  if (isTestGroup && process.env.CS_TEST_CLIENT_ID) {
    // Grupo de teste: usa o cliente de teste (com briefing/assigned cadastrados) como stand-in.
    const { data: t } = await supabaseAdmin.from("clients").select(CLIENT_COLS).eq("id", process.env.CS_TEST_CLIENT_ID).maybeSingle();
    if (t) clients = [t];
  }
  if (!clients || clients.length === 0) {
    console.warn("[CS/inbound] grupo sem cliente mapeado:", jidParaLog(msg.groupJid));
    return NextResponse.json({ ok: true, skip: "grupo sem cliente" });
  }

  // TERMÔMETRO DE SATISFAÇÃO: em paralelo, sem travar o webhook. Só cliente real (não sandbox/teste)
  // e só texto de verdade (pula descrição de imagem). Se detectar insatisfação, avisa o time.
  if (!sandbox && !isTestGroup && msg.text && !msg.text.startsWith("[Imagem")) {
    // Grupo de mais de um cliente (B11, 01/12/2026): o termômetro só grava no cadastro (humor, nível de
    // atenção) do cliente que a mensagem nomeia; sem isso avisa a equipe com os nomes do grupo e não
    // grava em nenhum dos dois.
    type AlvoTermometro = { id: string; name?: string | null; nome_fantasia?: string | null; assigned_social?: string | null };
    if (clients.length > 1) {
      const nomeado = clientePeloNome(clients.map((k) => ({ id: k.id as string, nome: nomeOf(k) })), msg.text, msg.quotedText);
      const alvo = nomeado ? clients.find((k) => k.id === nomeado) : null;
      void checarSatisfacao((alvo ?? clients[0]) as AlvoTermometro, msg.text, alvo ? undefined : { nomeDoGrupo: juntarNomes(clients.map(nomeOf)) });
    } else {
      void checarSatisfacao(clients[0] as AlvoTermometro, msg.text);
    }
  }

  const multiCliente = clients.length > 1;
  const c = clients[0];
  if (c.agente_ativo === false) return NextResponse.json({ ok: true, skip: "agente pausado p/ este cliente" }); // S8
  // Carimba a última atividade do CLIENTE no grupo → detector de "cliente esfriando" (churn precoce).
  // Best-effort, não bloqueia (só falha se a migration 063 não estiver aplicada).
  // (Na releitura isto já aconteceu na primeira passada — e "agora" não é quando o cliente falou.)
  // Grupo de mais de um cliente (B11): o grupo falou → nenhum dos cadastros está "esfriando".
  const idsDoGrupo = clients.map((k) => k.id as string).filter(Boolean);
  if (idsDoGrupo.length && !sandbox && !releitura) void supabaseAdmin.from("clients").update({ last_client_msg_at: new Date().toISOString() }).in("id", idsDoGrupo).then(() => {});
  // CHECK-IN: se há uma pergunta de check-in aguardando pra este cliente, a 1ª resposta dele é
  // capturada e registrada na ficha (Jornada CS). Silencioso — não bloqueia a classificação de demanda.
  if (c.id && !sandbox && !releitura && msg.text && !msg.text.startsWith("[Imagem")) {
    if (!multiCliente) void capturarResposta(c.id as string, "cliente", msg.text);
    else {
      // Grupo de mais de um cliente (B11): a resposta vai para o cliente que a mensagem nomeia, ou
      // para o único do grupo com check-in esperando. Dois esperando e sem nome → não grava.
      void (async () => {
        const esperando: string[] = [];
        for (const id of idsDoGrupo) if (await temCheckinAguardando(id, "cliente").catch(() => false)) esperando.push(id);
        const nomeado = clientePeloNome(clients.map((k) => ({ id: k.id as string, nome: nomeOf(k) })), msg.text, msg.quotedText);
        const alvo = nomeado ? (esperando.includes(nomeado) ? nomeado : null) : (esperando.length === 1 ? esperando[0] : null);
        if (alvo) await capturarResposta(alvo, "cliente", msg.text);
      })().catch(() => {});
    }
  }
  const clienteNome = nomeOf(c);
  // Texto livre OU o briefing estruturado (client_briefings) — o texto livre está vazio na base real.
  // O PLANEJAMENTO DO MÊS (22/12/2026) vai junto do briefing: o foco do mês e o que vem nos próximos
  // dias. "Faz o post do Dia do Pedreiro" passa a ter contexto. No fim do mês lê também o mês seguinte.
  // Falha de leitura = sem plano, como antes (lib/conteudo/plano-do-mes-server.ts nunca lança).
  const planoDoMesTxt = await (async () => {
    const { lerPlanoDoMes } = await import("@/lib/conteudo/plano-do-mes-server");
    const { hojeEmBrasilia, somarMes, planoParaLoninho } = await import("@/lib/conteudo/plano-do-mes");
    const hoje = hojeEmBrasilia();
    const mes = hoje.slice(0, 7);
    const [atual, proximo] = await Promise.all([
      lerPlanoDoMes(c.id as string, mes),
      Number(hoje.slice(8, 10)) >= 22 ? lerPlanoDoMes(c.id as string, somarMes(mes, 1)) : Promise.resolve(null),
    ]);
    return [planoParaLoninho(atual, hoje), planoParaLoninho(proximo, hoje)].filter(Boolean).join("\n\n") || null;
  })().catch(() => null);
  const briefingBase = await loadBriefingCombinado(c.id as string, briefingCompleto(c));
  const clienteBriefing = [briefingBase, planoDoMesTxt].filter(Boolean).join("\n\n") || undefined;
  // Do's & don'ts estruturados do cliente → injetados no A3 (independem do texto livre).
  // Preferência de ROTEIRO fica de fora (é do Criativo; como "regra firme" distorcia briefing de arte).
  const csRules = await fetchClientCsRules(c.id as string);
  const regrasFmt = csRules.filter((r) => r.escopo !== "roteiro").map((r) => `${r.texto} (${r.escopo})`);

  // ─── S3: o cliente APROVOU uma arte entregue? Marca o card e avisa o time (não publica sozinho).
  // NÃO retorna cedo: "Aprovadíssimo! Ah, e faz um story pro sábado" SEGUE pro A1 — o story vira
  // demanda em vez de morrer engolido pela aprovação. Cool-down de 15 min: rajada de aprovação
  // genérica ("ficou top" + "pode postar") não pode marcar o PRÓXIMO card que o cliente nem viu.
  // Update atômico (.is null): retry/corrida não re-aprova nem re-avisa. ───
  let aprovacaoDetectada: string | null = null;

  // ── GRUPO DE MAIS DE UM CLIENTE (auditoria 01/12/2026, B11) ──────────────────
  //
  // `c` é clients[0] — num grupo de dois cadastros, qualquer um dos dois. O "aprovado" do cliente B
  // marcava o card do cliente A. Agora, num grupo assim, a aprovação só vale para o cliente (e o card)
  // que a MENSAGEM aponta: resposta citando a arte, id do card ou o nome de um dos clientes
  // (lib/cs/aprovacao-grupo-compartilhado). Sem isso não marca nada e avisa a equipe.
  let cAprov: typeof c | null = multiCliente ? null : c;
  let cardApontado: string | null = null;
  if (multiCliente) {
    const qual = await clienteDaAprovacaoNoGrupo({
      groupJid: msg.groupJid, clientes: clients, nomeDe: nomeOf,
      texto: msg.text, quotedMsgId: msg.quotedMsgId, quotedText: msg.quotedText,
    });
    cAprov = qual.cliente;
    cardApontado = qual.cardId;
    if (cAprov) console.log(`[CS/inbound] grupo de ${clients.length} clientes — mensagem de ${nomeOf(cAprov)} (${qual.por})`);
    else if (isOpenAIConfigured()) aprovacaoDetectada = await aprovacaoEmGrupoCompartilhado(msg.text, clients);
  }
  if (isOpenAIConfigured() && cAprov) {
    const cA = cAprov;
    const nomeA = nomeOf(cA);
    const desde15 = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const { data: aprovouRecem } = await supabaseAdmin
      .from("content_cards").select("id")
      .eq("client_id", cA.id as string).gte("client_approved_at", desde15).limit(1);
    if (!aprovouRecem || aprovouRecem.length === 0) {
      // ── QUAL ARTE O CLIENTE APROVOU (21/10/2026, auditoria 2.4) ──────────
      //
      // Antes: o card ENTREGUE mais recente do cliente, em qualquer etapa — até em "Revisão interna"
      // (o cliente nunca viu) ou arquivado — virava "Cliente aprovou" e ia para Agendado. A escolha
      // agora mora em lib/cs/aprovacao-cliente: só a arte que está "Com o cliente"; com mais de uma,
      // pergunta ao time em vez de chutar.
      //
      // ── A CONFIRMAÇÃO DO CLIENTE TAMBÉM CONFIRMA A ENTREGA ──────────────
      //
      // Roberto (02/09): "ela entende que mandou e foi feito. Querendo ou não ela já pode
      // confirmar a entrega da arte também — até no sistema, pra não ficar com não feito ou
      // parado." Quando o designer manda a arte direto no grupo e não marca no sistema — que é como
      // 206 dos 208 cards de agosto ficaram presos — o cliente aprova e nada fecha. Se não há nada
      // "Com o cliente" e existe UM único card recente com o designer, a aprovação vale como prova de
      // entrega. Com dois, não mexe (a regra da casa: pergunta > roteamento errado).
      let qCand = supabaseAdmin
        .from("content_cards")
        .select("id, title, status, designer_delivered_at, client_approved_at, archived_at, created_at, column_entered_at")
        .eq("client_id", cA.id as string)
        .is("client_approved_at", null)
        .is("archived_at", null)
        .in("status", statusDasEtapas("com_designer", "revisao", "com_cliente"));
      // Grupo de mais de um cliente e a mensagem citou a arte (ou o id do card): só esse card conta.
      if (cardApontado) qCand = qCand.eq("id", cardApontado);
      const { data: candAprov, error: eCand } = await qCand
        .order("created_at", { ascending: false })
        .limit(200);
      // Não li ≠ não há arte com o cliente: o "aprovado" sumiria sem ninguém saber.
      if (eCand) {
        console.error(`[CS/inbound] cards para a aprovação de ${nomeA}: ${eCand.message}`);
        const ap = await detectarAprovacao(msg.text, nomeA);
        const jid = internalGroupJid();
        if (jid && ap.ok && ap.data?.aprovou) await csSendGroupText(jid, `⚠️ O cliente *${nomeA}* aprovou no grupo, mas não consegui ler os cards — não marquei nenhum. Abra o card e marque à mão.`);
      }
      const escolha = escolherCardAprovado((candAprov ?? []).map((k) => ({
        id: k.id as string, title: (k.title as string) || "", status: k.status as string,
        designerDeliveredAt: (k.designer_delivered_at as string) ?? null,
        clientApprovedAt: (k.client_approved_at as string) ?? null,
        archivedAt: (k.archived_at as string) ?? null, createdAt: (k.created_at as string) ?? null,
        voltouDoCliente: voltouDoCliente(k.status as string, k.column_entered_at as Record<string, string> | null, new Date()),
      })), new Date());

      if (escolha.tipo === "marcar") {
        const card = escolha.card;
        const ap = await detectarAprovacao(msg.text, card.title || nomeA);
        if (ap.ok && ap.data?.aprovou) {
          // Aprovou → marca client_approved_at E AVANÇA pra Agendado (pedido do Roberto). Atômico:
          // ainda sem aprovação, não arquivado e na MESMA etapa em que foi escolhido (corrida/retry).
          const designer = (cA.assigned_designer as string) || null;
          const marcado = await marcarAprovacaoDoCliente(card, { inferirEntrega: escolha.inferirEntrega, designer });
          if (!marcado.ok) {
            console.error(`[CS/inbound] aprovação do card ${card.id} não gravou: ${marcado.erro}`);
            const jid = internalGroupJid();
            if (jid) await csSendGroupText(jid, `⚠️ O cliente *${nomeA}* aprovou no grupo, mas não marquei *${card.title}*: ${marcado.erro}`);
          }
          if (marcado.ok) {
            aprovacaoDetectada = card.id;
            // O comentário deixa a INFERÊNCIA explícita. Um registro que parece medido mas foi
            // deduzido precisa dizer isso, senão vira dado falso com cara de dado bom. Voltar o status
            // desfaz a aprovação (lib/conteudo/producao → trocaDesfazAprovacao).
            await supabaseAdmin.from("card_comments").insert({
              card_id: card.id, author: "🤖 CS", role: "system",
              text: escolha.inferirEntrega
                ? `🎉 Cliente aprovou no grupo. A entrega não estava marcada no sistema — como ele só aprova o que viu, registrei a entrega${designer ? ` (${designer})` : ""} e movi pra *${infoEtapa("agendado").rotulo}*. Se não era essa arte, é só voltar o status (a aprovação sai junto).`
                : `🎉 Cliente aprovou no grupo → movi pra *${infoEtapa("agendado").rotulo}*. Pode publicar! (Se não era essa arte, é só voltar o status — a aprovação sai junto.)`,
            }).then(() => {}, () => {});
            const jid = internalGroupJid();
            if (jid) await csSendGroupText(jid, escolha.inferirEntrega
              ? `🎉 O cliente *${nomeA}* aprovou a arte *${card.title}*! A entrega não estava marcada — registrei e movi pra *${infoEtapa("agendado").rotulo}*. 🚀`
              : `🎉 O cliente *${nomeA}* aprovou a arte *${card.title}*! Já movi pra *${infoEtapa("agendado").rotulo}* — é só publicar. 🚀`);
            console.log(`[CS/inbound] cliente aprovou card ${card.id} → ${infoEtapa("agendado").rotulo}${escolha.inferirEntrega ? " (entrega inferida)" : ""}`);
          }
        }
      } else if (escolha.tipo === "perguntar") {
        // Mais de uma arte com o cliente: aprovar a errada é pior que perguntar.
        const ap = await detectarAprovacao(msg.text,
          `uma das artes da ${nomeA} (${escolha.cards.slice(0, 3).map((k) => k.title).join("; ")})`);
        if (ap.ok && ap.data?.aprovou) {
          aprovacaoDetectada = "ambigua";
          // Uma pergunta por rajada: "aprovado" + "pode postar" não viram duas mensagens no grupo.
          const desde30 = new Date(Date.now() - 30 * 60 * 1000).toISOString();
          const { data: jaPerguntou } = await supabaseAdmin.from("cs_outbound").select("id")
            .eq("client_id", cA.id as string).eq("origem", "cs-aprovacao-ambigua").eq("enviado", true)
            .gte("created_at", desde30).limit(1);
          const jid = internalGroupJid();
          if (jid && !jaPerguntou?.length) {
            const { mencionar } = await import("@/lib/cs/mencao");
            const m = await mencionar((cA.assigned_social as string) || null).catch(() => ({ trecho: "", jids: [] as string[] }));
            await csSendGroupText(jid, `${m.trecho ? `${m.trecho} ` : ""}${textoAprovacaoAmbigua(nomeA, escolha.cards)}`,
              undefined, { origem: "cs-aprovacao-ambigua", destino: "interno", clientId: cA.id as string }, m.jids);
          }
          console.log(`[CS/inbound] ${nomeA} aprovou, mas ${escolha.cards.length} artes com o cliente — perguntei ao time`);
        }
      }
    }
  }

  // ─── Coalescência INTELIGENTE: complemento do mesmo autor+grupo em ≤30 min enriquece a demanda
  // pendente — e não é só append: re-roda o A1 no bloco combinado (urgência/tipo/assunto podem
  // mudar: "pra amanhã!!", "na verdade é Y"), re-redige o briefing (A3) e posta a atualização como
  // REPLY da sugestão original, pra equipe decidir em cima de informação ATUAL. Se o A1 enxergar
  // DUAS demandas distintas no combinado, NÃO coalesce — a msg nova segue o fluxo e vira demanda
  // própria. Mensagem consumida como aprovação (S3) não coalesce. ───
  const autor = msg.authorName || msg.authorJid;
  let pendente: Record<string, unknown> | null = null;
  if (!aprovacaoDetectada) {
    const desde = new Date(Date.now() - COALESCE_WINDOW_S * 1000).toISOString();
    const { data } = await supabaseAdmin
      .from("cs_demandas").select("id, codigo, message_text, briefing, tipo, urgencia, resumo, confianca, msg_id_sugestao")
      .eq("group_jid", msg.groupJid).eq("author", autor).eq("status", "pendente")
      .gte("created_at", desde)
      .order("created_at", { ascending: false }).limit(2);
    // Só coalesce quando há EXATAMENTE 1 pendente do autor (alvo inequívoco). Com 2+, não dá pra
    // saber a qual o complemento pertence — mesclar no mais recente colava no card ERRADO. Deixa
    // virar demanda própria (a equipe decide) em vez de contaminar outro pedido.
    // EXCEÇÃO — rajada de IMAGENS: cliente mandando foto atrás de foto (vários produtos p/ arte) é
    // UM card só; mesmo com 2+ pendentes, anexa à mais recente (não deixa cair nem cria card novo).
    pendente = data && data.length === 1 ? data[0] : (msg.isImage && data && data.length >= 1 ? data[0] : null);
  }
  if (pendente) {
    const textoAntigo = (pendente.message_text as string) || "";
    const combinado = `${textoAntigo}\n${msg.text}`.trim();
    let ehDemandaSeparada = false;
    let reclassificou = false;
    let updates: Record<string, unknown> = {
      message_text: combinado,
      briefing: `${(pendente.briefing as string) || ""}\n\n+ (cliente complementou): ${msg.text}`.trim(),
    };
    // RAJADA DE IMAGENS: 2+ fotos de produto em sequência do mesmo cliente = UM card só, listando
    // cada produto no briefing (o designer faz o conjunto). NÃO fragmenta em vários cards nem deixa
    // cair nenhuma — mesmo que o A1 veja "produtos distintos". (Regra do Roberto — Império dos Pisos.)
    const nImagens = (combinado.match(/\[Imagem que o cliente enviou:/g) || []).length;
    const rajadaImagem = msg.isImage && nImagens >= 2;
    if (isOpenAIConfigured()) {
      const re = await classifyBlock(
        [{ author: autor, text: textoAntigo }, { author: autor, text: msg.text }],
        {
          clienteNome, clienteNicho: (c.nicho as string) || undefined, briefing: clienteBriefing,
          nomesEquipeLone: await nomesEquipeLone(), clientesDoGrupo: clients.map(nomeOf),
        },
      );
      const itens = re.ok && re.data ? re.data.itens.filter((i) => i.is_demanda && i.confianca >= 0.6) : [];
      if (itens.length >= 2 && !rajadaImagem) {
        ehDemandaSeparada = true; // assunto novo (texto) no meio da rajada → não mistura no mesmo card
      } else if (itens.length >= 1 || rajadaImagem) {
        const it = itens[0] ?? {
          tipo: pendente.tipo as string, urgencia: pendente.urgencia as string,
          resumo: (pendente.resumo as string) || "", confianca: (pendente.confianca as number) ?? 0.7,
        };
        const urgOrd: Record<string, number> = { baixa: 0, media: 1, alta: 2 };
        const urg = (urgOrd[it.urgencia] ?? 0) >= (urgOrd[pendente.urgencia as string] ?? 0)
          ? it.urgencia : (pendente.urgencia as string);
        const a3 = await gerarBriefing({
          clienteNome, clienteNicho: c.nicho as string, clienteBriefing, regras: regrasFmt,
          tipo: it.tipo, urgencia: urg, resumo: it.resumo,
          mensagemOriginal: rajadaImagem
            ? `${combinado}\n\n(OBS: o cliente enviou ${nImagens} imagens de produtos em sequência — é UM card só; contemple e LISTE todos os produtos no briefing.)`
            : combinado,
        });
        const baseTitulo = a3.ok && a3.data ? a3.data.titulo : (it.resumo || (pendente.resumo as string) || "Artes promocionais");
        const resumoFinal = rajadaImagem
          ? `${baseTitulo.replace(/\s*\(\d+ itens\)\s*$/, "")} (${nImagens} itens)`
          : baseTitulo;
        updates = {
          message_text: combinado, tipo: it.tipo, urgencia: urg, confianca: it.confianca,
          resumo: resumoFinal,
          briefing: a3.ok && a3.data ? formatBriefing(a3.data) : (updates.briefing as string),
        };
        reclassificou = true;
      }
      // 0 itens (ex.: complemento retratou tudo) → mantém o append simples; humano decide.
    }
    if (!ehDemandaSeparada) {
      await supabaseAdmin.from("cs_demandas").update(updates).eq("id", pendente.id);
      const jidInt = internalGroupJid();
      // Só reposta o COMPLEMENTO se o pedido MUDOU de verdade (resumo diferente ou urgência subiu) —
      // reescrita cosmética do A3 vira update SILENCIOSO, sem empilhar vários COMPLEMENTOs no grupo.
      const resumoAntigo = ((pendente.resumo as string) || "").trim().toLowerCase();
      const resumoNovo = ((updates.resumo as string) || "").trim().toLowerCase();
      const urgenciaSubiu = updates.urgencia === "alta" && pendente.urgencia !== "alta";
      const mudouMaterial = (!!resumoNovo && resumoNovo !== resumoAntigo) || urgenciaSubiu;
      if (reclassificou && jidInt && mudouMaterial) {
        const r = await csSendGroupText(jidInt,
          `🔁 *COMPLEMENTO — ${clienteNome}*\n\n📩 O cliente completou o pedido — agora é:\n*${updates.resumo as string}*${updates.urgencia === "alta" ? " · ⚡ urgência alta" : ""}\n\n👉 Vale o mesmo: *ok* · *não* · *ajustar*`,
          (pendente.msg_id_sugestao as string) || undefined,
          // Pedido que foi para o boletim (sem mensagem para citar): o complemento entra junto dele no PDF.
          { origem: "cs-pedido-complemento", destino: "interno", prioridade: "decisao", codigo: pendente.codigo as string });
        if (r.ok && r.id) await supabaseAdmin.from("cs_demandas").update({ msg_id_sugestao: r.id }).eq("id", pendente.id);
      }
      console.log(`[CS/inbound] coalesce${reclassificou ? "+reclass" : ""} → demanda ${pendente.codigo} (+${textoParaLog(msg.text)})`);
      return NextResponse.json({ ok: true, coalesced: pendente.codigo as string, reclassificada: reclassificou });
    }
    console.log(`[CS/inbound] rajada com assunto novo → não coalesce, segue como demanda própria`);
  }

  // ─── NÃO LEU, NÃO SOME (21/10/2026, auditoria 5.10). A mensagem já foi reclamada (claim): sem
  // guardar aqui, a falha da IA virava "ok, classified:false" e o pedido do cliente se perdia. Ela
  // vai pra fila cs_mensagens_nao_lidas, que a rotina cs-nao-lidas relê a cada 15 min (e avisa o
  // time se o grupo ficar sem leitura). Se nem guardar der, solta o claim e responde 500: o reenvio
  // da Evolution ainda tem chance, e a falha aparece como falha. ───
  const naoLeu = async (motivo: string) => {
    console.error(`[CS/inbound] não consegui ler a mensagem de ${clienteNome}: ${motivo}`);
    if (releitura) return NextResponse.json({ ok: true, classified: false, reason: motivo, cliente: clienteNome });
    const { guardarNaoLida } = await import("@/lib/cs/nao-lidas-server");
    const guardou = msg.messageId ? await guardarNaoLida({
      messageId: msg.messageId, groupJid: msg.groupJid, clientId: (c.id as string) ?? null, clienteNome,
      authorJid: msg.authorJid, authorName: msg.authorName, texto: msg.text, recebidaEmSeg: msg.timestamp, erro: motivo,
    }) : false;
    if (guardou) return NextResponse.json({ ok: true, classified: false, reason: motivo, guardada: true, cliente: clienteNome });
    if (msg.messageId) {
      try { await supabaseAdmin.from("cs_processed_messages").delete().eq("message_id", msg.messageId); } catch { /* ignore */ }
    }
    return NextResponse.json({ ok: false, classified: false, error: `não li a mensagem e não consegui guardar: ${motivo}` }, { status: 500 });
  };

  if (!isOpenAIConfigured()) return naoLeu("A1 desligado (sem OPENAI_API_KEY)");

  // Autoaprendizado (Nível 2): recusas (falso-positivos a evitar) E confirmadas (padrão do que É
  // demanda real DESTE cliente — pedido recorrente ganha confiança e poupa chamadas do A2 gpt-4o).
  const d30iso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const [{ data: recusadas }, { data: confirmadas }] = await Promise.all([
    // Só descartes "nao_e_demanda" ensinam o A1 — "não (você cuida)" descarta demanda REAL e
    // contaminava o aprendizado (o A1 aprendia a silenciar pedidos legítimos parecidos).
    supabaseAdmin.from("cs_demandas").select("message_text, resumo")
      .eq("client_id", c.id as string).eq("status", "descartada").eq("motivo_descarte", "nao_e_demanda")
      .gte("created_at", d30iso).order("created_at", { ascending: false }).limit(5),
    supabaseAdmin.from("cs_demandas").select("message_text, tipo")
      .eq("client_id", c.id as string).eq("status", "confirmada")
      .gte("created_at", d30iso).order("created_at", { ascending: false }).limit(5),
  ]);
  const recusasRecentes = (recusadas ?? [])
    .map((r) => ((r.message_text as string) || (r.resumo as string) || "").trim().slice(0, 120))
    .filter(Boolean);
  const confirmadasRecentes = (confirmadas ?? [])
    .map((r) => {
      const t = ((r.message_text as string) || "").trim().slice(0, 120);
      // #4: rótulo explícito de edição — reforça que, pra ESTE cliente, mensagens assim são
      // EDIÇÃO de uma arte que já existe (não pedido novo). O A1 calibra o edição-vs-novo por cliente.
      const rot = r.tipo === "ajuste_arte" ? "ajuste_arte (edição de uma arte já existente)" : (r.tipo as string);
      return t ? `"${t}" → ${rot}` : "";
    })
    .filter(Boolean);

  // Data/hora de SP no contexto: urgência e data comemorativa dependem de saber que dia é hoje.
  const spAgora = spNow();
  const DIAS_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
  const dataHoraAtual = `${DIAS_SEMANA[spAgora.getDay()]}, ${String(spAgora.getDate()).padStart(2, "0")}/${String(spAgora.getMonth() + 1).padStart(2, "0")}/${spAgora.getFullYear()} ${String(spAgora.getHours()).padStart(2, "0")}:${String(spAgora.getMinutes()).padStart(2, "0")} (horário de Brasília)`;

  // ─── REUNIÃO MENSAL: o cliente combinou horário no grupo? ────────────────
  //
  // Roberto (02/09): "a IA tem que ver se o cliente marcou a reunião ou não no grupo… e aí o
  // cliente marcando ela já coloca na agenda desse social media".
  //
  // Vem ANTES do handler de data/evento porque "reunião dia 18 às 14h" é as duas coisas: uma data
  // futura E um compromisso nosso. Sem esta ordem, viraria lembrete de evento do cliente e a
  // agenda do time continuaria vazia.
  // Na releitura (5.10) este bloco não roda: ele responde AO CLIENTE no grupo dele, e uma resposta
  // horas depois sobre o horário da reunião confunde mais do que ajuda. O pedido vira sugestão abaixo.
  if (c?.id && msg.text && !releitura) {
    const {
      textoPergunta, textoPropoeHorario, propostaValida, ehConfirmacaoCurta, textoPropostaExpirada,
      sugerirHorarios, lerMensagemDoCliente, decidirNaConversa,
      textoRemarcarCliente, textoRemarcarEquipe, textoReuniaoJaMarcada,
    } = await import("@/lib/cs/agendar-reuniao");
    const { janelaDoMes, ESPERA_CLIENTE_DIAS } = await import("@/lib/cs/reuniao-mensal");
    const { gravarProposta, reuniaoAtivaDoCliente, atualizarReuniao, SEM_LEMBRETES } = await import("@/lib/cs/reuniao-ciclo-server");

    // Proposta PENDENTE deste cliente, feita pelo agente. É o que permite entender um "isso,
    // pode confirmar" — resposta sem data, sem hora e sem a palavra "reunião", que antes caía no
    // vazio e deixava o cliente falando sozinho depois de já ter concordado (caso Contele, 04/09).
    const { data: pendente } = await supabaseAdmin
      .from("meetings")
      .select("*")
      .eq("client_id", c.id as string)
      // A contraproposta do social também espera o "pode" do cliente. Sem ela aqui, o cliente
      // aceitava, ninguém lia, e o social ficava sem resposta.
      .or("and(estado.eq.ofertada,proposto_lado.eq.agente),and(estado.eq.aguardando_social,proposto_lado.eq.social)")
      .not("horario_proposto", "is", null)
      .order("proposto_em", { ascending: false })
      .limit(1).maybeSingle();

    // O agente perguntou o horário a este cliente nas últimas 6 horas?
    //
    // Sem esta consulta ele pergunta e esquece: o cliente responde "Amanhã 9:30 esta ótimo!" e a
    // mensagem cai em `nenhuma`, porque não tem a palavra "reunião" nem verbo de marcar. Foi o que
    // aconteceu com o Império dos Pisos em 08/09.
    //
    // 6 horas porque é uma janela de expediente: quem responde no dia seguinte volta a falar do
    // assunto por completo, e aí o caminho normal dá conta.
    const { data: perguntou } = await supabaseAdmin
      .from("cs_outbound")
      .select("id")
      .eq("client_id", c.id as string)
      .eq("origem", "cs-reuniao-pergunta")
      .eq("enviado", true)
      .gte("created_at", new Date(Date.now() - 6 * 3600_000).toISOString())
      .limit(1)
      .maybeSingle();

    // ── A PROPOSTA TEM VALIDADE ─────────────────────────────────────────
    //
    // Um "pode" dois dias depois não confirma nada: naquele intervalo alguém pode ter ocupado o
    // horário. Passada a validade, o agente reconhece o aceite (o cliente concordou de boa-fé e
    // não pode levar silêncio) mas diz que vai reconfirmar em vez de fechar.
    const propValida = propostaValida((pendente?.proposto_em as string) || null);
    if (pendente?.horario_proposto && !propValida && ehConfirmacaoCurta(msg.text, new Date())) {
      const { porExtenso } = await import("@/lib/cs/parse-horario");
      await csSendGroupText(msg.groupJid, textoPropostaExpirada(porExtenso(pendente.horario_proposto as string)),
        msg.messageId, { origem: "cs-reuniao-proposta-expirada", clientId: c.id as string });
      // Volta ao social com o horário de novo: quem confere disponibilidade é gente, não o relógio.
      const jidEq = internalGroupJid();
      if (jidEq) {
        const { mencionar } = await import("@/lib/cs/mencao");
        const mm = await mencionar((c.assigned_social as string) || null).catch(() => ({ trecho: "", jids: [] as string[] }));
        const rReval = await csSendGroupText(jidEq,
          `⏳ ${mm.trecho} a *${clienteNome}* aceitou *${porExtenso(pendente.horario_proposto as string)}*, `
          + `mas essa proposta é de mais de um dia atrás. Esse horário ainda está de pé? Responde *nesta mensagem*: *ok* que eu fecho.`,
          undefined, { origem: "cs-reuniao-revalidar", destino: "interno" }, mm.jids);
        await supabaseAdmin.from("meetings")
          .update({ estado: "aguardando_social", perguntado_social_em: new Date().toISOString() })
          .eq("id", pendente.id as string);
        // Só a resposta que CITA esta pergunta confirma (auditoria 5.1).
        if (rReval.ok && rReval.id) await guardarIdPerguntaReuniao(pendente.id as string, rReval.id);
      }
      return NextResponse.json({ ok: true, reuniao_proposta_expirada: true, cliente: clienteNome });
    }

    // A oferta aberta: o agente ofereceu dois horários e está esperando a resposta. As opções não são
    // gravadas: são as que `sugerirHorarios` dá para o dia da oferta, como no cron.
    const { data: oferta } = await supabaseAdmin
      .from("meetings")
      .select("id, ofertado_em")
      .eq("client_id", c.id as string)
      .eq("estado", "ofertada")
      .is("horario_proposto", null)
      .gte("ofertado_em", new Date(Date.now() - (ESPERA_CLIENTE_DIAS + 1) * 86400_000).toISOString())
      .order("ofertado_em", { ascending: false })
      .limit(1).maybeSingle();
    const ofertadoEm = oferta?.ofertado_em ? new Date(oferta.ofertado_em as string) : null;

    const contexto: ContextoDaConversa = {
      pendente: pendente ? {
        id: pendente.id as string, horario_proposto: pendente.horario_proposto as string,
        proposto_lado: (pendente.proposto_lado as string) || null,
      } : null,
      propostaVale: propValida,
      perguntou: !!perguntou,
      oferta: oferta && ofertadoEm
        ? { id: oferta.id as string, opcoes: sugerirHorarios(ofertadoEm, 2, janelaDoMes(spNow(ofertadoEm)).fecha) }
        : null,
      citouReuniao: /reuni[ãa]o/i.test(msg.quotedText ?? ""),
    };
    const agoraReal = new Date();
    const intencao = lerMensagemDoCliente(msg.text, agoraReal, contexto);
    // A reunião que este cliente já tem com horário. É ela que uma proposta nova muda, em vez de
    // criar uma segunda reunião com a primeira ainda gerando lembrete.
    const ativa = intencao.tipo !== "nenhuma" ? await reuniaoAtivaDoCliente(c.id as string) : null;
    const decisaoBruta = decidirNaConversa(intencao, msg.text, agoraReal, contexto, ativa);
    // A PESSOA DO TIME JÁ ESTÁ CONDUZINDO (30/11/2026 — timeConduzindoAReuniao): sem pergunta, proposta
    // ou oferta aberta do agente, ele não puxa pergunta nem propõe horário por cima de quem já está
    // combinando com o cliente. A mensagem segue o fluxo normal.
    let decisao = decisaoBruta;
    if ((decisaoBruta.tipo === "perguntar" || decisaoBruta.tipo === "propor")
      && !contexto.perguntou && !contexto.pendente && !contexto.oferta) {
      const { timeConduzindoAReuniao, TIME_CONDUZINDO_H } = await import("@/lib/cs/agendar-reuniao");
      const { data: doTime } = await supabaseAdmin.from("cs_message_corpus").select("text, created_at")
        .eq("group_jid", msg.groupJid).eq("is_team", true)
        .gte("created_at", new Date(agoraReal.getTime() - TIME_CONDUZINDO_H * 3600_000).toISOString())
        .order("created_at", { ascending: false }).limit(20);
      if (timeConduzindoAReuniao((doTime ?? []).map((m) => ({ texto: m.text as string | null, em: m.created_at as string })), agoraReal)) {
        console.log(`[CS/inbound] reunião ${clienteNome}: o time já está conduzindo — não pergunto por cima`);
        decisao = { tipo: "seguir" };
      }
    }

    // Gravar falhou: o cliente falou com o agente e não pode ficar sem resposta só no log.
    const avisarFalhaAoGravar = async (iso: string, erro: string | null) => {
      console.error("[CS/inbound] gravar reunião:", erro);
      const jid = internalGroupJid();
      if (!jid) return;
      const { porExtenso } = await import("@/lib/cs/parse-horario");
      await csSendGroupText(jid,
        `⚠️ A *${clienteNome}* falou em reunião para *${porExtenso(iso)}* e não consegui gravar (${erro}). Responde lá no grupo e marca pela aba Reuniões?`,
        undefined, { origem: "cs-reuniao-falha", destino: "interno", clientId: c.id as string });
    };

    const jidEquipe = internalGroupJid();
    if (decisao.tipo === "fechar" && pendente && jidEquipe) {
      const f = await fecharReuniaoCombinada({
        reu: pendente, cliente: clienteNome, iso: decisao.iso,
        confirmadoPor: msg.authorName || "cliente", grupoEquipe: jidEquipe,
      });
      return NextResponse.json({ ok: true, reuniao_confirmada: f.fechou ? decisao.iso : null, reuniao_conflito: f.conflito, cliente: clienteNome });
    }

    if (decisao.tipo === "ja_marcada") {
      const { porExtenso } = await import("@/lib/cs/parse-horario");
      await csSendGroupText(msg.groupJid, textoReuniaoJaMarcada(porExtenso(decisao.iso)), msg.messageId,
        { origem: "cs-reuniao-ja-marcada", clientId: c.id as string });
      return NextResponse.json({ ok: true, reuniao_ja_marcada: decisao.iso, cliente: clienteNome });
    }

    if (decisao.tipo === "ja_proposta") {
      return NextResponse.json({ ok: true, reuniao_ja_proposta: decisao.iso, cliente: clienteNome });
    }

    // ── O CLIENTE PEDIU PARA MUDAR ───────────────────────────────────────
    //
    // O lembrete promete "se precisar remarcar, é só falar aqui que eu ajusto", e este pedido não
    // tinha caminho: caía na classificação geral e, na hora, saía "Te espero!" para quem já tinha
    // dito que não ia.
    if (decisao.tipo === "pedir_outro_horario") {
      const gravou = await atualizarReuniao(decisao.reuniaoId, { estado: "pendente", horario_proposto: null, proposto_lado: null, ...SEM_LEMBRETES });
      if (!gravou.id) {
        await avisarFalhaAoGravar(decisao.iso, gravou.erro);
        return NextResponse.json({ ok: true, reuniao_falha: gravou.erro, cliente: clienteNome });
      }
      const { porExtenso } = await import("@/lib/cs/parse-horario");
      const { mencionar } = await import("@/lib/cs/mencao");
      // Vai na origem `cs-reuniao-pergunta`: é ela que faz a próxima resposta ser lida.
      await csSendGroupText(msg.groupJid, textoRemarcarCliente(), msg.messageId,
        { origem: "cs-reuniao-pergunta", clientId: c.id as string });
      if (jidEquipe) {
        const dono = decisao.responsavel || (c.assigned_social as string) || null;
        const mm = await mencionar(dono).catch(() => ({ trecho: "", jids: [] as string[] }));
        await csSendGroupText(jidEquipe, textoRemarcarEquipe(clienteNome, porExtenso(decisao.iso), msg.text.slice(0, 200), mm.trecho),
          undefined, { origem: "cs-reuniao-remarcar", destino: "interno", clientId: c.id as string }, mm.jids);
      }
      console.log(`[CS/inbound] ${clienteNome} pediu para mudar a reunião de ${decisao.iso}`);
      return NextResponse.json({ ok: true, reuniao_remarcar: decisao.reuniaoId, cliente: clienteNome });
    }

    // ── O CLIENTE DEU O TURNO: o agente propõe a hora ────────────────────
    if (decisao.tipo === "propor") {
      // `ofertada` + `proposto_lado: agente` é o estado que faz a próxima resposta curta do
      // cliente ser lida como aceite desta proposta, e não como conversa solta.
      const gravou = await gravarProposta({
        clientId: c.id as string, cliente: clienteNome, iso: decisao.iso,
        responsavel: (c.assigned_social as string) || null, groupJid: msg.groupJid, trecho: msg.text,
        estado: "ofertada", lado: "agente", agendadaId: decisao.agendadaId, alvoId: decisao.alvoId,
      });

      if (gravou.id) {
        await csSendGroupText(msg.groupJid, textoPropoeHorario(decisao.iso), msg.messageId,
          { origem: "cs-reuniao-propoe", clientId: c.id as string });
        console.log(`[CS/inbound] propus ${decisao.iso} p/ ${clienteNome} (turno informado)`);
        return NextResponse.json({ ok: true, reuniao_proposta_agente: decisao.iso, cliente: clienteNome });
      }
      await avisarFalhaAoGravar(decisao.iso, gravou.erro);
      return NextResponse.json({ ok: true, reuniao_falha: gravou.erro, cliente: clienteNome });
    }

    if (decisao.tipo === "levar_ao_social") {
      // ── O CLIENTE PROPÔS. NÃO AGENDA AINDA. ─────────────────────────────
      //
      // Roberto (03/09): "assim que o cliente responder, ele vai entender a data e o horário que o
      // cliente quer, [e] perguntar ao social mídia que está responsável pela empresa se pode ser
      // ou se tem outro horário."
      //
      // A versão anterior gravava `agendada` na hora — colocava compromisso na agenda de alguém
      // sem essa pessoa saber. Agora o horário fica em `horario_proposto` e `start_at` só é
      // preenchido quando os dois concordam: uma reunião com `start_at` é uma reunião que vai
      // acontecer, e é isso que a agenda e os lembretes leem.
      const gravou = await gravarProposta({
        clientId: c.id as string, cliente: clienteNome, iso: decisao.iso,
        responsavel: (c.assigned_social as string) || null, groupJid: msg.groupJid, trecho: msg.text,
        estado: "aguardando_social", lado: "cliente", agendadaId: decisao.agendadaId, alvoId: decisao.alvoId,
      });

      if (gravou.id) {
        const { porExtenso } = await import("@/lib/cs/parse-horario");
        const { textoPerguntaAoSocial } = await import("@/lib/cs/agendar-reuniao");
        // Ao cliente: recebido, não confirmado. Prometer o que ainda depende de terceiro é o
        // caminho mais curto para desmarcar depois.
        await csSendGroupText(msg.groupJid,
          `📅 Anotei: *${porExtenso(decisao.iso)}*. Vou confirmar com o time e já te falo! 👍`,
          msg.messageId, { origem: "cs-reuniao-proposta", clientId: c.id as string });
        // Ao social: a pergunta, com o horário e as duas saídas possíveis.
        if (jidEquipe) {
          const { mencionar } = await import("@/lib/cs/mencao");
          const m = await mencionar((c.assigned_social as string) || null).catch(() => ({ trecho: "", jids: [] as string[] }));
          const rPerg = await csSendGroupText(jidEquipe, textoPerguntaAoSocial(clienteNome, porExtenso(decisao.iso), m.trecho),
            undefined, { origem: "cs-reuniao-pergunta-social", destino: "interno", clientId: c.id as string }, m.jids);
          // Só a resposta que CITA esta pergunta confirma (auditoria 5.1).
          if (rPerg.ok && rPerg.id) await guardarIdPerguntaReuniao(gravou.id, rPerg.id);
        }
        console.log(`[CS/inbound] ${clienteNome} propôs ${decisao.iso} → aguardando social`);
        return NextResponse.json({ ok: true, reuniao_proposta: decisao.iso, cliente: clienteNome });
      }
      await avisarFalhaAoGravar(decisao.iso, gravou.erro);
      return NextResponse.json({ ok: true, reuniao_falha: gravou.erro, cliente: clienteNome });
    }

    if (decisao.tipo === "perguntar") {
      // Pergunta em vez de chutar. Reunião marcada no horário errado deixa alguém sozinho na
      // chamada — perguntar custa uma mensagem, errar custa a confiança do cliente.
      await csSendGroupText(msg.groupJid, textoPergunta(decisao.motivo), msg.messageId,
        { origem: "cs-reuniao-pergunta", clientId: c.id as string });
      return NextResponse.json({ ok: true, reuniao_perguntou: decisao.motivo, cliente: clienteNome });
    }
  }

  // ─── DATA/EVENTO FUTURO: o cliente citou uma data (promoção dia 12, evento, lançamento) → agenda um
  // lembrete no calendário do social responsável. O cron cs-eventos avisa faltando 5 e 2 dias. Não
  // atrapalha a classificação de demanda (roda em paralelo, best-effort). Pré-filtro barato antes da IA.
  if (c.id && !sandbox && pareceTerData(msg.text) && isOpenAIConfigured()) {
    // O DIA SAI DO CÓDIGO (30/11/2026): a IA errava o calendário ("sexta" virava quarta, "Black
    // Friday" virava 25/11). Ela só aponta o trecho; `resolverDataDoEvento` faz a conta em SP.
    const agoraEv = new Date();
    const ev = await detectarEventoFuturo(msg.text, agoraEv);
    const dIa = ev.ok ? ev.data : null;
    const resolvida = dIa?.is_evento ? resolverDataDoEvento(dIa, agoraEv) : null;
    if (dIa?.is_evento && !resolvida) {
      console.log(`[CS/inbound] evento sem dia confiável (${clienteNome}): trecho "${dIa.trecho_data}", IA "${dIa.data}" — não anotei`);
    }
    const d = dIa && resolvida ? { ...dIa, data: resolvida.ymd } : null;
    if (d) {
      const tituloEv = d.titulo.slice(0, 80);
      // Dedup: mesma data + título parecido já anotado pro cliente → não duplica.
      const { data: jaEv } = await supabaseAdmin.from("cs_client_events")
        .select("id").eq("client_id", c.id as string).eq("event_date", d.data).eq("status", "ativo")
        .ilike("titulo", `${tituloEv.slice(0, 15)}%`).limit(1).maybeSingle();
      if (!jaEv) {
        const assignedSocial = (c.assigned_social as string) || null;
        await supabaseAdmin.from("cs_client_events").insert({
          client_id: c.id as string, group_jid: msg.groupJid, titulo: tituloEv,
          descricao: (d.descricao || "").slice(0, 300), event_date: d.data,
          assigned_social: assignedSocial, source_message: msg.text.slice(0, 500),
        });
        // Com o dia da semana: "sexta-feira, 20/11" deixa o erro visível para quem lê; "20/11" sozinho, não.
        const dataBR = new Date(`${d.data}T12:00:00-03:00`).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "2-digit" });
        // Notificação no sistema pro social responsável (por cliente).
        await supabaseAdmin.from("notifications").insert({
          type: "content", title: `📅 Data do ${clienteNome}: ${tituloEv}`,
          body: `${clienteNome} avisou: ${d.descricao} — ${dataBR}. Vale preparar conteúdo. Lembro faltando 5 e 2 dias.`,
          client_id: c.id as string,
        }).then(() => {}, () => {});
        // Confirma no grupo interno (tom do time; não fala com o cliente).
        const jidEv = internalGroupJid();
        if (jidEv) await csSendGroupText(jidEv, `📅 *Anotei uma data — ${clienteNome}*\n*${tituloEv}* em ${dataBR}${assignedSocial ? ` · ${assignedSocial}` : ""}\n_${d.descricao}_\n\nTá no calendário — lembro o time faltando 5 e 2 dias. 📌`,
          undefined, { origem: "cs-data-anotada", destino: "interno" });
        console.log(`[CS/inbound] 📅 evento futuro → ${clienteNome}: ${tituloEv} (${d.data})`);
      }
    }
  }

  // A CONVERSA DO GRUPO (P1 do estudo do Loninho, 22/12/2026): antes o A1, o A2 e o A3 liam uma
  // mensagem por vez — "faz igual o de ontem" ou "esse aqui" chegavam sem o print de 1 minuto antes.
  // Falha de leitura vira null e tudo segue como era (a mensagem sozinha).
  const { carregarHistoricoDoGrupo } = await import("@/lib/cs/historico-grupo");
  const historicoDoGrupo = await carregarHistoricoDoGrupo(msg.groupJid, {
    horas: 12, max: 15, atual: msg.text, autorAtual: msg.authorName ?? null,
  }).catch(() => null);

  const ctx: ClassifierContext = {
    clienteNome,
    clienteNicho: (c.nicho as string) || undefined,
    briefing: clienteBriefing,
    nomesEquipeLone: await nomesEquipeLone(),
    clientesDoGrupo: clients.map(nomeOf),
    recusasRecentes,
    confirmadasRecentes,
    dataHoraAtual,
    historico: historicoDoGrupo,
  };

  const res = await classifyBlock([{ author: msg.authorName || "Cliente", text: msg.text }], ctx);
  if (!res.ok || !res.data) return naoLeu(`A1 falhou: ${res.error ?? "sem resposta da IA"}`);

  const internalJid = internalGroupJid();
  const sugeridas: string[] = [];

  // Férias/ausência: quem está fora agora (pra avisar na sugestão se a demanda for roteada pra ele).
  const { data: foraData } = await supabaseAdmin
    .from("team_members").select("name")
    .not("unavailable_until", "is", null).gt("unavailable_until", new Date().toISOString());
  const ausentes = (foraData ?? []).map((m) => (m.name as string).toLowerCase());
  const estaAusente = (resp: string): boolean => {
    const f = resp.trim().toLowerCase().split(/\s+/)[0];
    return !!f && ausentes.some((a) => a.includes(f) || a.split(/\s+/)[0] === f);
  };

  // info_operacional (KB): o cliente INFORMOU um fato durável (horário, contato, quem aprova…) →
  // vira MEMÓRIA do cliente (cs_client_rules), NÃO card. Guard-rails anti-envenenamento: cap de
  // texto (200), cap de 5 regras aprendidas/cliente/dia, e TTL de 14 dias quando o fato é
  // claramente temporário ("semana que vem", "até dia 15") — senão viraria regra eterna.
  for (const it of res.data.itens.filter((i) => i.tipo === "info_operacional")) {
    const texto = it.resumo?.trim().slice(0, 200);
    if (!texto || !c.id) continue;
    const [{ data: jaTem }, { count: aprendidas24h }] = await Promise.all([
      supabaseAdmin.from("cs_client_rules")
        .select("id").eq("client_id", c.id as string).eq("texto", texto).eq("ativo", true).limit(1),
      supabaseAdmin.from("cs_client_rules").select("id", { count: "exact", head: true })
        .eq("client_id", c.id as string).eq("origem", "aprendido")
        .gte("created_at", new Date(Date.now() - 24 * 3600 * 1000).toISOString()),
    ]);
    if (jaTem && jaTem.length) continue;
    if ((aprendidas24h ?? 0) >= 5) {
      console.warn(`[CS/inbound] cap de aprendizado/dia atingido (${clienteNome}) — pulando: ${texto}`);
      continue;
    }
    // FASE 0A: fato temporário vira memória com prazo e avisa; fato permanente vira PROPOSTA e
    // pergunta. Antes tudo entrava ativo e o grupo recebia "🧠 Anotei… vou lembrar disso" como
    // fato consumado — 354 das 356 regras ativas nasceram assim.
    const r = await proporRegra({
      clientId: c.id as string, clienteNome, texto, escopo: "sempre",
      sourceMessage: msg.text, author: msg.authorName || msg.authorJid || null, groupJid: internalJid,
    });
    if (r.tipo === "temporaria_ativa" && internalJid) {
      await csSendGroupText(internalJid, `🧠 Anotei do *${clienteNome}*: _${texto}_ — vou lembrar disso por 2 semanas (parece coisa temporária).`,
        undefined, { origem: "cs-regra-anotada", destino: "interno" });
    }
    console.log(`[CS/inbound] info_operacional (${clienteNome}) → ${r.tipo}: ${texto}`);
  }

  // ─── A PERGUNTA DO CLIENTE VIRA PENDÊNCIA COM PRAZO ─────────────────────────
  // Uma mensagem é algo que aconteceu; uma pendência continua existindo até alguém resolver. Sem
  // esta linha, "está aberto há 37 minutos e ninguém assumiu" precisava ser reconstruído do
  // histórico toda vez. Roda em paralelo à classificação: não muda nada do que já acontece hoje,
  // só passa a registrar o estado. Só abre no expediente e uma por cliente por vez.
  // Não na releitura (5.10): a mensagem é de horas atrás e o time pode já ter respondido no grupo —
  // abrir agora geraria um "cliente sem resposta" falso.
  if (c.id && msg.text?.trim() && !releitura) {
    void (async () => {
      try {
        const { abrirRequest } = await import("@/lib/cs/requests");
        const id = await abrirRequest({
          clientId: c.id as string, groupJid: msg.groupJid, messageId: msg.messageId,
          texto: msg.text, autor: msg.authorName ?? undefined,
        });
        if (id) console.log(`[CS/requests] pendência aberta (${clienteNome}): ${textoParaLog(msg.text)}`);
      } catch (err) { console.error("[CS/requests] abrir falhou:", String(err)); }
    })();
  }

  // ─── CORREÇÃO DO CLIENTE VIRA REGRA ─────────────────────────────────────────
  // Pedido do Roberto (22/08): "se o cliente diz 'legenda errada o endereço não está certo' ele
  // deve notar e cobrar atenção nisso". Antes a correção virava card, o designer consertava, e a
  // lição morria — 29 correções em 60 dias tinham produzido 1 regra. Roda em PARALELO à criação do
  // card (não substitui): o conserto continua acontecendo, o aprendizado é o que estava faltando.
  const correcoes = res.data.itens.filter((i) => i.tipo === "ajuste_arte" || i.tipo === "reclamacao");
  if (correcoes.length && c.id && isOpenAIConfigured()) {
    try {
      const { aprenderDaCorrecao, pareceReincidencia } = await import("@/lib/cs/aprender-correcao");
      const { proporRegrasAprendidas, ROTULO_TIPO } = await import("@/lib/cs/regras");
      const { fetchClientCsRules } = await import("@/lib/supabase/queries");
      const regrasAtuais = (await fetchClientCsRules(c.id as string)).map((r) => r.texto);

      for (const it of correcoes.slice(0, 2)) {
        const achadas = await aprenderDaCorrecao({
          clienteNome, resumo: it.resumo, mensagem: msg.text,
          briefing: clienteBriefing, regrasAtuais,
        });
        if (!achadas.length) continue;

        // REGRA SÓ COM OK (26/10/2026): a lição vira PROPOSTA com código; vale depois do ok de um gestor.
        // A mensagem é a mesma que já saía (nenhuma a mais), agora com o código para decidir.
        const { propostas } = await proporRegrasAprendidas(c.id as string, achadas, {
          author: `correção do ${clienteNome}`, sourceMessage: msg.text,
        });
        if (!propostas.length) continue;

        // Reincidência ("de novo", "já falei") muda o tom do aviso: aí não é aprendizado novo, é
        // a casa repetindo um erro que o cliente já tinha apontado — e o time precisa sentir isso.
        const repetiu = pareceReincidencia(msg.text);
        if (internalJid) {
          const linhas = propostas.map((g) => `• _${g.texto}_  (${ROTULO_TIPO[g.tipo]}) — *${g.codigo}*`).join("\n");
          const pedido = propostas.length === 1
            ? `Salvar como regra fixa? *ok ${propostas[0].codigo}* ou *não ${propostas[0].codigo}* (só gestor salva).`
            : `Salvar como regras fixas? *ok ${propostas.map((g) => g.codigo).join(" ")}* ou *não* com os códigos (só gestor salva).`;
          const env = await csSendGroupText(internalJid,
            repetiu
              ? `⚠️ O *${clienteNome}* corrigiu isso *de novo*. Proponho virar regra fixa:\n${linhas}\n\n${pedido}`
              : `🧠 A correção do *${clienteNome}* parece uma regra fixa:\n${linhas}\n\n${pedido}`,
            undefined, { origem: "regra-de-correcao", destino: "interno" });
          // Ligar a mensagem às propostas faz "ok" respondendo a ela funcionar (uma) ou pedir "ok todas" (várias).
          if (env.id) await supabaseAdmin.from("cs_client_rules").update({ msg_id_proposta: env.id }).in("id", propostas.map((g) => g.id));
        }
        console.log(`[CS/inbound] correção → ${propostas.length} regra(s) proposta(s) (${clienteNome}): ${propostas.map((g) => g.texto).join(" | ")}`);
      }
    } catch (err) {
      // Aprender é bônus: se falhar, o card da correção segue normalmente.
      console.error("[CS/inbound] falhou ao aprender da correção:", String(err));
    }
  }

  for (const it of res.data.itens.filter((i) => i.is_demanda && i.confianca >= 0.6)) {
    // A2 — verificador cético só nos AMBÍGUOS (confiança < A2_TRUST_FROM). Refuta falso-positivo
    // antes de incomodar a equipe. Fail-open: erro de API no A2 não bloqueia o pipeline.
    if (it.confianca < A2_TRUST_FROM) {
      const a2 = await verificarDemanda({
        clienteNome, briefing: clienteBriefing, tipo: it.tipo as CsDemandType,
        resumo: it.resumo, trechoOrigem: it.trecho_origem, mensagemOriginal: msg.text,
        historico: historicoDoGrupo,
      });
      if (a2.ok && a2.data && !a2.data.is_demanda_real) {
        console.log(`[CS/inbound] A2 refutou "${it.resumo}" (A1=${it.confianca}): ${a2.data.motivo}`);
        continue;
      }
    }
    const ehReclamacao = it.tipo === "reclamacao";
    const area = tipoToArea(it.tipo as CsDemandType);
    // Roteamento por grupo: anúncio/estratégia (área tráfego) → grupo do Julio; resto → grupo de artes.
    const destJid = area === "trafego" ? trafficGroupJid() : internalGroupJid();

    // Grupo com JID compartilhado por 2+ clientes (ex.: Bazar Ribeiro Maricá vs Saquarema): atribui
    // ao cliente que o A1 identificou (it.cliente), não sempre a clients[0]. Sem isso a demanda de
    // uma filial virava card da outra. Se o A1 não distinguir, mantém clients[0].
    let cItem = c;
    let clienteIncerto = multiCliente;
    if (multiCliente && it.cliente) {
      const alvoN = normNome(it.cliente);
      const match = (clients ?? []).find((cl) => {
        const n = normNome(nomeOf(cl));
        return n === alvoN || (n.length >= 4 && alvoN.length >= 4 && (n.includes(alvoN) || alvoN.includes(n)));
      });
      if (match) { cItem = match; clienteIncerto = false; }
    }
    // Nem o A1 nem a aprovação acharam o cliente: vale o que a mensagem aponta (B11, 01/12/2026).
    if (clienteIncerto && cAprov) { cItem = cAprov; clienteIncerto = false; }
    const clienteNomeItem = nomeOf(cItem);

    // COBRANÇA/STATUS: o cliente pode estar perguntando por algo JÁ em andamento. Antes de cobrar,
    // checa os cards do cliente. Se achar o tema, REPORTA o status (entregue? com quem?) em vez de
    // cobrar do zero — e pula o A3 (economiza tokens).
    let statusBriefing: string | null = null, statusTitulo: string | null = null, statusResp: string | null = null;
    if (it.tipo === "cobranca_prazo") {
      const card = await acharCardRelacionado(cItem.id as string, `${it.resumo} ${it.trecho_origem}`);
      if (card) {
        const entregue = !!card.designer_delivered_at;
        statusResp = card.social_media;
        statusTitulo = `Status: ${card.title}`;
        const quando = card.designer_delivered_at ? ` (entregue ${new Date(card.designer_delivered_at).toLocaleDateString("pt-BR")})` : "";
        statusBriefing = entregue
          ? `O cliente perguntou pela arte *${card.title}* — ela JÁ está em *${card.status}*${quando}. Provavelmente perguntou antes de ver. Confirma com ele que já saiu! 👍`
          : `O cliente perguntou pela arte *${card.title}* — está em *${card.status}*${statusResp ? ` com ${statusResp}` : ""}. Dá um retorno pro cliente sobre o andamento.`;
      }
    }

    // KB: reclamação ESCALA pra gestão; status → o dono do card; senão a área da demanda.
    const responsavel = ehReclamacao
      ? (process.env.CS_ESCALATION_NAMES || "Julio e Roberto")
      : statusResp || resolveResponsavel(area, {
          assigned_social: cItem.assigned_social as string, assigned_designer: cItem.assigned_designer as string, assigned_traffic: cItem.assigned_traffic as string,
        });

    // A3 só quando NÃO é status conhecido (redige o briefing; não inventa, pede o que falta).
    const a3 = statusBriefing ? null : await gerarBriefing({
      clienteNome: clienteNomeItem, clienteNicho: cItem.nicho as string, clienteBriefing, regras: regrasFmt,
      tipo: it.tipo, urgencia: it.urgencia, resumo: it.resumo, mensagemOriginal: msg.text,
      historico: historicoDoGrupo,
    });
    const briefingTxt = statusBriefing ?? (a3?.ok && a3.data ? formatBriefing(a3.data) : `${it.resumo}\nMensagem: "${msg.text}"`);
    const titulo = statusTitulo ?? (a3?.ok && a3.data ? a3.data.titulo : it.resumo);
    const precisaConfirmar = !statusBriefing && !!(a3?.ok && a3.data?.observacao); // A3 achou o pedido vago

    // DEBOUNCE / coalescência da rajada: em vez de empilhar NOVO PEDIDO + vários COMPLEMENTOs numa
    // rajada de mensagens, funde tudo na MESMA demanda pendente e reposta o "🔁 juntei" no máximo
    // 1x/90s. Match: (1) MESMO resumo em 30 min (mesma peça) OU (2) RAJADA — mesmo cliente + tipo de
    // arte em 3 min (o resumo pode diferir a cada mensagem, mas é a mesma peça evoluindo, tipo Contele).
    if (cItem.id) {
      const COLS = "id, codigo, briefing, message_text, resumo, created_at, updated_at, msg_id_sugestao";
      const desdeExato = new Date(Date.now() - COALESCE_WINDOW_S * 1000).toISOString();
      const { data: exato } = await supabaseAdmin
        .from("cs_demandas").select(COLS)
        .eq("group_jid", msg.groupJid).eq("client_id", cItem.id as string).eq("status", "pendente")
        .eq("resumo", titulo).gte("created_at", desdeExato)
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      let jaPend = exato;
      if (!jaPend) {
        // Rajada: mesmo cliente + MESMO tipo em janela curta = mesma linha de pensamento continuando
        // (o cliente manda 2-3 mensagens sobre a MESMA coisa, resumo variando a cada uma). Vale pra
        // QUALQUER tipo — não só arte: "Feedback — X" + "Feedback — Y" a 6s viravam 2 cards. Arte usa
        // janela maior (o cliente manda foto atrás de foto ao longo de vários minutos — vistoria viu
        // pares a 226s/240s escapando dos 3 min); demais tipos, janela mais curta (menos risco de colar
        // dois assuntos distintos que só calharam do mesmo tipo).
        const ehArte = it.tipo === "arte_nova" || it.tipo === "ajuste_arte";
        const desdeRajada = new Date(Date.now() - (ehArte ? 360_000 : 150_000)).toISOString(); // arte 6min · resto 2,5min
        const { data: rajada } = await supabaseAdmin
          .from("cs_demandas").select(COLS)
          .eq("group_jid", msg.groupJid).eq("client_id", cItem.id as string).eq("status", "pendente")
          .eq("tipo", it.tipo).gte("created_at", desdeRajada)
          .order("created_at", { ascending: false }).limit(1).maybeSingle();
        jaPend = rajada;
      }
      if (jaPend) {
        // O resumo mais COMPLETO (mais longo) prevalece — "Post — promoção de kits (2 itens)" > "kits solares".
        const resumoFinal = titulo.length > ((jaPend.resumo as string) || "").length ? titulo : (jaPend.resumo as string);
        // Debounce: só reposta se o último aviso (updated_at, ou a criação) foi há > 90s. Senão, funde SILENCIOSO.
        const refIso = (jaPend.updated_at as string) || (jaPend.created_at as string);
        const reposta = destJid && (jaPend.msg_id_sugestao as string) && (!refIso || Date.now() - new Date(refIso).getTime() > 90_000);
        await supabaseAdmin.from("cs_demandas").update({
          message_text: `${(jaPend.message_text as string) || ""}\n${msg.text}`.trim(),
          briefing: `${(jaPend.briefing as string) || ""}\n\n+ (cliente complementou): ${msg.text}`.trim(),
          resumo: resumoFinal,
          ...(reposta ? { updated_at: new Date().toISOString() } : {}), // marca o repost p/ o próximo debounce
        }).eq("id", jaPend.id);
        if (reposta) {
          await csSendGroupText(destJid!, `🔁 A *${clienteNomeItem}* mandou mais coisas — juntei tudo no pedido de *${resumoFinal}*. Vale o mesmo: *ok* · *não* · *ajustar*.`, jaPend.msg_id_sugestao as string);
        }
        console.log(`[CS/inbound] rajada → fundiu na ${jaPend.codigo} (repost=${!!reposta})`);
        sugeridas.push(`dedup[${jaPend.codigo}]`);
        continue; // NÃO cria sugestão nova
      }
    }

    // AJUSTE DE ARTE EXISTENTE: se o cliente corrige uma arte já produzida, tenta casar com o card dela
    // (por tema do título). 1 card claro → vira EDIÇÃO daquele card (não abre novo). Ambíguo/sem match →
    // segue como pedido, mas PERGUNTA qual arte (nunca chuta o card errado — pergunta > roteamento errado).
    let ajusteCard: Awaited<ReturnType<typeof acharCardRelacionado>> = null;
    if (it.tipo === "ajuste_arte" && cItem.id) {
      ajusteCard = await acharCardRelacionado(cItem.id as string, `${it.resumo} ${it.trecho_origem}`);
    }
    const ajusteLinkado = ajusteCard && !ajusteCard.ambiguo ? ajusteCard : null;

    const codigo = randomBytes(2).toString("hex"); // mantido só p/ auditoria — NÃO aparece na mensagem
    const { data: novaDem, error: insErr } = await supabaseAdmin.from("cs_demandas").insert({
      codigo, group_jid: msg.groupJid, client_id: (cItem.id as string) ?? null, cliente_nome: clienteNomeItem,
      author: msg.authorName || msg.authorJid, message_id: msg.messageId, message_text: msg.text,
      tipo: it.tipo, urgencia: it.urgencia, confianca: it.confianca, resumo: titulo,
      briefing: briefingTxt, responsavel, status: "pendente",
      content_card_id: ajusteLinkado ? ajusteLinkado.id : null, // edição roteada pra este card no "ok"
    }).select("id").single();
    if (insErr || !novaDem) { console.error("[CS/inbound] gravar demanda:", insErr?.message); continue; }
    sugeridas.push(`${it.tipo}/${it.urgencia}[${codigo}→${responsavel}]`);

    if (destJid) {
      // Mensagem CURTA e humana, SEM código — a equipe RESPONDE (reply) nesta mensagem.
      const a3d = a3?.ok ? a3.data : null;
      const acao = `👉 Responde aqui: *ok* (crio o card) · *não* (você cuida) · *ajustar*`;
      // Férias/ausência: se o responsável está fora, avisa pra alguém cobrir.
      const aviso = !ehReclamacao && estaAusente(responsavel) ? `⚠️ _${responsavel} tá fora (férias/ausência) — alguém cobre?_\n\n` : "";
      // 💬 Rascunho de resposta pro CLIENTE (só onde ele espera resposta): social copia e envia.
      let respostaSugerida = "";
      if (["duvida", "cobranca_prazo", "reclamacao"].includes(it.tipo) && isOpenAIConfigured()) {
        const rs = await sugerirResposta({
          clienteNome: clienteNomeItem, clientId: cItem.id as string, mensagemCliente: msg.text, tipo: it.tipo,
          briefing: clienteBriefing, statusInfo: statusBriefing,
        });
        if (rs.ok && rs.data?.resposta) respostaSugerida = `\n\n━━━━━━━\n💬 *Resposta pro cliente* (copie e envie, ou ajuste):\n_${rs.data.resposta}_`;
      }
      // Nota do #3 (pergunta > roteamento errado): é ajuste mas não achei a arte com certeza.
      const notaAjuste = (it.tipo === "ajuste_arte" && !ajusteLinkado)
        ? (ajusteCard?.ambiguo
            ? `\n\n❓ _Achei mais de uma arte parecida — me diz QUAL é pra eu aplicar o ajuste na certa (ou "ok" abre uma nova)._`
            : `\n\n❓ _Não localizei a arte anterior — se for ajuste de uma que já existe, me diz qual; senão o "ok" abre uma nova._`)
        : "";
      // Gramática visual fixa: cabeçalho (tipo — cliente) · 👤 responsável · 📩 fala do cliente · 👉 ação.
      // Na releitura (5.10) a sugestão diz que é leitura atrasada e de quando é a mensagem.
      const atrasada = releitura ? notaLeituraAtrasada(msg.timestamp, new Date()) : "";
      // Grupo de mais de um cliente e ninguém disse de qual (B11): o "ok" criaria o card no cadastro
      // escolhido por ordem. A sugestão avisa para a equipe conferir antes.
      const notaGrupo = clienteIncerto
        ? `⚠️ _Grupo de ${clients.length} clientes (${juntarNomes(clients.map(nomeOf))}) e a mensagem não diz de qual — abri como *${clienteNomeItem}*. Confira o cliente antes do *ok*._\n\n`
        : "";
      const txt = atrasada + notaGrupo + aviso + (statusBriefing
        ? `👀 *ACOMPANHAMENTO — ${clienteNomeItem}*\n👤 ${responsavel}\n\n${statusBriefing}\n\n_Não é pedido novo._\n👉 *não* se já tratou · *ok* pra abrir um follow-up`
        : ehReclamacao
        ? `🔴 *RECLAMAÇÃO — ${clienteNomeItem}*\n👤 ${responsavel}, atenção.\n\n📩 O cliente disse:\n_"${a3d ? a3d.briefing.trim() : msg.text}"_\n\n👉 Responde aqui: *ok* (registro como demanda) · *não* (vocês tratam direto)`
        : precisaConfirmar
        ? `✏️ *PEDIDO PRA CONFIRMAR — ${clienteNomeItem}*\n👤 ${responsavel}\n\n📩 O cliente pediu:\n*${it.resumo}*\n\n❓ Tá meio vago — confirma com ele antes de produzir:\n${a3d?.observacao ?? ""}\n\n${acao}`
        : ajusteLinkado
        ? `✏️ *AJUSTE NA ARTE — ${clienteNomeItem}*\n👤 ${responsavel}\n📌 Arte: *${ajusteLinkado.title}*\n\n📩 O cliente pediu:\n*${it.resumo}*\n\n${a3d ? `📋 ${a3d.briefing.trim()}` : `📋 _"${msg.text}"_`}\n\n👉 *ok* (aplico o ajuste nessa arte — volta pra produção) · *não* · *ajustar*`
        : `🆕 *NOVO PEDIDO — ${clienteNomeItem}*\n👤 ${responsavel}\n\n📩 O cliente pediu:\n*${it.resumo}*\n\n${a3d ? `📋 ${a3d.briefing.trim()}\n_${a3d.formato_sugerido} · prazo ${a3d.prazo_sugerido}_` : `📋 _"${msg.text}"_`}${notaAjuste}\n\n${acao}`) + respostaSugerida;
      // 12/12/2026 (Roberto): pedido de cliente vai no boletim em PDF com o código ("ok a1b2").
      // Reclamação é urgente: sai na hora, em texto, enquanto o teto do dia deixar.
      const r = await csSendGroupText(destJid, txt, undefined, {
        origem: "cs-pedido-cliente", destino: "interno", clientId: (cItem.id as string) ?? undefined,
        prioridade: ehReclamacao ? "urgente" : "decisao", codigo,
      });
      // Guarda o id da msg postada → o "reply" da equipe casa com esta demanda (sem código).
      if (r.ok && r.id) await supabaseAdmin.from("cs_demandas").update({ msg_id_sugestao: r.id }).eq("id", novaDem.id);
      else if (!r.ok) console.error("[CS/inbound] post sugestão falhou:", r.error);
    }
  }

  console.log(`[CS/inbound] ${clienteNome} (${textoParaLog(msg.text)}) → ${sugeridas.join(", ") || "nenhuma demanda"}${aprovacaoDetectada ? " (+aprovação)" : ""}`);
  return NextResponse.json({ ok: true, classified: true, cliente: clienteNome, sugeridas, multiCliente, aprovacao: aprovacaoDetectada });
  } catch (e) {
    // Falha no meio do processamento (ex.: IA 500, DB): LIBERA o claim pra o retry do Evolution poder
    // reprocessar. Sem isso, a mensagem ficava "processada" e a demanda se perdia pra sempre.
    // (Na releitura o claim é da primeira passada; a rotina cs-nao-lidas guarda a falha e tenta de novo.)
    if (msg.messageId && !releitura) { try { await supabaseAdmin.from("cs_processed_messages").delete().eq("message_id", msg.messageId); } catch { /* ignore */ } }
    console.error("[CS/inbound] erro no processamento — claim liberado p/ retry:", e);
    return NextResponse.json({ ok: false, error: "erro interno no CS" }, { status: 500 });
  }
}
