// lib/conteudo/programador.ts — regras puras do Programador (22/12/2026).
//
// O Business Suite não deixa a API ler o que foi programado nele (conferido em 22/12: uma Página de cliente tinha
// post para o dia seguinte e /{page}/scheduled_posts voltou vazio). Então o Lone OS programa e publica ele mesmo:
// uma publicação por card × destino, com a "foto" do post congelada na hora de programar.
//
// Nada aqui fala com banco ou rede: estados, transições, foto, hash, horários e a leitura dos erros da Meta.

import { podeConferir } from "./producao";

// ─── Destinos e estados ────────────────────────────────────────────────────

export const DESTINOS = ["instagram", "facebook"] as const;
export type Destino = (typeof DESTINOS)[number];

export const ESTADOS = [
  "sugerido", // criado pela automação (cliente aprovou); não publica até alguém confirmar
  "programado", // confirmado, esperando a hora
  "precisa_reconfirmar", // arte, legenda ou destino mudou depois de programar
  "segurado", // pausa, atraso grande, cota ou dúvida sem resposta: espera uma pessoa
  "preparando", // Instagram: mídia em preparo na Meta (container criado)
  "publicando", // pedido de publicar enviado; se a resposta não vier, vira dúvida
  "duvida", // não se sabe se saiu: conferir na conta antes de tentar de novo
  "no_ar",
  "falhou",
  "cancelado",
] as const;
export type EstadoPublicacao = (typeof ESTADOS)[number];

/** Estados em que a publicação ainda pode sair sozinha. */
export const ESTADOS_NA_FILA: readonly EstadoPublicacao[] = ["programado", "preparando", "publicando", "duvida"];

/** Estados que ocupam a trava card × destino (só cancelado libera). */
export const ESTADOS_QUE_TRAVAM: readonly EstadoPublicacao[] = ESTADOS.filter((e) => e !== "cancelado");

const TRANSICOES: Record<EstadoPublicacao, readonly EstadoPublicacao[]> = {
  sugerido: ["programado", "cancelado", "precisa_reconfirmar"],
  programado: ["preparando", "publicando", "precisa_reconfirmar", "segurado", "falhou", "cancelado", "programado"],
  precisa_reconfirmar: ["programado", "cancelado"],
  segurado: ["programado", "publicando", "precisa_reconfirmar", "cancelado"],
  preparando: ["publicando", "duvida", "precisa_reconfirmar", "segurado", "falhou", "programado", "cancelado"],
  // Conferida a dúvida: "preparando" = a mídia está pronta e NÃO foi publicada (pode publicar de novo com segurança).
  publicando: ["no_ar", "duvida", "falhou", "programado", "preparando"],
  duvida: ["no_ar", "publicando", "preparando", "programado", "segurado", "falhou"],
  no_ar: [],
  falhou: ["programado", "cancelado"],
  cancelado: [],
};

export function podeTransitar(de: EstadoPublicacao, para: EstadoPublicacao): boolean {
  return TRANSICOES[de].includes(para);
}

/** Depois de "publicando" o pedido pode ter chegado à Meta: cancelar ou reprogramar não desfaz o post. */
export function podeMexerPelaTela(estado: EstadoPublicacao): boolean {
  return ["sugerido", "programado", "precisa_reconfirmar", "segurado", "preparando", "falhou"].includes(estado);
}

// ─── Tempos ────────────────────────────────────────────────────────────────

/** O container do Instagram é criado perto da hora: ele vence em 24 h e a arte pode mudar até lá. */
export const PREPARO_MIN = 10;
/** Até este atraso o post sai e o social é avisado; passou disso, fica segurado esperando decisão. */
export const ATRASO_MAX_MIN = 30;
/** Erro temporário: novas tentativas depois de 2, 5 e 15 minutos. */
export const RETENTATIVAS_MIN = [2, 5, 15] as const;
/** Quantas publicações uma rodada da fila trata (VPS de 1 núcleo; cota da Meta). */
export const LIMITE_POR_RODADA = 5;
/** Antecedência mínima para programar: dá tempo de preparar a mídia e de alguém ver um erro. */
export const ANTECEDENCIA_MIN = 15;
/** Teto de segurança: evita data digitada errado (ano trocado) ficar meses na fila. */
export const HORIZONTE_DIAS = 180;

const HORA_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Data + hora de São Paulo → ISO. São Paulo não tem horário de verão desde 2019: −03:00 fixo (como no-ar.ts). */
export function horaSaoPauloParaISO(data: string, hora: string): string | null {
  if (!DATA_RE.test(data) || !HORA_RE.test(hora)) return null;
  const ms = Date.parse(`${data}T${hora}:00-03:00`);
  if (Number.isNaN(ms)) return null;
  // Date.parse aceita 2026-02-31 e empurra para março: recusa data que não existe.
  const volta = new Date(ms - 3 * 3600_000).toISOString().slice(0, 10);
  return volta === data ? new Date(ms).toISOString() : null;
}

/** ISO → { data, hora } de São Paulo, para mostrar e para editar. */
export function isoParaSaoPaulo(iso: string): { data: string; hora: string } {
  const sp = new Date(Date.parse(iso) - 3 * 3600_000).toISOString();
  return { data: sp.slice(0, 10), hora: sp.slice(11, 16) };
}

/**
 * Sugestão de hora para programar: a data de postagem do card (due_date + due_time), que o social já preenche.
 * Sem hora, nada é inventado: a tela pede a hora.
 */
export function sugestaoDoCard(c: { dueDate?: string | null; dueTime?: string | null }): string | null {
  const data = c.dueDate?.slice(0, 10);
  const hora = c.dueTime?.slice(0, 5);
  if (!data || !hora) return null;
  return horaSaoPauloParaISO(data, hora);
}

/**
 * Próximo horário fixo do cliente (padrões: [{ dia: 0-6, hora: "11:30" }], dia 0 = domingo, hora de São Paulo) a
 * partir de um dia, com a antecedência mínima. Sem padrão que caiba em 14 dias: null.
 */
export function proximoHorarioDoPadrao(horarios: readonly { dia: number; hora: string }[], aPartirDe: string, agora: number): string | null {
  if (!DATA_RE.test(aPartirDe) || !horarios.length) return null;
  const base = Date.parse(`${aPartirDe}T12:00:00Z`);
  for (let i = 0; i < 14; i++) {
    const dia = new Date(base + i * 86_400_000);
    const data = dia.toISOString().slice(0, 10);
    const daVez = horarios.filter((h) => h.dia === dia.getUTCDay() && HORA_RE.test(h.hora)).map((h) => h.hora).sort();
    for (const hora of daVez) {
      const iso = horaSaoPauloParaISO(data, hora);
      if (iso && Date.parse(iso) >= agora + ANTECEDENCIA_MIN * 60_000) return iso;
    }
  }
  return null;
}

export type ProblemaDeHorario = "invalido" | "cedo_demais" | "longe_demais";

export function conferirHorario(publicarEm: string, agora: number): ProblemaDeHorario | null {
  const ms = Date.parse(publicarEm);
  if (Number.isNaN(ms)) return "invalido";
  if (ms < agora + ANTECEDENCIA_MIN * 60_000) return "cedo_demais";
  if (ms > agora + HORIZONTE_DIAS * 86_400_000) return "longe_demais";
  return null;
}

export const FRASE_HORARIO: Record<ProblemaDeHorario, string> = {
  invalido: "Data ou hora inválida. Confira o dia e use o formato 14:30.",
  cedo_demais: `Escolha um horário pelo menos ${ANTECEDENCIA_MIN} minutos à frente: o Lone OS prepara a mídia na Meta antes.`,
  longe_demais: `Esse dia está a mais de ${HORIZONTE_DIAS} dias. Confira o ano.`,
};

export type DecisaoDeAtraso = "no_horario" | "atrasado_sai" | "segurar";

/** Na hora de publicar: um pouco atrasado ainda sai (com aviso); atrasado demais espera alguém decidir. */
export function decidirAtraso(publicarEm: string, agora: number): DecisaoDeAtraso {
  const atraso = agora - Date.parse(publicarEm);
  if (atraso <= 2 * 60_000) return "no_horario";
  if (atraso <= ATRASO_MAX_MIN * 60_000) return "atrasado_sai";
  return "segurar";
}

/** Quando tentar de novo depois de um erro temporário; null = acabaram as tentativas. */
export function proximaTentativa(tentativasFeitas: number, agora: number): string | null {
  const espera = RETENTATIVAS_MIN[tentativasFeitas - 1];
  return espera === undefined ? null : new Date(agora + espera * 60_000).toISOString();
}

// ─── Foto congelada ────────────────────────────────────────────────────────

export interface ArteDaFoto {
  /** card_attachments.id de onde a arte veio. */
  anexoId: string;
  /** Endereço público do JPEG que a Meta vai baixar (cópia no storage, não o anexo vivo). */
  url: string;
  largura?: number | null;
  altura?: number | null;
}

export interface VideoDaFoto {
  /** Caminho no bucket (também serve de identidade na impressão digital). */
  path: string;
  /** Endereço público que a Meta baixa. */
  url: string;
  duracaoSeg: number | null;
  largura?: number | null;
  altura?: number | null;
}

export interface FotoDoPost {
  legenda: string;
  /** Imagens (1 = foto; 2 a 10 = carrossel). Vazio quando o post é vídeo. */
  artes: ArteDaFoto[];
  /** Entrega (versão) da arte que foi aprovada. Avulso: null. */
  deliveryId: string | null;
  altText?: string | null;
  /** Post de vídeo (Reels no Instagram, vídeo na Página). Quando existe, `artes` fica vazio. */
  video?: VideoDaFoto | null;
}

export type Midia = "imagem" | "video";
export const midiaDaFoto = (f: Pick<FotoDoPost, "video">): Midia => (f.video ? "video" : "imagem");

// ─── Pode programar? ───────────────────────────────────────────────────────

/** Limites do Instagram que a Meta recusaria (legenda 2.200 caracteres, 30 hashtags, carrossel de 10). */
export const LIMITE_LEGENDA = 2200;
export const LIMITE_HASHTAGS = 30;
export const LIMITE_ARTES = 10;

export interface EntradaProgramar {
  papel: string | null | undefined;
  /** Etapa do quadro (lib/conteudo/etapas.ts). */
  etapa: string;
  clientApprovedAt: string | null;
  alteracaoPendente: boolean;
  arquivado: boolean;
  qtdArtes: number;
  legenda: string;
  destinos: Destino[];
  contas: Partial<Record<Destino, string | null>>;
  /** Gestão pode programar sem aprovação registrada (cliente aprovou por ligação, áudio), com motivo escrito. */
  motivoSemAprovacao?: string | null;
}

export type Recusa = { ok: false; motivo: string };

/** Quem programa: social, tráfego e gestão. Designer não (decisão do Roberto, 23/12/2026). */
export const podeProgramarPapel = (papel: string | null | undefined) => podeConferir(papel) || papel === "traffic";
const RECUSA_PAPEL = "Só o social, o tráfego e a gestão programam posts.";

export function podeProgramar(e: EntradaProgramar): { ok: true } | Recusa {
  if (!podeProgramarPapel(e.papel)) return { ok: false, motivo: RECUSA_PAPEL };
  if (e.arquivado) return { ok: false, motivo: "O card está arquivado. Desarquive antes de programar." };
  if (e.etapa !== "agendado" && e.etapa !== "com_cliente")
    return { ok: false, motivo: "Só dá para programar card aprovado pelo cliente (etapa Com o cliente ou Agendado)." };
  if (e.alteracaoPendente) return { ok: false, motivo: "O card tem alteração pendente. Resolva antes de programar." };
  if (!e.clientApprovedAt) {
    const gestao = e.papel === "admin" || e.papel === "manager";
    if (!gestao) return { ok: false, motivo: "O cliente ainda não aprovou este post. Mande para aprovação antes de programar." };
    if (!e.motivoSemAprovacao?.trim())
      return { ok: false, motivo: "Sem aprovação registrada: escreva como o cliente aprovou (ligação, áudio) para programar." };
  }
  if (e.qtdArtes < 1) return { ok: false, motivo: "O card não tem arte entregue." };
  if (e.qtdArtes > LIMITE_ARTES) return { ok: false, motivo: `O carrossel tem ${e.qtdArtes} artes; a Meta aceita até ${LIMITE_ARTES}.` };
  if (e.legenda.length > LIMITE_LEGENDA)
    return { ok: false, motivo: `A legenda tem ${e.legenda.length} caracteres; o Instagram aceita até ${LIMITE_LEGENDA}.` };
  const tags = e.legenda.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0;
  if (tags > LIMITE_HASHTAGS) return { ok: false, motivo: `A legenda tem ${tags} hashtags; o Instagram aceita até ${LIMITE_HASHTAGS}.` };
  if (!e.destinos.length) return { ok: false, motivo: "Escolha pelo menos um destino: Facebook ou Instagram." };
  for (const d of e.destinos) {
    if (!e.contas[d])
      return {
        ok: false,
        motivo:
          d === "instagram"
            ? "O cliente não tem o Instagram ligado no cadastro. Ligue em Integrações do cliente."
            : "O cliente não tem a Página do Facebook ligada no cadastro. Ligue em Integrações do cliente.",
      };
  }
  return { ok: true };
}

// ─── Post avulso e vídeo (23/12/2026) ──────────────────────────────────────

/** Vídeo: até 90 MB por envio (23/12: bucket arts e storage em 100 MB, nginx 100M; a Cloudflare corta em 100 MB). Acima disso o navegador comprime (comprimir-video.ts). */
export const LIMITE_VIDEO_MB = 90;
export const LIMITE_IMAGEM_MB = 10;
/** Reels: de 3 segundos a 15 minutos (limite da Meta para publicar pela API). */
export const VIDEO_MIN_SEG = 3;
export const VIDEO_MAX_SEG = 15 * 60;
/** Vídeo demora a processar na Meta: o preparo começa 30 min antes e pode levar até 90 min. */
export const PREPARO_VIDEO_MIN = 30;
export const PREPARO_VIDEO_MAX_MIN = 90;

export interface VideoParaConferir {
  bytes: number;
  formato: "mp4" | "mov" | null;
  duracaoSeg: number | null;
}

/** Recusa o vídeo que a Meta recusaria (ou que o bucket não guarda). null = pode. */
export function conferirVideo(v: VideoParaConferir): string | null {
  if (!v.formato) return "O arquivo não é um vídeo MP4 ou MOV. Exporte em MP4 e envie de novo.";
  if (v.bytes > LIMITE_VIDEO_MB * 1024 * 1024)
    return `O vídeo tem ${(v.bytes / 1024 / 1024).toFixed(1)} MB; o limite é ${LIMITE_VIDEO_MB} MB. Exporte com qualidade menor (1080p, 30 fps) e envie de novo.`;
  if (v.duracaoSeg == null) return "Não consegui ler a duração do vídeo. Exporte de novo em MP4 (H.264) e envie.";
  if (v.duracaoSeg < VIDEO_MIN_SEG) return `O vídeo tem ${v.duracaoSeg.toFixed(1)} s; o Instagram pede pelo menos ${VIDEO_MIN_SEG} s.`;
  if (v.duracaoSeg > VIDEO_MAX_SEG) return `O vídeo tem ${Math.round(v.duracaoSeg / 60)} min; o limite para Reels é ${VIDEO_MAX_SEG / 60} min.`;
  return null;
}

/** Aviso (não recusa): Reels fora de 9:16 sai com faixas ou cortado no feed. */
export function avisoDoFormatoDoVideo(largura?: number | null, altura?: number | null): string | null {
  if (!largura || !altura) return null;
  const r = largura / altura;
  if (Math.abs(r - 9 / 16) <= 0.02) return null;
  return r > 1
    ? "O vídeo está deitado. No Reels o recomendado é em pé (9:16, 1080×1920): deitado ele sai com faixas."
    : "O vídeo não está em 9:16 (1080×1920), o recomendado para Reels: pode sair cortado ou com faixas.";
}

export interface EntradaAvulso {
  papel: string | null | undefined;
  clienteAtivo: boolean;
  qtdImagens: number;
  temVideo: boolean;
  legenda: string;
  destinos: Destino[];
  contas: Partial<Record<Destino, string | null>>;
}

/** O post avulso não tem card nem aprovação registrada: quem programa responde pelo que sai. */
export function podeProgramarAvulso(e: EntradaAvulso): { ok: true } | Recusa {
  if (!podeProgramarPapel(e.papel)) return { ok: false, motivo: RECUSA_PAPEL };
  if (!e.clienteAtivo) return { ok: false, motivo: "O cliente está inativo. Nada é programado para cliente inativo." };
  if (e.temVideo && e.qtdImagens > 0) return { ok: false, motivo: "Um post leva imagens OU um vídeo. Tire as imagens ou o vídeo." };
  if (!e.temVideo && e.qtdImagens < 1) return { ok: false, motivo: "Escolha a mídia do post: uma imagem, um carrossel ou um vídeo." };
  if (e.qtdImagens > LIMITE_ARTES) return { ok: false, motivo: `O carrossel tem ${e.qtdImagens} imagens; a Meta aceita até ${LIMITE_ARTES}.` };
  if (!e.legenda.trim()) return { ok: false, motivo: "Escreva a legenda: o post não sai sem texto pelo Programador." };
  if (e.legenda.length > LIMITE_LEGENDA)
    return { ok: false, motivo: `A legenda tem ${e.legenda.length} caracteres; o Instagram aceita até ${LIMITE_LEGENDA}.` };
  const tags = e.legenda.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0;
  if (tags > LIMITE_HASHTAGS) return { ok: false, motivo: `A legenda tem ${tags} hashtags; o Instagram aceita até ${LIMITE_HASHTAGS}.` };
  if (!e.destinos.length) return { ok: false, motivo: "Escolha pelo menos um destino: Facebook ou Instagram." };
  for (const d of e.destinos) {
    if (!e.contas[d])
      return {
        ok: false,
        motivo:
          d === "instagram"
            ? "O cliente não tem o Instagram ligado no cadastro. Ligue em Integrações do cliente."
            : "O cliente não tem a Página do Facebook ligada no cadastro. Ligue em Integrações do cliente.",
      };
  }
  return { ok: true };
}

/** Grupo da publicação = o clique que a criou (os destinos do mesmo clique andam juntos na tela). */
export const grupoDaOperacao = (operationId: string) => operationId.split(":")[0];

// ─── Erros da Meta ─────────────────────────────────────────────────────────

/**
 * token: acesso caiu (senha trocada, permissão tirada) → pausa tudo que usa esse token.
 * cota: limite de posts da conta no Instagram → segura os posts dessa conta.
 * temporario: rede, Meta fora, limite de chamadas, mídia ainda em preparo → tenta de novo.
 * permanente: formato, permissão de página, parâmetro → falha na hora, com aviso.
 */
export type TipoDeErro = "token" | "cota" | "temporario" | "permanente";

const TOKEN = new Set([190, 102, 463, 467]);
const TEMPORARIO = new Set([1, 2, 4, 17, 32, 341, 368, 613, 9007]);

export function classificarErroMeta(code?: number | null, subcode?: number | null, httpStatus?: number | null): TipoDeErro {
  if (code != null && TOKEN.has(code)) return "token";
  // Instagram: "limite de publicações atingido" (código 9, subcódigo 2207042).
  if (subcode === 2207042) return "cota";
  if (code != null && TEMPORARIO.has(code)) return "temporario";
  // Limites por caso de uso de negócio (80001–80014) são temporários.
  if (code != null && code >= 80001 && code <= 80014) return "temporario";
  if (code == null) return httpStatus != null && httpStatus < 500 ? "permanente" : "temporario";
  return httpStatus != null && httpStatus >= 500 ? "temporario" : "permanente";
}
