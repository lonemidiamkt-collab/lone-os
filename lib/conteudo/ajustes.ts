// lib/conteudo/ajustes.ts — o motivo de cada ajuste de arte, contado (23/12/2026). Puro: sem banco.
//
// Medido em 23/12: 70% das artes saem aprovadas na primeira versão; os outros 30% voltam com um texto solto
// ("trocar o número do rodapé", "o 2027 está cortado", "refazer"). Dá para ler, não dá para contar — e o que
// não se conta não ensina nem o time nem a IA. Aqui ficam as categorias, a causa, o pedido de classificação à
// IA e o resumo "o que mais volta neste cliente" que vai para o social (antes de pedir) e para a IA do designer.
//
// A CAUSA é o que separa o remédio: erro de produção (o pedido dizia e a arte não seguiu) se resolve com
// conferência; pedido incompleto, com um pedido melhor; cliente que mudou de ideia, com aprovação prévia.

export const CATEGORIAS_AJUSTE = [
  { id: "info_errada", rotulo: "Informação errada", dica: "preço, produto, contato, endereço, data" },
  { id: "texto", rotulo: "Texto da arte", dica: "frase, ortografia, destaque" },
  { id: "elemento", rotulo: "Elemento visual", dica: "foto, selo, pessoa, logo" },
  { id: "acabamento", rotulo: "Acabamento", dica: "cortado, cor, alinhamento, leitura" },
  { id: "marca", rotulo: "Fora da marca", dica: "paleta, fonte, estilo do cliente" },
  { id: "mudou", rotulo: "Pedido mudou", dica: "pediram algo que não estava no pedido" },
  { id: "refazer", rotulo: "Refazer do zero", dica: "a arte não serviu" },
  { id: "outro", rotulo: "Outro", dica: "" },
] as const;

export type CategoriaAjuste = (typeof CATEGORIAS_AJUSTE)[number]["id"];

export const CAUSAS_AJUSTE = [
  { id: "erro_producao", rotulo: "A arte não seguiu o pedido" },
  { id: "pedido_incompleto", rotulo: "Faltou no pedido" },
  { id: "cliente_mudou", rotulo: "O cliente mudou de ideia" },
  { id: "indefinida", rotulo: "Não dá para saber" },
] as const;

export type CausaAjuste = (typeof CAUSAS_AJUSTE)[number]["id"];

export type FonteAjuste = "social" | "cliente" | "cs";

const IDS_CATEGORIA = new Set<string>(CATEGORIAS_AJUSTE.map((c) => c.id));
const IDS_CAUSA = new Set<string>(CAUSAS_AJUSTE.map((c) => c.id));

export const rotuloCategoria = (id: string) => CATEGORIAS_AJUSTE.find((c) => c.id === id)?.rotulo ?? id;
export const rotuloCausa = (id: string) => CAUSAS_AJUSTE.find((c) => c.id === id)?.rotulo ?? id;

/** Categorias que vieram de fora (corpo da requisição, resposta da IA): só as conhecidas, sem repetir, até 3. */
export function lerCategorias(bruto: unknown): CategoriaAjuste[] {
  if (!Array.isArray(bruto)) return [];
  const vistas = new Set<string>();
  for (const v of bruto) {
    const id = String(v ?? "").trim();
    if (IDS_CATEGORIA.has(id)) vistas.add(id);
  }
  return [...vistas].slice(0, 3) as CategoriaAjuste[];
}

export function lerCausa(bruto: unknown): CausaAjuste | null {
  const id = String(bruto ?? "").trim();
  return IDS_CAUSA.has(id) ? (id as CausaAjuste) : null;
}

/** Quem pediu o ajuste, pelo nome gravado na operação. O cliente chega como "Fulano (cliente)" ou "Cliente". */
export function fonteDoAutor(autor: string | null | undefined, papel?: string | null): FonteAjuste {
  const a = String(autor ?? "").trim();
  if (/\(cliente\)$/i.test(a) || /^cliente$/i.test(a)) return "cliente";
  if (papel && papel !== "social") return "cs";
  return "social";
}

// ─── Classificação pela IA (o que ninguém classificou na hora) ────────────────

export interface AjusteParaClassificar {
  id: string;
  texto: string;
  fonte: FonteAjuste;
  /** O pedido do social ao designer, quando existe — é o que separa "faltou no pedido" de "não seguiu". */
  pedido?: string | null;
}

export const SYSTEM_CLASSIFICAR = `Você classifica pedidos de ajuste em artes de redes sociais de uma agência de marketing.
Para cada ajuste, devolva:
- categorias: de 1 a 3, só destas:
  info_errada (preço, produto, contato, telefone, endereço, data, nome errado ou faltando)
  texto (frase, ortografia, chamada, destaque, tamanho do texto)
  elemento (foto, imagem, selo, pessoa, logo, ícone a tirar, pôr ou trocar)
  acabamento (cortado, cor, contraste, alinhamento, leitura, tamanho, qualidade da imagem)
  marca (fora da paleta, fonte ou estilo do cliente)
  mudou (pediram algo novo que não estava no pedido original)
  refazer (a arte não serviu, fazer outra)
  outro (nenhuma das acima)
- causa: uma só:
  erro_producao (o pedido dizia e a arte não seguiu; erro de digitação; informação trocada)
  pedido_incompleto (a informação ou o rumo não estava no pedido)
  cliente_mudou (o cliente ou o social mudou de ideia depois de ver)
  indefinida (não dá para saber pelo texto)
- confianca: de 0 a 1.
Regras da causa (é a parte mais importante — na dúvida, indefinida):
- erro_producao só com evidência: o texto diz que estava errado ("errado", "trocado", "não é esse", "tem dois 'De'", letra cortada, texto saindo da caixa) OU diz que já tinha sido pedido ("já havia pedido", "como pedi", "conforme o pedido") OU o PEDIDO traz a informação e a arte não seguiu.
- pedido_incompleto: o ajuste traz uma informação (preço, data, nome, horário, produto) que NÃO aparece no PEDIDO.
- cliente_mudou: o texto diz que o cliente pediu/não gostou ("cliente pediu", "falaram que", "não gostei") ou troca o rumo da arte (outro estilo, tirar o que estava no pedido).
- Pedido de "mais detalhes", "mais elaborado", "mais bonito" sem nada disso: indefinida.
- Ajuste que não é sobre a arte ("sobe as outras artes", "na caixa de cima também" sem contexto): categoria outro, causa indefinida.
Compare sempre com o PEDIDO quando ele vier. Responda só o JSON.`;

export const SCHEMA_CLASSIFICAR = {
  type: "object",
  additionalProperties: false,
  required: ["itens"],
  properties: {
    itens: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "categorias", "causa", "confianca"],
        properties: {
          id: { type: "string" },
          categorias: { type: "array", items: { type: "string", enum: CATEGORIAS_AJUSTE.map((c) => c.id) } },
          causa: { type: "string", enum: CAUSAS_AJUSTE.map((c) => c.id) },
          confianca: { type: "number" },
        },
      },
    },
  },
} as const;

export const LOTE_CLASSIFICAR = 15;

/** Os ajustes viram números curtos ("1", "2"…) no prompt: id de banco não ajuda a IA e só gasta token. */
export function mensagemClassificar(itens: AjusteParaClassificar[]): { user: string; ids: string[] } {
  const ids = itens.map((i) => i.id);
  const blocos = itens.map((i, n) => {
    const pedido = (i.pedido ?? "").replace(/\s+/g, " ").trim().slice(0, 600);
    return [
      `#${n + 1} (pedido de ajuste do ${i.fonte})`,
      `AJUSTE: ${i.texto.replace(/\s+/g, " ").trim().slice(0, 800)}`,
      pedido ? `PEDIDO ORIGINAL AO DESIGNER: ${pedido}` : "PEDIDO ORIGINAL: (não registrado)",
    ].join("\n");
  });
  return { user: `Classifique os ${itens.length} ajustes. Use o número de cada um como id ("1", "2"…).\n\n${blocos.join("\n\n")}`, ids };
}

export interface Classificacao { id: string; categorias: CategoriaAjuste[]; causa: CausaAjuste; confianca: number }

/** Lê a resposta da IA de volta para os ids reais. Item sem categoria válida fica de fora (volta na próxima rodada). */
export function lerClassificacao(resposta: unknown, ids: string[]): Classificacao[] {
  const itens = (resposta as { itens?: unknown[] } | null)?.itens;
  if (!Array.isArray(itens)) return [];
  const saida: Classificacao[] = [];
  const usados = new Set<string>();
  for (const bruto of itens) {
    const r = bruto as Record<string, unknown>;
    const n = Number(String(r.id ?? "").replace(/^#/, ""));
    const id = Number.isInteger(n) && n >= 1 && n <= ids.length ? ids[n - 1] : null;
    if (!id || usados.has(id)) continue;
    const categorias = lerCategorias(r.categorias);
    if (!categorias.length) continue;
    const conf = Number(r.confianca);
    usados.add(id);
    saida.push({ id, categorias, causa: lerCausa(r.causa) ?? "indefinida", confianca: Number.isFinite(conf) ? Math.min(1, Math.max(0, conf)) : 0.5 });
  }
  return saida;
}

// ─── O que mais volta neste cliente ───────────────────────────────────────────

export interface AjusteLido {
  texto: string;
  fonte: FonteAjuste;
  categorias: string[] | null;
  causa: string | null;
  em: string;
}

export interface Aprendizado {
  pecas: number;
  /** Peças com arte entregue e sem nenhum ajuste, sobre as peças com arte. null = sem peça com arte. */
  primeira: number | null;
  ajustes: number;
  /** As categorias que mais voltam, com até 2 exemplos recentes (o do cliente primeiro). */
  top: Array<{ id: string; rotulo: string; n: number; exemplos: string[] }>;
  causas: Partial<Record<CausaAjuste, number>>;
  /** Ajustes que ninguém (nem a IA) classificou ainda. */
  semCategoria: number;
}

export function resumirAprendizado(ajustes: AjusteLido[], pecas: { comArte: number; deprimeira: number; total: number }, maxTop = 3): Aprendizado {
  const porCat = new Map<string, AjusteLido[]>();
  const causas: Partial<Record<CausaAjuste, number>> = {};
  let semCategoria = 0;
  for (const a of ajustes) {
    if (!a.categorias?.length) { semCategoria++; continue; }
    for (const c of a.categorias) porCat.set(c, [...(porCat.get(c) ?? []), a]);
    const causa = lerCausa(a.causa);
    if (causa) causas[causa] = (causas[causa] ?? 0) + 1;
  }
  const top = [...porCat.entries()]
    .filter(([id]) => id !== "outro")
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, maxTop)
    .map(([id, lista]) => {
      const ordenada = [...lista].sort((x, y) => (x.fonte === "cliente" ? 0 : 1) - (y.fonte === "cliente" ? 0 : 1) || y.em.localeCompare(x.em));
      const exemplos: string[] = [];
      for (const a of ordenada) {
        const t = a.texto.replace(/\s+/g, " ").trim();
        if (t.length < 6 || exemplos.some((e) => e.slice(0, 40) === t.slice(0, 40))) continue;
        exemplos.push(t.length > 140 ? `${t.slice(0, 137)}…` : t);
        if (exemplos.length === 2) break;
      }
      return { id, rotulo: rotuloCategoria(id), n: lista.length, exemplos };
    });
  return {
    pecas: pecas.total,
    primeira: pecas.comArte > 0 ? pecas.deprimeira / pecas.comArte : null,
    ajustes: ajustes.length,
    top,
    causas,
    semCategoria,
  };
}

/** O que conferir no pedido para cada categoria que volta (vai para a tela do social e para a IA do designer). */
const CONFERIR: Record<string, string> = {
  info_errada: "escreva no pedido o preço, o produto e o contato exatos (e qual unidade, se tiver mais de uma)",
  texto: "mande o texto da arte pronto, do jeito que deve sair",
  elemento: "diga o que entra e o que não entra na arte (foto, selo, pessoa, logo)",
  acabamento: "confira se nada ficou cortado e se dá para ler no celular",
  marca: "anexe uma arte aprovada do cliente como referência de estilo",
  mudou: "combine com o cliente o rumo da arte antes de pedir",
  refazer: "anexe referências do que o cliente gosta e do que não gosta",
};

/** Texto curto para a IA do designer e para o card. Vazio quando não há o que dizer. */
export function aprendizadoParaPrompt(a: Aprendizado): string {
  if (!a.top.length) return "";
  const linhas = a.top.map((t) => {
    const ex = t.exemplos.length ? ` — ex.: "${t.exemplos[0]}"` : "";
    return `- ${t.rotulo} (${t.n}x)${ex}. Para evitar: ${CONFERIR[t.id] ?? "confira antes de entregar"}.`;
  });
  return `O QUE MAIS VOLTA PARA AJUSTE NESTE CLIENTE (últimos meses):\n${linhas.join("\n")}`;
}

export const dicaDaCategoria = (id: string) => CONFERIR[id] ?? null;
