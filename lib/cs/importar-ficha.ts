// lib/cs/importar-ficha.ts — transforma a ficha lida do Instagram (briefings-lone-os-v2.json, carteiras do Carlos e
// do Thiago, 22/12/2026) no que gravar no cadastro, SEM decidir sozinho o que diverge.
//
// Regras do Roberto para esta importação:
//  · não duplicar regra nem apagar o que já existe;
//  · se o material divergir do cadastro, mostrar os dois e não escolher (fica em `divergencias`; só entra com escolha);
//  · contato listado em pendências não é fato;
//  · as legendas publicadas têm vícios: entram guardadas, DESLIGADAS; os modelos do guia (padrão Lone) entram aprovados;
//  · cliente arquivado não entra (a rota recusa); cliente de saída marcada só entra com ok.
//
// Puro (tests/importar-ficha.test.ts). Quem lê e grava é app/api/admin/importar-fichas/route.ts.

export interface FichaDoMaterial {
  cliente: string;
  instagram?: string | null;
  social_media?: string | null;
  instagram_lido?: boolean;
  briefing?: Record<string, unknown>;
  ficha_guia_legendas?: { voz?: string; contato?: string; abre?: string; estrutura?: string[] };
  regras_para_cs_client_rules?: Array<{ texto: string; escopo?: string }>;
  legendas_exemplo?: {
    publicadas?: Array<{ data?: string; formato?: string; curtidas?: number; texto: string }>;
    modelo_produto?: string;
    modelo_institucional?: string;
  };
  assuntos?: Record<string, number>;
  pendencias?: string[];
}

/** Campo do briefing onde material e cadastro discordam: a escolha é de uma pessoa. */
export interface Divergencia { campo: string; cadastro: unknown; material: unknown }

export interface PlanoDeImportacao {
  cliente: string;
  /** Esperar ok: o cliente está de saída. */
  bloqueio?: string;
  /** Colunas da nova versão do briefing (só as que entram SEM conflito ou com escolha). */
  briefing: Record<string, unknown>;
  divergencias: Divergencia[];
  /** Campos em que o cadastro e o material foram SOMADOS (listas) ou juntados (textos). */
  unidos: string[];
  regrasNovas: Array<{ texto: string; escopo: string }>;
  regrasRepetidas: string[];
  modelos: Array<{ tipo: "produto" | "institucional" | "publicada"; texto: string; origem: "guia" | "publicada"; aprovado: boolean; publicado_em?: string | null; formato?: string | null; curtidas?: number | null }>;
  /** O briefing novo é igual ao atual em tudo que entraria: não precisa de versão nova. */
  semMudanca: boolean;
}

const A_CONFIRMAR = /a confirmar|conferir|confirmar/i;
const TONS = new Set(["formal", "informal", "divertido", "tecnico", "misto"]);
const PESSOAS = new Set(["voce", "voces", "tu", "a_gente"]);

const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const palavras = (s: string) => new Set(semAcento(s).replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((p) => p.length > 2));

/** A mesma lição: texto igual, um contém o outro, ou 70% das palavras em comum. */
export function mesmaRegra(a: string, b: string): boolean {
  const na = semAcento(a).replace(/\s+/g, " ").trim();
  const nb = semAcento(b).replace(/\s+/g, " ").trim();
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const pa = palavras(a), pb = palavras(b);
  if (pa.size < 3 || pb.size < 3) return false;
  const comuns = [...pa].filter((p) => pb.has(p)).length;
  return comuns / Math.min(pa.size, pb.size) >= 0.7;
}

// Tetos do formulário (lib/schemas/briefing.ts): a versão importada continua salvável pelo form.
const LIMITE_LISTA: Record<string, number> = {
  produtos: 50, publico_alvo: 20, dores: 20, ganchos: 20, ctas: 15, hashtags_padrao: 30, palavras_proibidas: 50, elementos_evitar: 20,
};
const LIMITE_TEXTO: Record<string, number> = {
  resumo_estrategico: 2000, posicionamento: 1000, observacoes_estrategicas: 2000, observacoes_internas: 2000,
};
export const MARCA_LEITURA = "[Leitura do Instagram, 22/12/2026]";

/** Soma duas listas: a do cadastro primeiro, depois o que o material traz de novo (sem repetir). */
export function unirListas(cadastro: readonly string[], material: readonly string[], teto: number): string[] {
  const out = [...cadastro];
  const chave = (x: string) => semAcento(x).replace(/[^\p{L}\p{N}#]+/gu, " ").trim();
  for (const item of material) {
    const k = chave(item);
    if (!k || out.some((o) => { const ko = chave(o); return ko === k || ko.includes(k) || k.includes(ko); })) continue;
    if (out.length >= teto) break;
    out.push(item);
  }
  return out;
}

/** Junta dois textos: o do cadastro e, marcada, a leitura nova — se ela já não estiver lá. */
export function juntarTextos(cadastro: string, material: string, teto: number): string {
  if (cadastro.includes(MARCA_LEITURA) || semAcento(cadastro).includes(semAcento(material))) return cadastro;
  const junto = `${cadastro.trim()}\n\n${MARCA_LEITURA} ${material.trim()}`;
  return junto.length <= teto ? junto : junto.slice(0, teto - 1) + "…";
}

const lista = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x ?? "").trim()).filter(Boolean) : []);
const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const igual = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// "[Informações não fornecidas]" e parecidos, que o onboarding gravou no lugar do contato, contam como vazio.
const PLACEHOLDER = /n[aã]o fornecid|informa[cç][oõ]es n[aã]o|^\s*\[?\s*(contato:?)?\s*\(?\s*(a confirmar|sem contato)\s*\)?\]?\s*$/i;
const vazio = (v: unknown) => v == null || (typeof v === "string" && (!v.trim() || PLACEHOLDER.test(v))) || (Array.isArray(v) && !v.length);

export interface DecisoesDaImportacao {
  /** Campo divergente → "material" troca, "cadastro" mantém. */
  escolhas?: Readonly<Record<string, "material" | "cadastro">>;
  /** Valor confirmado por outra fonte (ex.: telefone conferido nos anúncios da Meta). Vale mais que os dois. */
  fixar?: Readonly<Record<string, unknown>>;
  /**
   * O cliente está de saída: a data (AAAA-MM-DD) ou "a confirmar". Quem preenche é a rota, pelo
   * desligamento aberto no cadastro ou pela lista "esperar ok" da chamada — nunca pelo nome no código.
   */
  saida?: string | null;
  /** Ok explícito para importar um cliente que está de saída. */
  importarMesmoAssim?: boolean;
}

/**
 * O plano de importação de UM cliente.
 * `atual` = a versão atual do briefing (ou null); `regrasAtivas` = textos das regras ativas do cliente.
 */
export function planejarImportacao(
  m: FichaDoMaterial,
  atual: Record<string, unknown> | null,
  regrasAtivas: readonly string[],
  decisoes: DecisoesDaImportacao = {},
): PlanoDeImportacao {
  const escolhas = decisoes.escolhas ?? {};
  const fixar = decisoes.fixar ?? {};
  const nome = m.cliente.trim();
  const vazioPlano = { cliente: nome, briefing: {}, divergencias: [], unidos: [], regrasNovas: [], regrasRepetidas: [], modelos: [], semMudanca: true };
  if (decisoes.saida && !decisoes.importarMesmoAssim) {
    const quando = /^\d{4}-\d{2}-\d{2}$/.test(decisoes.saida) ? decisoes.saida.split("-").reverse().join("/") : decisoes.saida;
    return { ...vazioPlano, bloqueio: `Cliente de saída (${quando}): importar só com ok.` };
  }

  const b = m.briefing ?? {};
  const g = m.ficha_guia_legendas ?? {};
  const contatoMaterial = texto(g.contato) ?? texto(b.contato);
  const contatoConfirmado = typeof fixar.contato === "string" && fixar.contato.trim()
    ? fixar.contato.trim()
    : contatoMaterial && !A_CONFIRMAR.test(contatoMaterial) ? contatoMaterial : null;

  // O que o material propõe, já no formato das colunas.
  const proposto: Record<string, unknown> = {
    resumo_estrategico: texto(b.resumo_estrategico),
    posicionamento: texto(b.posicionamento),
    produtos: lista(b.produtos),
    publico_alvo: lista(b.publico_alvo),
    dores: lista(b.dores),
    ganchos: lista(b.ganchos),
    ctas: lista(b.ctas),
    elementos_evitar: lista(b.elementos_evitar),
    hashtags_padrao: lista(b.hashtags_padrao),
    palavras_proibidas: lista(b.palavras_proibidas),
    tom_voz: TONS.has(String(b.tom_voz)) ? b.tom_voz : null,
    pessoa_verbal: PESSOAS.has(String(b.pessoa_verbal)) ? b.pessoa_verbal : null,
    usa_emoji: typeof b.usa_emoji === "boolean" ? b.usa_emoji : null,
    paleta_cores: Array.isArray(b.paleta_cores)
      ? (b.paleta_cores as Array<{ hex?: string; nome?: string }>).filter((c) => /^#[0-9A-Fa-f]{6}$/.test(String(c?.hex)) && texto(c?.nome)).map((c) => ({ hex: String(c.hex).toUpperCase(), nome: String(c.nome).slice(0, 50) }))
      : [],
    observacoes_estrategicas: texto(b.observacoes_estrategicas),
    observacoes_internas: texto(b.observacoes_internas),
    contato: contatoConfirmado,
  };
  // Campos que são do material por natureza (não existiam no cadastro): entram sem conflito.
  const doMaterial: Record<string, unknown> = {
    ficha_legenda: { voz: texto(g.voz), abre: texto(g.abre), estrutura: lista(g.estrutura), fecho: contatoConfirmado },
    pendencias: lista(m.pendencias),
    assuntos: m.assuntos && typeof m.assuntos === "object" ? m.assuntos : null,
  };

  const briefing: Record<string, unknown> = {};
  const divergencias: Divergencia[] = [];
  const unidos: string[] = [];
  for (const [campo, valor] of Object.entries(proposto)) {
    if (campo in fixar) { if (!igual(atual?.[campo], fixar[campo])) briefing[campo] = fixar[campo]; continue; }
    if (vazio(valor)) continue;                        // o material não diz nada: mantém o cadastro
    const noCadastro = atual?.[campo];
    if (vazio(noCadastro) || igual(noCadastro, valor)) { briefing[campo] = valor; continue; }
    // Lista: soma, sem repetir e sem apagar o que o cadastro tem (o onboarding sabe coisas que o Instagram não mostra).
    if (campo in LIMITE_LISTA) {
      const soma = unirListas(lista(noCadastro), lista(valor), LIMITE_LISTA[campo]);
      if (!igual(soma, noCadastro)) { briefing[campo] = soma; unidos.push(campo); }
      continue;
    }
    // Texto: mantém o do cadastro e acrescenta a leitura do Instagram, marcada.
    if (campo in LIMITE_TEXTO) {
      const junto = juntarTextos(String(noCadastro), String(valor), LIMITE_TEXTO[campo]);
      if (junto !== noCadastro) { briefing[campo] = junto; unidos.push(campo); }
      continue;
    }
    // Fato (contato, tom, pessoa verbal, emoji, cores): conflito de verdade — só com escolha.
    const escolha = escolhas[campo];
    if (escolha === "material") briefing[campo] = valor;
    else if (escolha !== "cadastro") divergencias.push({ campo, cadastro: noCadastro, material: valor });
  }
  for (const [campo, valor] of Object.entries(doMaterial)) if (!vazio(valor)) briefing[campo] = valor;

  // Regras: só as que ainda não existem (nem entre si).
  const regrasNovas: Array<{ texto: string; escopo: string }> = [];
  const regrasRepetidas: string[] = [];
  for (const r of m.regras_para_cs_client_rules ?? []) {
    const t = texto(r.texto);
    if (!t) continue;
    if ([...regrasAtivas, ...regrasNovas.map((x) => x.texto)].some((ex) => mesmaRegra(ex, t))) { regrasRepetidas.push(t); continue; }
    regrasNovas.push({ texto: t.slice(0, 500), escopo: ["social", "arte", "sempre"].includes(String(r.escopo)) ? String(r.escopo) : "social" });
  }

  const ex = m.legendas_exemplo ?? {};
  const modelos: PlanoDeImportacao["modelos"] = [];
  if (texto(ex.modelo_produto)) modelos.push({ tipo: "produto", texto: texto(ex.modelo_produto)!, origem: "guia", aprovado: true });
  if (texto(ex.modelo_institucional)) modelos.push({ tipo: "institucional", texto: texto(ex.modelo_institucional)!, origem: "guia", aprovado: true });
  for (const p of ex.publicadas ?? []) {
    const t = texto(p.texto);
    if (t && t.length >= 10) modelos.push({ tipo: "publicada", texto: t.slice(0, 3000), origem: "publicada", aprovado: false, publicado_em: texto(p.data), formato: texto(p.formato), curtidas: typeof p.curtidas === "number" ? p.curtidas : null });
  }

  const semMudanca = Object.entries(briefing).every(([k, v]) => igual(atual?.[k], v));
  return { cliente: nome, briefing, divergencias, unidos, regrasNovas, regrasRepetidas, modelos, semMudanca };
}
