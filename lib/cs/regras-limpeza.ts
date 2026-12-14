// lib/cs/regras-limpeza.ts — acha, nas regras ATIVAS de cada cliente, as que estragam a ficha.
//
// De onde veio (13/12/2026): o Cérebro do cliente (lib/cerebro) passou a ser a fonte de regra de todo
// agente. No teste com 31 pedidos reais de arte e legenda, o erro que sobrou com a ficha veio das
// próprias regras de cs_client_rules — e caiu em três tipos:
//   • CONTRADIÇÃO no mesmo cliente: Veneza tem "verde e branco" e "não usar verde". O agente obedece a
//     uma e erra a outra, e ninguém sabe qual vale.
//   • VENCIDA: data ou evento que já passou. Engetec ainda manda "incluir a data do sorteio: dia 28/10".
//   • PONTUAL: ajuste de UMA peça que virou regra eterna. "Remover alisar e caixonete da imagem da Porta
//     Lisa" era a correção daquela arte, não um jeito de trabalhar.
//
// Este arquivo é PURO (sem banco, sem IA, sem import): recebe as regras e devolve os achados. Código
// primeiro — data, regex, polaridade — porque é barato, repetível e não alucina. O que o código acha mas
// não tem certeza sai com certeza "duvida" e só entra na lista depois de a IA confirmar
// (lib/cs/regras-revisao.ts, origem "cs:revisao-regras"). Nada aqui desliga regra: quem desliga é uma
// pessoa, pelo código da proposta.
//
// Tudo roda em cima do texto NORMALIZADO (sem acento, minúsculo). Além de casar "não"/"nao", isso evita
// a armadilha registrada duas vezes em lib/cs/regras.ts: em JS o \b é ASCII, então "está\b" nunca casa.

export type GrupoLimpeza = "contradicao" | "vencida" | "pontual";
export const GRUPOS_LIMPEZA: readonly GrupoLimpeza[] = ["contradicao", "vencida", "pontual"];

export const ROTULO_GRUPO: Record<GrupoLimpeza, string> = {
  contradicao: "contradiz outra regra do cliente",
  vencida: "data ou evento que já passou",
  pontual: "ajuste de uma peça só",
};

export interface RegraParaRevisar {
  id: string;
  clientId: string;
  cliente: string;
  texto: string;
  createdAt: string;
  expiresAt?: string | null;
}

export type Certeza = "alta" | "duvida";

export interface Achado {
  grupo: GrupoLimpeza;
  ruleId: string;
  clientId: string;
  cliente: string;
  texto: string;
  createdAt: string;
  /** Para a pessoa que decide: por que esta regra está na lista. */
  motivo: string;
  certeza: Certeza;
  /** Contradição: chave do conflito ("cor:verde", "horario:sabado", "formato"). Junta os dois lados. */
  conflito?: string;
  /** Contradição: de que lado desta briga a regra está ("usa", "proibe", "07:30-13:00"…). */
  lado?: string;
  /** Contradição: o outro lado, para a pessoa ver as duas antes de escolher. */
  outras?: { id: string; texto: string; createdAt: string }[];
  /** Contradição: é o lado que sugerimos tirar (o mais antigo — a regra nova costuma ser a correção). */
  sugerida?: boolean;
  /** Vencida: a data que passou (AAAA-MM-DD). */
  venceuEm?: string;
}

const DIA = 86400000;

export function normalizar(t: string): string {
  return (t ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const ddmm = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

// ── VENCIDA ──────────────────────────────────────────────────────────────────

const MESES = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const RX_MES = MESES.join("|");

/** Data válida no calendário (31/02 não existe). */
function dataValida(y: number, m: number, d: number): Date | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = utc(y, m, d);
  return dt.getUTCDate() === d && dt.getUTCMonth() === m - 1 ? dt : null;
}

/**
 * Dia e mês sem ano: vale o ano em que a regra nasceu — a não ser que isso jogue a data bem para trás da
 * criação ("10/01" dito em dezembro é o janeiro que vem).
 */
function resolverAno(m: number, d: number, criada: Date, ano?: number): Date | null {
  if (ano !== undefined) return dataValida(ano < 100 ? 2000 + ano : ano, m, d);
  const y = criada.getUTCFullYear();
  const dt = dataValida(y, m, d);
  if (!dt) return null;
  return dt.getTime() < criada.getTime() - 45 * DIA ? dataValida(y + 1, m, d) : dt;
}

/** "todo dia 10", "dia 5 de cada mês": data que se repete não vence. */
const RX_RECORRENTE_ANTES = /(todo|toda|todos os|todas as|a cada|sempre (no|na)|todo santo)\s+(dia|dias)?\s*$/;
const RX_RECORRENTE_DEPOIS = /^\s*(de cada|de todo|de todos|todo mes|todos os meses|mensal)/;

interface DataAchada { data: Date; trecho: string; certeza: Certeza }

/** Datas escritas no texto: 28/10, 28/10/2026, "dia 28", "28 de outubro". */
export function datasExplicitas(norm: string, criada: Date): DataAchada[] {
  const out: DataAchada[] = [];
  // Data dentro de aspas depois de "como"/"ex." é EXEMPLO ("não pôr prazo, como 'válida até dia 20/09'").
  const exemplo = (i: number) => /\b(como|ex|exemplo|tipo)\b[^'"“”]{0,3}['"“][^'"“”]*$/.test(norm.slice(Math.max(0, i - 80), i));
  const recorrente = (i: number, fim: number) =>
    RX_RECORRENTE_ANTES.test(norm.slice(Math.max(0, i - 20), i)) || RX_RECORRENTE_DEPOIS.test(norm.slice(fim, fim + 20));

  // 28/10 e 28/10/2026. Não pega "24/7" (atendimento), fração ("1/2 kg") nem pedaço de número maior.
  for (const m of norm.matchAll(/(?<![\d,.\/])(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?![\d\/]|\s*(kg|g|l|ml|m|cm|mm|un|x)\b)/g)) {
    const [t, d, mes, ano] = m;
    if (t === "24/7") continue;
    if (recorrente(m.index!, m.index! + t.length)) continue;
    const dt = resolverAno(+mes, +d, criada, ano ? +ano : undefined);
    if (dt) out.push({ data: dt, trecho: t, certeza: exemplo(m.index!) ? "duvida" : "alta" });
  }
  // 28 de outubro (de 2026)
  for (const m of norm.matchAll(new RegExp(`\\b(\\d{1,2}) de (${RX_MES})(?: de (\\d{4}))?\\b`, "g"))) {
    if (recorrente(m.index!, m.index! + m[0].length)) continue;
    const dt = resolverAno(MESES.indexOf(m[2]) + 1, +m[1], criada, m[3] ? +m[3] : undefined);
    if (dt) out.push({ data: dt, trecho: m[0], certeza: exemplo(m.index!) ? "duvida" : "alta" });
  }
  // "dia 28" sem mês: o mês da criação (ou o seguinte, se o dia já tinha passado).
  for (const m of norm.matchAll(new RegExp(`\\bdia (\\d{1,2})\\b(?!\\s*(\\/|de (${RX_MES}|cada|todo)))`, "g"))) {
    if (recorrente(m.index!, m.index! + m[0].length)) continue;
    const d = +m[1];
    let y = criada.getUTCFullYear(), mes = criada.getUTCMonth() + 1;
    if (d < criada.getUTCDate() - 3) { mes += 1; if (mes > 12) { mes = 1; y += 1; } }
    const dt = dataValida(y, mes, d);
    if (dt) out.push({ data: dt, trecho: m[0], certeza: exemplo(m.index!) ? "duvida" : "alta" });
  }
  return out;
}

/** Domingo de Páscoa (algoritmo de Meeus). */
export function pascoa(y: number): Date {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return utc(y, mes, dia);
}

/** n-ésimo dia da semana (0 = domingo) do mês. */
function enesimo(y: number, m: number, diaSemana: number, n: number): Date {
  const primeiro = utc(y, m, 1);
  const delta = (diaSemana - primeiro.getUTCDay() + 7) % 7;
  return utc(y, m, 1 + delta + (n - 1) * 7);
}

/** Datas comerciais que a base cita. A data é o FIM do evento: depois dela, a regra não serve. */
const EVENTOS: { rx: RegExp; nome: string; data: (y: number) => Date }[] = [
  { rx: /\bblack ?friday\b|\bsemana black\b/, nome: "Black Friday", data: (y) => new Date(enesimo(y, 11, 4, 4).getTime() + DIA) },
  { rx: /\bblack ?november\b/, nome: "Black November", data: (y) => utc(y, 11, 30) },
  { rx: /\bcyber ?monday\b/, nome: "Cyber Monday", data: (y) => new Date(enesimo(y, 11, 4, 4).getTime() + 4 * DIA) },
  { rx: /\bnatal(ino|ina|inos|inas)?\b/, nome: "Natal", data: (y) => utc(y, 12, 25) },
  { rx: /\breveillon\b|\bano novo\b|\bvirada do ano\b/, nome: "Ano Novo", data: (y) => utc(y, 12, 31) },
  { rx: /\bdia das maes\b/, nome: "Dia das Mães", data: (y) => enesimo(y, 5, 0, 2) },
  { rx: /\bdia dos pais\b/, nome: "Dia dos Pais", data: (y) => enesimo(y, 8, 0, 2) },
  { rx: /\bdia das criancas\b/, nome: "Dia das Crianças", data: (y) => utc(y, 10, 12) },
  { rx: /\bdia do cliente\b/, nome: "Dia do Cliente", data: (y) => utc(y, 9, 15) },
  { rx: /\bdia dos namorados\b/, nome: "Dia dos Namorados", data: (y) => utc(y, 6, 12) },
  { rx: /\bdia (internacional )?da mulher\b/, nome: "Dia da Mulher", data: (y) => utc(y, 3, 8) },
  { rx: /\bdia do consumidor\b/, nome: "Dia do Consumidor", data: (y) => utc(y, 3, 15) },
  { rx: /\bdia dos professores\b/, nome: "Dia dos Professores", data: (y) => utc(y, 10, 15) },
  { rx: /\bpascoa\b/, nome: "Páscoa", data: (y) => pascoa(y) },
  { rx: /\bcarnaval\b/, nome: "Carnaval", data: (y) => new Date(pascoa(y).getTime() - 47 * DIA) },
  { rx: /\boutubro rosa\b/, nome: "Outubro Rosa", data: (y) => utc(y, 10, 31) },
  { rx: /\bnovembro azul\b/, nome: "Novembro Azul", data: (y) => utc(y, 11, 30) },
  { rx: /\bsetembro amarelo\b/, nome: "Setembro Amarelo", data: (y) => utc(y, 9, 30) },
  { rx: /\bhalloween\b|\bdia das bruxas\b/, nome: "Halloween", data: (y) => utc(y, 10, 31) },
  { rx: /\bfesta junina\b|\bsao joao\b|\barraia\b/, nome: "São João", data: (y) => utc(y, 6, 30) },
  { rx: /\bfinados\b/, nome: "Finados", data: (y) => utc(y, 11, 2) },
  { rx: /\bconsciencia negra\b/, nome: "Consciência Negra", data: (y) => utc(y, 11, 20) },
];

/** "todo Natal", "sempre no Dia das Mães": a regra é de TODO ano, não vence com a data. */
const RX_ANUAL = /\b(todo ano|todos os anos|anualmente|todo natal|toda pascoa|sempre (no|na|que)|em datas (como|comemorativas)|datas comemorativas)\b/;

/** Fala de um momento perto de quando a regra nasceu. Janela em dias depois da criação. */
const RELATIVOS: { rx: RegExp; janela: number; certeza: Certeza; como: string }[] = [
  { rx: /\b(hoje|amanha|ontem)\b/, janela: 3, certeza: "alta", como: "falava de hoje/amanhã" },
  { rx: /\b(esta|essa|nesta|nessa) semana\b|\bsemana que vem\b|\bproxima semana\b/, janela: 14, certeza: "alta", como: "falava desta semana / da próxima" },
  { rx: /\b(este|esse|neste|nesse|proximo) (fim|final) de semana\b/, janela: 10, certeza: "alta", como: "falava de um fim de semana" },
  { rx: /\b(este|esse|neste|nesse) mes\b|\bproximo mes\b|\bmes que vem\b/, janela: 62, certeza: "alta", como: "falava deste mês / do próximo" },
  {
    // "para segunda-feira", "nesta sexta" — um dia certo. "de segunda a sexta", "aos sábados" se repetem.
    rx: /\b(para|pra|nesta|nessa|neste|nesse|proxima|proximo|ate|desta|dessa)\s+(segunda|terca|quarta|quinta|sexta|sabado|domingo)(-feira)?\b(?!\s*(a|e|ate)\s+(segunda|terca|quarta|quinta|sexta|sabado|domingo))/,
    janela: 10, certeza: "alta", como: "falava de um dia da semana certo",
  },
  // "fechamento no feriado": UM feriado. "feriados das 7:30 às 13:00" (plural) é horário fixo.
  { rx: /\b(no|neste|nesse|do|proximo|para o|pro|ate o) feriado\b(?!s)/, janela: 30, certeza: "duvida", como: "falava de um feriado específico" },
  // Futuro de uma vez só: "a loja fechará às 16:30 para treinamento".
  { rx: /\b(fechara|abrira|vai fechar|vai abrir|estara fechad[oa]|ficara fechad[oa]|nao abrira|nao funcionara|nao vai abrir)\b/, janela: 30, certeza: "duvida", como: "avisava de algo que ia acontecer uma vez" },
  { rx: /\b(sorteio|inauguracao|reinauguracao|treinamento interno|inventario|balanco anual|live|lancamento d[oa])\b/, janela: 45, certeza: "duvida", como: "falava de um evento" },
];

/** "a partir de hoje", "de hoje em diante": o "hoje" aqui é o começo de uma regra permanente. */
const RX_PERMANENTE = /\ba partir de\b|\bde hoje em diante\b|\bdaqui (pra|para) frente\b|\bde agora em diante\b/;

/** Mês sozinho: "encarte de outubro", "em novembro". Pode ser aniversário que se repete → dúvida. */
const RX_MES_SOLTO = new RegExp(`(?<!\\d )\\b(em|no mes de|mes de|durante|ate|para|encarte de|campanha de|promocao de)\\s+(${RX_MES})\\b`);

export function detectarVencida(r: RegraParaRevisar, hoje: Date): Achado | null {
  const base: Omit<Achado, "motivo" | "certeza" | "venceuEm"> = {
    grupo: "vencida", ruleId: r.id, clientId: r.clientId, cliente: r.cliente, texto: r.texto, createdAt: r.createdAt,
  };
  const inicioHoje = utc(hoje.getUTCFullYear(), hoje.getUTCMonth() + 1, hoje.getUTCDate());
  const passou = (d: Date) => d.getTime() < inicioHoje.getTime();

  if (r.expiresAt && new Date(r.expiresAt).getTime() < hoje.getTime()) {
    return { ...base, certeza: "alta", motivo: `tinha validade até ${ddmm(new Date(r.expiresAt))}`, venceuEm: iso(new Date(r.expiresAt)) };
  }

  const norm = normalizar(r.texto);
  const criada = new Date(r.createdAt);

  // 1) Data escrita. Vale a MAIOR: "de 01/11 a 15/11" vence no dia 15.
  const datas = datasExplicitas(norm, criada);
  if (datas.length) {
    const ultima = datas.reduce((a, b) => (b.data > a.data ? b : a));
    return passou(ultima.data)
      ? { ...base, certeza: ultima.certeza, motivo: `a data ${ddmm(ultima.data)} já passou`, venceuEm: iso(ultima.data) }
      : null; // data no futuro: a regra ainda vale, e nenhum outro sinal muda isso
  }

  // 2) Data comercial (Black Friday, Dia das Mães…). Pode ser regra de TODO ano → dúvida, a IA confirma.
  if (!RX_ANUAL.test(norm)) {
    for (const ev of EVENTOS) {
      if (!ev.rx.test(norm)) continue;
      let quando = ev.data(criada.getUTCFullYear());
      if (quando.getTime() < criada.getTime() - 7 * DIA) quando = ev.data(criada.getUTCFullYear() + 1);
      if (passou(quando)) return { ...base, certeza: "duvida", motivo: `falava de ${ev.nome} (${ddmm(quando)}), que já passou`, venceuEm: iso(quando) };
    }
  }

  // 3) Tempo relativo à criação ("esta semana", "para segunda-feira").
  if (!RX_PERMANENTE.test(norm)) {
    for (const rel of RELATIVOS) {
      if (!rel.rx.test(norm)) continue;
      const fim = new Date(criada.getTime() + rel.janela * DIA);
      if (passou(fim)) return { ...base, certeza: rel.certeza, motivo: `${rel.como} — escrita em ${ddmm(criada)}`, venceuEm: iso(fim) };
    }
  }

  // 4) Mês solto ("encarte de outubro").
  const mm = RX_MES_SOLTO.exec(norm);
  if (mm && !RX_ANUAL.test(norm)) {
    const mes = MESES.indexOf(mm[2]) + 1;
    let y = criada.getUTCFullYear();
    if (mes < criada.getUTCMonth() + 1 - 1) y += 1; // "em janeiro" dito em novembro é o próximo
    const fim = utc(y, mes + 1, 1); fim.setUTCDate(0); // último dia do mês
    if (passou(fim)) return { ...base, certeza: "duvida", motivo: `falava de ${mm[2]} de ${y}, que já passou`, venceuEm: iso(fim) };
  }
  return null;
}

// ── PONTUAL ──────────────────────────────────────────────────────────────────

/** Palavra que transforma o ajuste em jeito de trabalhar: "sempre", "em todas", "padrão". */
const RX_GENERALIZA = /\b(sempre|todas|todos|toda|todo|nunca|jamais|padrao|cada|qualquer|em geral|daqui (pra|para) frente|a partir de|de agora em diante|proximas|proximos|futuras|futuros|quando|caso|enquanto)\b/;

/** Verbo de conserto: tirar, trocar, corrigir, ajustar… */
// Só formas de VERBO: "troca de óleo", "base de troca" e "o ajuste" são substantivo e não contam.
const RX_CONSERTO = /\b(remover|remova|removam|removeu|retirar|retire|retirem|tirar|tire|tirem|trocar|troque|troquem|trocou|substituir|substitua|substituam|corrigir|corrija|corrijam|ajustar|ajustem|alterar|altere|alterem|mudar|mude|mudem|apagar|apague|arrumar|arrume|consertar|conserte|aumentar|aumente|diminuir|diminua|(troca|altera|ajusta|ajuste|tira|retira|remove|muda) (o|a|os|as)\b)/;

/** Refazer é sempre sobre uma peça que já existe. */
const RX_REFAZER = /\b(refaz\w*|refazer|refeit[oa]s?|refaca)\b/;

/** Aponta para UMA peça: "da imagem", "nesta arte", "do encarte". */
const RX_PECA = /\b(d[ao]|n[ao]|dess[ae]|dest[ae]|ness[ae]|nest[ae]|naquel[ae])\s+(imagem|arte|foto|peca|post|card|story|video|reels|encarte|banner|panfleto|flyer|carrossel|legenda|capa|layout|criativo|anuncio|slide|tabloide)\b/;

/** Troca de valor de uma oferta: "usar 3,50 por 2,90", "45 por 40,50". */
const RX_TROCA_VALOR = /\b\d+(?:[.,]\d{1,2})?\s*(?:por|para|->|→)\s*(?:r\$\s*)?\d+(?:[.,]\d{1,2})\b/;

/** "o correto é", "está errado": conserto de algo que saiu errado numa peça. */
const RX_CORRECAO_FRASE = /\b(o correto e|a correta e|esta errad[oa]|estava errad[oa]|saiu errad[oa]|veio errad[oa]|nao e esse|nao e essa)\b/;

/** Nome de produto no texto original: duas palavras com maiúscula no meio da frase ("Porta Lisa"). */
function citaProdutoComNome(original: string, cliente: string): boolean {
  const semCliente = original.replace(new RegExp(cliente.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "");
  return /(?<=\s)(\p{Lu}[\p{Ll}]+)\s+(\p{Lu}[\p{Ll}]+)/u.test(semCliente.slice(1));
}

export function detectarPontual(r: RegraParaRevisar): Achado | null {
  const norm = normalizar(r.texto);
  const base = { grupo: "pontual" as const, ruleId: r.id, clientId: r.clientId, cliente: r.cliente, texto: r.texto, createdAt: r.createdAt };
  const generaliza = RX_GENERALIZA.test(norm);

  if (RX_TROCA_VALOR.test(norm)) return { ...base, certeza: "alta", motivo: "troca o valor de uma oferta — vale para aquela peça" };
  // "padrão" aqui costuma ser o estilo ("refazer seguindo o padrão"); só condição ("sempre que") torna regra.
  if (RX_REFAZER.test(norm) && !/\b(sempre|quando|toda vez|caso|cada vez)\b/.test(norm)) return { ...base, certeza: "alta", motivo: "pede para refazer uma peça que já existia" };

  const conserto = RX_CONSERTO.test(norm);
  const peca = RX_PECA.test(norm);
  if (conserto && peca && !generaliza) return { ...base, certeza: "alta", motivo: "conserta algo numa peça específica, sem dizer que vale para as próximas" };

  if (generaliza) return null;
  const produto = citaProdutoComNome(r.texto, r.cliente);
  if (conserto && produto) return { ...base, certeza: "duvida", motivo: "conserta algo de um produto específico" };
  // "o correto é Av. Brasil 120" CARREGA o dado certo: é regra durável. "o correto é o atualizado" não diz nada.
  const correcaoVaga = RX_CORRECAO_FRASE.test(norm) && !/\d/.test(norm.slice(norm.search(RX_CORRECAO_FRASE)));
  if (correcaoVaga && (peca || produto)) return { ...base, certeza: "duvida", motivo: "corrige um erro que saiu numa peça" };
  if (produto && /\b(valor|nota|observacao|aviso)\b/.test(norm) && /\b(adicion\w*|inclu\w*|coloc\w*|inser\w*)\b/.test(norm)) {
    return { ...base, certeza: "duvida", motivo: "nota sobre um produto específico de uma oferta" };
  }
  return null;
}

// ── CONTRADIÇÃO ──────────────────────────────────────────────────────────────

/** Termos que uma regra manda usar e outra proíbe. A certeza diz se a briga é clara sozinha. */
const TERMOS: { chave: string; rx: RegExp; rotulo: string; certeza: Certeza }[] = [
  { chave: "cor:verde", rx: /\bverdes?\b/g, rotulo: "a cor verde", certeza: "alta" },
  { chave: "cor:azul", rx: /\bazu(l|is)\b/g, rotulo: "a cor azul", certeza: "alta" },
  { chave: "cor:laranja", rx: /\blaranjas?\b/g, rotulo: "a cor laranja", certeza: "alta" },
  { chave: "cor:vermelho", rx: /\bvermelh[oa]s?\b/g, rotulo: "a cor vermelha", certeza: "alta" },
  { chave: "cor:amarelo", rx: /\bamarel[oa]s?\b/g, rotulo: "a cor amarela", certeza: "alta" },
  { chave: "cor:preto", rx: /\bpret[oa]s?\b/g, rotulo: "a cor preta", certeza: "alta" },
  { chave: "cor:branco", rx: /\bbranc[oa]s?\b/g, rotulo: "a cor branca", certeza: "alta" },
  { chave: "cor:rosa", rx: /\brosas?\b/g, rotulo: "a cor rosa", certeza: "alta" },
  { chave: "cor:roxo", rx: /\b(rox[oa]s?|lilas)\b/g, rotulo: "roxo/lilás", certeza: "alta" },
  { chave: "cor:dourado", rx: /\bdourad[oa]s?\b/g, rotulo: "dourado", certeza: "alta" },
  { chave: "cor:cinza", rx: /\bcinzas?\b/g, rotulo: "a cor cinza", certeza: "alta" },
  { chave: "formato:carrossel", rx: /\bcarross(el|eis)\b/g, rotulo: "carrossel", certeza: "alta" },
  { chave: "emoji", rx: /\bemojis?\b/g, rotulo: "emoji", certeza: "alta" },
  { chave: "hashtag", rx: /\bhashtags?\b/g, rotulo: "hashtag", certeza: "alta" },
  // Preço tem muito "não nas artes, sim na legenda" e "não sem a validade": a IA confere.
  { chave: "preco", rx: /\b(precos?|valor(es)?)\b|r\$/g, rotulo: "preço", certeza: "duvida" },
];

/** Cor só conta quando a regra fala do VISUAL da peça — "telha esmaltada branca" é o produto, não a paleta. */
const RX_CONTEXTO_VISUAL = /\b(cor|cores|tons?|paleta|identidade|fundo|padrao|layout|tema|visual|letra|fonte|degrade)\b/;
/** "cores que não sejam azul", "nada além de azul": negação que RESTRINGE ao termo — é "usa". */
const RX_SO_ISSO = /\b(que nao sejam?|alem d[eoa]s?|fora d[eoa]s?|exceto|menos|a nao ser)\s*(o |a |os |as )?(cor |cores |tons? (de )?)?$/;
/** Preço só "usa" com verbo de pôr na peça; "conferir os preços" não manda mostrar nem esconder. */
const RX_POE = /\b(inclu\w*|coloc\w*|mostr\w*|us[ae]r?|utiliz\w*|inform\w*|destac\w*|mencion\w*|divulg\w*|exib\w*|adicion\w*|post\w*|cit\w*|poe|por)\b/;

const RX_NEGA = /\b(nao|nunca|jamais|evitar|evite|evita|sem|proibido|proibida|exceto|menos|nada de|nenhum|nenhuma)\b/;

/** O termo está dentro de uma negação da mesma oração ("não usar a cor verde", ", nunca laranja")? */
function oracaoAntes(norm: string, idx: number): string {
  const antes = norm.slice(0, idx);
  const corte = Math.max(antes.lastIndexOf(","), antes.lastIndexOf("."), antes.lastIndexOf(";"), antes.lastIndexOf(":"), antes.lastIndexOf(" mas "), antes.lastIndexOf(" porem "));
  return antes.slice(corte + 1).split(" ").filter(Boolean).slice(-6).join(" ") + " ";
}
function negado(norm: string, idx: number): boolean {
  const oracao = oracaoAntes(norm, idx);
  if (RX_SO_ISSO.test(oracao)) return false;
  return RX_NEGA.test(oracao);
}

/** Por termo: "usa" | "proibe" | "ambos" (a própria regra já qualifica — "verde claro sim, escuro não"). */
export function polaridades(texto: string): Map<string, "usa" | "proibe" | "ambos"> {
  const norm = normalizar(texto);
  const out = new Map<string, "usa" | "proibe" | "ambos">();
  const visual = RX_CONTEXTO_VISUAL.test(norm);
  for (const t of TERMOS) {
    if (t.chave.startsWith("cor:") && !visual) continue;
    for (const m of norm.matchAll(t.rx)) {
      const neg = negado(norm, m.index!);
      if (t.chave === "preco" && !RX_POE.test(oracaoAntes(norm, m.index!))) continue;
      const p = neg ? "proibe" : "usa";
      const atual = out.get(t.chave);
      out.set(t.chave, atual && atual !== p ? "ambos" : p);
    }
  }
  // Peça por produto ("conteúdo estático para cada produto", "posts individuais") contra carrossel.
  if (/\b(pecas?|posts?|artes?|conteudos?|cards?)\s+(unitari|individua|unic|separad)\w*|\bestatic[oa]s?\s+para cada\b|\bum[a]?\s+(post|arte|card|peca)\s+(para|por)\s+(cada\s+)?produto\b|\bcada produto (em|num|no seu) (post|arte|card|peca)\b/.test(norm)) {
    out.set("formato:unitario", negado(norm, norm.search(/unitari|individua|unic|separad|estatic|cada produto|por produto/)) ? "proibe" : "usa");
  }
  return out;
}

interface Faixa { dia: string; valor: string }
const DIAS: [RegExp, string][] = [
  [/\b(segunda a sexta|seg(unda)?\.? (a|ate) sex(ta)?|dias uteis|durante a semana)\b/, "segunda a sexta"],
  [/\bsabados?\b/, "sábado"],
  [/\bdomingos?\b/, "domingo"],
  [/\bferiados?\b/, "feriado"],
];
const NAO_LUGAR = new Set("horario horarios funcionamento atendimento expediente sabado sabados domingo domingos feriado feriados segunda terca quarta quinta sexta semana dias todos todas aberta aberto fechada fechado loja lojas segunda-feira geral manha tarde noite publicacoes postagens".split(" "));
const RX_FAIXA = /\b(\d{1,2})(?:[:h](\d{2}))?\s*h?\s*(?:as|a|ate|-|–)\s*(\d{1,2})(?:[:h](\d{2}))?\s*h?\b/g;
const hhmm = (h: string, m?: string) => `${h.padStart(2, "0")}:${m ?? "00"}`;

/** Horário de funcionamento por dia: "sábado das 7:30 às 17:00" → { dia: "sábado", valor: "07:30-17:00" }. */
export function horarios(texto: string): Faixa[] {
  const norm = normalizar(texto);
  if (!/\b(horario|funcionamento|abr[ei]\w*|aberto|aberta|fech\w*|atend\w*|expediente)\b/.test(norm) && !DIAS.some(([rx]) => rx.test(norm))) return [];
  const out: Faixa[] = [];
  // Uma oração por dia: "Segunda a sexta das 7:30 às 18:00, sábado das 7:30 às 17:00 e feriados…"
  const oracoes = norm.split(/[,;.]|\be\s+(?=(aos?\s+|nos?\s+)?(segunda|sabado|domingo|feriado))/).filter((s) => s && s.trim());
  for (const o of oracoes) {
    for (const m of o.matchAll(RX_FAIXA)) {
      const [, h1, m1, h2, m2] = m;
      if (!m1 && !m2 && !/\d\s*h\b/.test(m[0])) continue; // "1 a 3 produtos" não é horário
      if (+h1 > 24 || +h2 > 24 || +h1 >= +h2) continue;
      const dia = DIAS.find(([rx]) => rx.test(o))?.[1] ?? "geral";
      // Loja com duas unidades: "em Saquarema das 8h às 13h30 e Maricá das 8h às 14h" não é briga.
      const antes = o.slice(0, m.index!);
      const lugar = [...antes.matchAll(/\b(?:em|loja|unidade|filial|de)\s+([a-z]{4,})\b|\b([a-z]{4,})\s+(?:das|de|abre)\s*$/g)]
        .map((x) => x[1] ?? x[2]).filter((w) => !NAO_LUGAR.has(w)).pop();
      out.push({ dia: lugar ? `${dia} em ${lugar}` : dia, valor: `${hhmm(h1, m1)}-${hhmm(h2, m2)}` });
    }
  }
  return out;
}

/**
 * Instrução que a ficha também lê mas que NÃO está em cs_client_rules — hoje, a ficha fixa por cliente de
 * lib/cs/guia-legendas.ts. Entra na busca de briga (é assim que "conteúdo estático para cada produto" da
 * Reformar encontra o "muitos itens numa arte = carrossel" da ficha fixa), mas nunca é proposta para
 * desligar: mudar a ficha fixa é mudar código.
 */
export interface InstrucaoFixa { clientId: string; cliente: string; texto: string; fonte: string }

const ID_FIXA = "fixa:";
const ehFixa = (id: string) => id.startsWith(ID_FIXA);
/** Data da instrução fixa: "a mais nova" de propósito — o lado dela é sempre o que fica. */
const QUANDO_FIXA = "9999-12-31T00:00:00.000Z";

/** Quebra a ficha fixa em frases: cada frase é uma instrução ("Voz: …. Muitos itens numa arte = carrossel."). */
export function frasesDaFicha(clientId: string, cliente: string, ficha: string, fonte: string): InstrucaoFixa[] {
  return ficha.split(/\n|(?<=[.!?])\s+(?=\p{Lu})/u).map((t) => t.replace(/^[•\-\s]+/, "").trim())
    .filter((t) => t.length > 8 && !/^FICHA DO CLIENTE/i.test(t)).map((texto) => ({ clientId, cliente, texto, fonte }));
}

/**
 * Frase obrigatória: "incluir SEMPRE o CTA 'Vem pra Portuga's!'" e, noutra regra, "incluir SEMPRE o CTA
 * 'Agende agora'". As duas não cabem em todo post. Devolve o tipo da frase e o texto entre aspas.
 */
export function fraseObrigatoria(texto: string): { tipo: string; valor: string } | null {
  const norm = normalizar(texto);
  if (!/\b(sempre|todas|todos|toda|todo)\b/.test(norm)) return null;
  const tipo = /\b(cta|chamada para acao)\b/.test(norm) ? "CTA" : /\b(slogan|assinatura)\b/.test(norm) ? "slogan" : /\b(headline|titulo)\b/.test(norm) ? "título" : null;
  const valor = /['"“‘]([^'"”’]{3,})['"”’]/.exec(texto)?.[1];
  return tipo && valor ? { tipo, valor: normalizar(valor) } : null;
}

/** Telefone: os 8 últimos dígitos, para "(22) 99949-4461" e "999494461" serem o mesmo número. */
export function telefones(texto: string): string[] {
  if (!/\b(telefone|whats|whatsapp|contato|numero|ligue|ligar|fone)\b/.test(normalizar(texto))) return [];
  return [...new Set([...texto.matchAll(/\(?\d{2}\)?\s?9?\s?\d{4}[-\s.]?\d{4}/g)].map((m) => m[0].replace(/\D/g, "").slice(-8)))];
}

/** Para cada cliente, as brigas entre regras. Cada regra entra uma vez (na primeira briga em que aparece). */
export function detectarContradicoes(regras: RegraParaRevisar[], fixas: InstrucaoFixa[] = []): Achado[] {
  const porCliente = new Map<string, RegraParaRevisar[]>();
  for (const r of regras) porCliente.set(r.clientId, [...(porCliente.get(r.clientId) ?? []), r]);
  fixas.forEach((f, i) => {
    if (!porCliente.has(f.clientId)) return; // cliente sem regra ativa: não há o que desligar
    porCliente.get(f.clientId)!.push({ id: `${ID_FIXA}${i}`, clientId: f.clientId, cliente: f.cliente, texto: f.texto, createdAt: QUANDO_FIXA });
  });
  const achados: Achado[] = [];
  const ja = new Set<string>();

  for (const lista of porCliente.values()) {
    // Conflitos: chave → lado → regras
    const conflitos = new Map<string, { rotulo: string; certeza: Certeza; lados: Map<string, RegraParaRevisar[]> }>();
    const anotar = (chave: string, rotulo: string, certeza: Certeza, lado: string, r: RegraParaRevisar) => {
      const c = conflitos.get(chave) ?? { rotulo, certeza, lados: new Map() };
      const l = c.lados.get(lado) ?? [];
      if (!l.includes(r)) l.push(r);
      c.lados.set(lado, l);
      conflitos.set(chave, c);
    };

    for (const r of lista) {
      const pol = polaridades(r.texto);
      for (const t of TERMOS) {
        const p = pol.get(t.chave);
        if (p === "usa" || p === "proibe") anotar(t.chave, t.rotulo, t.certeza, p, r);
      }
      // Carrossel × peça por produto: as duas "usa" brigam entre si.
      if (pol.get("formato:carrossel") === "usa") anotar("formato", "carrossel ou peça por produto", "alta", "carrossel", r);
      if (pol.get("formato:unitario") === "usa") anotar("formato", "carrossel ou peça por produto", "alta", "peça por produto", r);
      const fr = fraseObrigatoria(r.texto);
      if (fr) anotar(`frase:${fr.tipo}`, `o ${fr.tipo} obrigatório`, "duvida", fr.valor, r);
      // Telefone: um número por regra (regra com dois números já fala de duas unidades).
      const tels = telefones(r.texto);
      if (tels.length === 1) anotar("telefone", "o telefone", "duvida", tels[0], r);
      // Horário: mesmo dia, valores diferentes.
      const vistos = new Set<string>();
      for (const f of horarios(r.texto)) {
        if (vistos.has(f.dia)) continue; // a própria regra com dois valores no mesmo dia (duas unidades) não briga sozinha
        vistos.add(f.dia);
        // "geral" × "geral" pode ser duas unidades da loja → dúvida.
        const geral = f.dia.startsWith("geral");
        anotar(`horario:${f.dia}`, `o horário de ${geral ? `funcionamento${f.dia.slice(5)}` : f.dia}`, geral ? "duvida" : "alta", f.valor, r);
      }
    }

    for (const [chave, c] of conflitos) {
      if (c.lados.size < 2) continue;
      // Sugerimos tirar todos os lados menos o que tem a regra MAIS NOVA: a nova costuma ser a correção.
      const novidade = (rs: RegraParaRevisar[]) => Math.max(...rs.map((r) => new Date(r.createdAt).getTime()));
      const ordem = [...c.lados.entries()].sort((a, b) => novidade(b[1]) - novidade(a[1]));
      const [ladoFica] = ordem[0];
      for (const [lado, rs] of ordem) {
        const outras = ordem.filter(([l]) => l !== lado).flatMap(([, x]) => x)
          .map((x) => ehFixa(x.id) ? { id: x.id, texto: `${x.texto} (ficha fixa do cliente)`, createdAt: "" } : { id: x.id, texto: x.texto, createdAt: x.createdAt });
        for (const r of rs) {
          if (ehFixa(r.id) || ja.has(r.id)) continue;
          ja.add(r.id);
          const sugerida = lado !== ladoFica;
          achados.push({
            grupo: "contradicao", ruleId: r.id, clientId: r.clientId, cliente: r.cliente, texto: r.texto, createdAt: r.createdAt,
            certeza: c.certeza, conflito: chave, lado, outras, sugerida,
            motivo: outras.some((o) => ehFixa(o.id))
              ? `briga com a ficha fixa do cliente sobre ${c.rotulo}`
              : `briga com outra regra sobre ${c.rotulo}${sugerida ? " — é a mais antiga, sugiro tirar esta" : " — é a mais nova"}`,
          });
        }
      }
    }
  }
  return achados;
}

// ── REPETIDAS (só contagem para o relatório) ─────────────────────────────────

const PARADAS = new Set("a o as os de da do das dos e em no na nos nas um uma para pra com por que se ao aos sempre todas todos toda todo".split(" "));
const palavras = (t: string) => new Set(normalizar(t).replace(/[^a-z0-9 ]/g, " ").split(" ").filter((w) => w.length > 2 && !PARADAS.has(w)));

export function similaridade(a: string, b: string): number {
  const A = palavras(a), B = palavras(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Quantas regras repetem outra mais nova do mesmo cliente (similaridade ≥ 0,6). Fora das três listas. */
export function contarRepetidas(regras: RegraParaRevisar[]): { total: number; exemplos: { cliente: string; velha: string; nova: string }[] } {
  const porCliente = new Map<string, RegraParaRevisar[]>();
  for (const r of regras) porCliente.set(r.clientId, [...(porCliente.get(r.clientId) ?? []), r]);
  let total = 0;
  const exemplos: { cliente: string; velha: string; nova: string }[] = [];
  for (const lista of porCliente.values()) {
    const ord = [...lista].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (let i = 0; i < ord.length; i++) {
      const nova = ord.slice(i + 1).find((o) => similaridade(ord[i].texto, o.texto) >= 0.6);
      if (nova) { total++; if (exemplos.length < 8) exemplos.push({ cliente: ord[i].cliente, velha: ord[i].texto, nova: nova.texto }); }
    }
  }
  return { total, exemplos };
}

// ── JUNTANDO ─────────────────────────────────────────────────────────────────

/**
 * Roda os três detectores. Uma regra entra num grupo só: VENCIDA e PONTUAL de certeza alta saem antes da
 * busca de contradição (não adianta escolher entre "usar verde" e uma regra que já venceu).
 */
export function analisarRegras(regras: RegraParaRevisar[], hoje: Date, fixas: InstrucaoFixa[] = []): Achado[] {
  const achados: Achado[] = [];
  const fora = new Set<string>();
  for (const r of regras) {
    const a = detectarVencida(r, hoje) ?? detectarPontual(r);
    if (!a) continue;
    achados.push(a);
    if (a.certeza === "alta") fora.add(r.id);
  }
  const jaListadas = new Set(achados.map((a) => a.ruleId));
  for (const c of detectarContradicoes(regras.filter((r) => !fora.has(r.id)), fixas)) {
    if (jaListadas.has(c.ruleId)) {
      // A regra já estava como dúvida (vencida/pontual): a contradição é sinal mais concreto, fica ela.
      const i = achados.findIndex((a) => a.ruleId === c.ruleId);
      if (achados[i].certeza === "duvida" && c.certeza === "alta") achados[i] = c;
      continue;
    }
    achados.push(c);
  }
  return achados;
}

// ── IA SÓ PARA A DÚVIDA ──────────────────────────────────────────────────────

/** Um caso para a IA: uma regra (vencida/pontual) ou um conflito inteiro (os dois lados juntos). */
export interface CasoIa { grupo: GrupoLimpeza; cliente: string; escritaEm: string; textos: string[]; motivo: string; chave: string }

export function casosParaIa(duvidas: Achado[]): CasoIa[] {
  const casos = new Map<string, CasoIa>();
  for (const a of duvidas) {
    if (a.grupo === "contradicao") {
      const chave = `${a.clientId}|${a.conflito}`;
      if (casos.has(chave)) continue;
      const lados = [a.texto, ...(a.outras ?? []).map((o) => o.texto)];
      casos.set(chave, { grupo: a.grupo, cliente: a.cliente, escritaEm: a.createdAt.slice(0, 10), textos: lados, motivo: a.motivo, chave });
    } else {
      casos.set(a.ruleId, { grupo: a.grupo, cliente: a.cliente, escritaEm: a.createdAt.slice(0, 10), textos: [a.texto], motivo: a.motivo, chave: a.ruleId });
    }
  }
  return [...casos.values()];
}

export const SCHEMA_CONFIRMACAO = {
  type: "object", additionalProperties: false, required: ["itens"],
  properties: {
    itens: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["i", "confirma", "motivo"],
        properties: {
          i: { type: "integer", description: "índice do caso" },
          confirma: { type: "boolean", description: "true se o problema apontado é real" },
          motivo: { type: "string", description: "até 15 palavras" },
        },
      },
    },
  },
} as const;

export function promptConfirmacao(casos: CasoIa[], hoje: Date): { system: string; user: string } {
  const system =
    `Você confere a memória que uma agência de marketing guarda de cada cliente: regras que os agentes de IA ` +
    `seguem ao fazer arte e legenda. O código já apontou um possível problema em cada caso; diga se é real.\n\n` +
    `Hoje é ${iso(hoje)}.\n` +
    `• vencida: a regra só valia até uma data ou evento que já passou. confirma=false se ela vale de novo ` +
    `todo ano ("sempre no Natal…") ou se a data não limita a regra.\n` +
    `• pontual: é o conserto de UMA peça (tirar algo daquela imagem, trocar o valor daquela oferta), não um ` +
    `jeito de trabalhar que vale para as próximas. confirma=false se serve para as próximas peças.\n` +
    `• contradicao: as regras do mesmo cliente não podem ser seguidas juntas. confirma=false se se ` +
    `completam (uma fala da arte e outra da legenda, uma de cada unidade da loja, uma é exceção da outra).\n\n` +
    `Na dúvida, confirma=false: tirar uma regra boa custa mais caro que deixar uma fraca.`;
  const user = casos.map((c, i) =>
    `${i}. [${c.grupo}] ${c.cliente} (escrita em ${c.escritaEm}) — apontado: ${c.motivo}\n` +
    c.textos.map((t, k) => `   ${c.textos.length > 1 ? String.fromCharCode(65 + k) + ") " : ""}${t}`).join("\n"),
  ).join("\n");
  return { system, user };
}

export type ConfirmadorIa = (casos: CasoIa[]) => Promise<{ ok: true; itens: { i: number; confirma: boolean; motivo: string }[] } | { ok: false; erro: string }>;

export interface ResultadoConfirmacao {
  /** Alta certeza + dúvidas que a IA confirmou: é o que vai para a lista de revisão. */
  finais: Achado[];
  recusadasPelaIa: Achado[];
  /** A IA não respondeu: ficam FORA da lista e aparecem no relatório como não conferidas. */
  naoConferidas: Achado[];
  erros: string[];
}

/** Confere as dúvidas com a IA, em lotes. Sem confirmador (ou ia desligada), as dúvidas ficam não conferidas. */
export async function confirmarDuvidas(achados: Achado[], confirmar: ConfirmadorIa | null, lote = 25): Promise<ResultadoConfirmacao> {
  const finais = achados.filter((a) => a.certeza === "alta");
  const duvidas = achados.filter((a) => a.certeza === "duvida");
  const res: ResultadoConfirmacao = { finais, recusadasPelaIa: [], naoConferidas: [], erros: [] };
  if (!duvidas.length) return res;
  if (!confirmar) { res.naoConferidas = duvidas; return res; }

  const casos = casosParaIa(duvidas);
  const veredito = new Map<string, { confirma: boolean; motivo: string }>();
  for (let i = 0; i < casos.length; i += lote) {
    const chunk = casos.slice(i, i + lote);
    const r = await confirmar(chunk).catch((e) => ({ ok: false as const, erro: e instanceof Error ? e.message : String(e) }));
    if (!("itens" in r)) { res.erros.push(r.erro); continue; }
    for (const it of r.itens) if (chunk[it.i]) veredito.set(chunk[it.i].chave, { confirma: it.confirma, motivo: it.motivo });
  }
  for (const a of duvidas) {
    const v = veredito.get(a.grupo === "contradicao" ? `${a.clientId}|${a.conflito}` : a.ruleId);
    if (!v) res.naoConferidas.push(a);
    else if (v.confirma) res.finais.push({ ...a, motivo: `${a.motivo} (IA: ${v.motivo})` });
    else res.recusadasPelaIa.push(a);
  }
  return res;
}

// ── RELATÓRIO ────────────────────────────────────────────────────────────────

export interface Relatorio {
  totalAtivas: number;
  porGrupo: Record<GrupoLimpeza, number>;
  /** Brigas distintas (cliente + assunto), não regras. */
  conflitos: number;
  regrasNaLista: number;
  piores: { cliente: string; total: number; ativas: number; porGrupo: Record<GrupoLimpeza, number> }[];
}

export function montarRelatorio(finais: Achado[], ativas: RegraParaRevisar[], topo = 10): Relatorio {
  const zero = (): Record<GrupoLimpeza, number> => ({ contradicao: 0, vencida: 0, pontual: 0 });
  const porGrupo = zero();
  const porCliente = new Map<string, { cliente: string; total: number; porGrupo: Record<GrupoLimpeza, number> }>();
  for (const a of finais) {
    porGrupo[a.grupo]++;
    const c = porCliente.get(a.clientId) ?? { cliente: a.cliente, total: 0, porGrupo: zero() };
    c.total++; c.porGrupo[a.grupo]++;
    porCliente.set(a.clientId, c);
  }
  const ativasPorCliente = new Map<string, number>();
  for (const r of ativas) ativasPorCliente.set(r.clientId, (ativasPorCliente.get(r.clientId) ?? 0) + 1);
  const piores = [...porCliente.entries()]
    .map(([id, c]) => ({ ...c, ativas: ativasPorCliente.get(id) ?? 0 }))
    .sort((a, b) => b.total - a.total || b.porGrupo.contradicao - a.porGrupo.contradicao || a.cliente.localeCompare(b.cliente))
    .slice(0, topo);
  const conflitos = new Set(finais.filter((a) => a.grupo === "contradicao").map((a) => `${a.clientId}|${a.conflito}`)).size;
  return { totalAtivas: ativas.length, porGrupo, conflitos, regrasNaLista: finais.length, piores };
}
