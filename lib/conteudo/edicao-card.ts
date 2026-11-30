// lib/conteudo/edicao-card.ts — salvar o card sem apagar o que outra pessoa escreveu (Onda 2, 2.1).
//
// O DEFEITO (25/11/2026). "Salvar alterações" mandava TODOS os campos do jeito que estavam quando o
// card abriu. O cliente pedia um ajuste no meio (que entra no briefing) e o social, que só tinha
// mexido na legenda, regravava o briefing antigo por cima. Ninguém via: a tela dizia "Salvo!".
//
// A REGRA. A tela manda só o que a pessoa mudou e, junto, o valor que ela tinha visto em cada um
// desses campos (a BASE). O servidor compara com o que está no banco AGORA: igual à base, grava;
// diferente, outra pessoa mexeu no mesmo campo — devolve 409 com as duas versões e quem está na tela
// escolhe. É por campo de propósito: pelo `updated_at` do card inteiro, mover de etapa ou anexar arte
// já contaria como conflito e o aviso viraria ruído. (O `updated_at` trava a gravação, no servidor.)

/** Campos que a pessoa escreve no card aberto. */
export const CAMPOS_DA_EDICAO = ["title", "dueDate", "briefing", "caption", "hashtags", "observations"] as const;
export type CampoDaEdicao = (typeof CAMPOS_DA_EDICAO)[number];
export type ValoresDoCard = Record<CampoDaEdicao, string>;

export const ROTULO_DO_CAMPO: Record<CampoDaEdicao, string> = {
  title: "título", dueDate: "data de postagem", briefing: "briefing",
  caption: "legenda", hashtags: "hashtags", observations: "observações",
};

/** Campos em que "juntar as duas versões" faz sentido. */
export const CAMPOS_QUE_JUNTAM: readonly CampoDaEdicao[] = ["briefing", "caption", "hashtags", "observations"];

const COLUNA: Record<CampoDaEdicao, string> = {
  title: "title", dueDate: "due_date", briefing: "briefing",
  caption: "caption", hashtags: "hashtags", observations: "observations",
};

/** null, undefined e "" são a mesma coisa; quebra de linha do Windows e espaço nas pontas não contam. */
export function igualarTexto(v: unknown): string {
  return v == null ? "" : String(v).replace(/\r\n/g, "\n").trim();
}

export function mesmoTexto(a: unknown, b: unknown): boolean {
  return igualarTexto(a) === igualarTexto(b);
}

/** Os valores editáveis do card, como a tela os guarda. */
export function valoresDoCard(card: Partial<Record<CampoDaEdicao, string | null | undefined>>): ValoresDoCard {
  return Object.fromEntries(CAMPOS_DA_EDICAO.map((c) => [c, card[c] ?? ""])) as ValoresDoCard;
}

/** Os campos que a pessoa mudou em relação ao que viu. */
export function camposMudados(atual: ValoresDoCard, base: ValoresDoCard): CampoDaEdicao[] {
  return CAMPOS_DA_EDICAO.filter((c) => !mesmoTexto(atual[c], base[c]));
}

/**
 * O corpo do salvar: só o que mudou (campo apagado vai como null, senão o valor antigo ficava no
 * banco) e a base de cada um. Título em branco não vai: card sem título não existe.
 */
export function corpoDoSalvar(atual: ValoresDoCard, base: ValoresDoCard): {
  updates: Partial<Record<CampoDaEdicao, string | null>>;
  base: Partial<Record<CampoDaEdicao, string | null>>;
} {
  const updates: Partial<Record<CampoDaEdicao, string | null>> = {};
  const antes: Partial<Record<CampoDaEdicao, string | null>> = {};
  for (const c of camposMudados(atual, base)) {
    if (c === "title" && !atual.title.trim()) continue;
    updates[c] = atual[c].trim() ? (c === "title" ? atual[c].trim() : atual[c]) : null;
    antes[c] = base[c].trim() ? base[c] : null;
  }
  return { updates, base: antes };
}

/**
 * O card mudou no servidor enquanto a tela estava aberta: o campo que a pessoa NÃO tocou acompanha;
 * o que ela está escrevendo fica como está, com a base antiga (o salvar acusa o conflito).
 */
export function acompanharServidor(
  atual: ValoresDoCard, base: ValoresDoCard, servidor: ValoresDoCard,
): { atual: ValoresDoCard; base: ValoresDoCard; mudouPorFora: CampoDaEdicao[] } {
  const novoAtual = { ...atual };
  const novaBase = { ...base };
  const mudouPorFora: CampoDaEdicao[] = [];
  for (const c of CAMPOS_DA_EDICAO) {
    if (mesmoTexto(servidor[c], base[c])) continue;
    if (mesmoTexto(atual[c], base[c]) || mesmoTexto(atual[c], servidor[c])) {
      novoAtual[c] = servidor[c];
      novaBase[c] = servidor[c];
    } else mudouPorFora.push(c);
  }
  return { atual: novoAtual, base: novaBase, mudouPorFora };
}

// ─── Servidor ────────────────────────────────────────────────────────────────

export interface CampoEmConflito { campo: CampoDaEdicao; seu: string; atual: string }

/** Colunas que precisam ser lidas para conferir a base. */
export function colunasDaBase(base: unknown): string[] {
  return camposDaBase(base).map((c) => COLUNA[c]);
}

function camposDaBase(base: unknown): CampoDaEdicao[] {
  if (!base || typeof base !== "object") return [];
  return CAMPOS_DA_EDICAO.filter((c) => c in (base as Record<string, unknown>));
}

/** Campos que mudaram no banco desde que a pessoa abriu — e não para o mesmo texto que ela quer. */
export function conflitosDaEdicao(
  base: unknown, novos: Record<string, unknown>, doBanco: Record<string, unknown>,
): CampoEmConflito[] {
  const b = base as Record<string, unknown>;
  return camposDaBase(base).flatMap((campo) => {
    const coluna = COLUNA[campo];
    if (!(coluna in novos)) return []; // só confere o que vai ser gravado
    const atual = doBanco[coluna];
    if (mesmoTexto(atual, b[campo]) || mesmoTexto(atual, novos[coluna])) return [];
    return [{ campo, seu: igualarTexto(novos[coluna]), atual: igualarTexto(atual) }];
  });
}

export function fraseDoConflito(conflitos: readonly CampoEmConflito[]): string {
  const nomes = conflitos.map((c) => ROTULO_DO_CAMPO[c.campo]);
  const lista = nomes.length > 1 ? `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}` : nomes[0];
  return `Outra pessoa mudou ${lista} deste card enquanto você editava. Escolha qual versão fica.`;
}

// ─── A escolha ───────────────────────────────────────────────────────────────

export type Escolha = "minha" | "atual" | "juntar";

/** O texto que fica no campo conforme a escolha. Juntar: o que está no card primeiro, o seu depois. */
export function textoDaEscolha(c: CampoEmConflito, escolha: Escolha): string {
  if (escolha === "atual") return c.atual;
  if (escolha === "minha") return c.seu;
  return [c.atual, c.seu].filter(Boolean).join(c.campo === "hashtags" ? " " : "\n\n");
}

/** Erro que o store lança quando o servidor devolveu as duas versões. */
export class ConflitoDeEdicao extends Error {
  constructor(message: string, readonly conflitos: CampoEmConflito[]) {
    super(message);
    this.name = "ConflitoDeEdicao";
  }
}
