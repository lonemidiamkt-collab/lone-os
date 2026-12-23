// lib/conteudo/hashtags.ts — Hashtags e emojis na legenda do post solto (aba Programar, 23/12/2026). Puro.
//
// As hashtags sugeridas vêm do que o cliente já tem: as padrão da ficha (client_briefings.hashtags_padrao) e as que
// mais aparecem nas legendas recentes dele. Clicar põe (ou tira) a hashtag do bloco de hashtags no fim da legenda.

/** Hashtag do Instagram: # + letras (com acento), números e _. */
const RE_TAG = /#[\p{L}\p{N}_]+/gu;

export const normalizarTag = (t: string) => {
  const s = t.trim().replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
  return s ? `#${s}` : "";
};
const chave = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export function extrairHashtags(texto: string | null | undefined): string[] {
  return [...(texto ?? "").matchAll(RE_TAG)].map((m) => m[0]);
}

export const temHashtag = (legenda: string, tag: string) => extrairHashtags(legenda).some((t) => chave(t) === chave(tag));

/** As da ficha primeiro (na ordem dela); depois as mais usadas nas legendas, sem repetir. */
export function hashtagsDoCliente(p: { daFicha: readonly string[]; legendas: readonly string[]; max?: number }): { daFicha: string[]; usadas: string[] } {
  const vistas = new Set<string>();
  const daFicha: string[] = [];
  for (const t of p.daFicha.flatMap((x) => x.split(/[\s,;]+/)).map(normalizarTag)) {
    if (t && !vistas.has(chave(t))) { vistas.add(chave(t)); daFicha.push(t); }
  }
  const conta = new Map<string, { tag: string; n: number }>();
  for (const l of p.legendas) {
    for (const t of new Set(extrairHashtags(l))) {
      const k = chave(t);
      if (vistas.has(k)) continue;
      const atual = conta.get(k);
      conta.set(k, { tag: atual?.tag ?? t, n: (atual?.n ?? 0) + 1 });
    }
  }
  const usadas = [...conta.values()].sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag)).slice(0, p.max ?? 15).map((x) => x.tag);
  return { daFicha, usadas };
}

/** Põe a hashtag no fim (na linha de hashtags, ou numa linha nova separada do texto) ou tira, se já está. */
export function alternarHashtag(legenda: string, tag: string): string {
  const t = normalizarTag(tag);
  if (!t) return legenda;
  if (temHashtag(legenda, t)) {
    // Tira a forma que está no texto (pode ter outra caixa ou acento) e arruma os espaços que sobraram.
    const sem = legenda.replace(RE_TAG, (m) => (chave(m) === chave(t) ? "\u0000" : m));
    return sem.replace(/[ \t]*\u0000[ \t]*/g, " ").replace(/^[ \t]+|[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trimEnd();
  }
  const corpo = legenda.trimEnd();
  if (!corpo) return t;
  const ultima = corpo.split("\n").at(-1) ?? "";
  const linhaDeTags = ultima.trim() !== "" && ultima.replace(RE_TAG, "").trim() === "";
  return linhaDeTags ? `${corpo} ${t}` : `${corpo}\n\n${t}`;
}

/** Insere no cursor (ou no lugar da seleção) e diz onde o cursor fica. */
export function inserirNoCursor(texto: string, inicio: number, fim: number, trecho: string): { texto: string; cursor: number } {
  const a = Math.max(0, Math.min(inicio, texto.length));
  const b = Math.max(a, Math.min(fim, texto.length));
  return { texto: texto.slice(0, a) + trecho + texto.slice(b), cursor: a + trecho.length };
}

/** Emojis mais usados em post de comércio local, por grupo. Sem biblioteca: lista curta e rápida de achar. */
export const EMOJIS: readonly { grupo: string; itens: readonly string[] }[] = [
  { grupo: "Destaque", itens: ["✨", "🔥", "⭐", "✅", "📌", "👉", "👇", "⚡", "💥", "🎯", "🆕", "❗"] },
  { grupo: "Rostos e gestos", itens: ["😍", "😊", "😉", "🤩", "😎", "🥰", "😱", "🤔", "🙌", "👏", "🤝", "💪", "🙏", "❤️", "💙", "💛"] },
  { grupo: "Comércio", itens: ["🛒", "🛍️", "💰", "💸", "🏷️", "🎁", "📦", "🚚", "📍", "📞", "📲", "💬", "🕒", "🏠", "🔧", "🧱"] },
  { grupo: "Datas", itens: ["🎄", "🎅", "🎉", "🥂", "🎆", "💐", "🌹", "👩", "👨", "🧒", "☀️", "🌊", "🌴", "🍂", "❄️", "🎂"] },
];
