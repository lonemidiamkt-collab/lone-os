// lib/portal/link-cortado.ts — abrir o painel quando o link chega CORTADO (11/12/2026). Puro: sem banco, sem Next.
// O lado do servidor (cookie, banco, limite em memória) fica em lib/portal/link-cortado-servidor.ts.
// Testado em tests/portal-link-cortado-abre.test.ts.
//
// POR QUE EXISTE. Os links do painel que já estão nas mensagens antigas dos grupos de WhatsApp chegam ao servidor,
// tocados no iPhone, só com o começo do código (4, 8, 10, 12 e 18 caracteres observados). A tela "link incompleto" pedia o
// link de novo, mas reenviar link para todos os clientes não é o caminho: os links que estão nos grupos têm que
// abrir. A causa do corte não está provada, então a correção não depende dela — funciona com qualquer corte:
//
//   A) MEMÓRIA DO APARELHO: quando um link inteiro e válido abre, o aparelho guarda (cookie httpOnly só de /portal)
//      os códigos que já abriu. Chegou um pedaço que é começo de um deles → abre o link inteiro. Vale para qualquer
//      tamanho de pedaço, porque o aparelho já teve o link inteiro: não revela nada a quem não tinha.
//   B) PEDAÇO QUE SÓ UM CLIENTE TEM: com 8+ caracteres hexadecimais e exatamente UM link ativo começando por ele,
//      abre o link inteiro. Com menos de 8, nenhum ou dois candidatos: a tela de incompleto de sempre, sem dizer se
//      havia candidato. Limitado por IP e com teto geral por hora (força bruta), e desligável por
//      PORTAL_ABRIR_POR_PEDACO=off sem código novo.

/** Nome do cookie da memória do aparelho (só no caminho /portal). */
export const COOKIE_APARELHO = "lone_portal_aparelho";
/** Quantos códigos o aparelho guarda (o mais recente primeiro). 30 × 33 bytes ≈ 1 KB, bem abaixo dos 4 KB do cookie. */
export const MAX_NO_APARELHO = 30;
/** Um ano: o cliente abre o painel de vez em quando, e o link velho do grupo tem que continuar abrindo. */
export const COOKIE_APARELHO_SEGUNDOS = 365 * 24 * 60 * 60;
/** Mínimo de caracteres hexadecimais para a camada B (abaixo disso, o pedaço vira adivinhação). */
export const MINIMO_DO_PEDACO = 8;

const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

/** O código sem hífens e minúsculo (32 caracteres) — ou null se não for um UUID inteiro. */
export function codigoSemHifen(token: string | null | undefined): string | null {
  const t = (token || "").trim();
  return UUID.test(t) ? t.replace(/-/g, "").toLowerCase() : null;
}

/** 32 caracteres → UUID com hífens (o formato que o resto do portal usa). */
export function comHifens(codigo: string): string {
  const c = codigo.replace(/-/g, "").toLowerCase();
  return `${c.slice(0, 8)}-${c.slice(8, 12)}-${c.slice(12, 16)}-${c.slice(16, 20)}-${c.slice(20, 32)}`;
}

/**
 * O pedaço que chegou, comparável: sem hífens, minúsculo, só hexadecimal, menor que o código inteiro.
 * null = não é começo de código (quem chama já filtrou com pareceLinkCortado; aqui é a segunda trava).
 */
export function normalizarPedaco(pedaco: string | null | undefined): string | null {
  let t = (pedaco || "").trim();
  try { t = decodeURIComponent(t); } catch { /* fica como veio */ }
  const p = t.replace(/-/g, "").toLowerCase();
  return /^[0-9a-f]{1,31}$/.test(p) ? p : null;
}

/** Códigos (com ou sem hífens) que começam com o pedaço, na ordem em que vieram. */
export function casarPedaco(pedaco: string, tokens: readonly string[]): string[] {
  const p = normalizarPedaco(pedaco);
  if (!p) return [];
  const saida: string[] = [];
  for (const t of tokens) {
    const c = codigoSemHifen(t);
    if (c && c.startsWith(p) && !saida.includes(c)) saida.push(c);
  }
  return saida;
}

/**
 * Camada B: o ÚNICO link ativo que começa com o pedaço (UUID com hífens), ou null.
 * null quando o pedaço tem menos de 8 hexadecimais, quando nenhum casa e quando dois ou mais casam — quem chama
 * mostra a mesma tela nos três casos, para não revelar se existe candidato.
 */
export function unicoCandidato(pedaco: string, ativos: readonly string[], minimo: number = MINIMO_DO_PEDACO): string | null {
  const p = normalizarPedaco(pedaco);
  if (!p || p.length < minimo) return null;
  const achados = casarPedaco(p, ativos);
  return achados.length === 1 ? comHifens(achados[0]) : null;
}

/** Lê a lista do cookie: só códigos válidos, sem repetição, no máximo 30. Cookie estragado = lista vazia. */
export function lerListaDoAparelho(valor: string | null | undefined): string[] {
  const saida: string[] = [];
  for (const parte of (valor || "").split(".")) {
    const c = codigoSemHifen(parte);
    if (c && !saida.includes(c)) saida.push(c);
    if (saida.length >= MAX_NO_APARELHO) break;
  }
  return saida;
}

/** Põe o código na frente da lista (sai de onde estava) e corta no máximo — o mais antigo sai. */
export function lembrarNoAparelho(lista: readonly string[], token: string): string[] {
  const c = codigoSemHifen(token);
  if (!c) return lista.slice(0, MAX_NO_APARELHO);
  return [c, ...lista.filter((x) => x !== c)].slice(0, MAX_NO_APARELHO);
}

/** Valor do cookie: códigos sem hífens separados por ponto (sem vírgula, espaço nem ponto e vírgula). */
export function valorDoCookie(lista: readonly string[]): string {
  return lista.join(".");
}

/**
 * Camada A: os códigos guardados no aparelho que começam com o pedaço (UUID com hífens, o mais recente primeiro).
 * Quem chama confere cada um no banco (o cookie vem do aparelho e não é prova de nada) e abre o primeiro válido.
 */
export function candidatosDoAparelho(pedaco: string, valorCookie: string | null | undefined): string[] {
  return casarPedaco(pedaco, lerListaDoAparelho(valorCookie)).map(comHifens);
}

/** A camada B está ligada? Padrão LIGADO; desliga com PORTAL_ABRIR_POR_PEDACO=off (ou 0, false, nao, desligado). */
export function abrirPorPedacoLigado(valor: string | undefined = process.env.PORTAL_ABRIR_POR_PEDACO): boolean {
  const v = (valor || "").trim().toLowerCase();
  return !["off", "0", "false", "nao", "não", "desligado", "no"].includes(v);
}

/** Limite de resoluções por pedaço: por IP e um teto geral, na mesma janela. */
export interface LimiteDoPedaco {
  /** Conta a tentativa. `true` = pode tentar; `false` = passou do limite (mostra a tela de incompleto). */
  pode(ip: string, agora?: number): boolean;
}

interface Janela { count: number; reset: number }

/**
 * Cada tentativa pela camada B conta — acertando ou não —, para que o limite não vire um jeito de saber se o pedaço
 * casou. Quem já passou do limite do próprio IP não gasta o teto geral (um varredor não tira a vez dos clientes
 * por muito tempo sozinho). Teto de chaves: um varredor com muitos IPs não cresce o Map sem fim — se encher, os
 * IPs zeram, mas o teto geral (uma chave só) continua valendo.
 */
export function criarLimiteDoPedaco(porIp: number, teto: number, janelaMs: number, maxChaves = 20_000): LimiteDoPedaco {
  const ips = new Map<string, Janela>();
  let geral: Janela = { count: 0, reset: 0 };

  function conta(j: Janela | undefined, max: number, agora: number): { janela: Janela; passou: boolean } {
    if (!j || j.reset <= agora) return { janela: { count: 1, reset: agora + janelaMs }, passou: false };
    if (j.count >= max) return { janela: j, passou: true };
    j.count++;
    return { janela: j, passou: false };
  }

  return {
    pode(ip, agora = Date.now()) {
      if (ips.size >= maxChaves) {
        for (const [k, j] of ips) if (j.reset <= agora) ips.delete(k);
        if (ips.size >= maxChaves) ips.clear();
      }
      const doIp = conta(ips.get(ip), porIp, agora);
      ips.set(ip, doIp.janela);
      if (doIp.passou) return false;
      const g = conta(geral, teto, agora);
      geral = g.janela;
      return !g.passou;
    },
  };
}
