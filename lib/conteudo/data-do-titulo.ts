// lib/conteudo/data-do-titulo.ts — o título diz um dia, a data de postagem diz outro.
//
// POR QUE EXISTE (30/11/2026). O social escreve o dia no começo do título ("QUI 05 - Promoção") e o
// "Novo conteúdo" abre com a data de HOJE. Quem não mexe no campo cria o card para hoje. Em 45 dias
// de produção, 31 de 405 cards com o dia no título nasceram com outra data — e nenhum foi corrigido
// depois. A data errada vira o prazo da arte (o designer recebe "para hoje"), a posição no
// calendário, a cobrança do cliente e a janela do "No ar" automático (um deles foi fechado com o
// post de outro dia).
//
// A regra aqui é só ler e comparar. Quem decide é a pessoa: a tela avisa no campo da data e oferece
// a data que o título pede, com um clique. Módulo PURO: sem banco, sem React.

const DIAS_CURTOS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"] as const;

// Dia da semana no começo do título, abreviado ou por extenso, seguido do dia (e do mês, se vier).
// O dia da semana não pode estar colado a outra letra ("SEXTOU 13" não é sexta, "Segunda chance"
// não tem dia).
const PADRAO = new RegExp(
  "^\\s*(" +
    "seg(?:unda)?(?:-feira)?|ter(?:[çc]a)?(?:-feira)?|qua(?:rta)?(?:-feira)?|qui(?:nta)?(?:-feira)?|" +
    "sex(?:ta)?(?:-feira)?|s[áa]b(?:ado)?|dom(?:ingo)?" +
  ")(?![a-zà-ú])\\.?\\s*(\\d{1,2})(?:\\/(\\d{1,2}))?(?!\\d)",
  "i",
);

const DIA_DA_SEMANA: Record<string, number> = { dom: 0, seg: 1, ter: 2, qua: 3, qui: 4, sex: 5, sab: 6 };

export interface DiaDoTitulo {
  /** 0 = domingo … 6 = sábado. */
  diaSemana: number;
  /** Dia do mês, 1 a 31. */
  dia: number;
  /** Mês, se o título escreveu ("TER 10/11"). */
  mes: number | null;
  /** O trecho como a pessoa escreveu ("SEX 13"), para a frase do aviso. */
  texto: string;
}

/** O dia que o título anuncia. null = o título não começa com dia da semana + dia. */
export function lerDiaDoTitulo(titulo: string | null | undefined): DiaDoTitulo | null {
  const m = PADRAO.exec(titulo ?? "");
  if (!m) return null;
  const chave = m[1].normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().slice(0, 3);
  const diaSemana = DIA_DA_SEMANA[chave];
  const dia = Number(m[2]);
  const mes = m[3] ? Number(m[3]) : null;
  if (diaSemana === undefined || dia < 1 || dia > 31) return null;
  if (mes !== null && (mes < 1 || mes > 12)) return null;
  return { diaSemana, dia, mes, texto: m[0].trim() };
}

/** "YYYY-MM-DD" → [ano, mês, dia, dia da semana]. Calendário puro, sem fuso. */
function partes(ymd: string): [number, number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const [a, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return [a, mes, d, new Date(Date.UTC(a, mes - 1, d)).getUTCDay()];
}

function somar(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const rotulo = (ymd: string): string => {
  const p = partes(ymd)!;
  return `${DIAS_CURTOS[p[3]]}, ${String(p[2]).padStart(2, "0")}/${String(p[1]).padStart(2, "0")}`;
};

/** Janela da sugestão: uma semana para trás (card de ontem esquecido) até dois meses à frente. */
const ATRAS = 7;
const FRENTE = 62;

export interface ConflitoDataDoTitulo {
  frase: string;
  /** A data que o título pede ("YYYY-MM-DD"), ou null quando nenhuma data perto casa com ele. */
  sugestao: string | null;
  /** Texto do botão que aplica a sugestão. */
  botao: string | null;
}

/**
 * O título e a data de postagem discordam? `hoje` (data de São Paulo) ancora a sugestão: a primeira
 * data com o mesmo dia do mês e o mesmo dia da semana do título (e o mesmo mês, se ele escreveu),
 * de uma semana atrás até dois meses à frente.
 */
export function conflitoDataDoTitulo(titulo: string | null | undefined, data: string | null | undefined, hoje: string): ConflitoDataDoTitulo | null {
  const t = lerDiaDoTitulo(titulo);
  const p = data ? partes(data) : null;
  if (!t || !p) return null;
  const [, mesData, diaData, semanaData] = p;
  if (diaData === t.dia && semanaData === t.diaSemana && (t.mes === null || t.mes === mesData)) return null;

  let sugestao: string | null = null;
  if (partes(hoje)) {
    for (let i = -ATRAS; i <= FRENTE && !sugestao; i++) {
      const d = somar(hoje, i);
      const [, mes, dia, semana] = partes(d)!;
      if (dia === t.dia && semana === t.diaSemana && (t.mes === null || t.mes === mes)) sugestao = d;
    }
  }
  if (sugestao === data) sugestao = null;
  return {
    frase: `O título diz ${t.texto}, mas a data de postagem está em ${rotulo(data!)}. Confira antes de criar.`,
    sugestao,
    botao: sugestao ? `Usar ${rotulo(sugestao)}` : null,
  };
}
