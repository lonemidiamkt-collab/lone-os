// lib/integracoes/casamento.ts — QUAL CONTA, PÁGINA, PERFIL OU GRUPO É DE QUAL CLIENTE (18/12/2026).
//
// Pedido do Roberto: "o sistema já tem que tentar fazer isso de forma automática: viu que a Lone Mídia tem acesso
// àquele cliente, então já tem que linkar". A descoberta (descoberta-server.ts) lista o que a Lone já acessa — contas
// de anúncio e páginas/Instagram do Business, contas sob a MCC do Google, perfis da empresa, propriedades do
// Analytics, grupos do WhatsApp — e este módulo decide, para cada cliente, o que LIGAR SOZINHO e o que SUGERIR.
//
// Errar o vínculo manda o número (ou a mensagem) de um cliente para outro. Por isso a regra é conservadora:
//   LIGA SOZINHO só quando TUDO isto vale:
//     · o casamento é forte (nome igual depois de limpar, mesmo telefone ou mesmo @ — ou nome quase igual com
//       palavra que só este cliente tem);
//     · é único dos dois lados: nenhum outro recurso parece ser deste cliente e nenhum outro cliente parece ser
//       dono deste recurso;
//     · o recurso não está ligado a NENHUM cliente (nem ex-cliente);
//     · a pessoa não recusou/desfez este par antes.
//   O resto que passa do mínimo vira SUGESTÃO, com um botão "ligar" — quem confirma é a pessoa.
//
// O nome de uma cidade aparece no de oito clientes; "Tintas" no de três. Palavra que muitos clientes têm vale pouco
// (ver `peso`). É isso que impede "Cidade Tintas" de casar com "Pedro Tintas Cidade" — e deixa
// "Marketing - Bolo Fofo (Lone mídia)" casar com "Bolo Fofo Cidade". (Exemplos inventados.)
//
// Módulo PURO (sem banco, sem rede) — testado em tests/integracoes-casamento.test.ts.

export type TipoDescobrivel = "meta" | "instagram" | "google_ads" | "perfil" | "analytics" | "whatsapp";

export const TIPOS_DESCOBRIVEIS: readonly TipoDescobrivel[] = ["meta", "instagram", "google_ads", "perfil", "analytics", "whatsapp"];

/** A partir daqui liga sozinho (se também for único e livre). */
export const PONTOS_FORTE = 85;
/** A partir daqui vira sugestão. Abaixo, não aparece. */
export const PONTOS_SUGESTAO = 55;
/** Até quantas sugestões por cliente e tipo (a melhor primeiro). */
export const MAX_SUGESTOES = 3;

export interface ClienteCasavel {
  id: string;
  /** Nome fantasia, nome e razão social — o que houver. */
  nomes: readonly (string | null | undefined)[];
  telefones?: readonly (string | null | undefined)[];
  /** O @ do Instagram que a ficha conhece (instagram_user, ig_username_cache, ig_public_username). */
  arrobas?: readonly (string | null | undefined)[];
  /** A chave já ligada, por tipo. Tipo com chave não é procurado para este cliente. */
  ligado: Partial<Record<TipoDescobrivel, string | null | undefined>>;
  /** Tipos em que este cliente só recebe sugestão, nunca ligação sozinha (ex.: Instagram só com @ público). */
  apenasSugerir?: readonly TipoDescobrivel[];
  /** false = ex-cliente/inativo: entra só como dono de recurso, nunca recebe ligação. */
  ativo?: boolean;
}

export interface Recurso {
  tipo: TipoDescobrivel;
  /** O que vai para a ficha: act_…, id do IG, 10 dígitos do Ads, locations/…, properties/…, jid do grupo. */
  chave: string;
  nome: string;
  /** Outros nomes do mesmo recurso (a conta do Analytics, a página dona do Instagram). */
  outrosNomes?: readonly string[];
  telefone?: string | null;
  /** Instagram: o @ da conta. */
  arroba?: string | null;
  /** O que a gravação precisa além da chave (login da MCC, página do Instagram…). Não entra no casamento. */
  extra?: Record<string, string | null>;
}

export interface Casamento {
  clientId: string;
  tipo: TipoDescobrivel;
  chave: string;
  nome: string;
  pontos: number;
  motivo: string;
  extra?: Record<string, string | null>;
  /** O recurso já esteve num ex-cliente — a sugestão diz de quem. */
  donoAnterior?: string;
}

export interface Dono { chave: string; clientId: string; nome: string; ativo: boolean }

// ─── Normalização ──────────────────────────────────────────────────────────────────────────────────

/** Palavras que não dizem de quem é: sufixo de empresa, conectivo, a própria Lone e o "rótulo" do recurso. */
const RUIDO = new Set([
  // empresa
  "ltda", "me", "mei", "epp", "eireli", "sa", "s/a", "cia", "comercio", "comercial", "servicos", "industria", "empresa",
  // conectivos
  "de", "da", "do", "das", "dos", "e", "&", "the", "x", "a", "o", "em", "na", "no",
  // a Lone e os rótulos que ela põe nos nomes ("LM - Cliente", "Marketing - Cliente x Lone mídia")
  "lone", "midia", "media", "lonemidia", "lm", "marketing", "mkt", "grupo", "equipe", "time", "atendimento",
  // rótulos de recurso
  "ca", "conta", "anuncio", "anuncios", "ads", "bm", "oficial", "www", "com", "br", "ga4", "site", "propriedade", "loja",
]);

/** "LM - Vale Claro Tintas (Lone mídia)" → ["vale", "claro", "tinta"]. Pura. */
export function palavras(s: string | null | undefined): string[] {
  const limpo = String(s ?? "")
    // Parêntese com a Lone some inteiro; o resto fica ("Casarão (Centro)" → "Casarão Centro").
    .replace(/\(([^)]*)\)/g, (_m, dentro: string) => (/lone|lm\b/i.test(dentro) ? " " : ` ${dentro} `))
    // Domínio no nome (propriedade do Analytics): "www.exemplo.com.br - GA4" → "exemplo".
    .replace(/\.(com|net|org|art|site|online|store|shop|app)(\.br)?\b/gi, " ").replace(/\.br\b/gi, " ")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/['’`´]/g, "").replace(/[^a-z0-9]+/g, " ");
  return limpo.split(" ")
    .filter((t) => t && !RUIDO.has(t))
    // Plural simples: "tintas" = "tinta", "pizzas" = "pizza". Só palavra longa (evita "gas" → "ga").
    .map((t) => (t.length > 4 && t.endsWith("s") ? t.slice(0, -1) : t));
}

/** As palavras grudadas: "Body Skin" e "Bodyskin" dão o mesmo "bodyskin". */
export const compacto = (s: string | null | undefined) => palavras(s).join("");

/** Os últimos 10 dígitos (DDD + número), sem o 9 extra de celular. Igual a lib/google/detectar.ts. */
export function telefoneNormalizado(s: string | null | undefined): string | null {
  let d = String(s ?? "").replace(/\D/g, "");
  if (d.startsWith("55") && d.length >= 12) d = d.slice(2);
  if (d.length === 11 && d[2] === "9") d = d.slice(0, 2) + d.slice(3);
  return d.length === 10 ? d : null;
}

/** "@Vale.Claro_Tintas_oficial" → "valeclarotintas". */
export function arrobaNormalizada(s: string | null | undefined): string {
  return String(s ?? "").toLowerCase().replace(/^@+/, "").replace(/[^a-z0-9]/g, "").replace(/oficial$/, "");
}

// ─── Peso das palavras ─────────────────────────────────────────────────────────────────────────────

/** Quantos clientes usam cada palavra (contada uma vez por cliente, juntando fantasia, nome e razão social). */
export function contarPalavras(clientes: readonly Pick<ClienteCasavel, "nomes">[]): Map<string, number> {
  const df = new Map<string, number>();
  for (const c of clientes) {
    const doCliente = new Set(c.nomes.flatMap((n) => palavras(n)));
    for (const t of doCliente) df.set(t, (df.get(t) ?? 0) + 1);
  }
  return df;
}

/**
 * Palavra de um cliente só pesa 1; de dois, 1/2. De três ou mais (a cidade, "material de construção") o peso cai com o
 * quadrado — 1/9, 1/64: ela quase não ajuda a casar, e quase não atrapalha quando sobra ("Pedro Tintas Cidade" ×
 * "LM - Pedro Tintas"). Palavra que nenhum cliente usa ("bazar", "estética"): 0,5.
 */
const peso = (df: ReadonlyMap<string, number>, t: string) => {
  const n = df.get(t) ?? 0;
  if (!n) return 0.5;
  return n <= 2 ? 1 / n : 1 / (n * n);
};

/**
 * Junta palavras vizinhas de `a` quando a junção existe em `b`: ["body","skin"] × ["bodyskin"] → ["bodyskin"].
 */
function alinhar(a: string[], b: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (let i = 0; i < a.length; i++) {
    if (i + 1 < a.length && b.has(a[i] + a[i + 1])) { out.push(a[i] + a[i + 1]); i++; }
    else out.push(a[i]);
  }
  return out;
}

/** 0–100: quanto dois nomes são o mesmo, pesando cada palavra pelo quanto ela distingue. E se há palavra rara em comum. */
export function semelhanca(nomeCliente: string, nomeRecurso: string, df: ReadonlyMap<string, number>): { pontos: number; distintivo: boolean } {
  let a = palavras(nomeCliente);
  let b = palavras(nomeRecurso);
  if (!a.length || !b.length) return { pontos: 0, distintivo: false };
  const ca = a.join(""), cb = b.join("");
  // Nome INTEIRO igual depois de limpar: distintivo por si (se outro cliente tiver o mesmo nome, ele também casa com
  // 100 e a regra de "único dos dois lados" segura a ligação).
  if (ca === cb && ca.length >= 4) return { pontos: 100, distintivo: true };
  b = alinhar(b, new Set(a));
  a = alinhar(a, new Set(b));
  const A = new Set(a), B = new Set(b);
  let inter = 0, uniao = 0, raro = false;
  for (const t of new Set([...A, ...B])) {
    const w = peso(df, t);
    uniao += w;
    if (A.has(t) && B.has(t)) {
      inter += w;
      if ((df.get(t) ?? 0) <= 2 && t.length >= 3) raro = true;
    }
  }
  return { pontos: uniao ? Math.round((inter / uniao) * 100) : 0, distintivo: raro };
}

// ─── Pontuação cliente × recurso ───────────────────────────────────────────────────────────────────

export interface Pontuacao { pontos: number; motivo: string; distintivo: boolean }

/** Quanto este recurso parece ser deste cliente. Pura. */
export function pontuar(c: ClienteCasavel, r: Recurso, df: ReadonlyMap<string, number>): Pontuacao {
  // Telefone do perfil = telefone do cliente: forte e distintivo por natureza.
  const tel = telefoneNormalizado(r.telefone);
  if (tel && (c.telefones ?? []).map(telefoneNormalizado).includes(tel)) return { pontos: 100, motivo: "mesmo telefone", distintivo: true };

  // Instagram: o @ que a ficha já conhece.
  const arroba = arrobaNormalizada(r.arroba);
  if (arroba.length >= 4) {
    if ((c.arrobas ?? []).map(arrobaNormalizada).includes(arroba)) return { pontos: 100, motivo: "mesmo @ da ficha", distintivo: true };
  }

  let melhor: Pontuacao = { pontos: 0, motivo: "", distintivo: false };
  const nomesR = [r.nome, ...(r.outrosNomes ?? [])].filter(Boolean);
  for (const nc of c.nomes) {
    if (!nc) continue;
    for (const nr of nomesR) {
      const s = semelhanca(nc, nr, df);
      if (s.pontos > melhor.pontos || (s.pontos === melhor.pontos && s.distintivo && !melhor.distintivo)) {
        melhor = { pontos: s.pontos, distintivo: s.distintivo, motivo: s.pontos === 100 ? "mesmo nome" : `nome parecido (${s.pontos}%)` };
      }
    }
    // @ igual ao nome do cliente ("valeclarotintas" = "Vale Claro Tintas").
    if (arroba.length >= 5 && compacto(nc) === compacto(arroba) && 95 > melhor.pontos) {
      melhor = { pontos: 95, motivo: "@ igual ao nome", distintivo: true };
    }
  }
  return melhor;
}

// ─── A decisão: liga sozinho × sugere ──────────────────────────────────────────────────────────────

export interface EntradaDecisao {
  tipo: TipoDescobrivel;
  /** TODOS os clientes (ativos e ex-clientes): os ativos sem vínculo recebem; todos contam como concorrentes e donos. */
  clientes: readonly ClienteCasavel[];
  recursos: readonly Recurso[];
  /** Pares que a pessoa recusou ou desfez — não voltam nem como sugestão. Formato `${clientId}|${chave}`. */
  recusas?: ReadonlySet<string>;
  /** Nome de cada cliente, para a frase do dono anterior. */
  nomeDe?: (clientId: string) => string;
}

export const chaveRecusa = (clientId: string, chave: string) => `${clientId}|${chave}`;

/**
 * Para cada cliente ativo SEM vínculo deste tipo: o que ligar sozinho (`automaticos`) e o que sugerir (`sugestoes`).
 * Nunca toca em quem já tem vínculo. Pura (testada).
 */
export function decidir(e: EntradaDecisao): { automaticos: Casamento[]; sugestoes: Casamento[] } {
  const { tipo } = e;
  const df = contarPalavras(e.clientes);
  const recusas = e.recusas ?? new Set<string>();
  const nomeDe = e.nomeDe ?? ((id: string) => id);

  // De quem é cada recurso hoje (qualquer cliente, ativo ou não).
  const donos = new Map<string, ClienteCasavel[]>();
  for (const c of e.clientes) {
    const k = c.ligado[tipo];
    if (k) donos.set(k, [...(donos.get(k) ?? []), c]);
  }

  // Todos os pares plausíveis (para contar concorrentes), inclusive de quem já tem vínculo.
  type Par = { c: ClienteCasavel; r: Recurso; p: Pontuacao };
  const plausiveis: Par[] = [];
  const recursos = [...new Map(e.recursos.filter((r) => r.tipo === tipo && r.chave).map((r) => [r.chave, r])).values()];
  for (const r of recursos) {
    for (const c of e.clientes) {
      if (c.ativo === false) continue;
      const p = pontuar(c, r, df);
      if (p.pontos >= PONTOS_SUGESTAO && p.distintivo) plausiveis.push({ c, r, p });
    }
  }
  const porCliente = new Map<string, Par[]>();
  const porRecurso = new Map<string, Par[]>();
  for (const x of plausiveis) {
    porCliente.set(x.c.id, [...(porCliente.get(x.c.id) ?? []), x]);
    porRecurso.set(x.r.chave, [...(porRecurso.get(x.r.chave) ?? []), x]);
  }

  const automaticos: Casamento[] = [];
  const sugestoes: Casamento[] = [];
  for (const c of e.clientes) {
    if (c.ativo === false || c.ligado[tipo]) continue;
    const meus = (porCliente.get(c.id) ?? [])
      .filter((x) => !recusas.has(chaveRecusa(c.id, x.r.chave)))
      // Recurso de outro cliente ATIVO não é oferecido (seria transferência — isso se faz na ficha, com aviso).
      .filter((x) => !(donos.get(x.r.chave) ?? []).some((d) => d.ativo !== false))
      .sort((a, b) => b.p.pontos - a.p.pontos);
    if (!meus.length) continue;

    const [top] = meus;
    const doDono = donos.get(top.r.chave) ?? [];
    const outrosClientes = (porRecurso.get(top.r.chave) ?? []).filter((x) => x.c.id !== c.id);
    const outrosRecursos = (porCliente.get(c.id) ?? []).filter((x) => x.r.chave !== top.r.chave);
    const liga = top.p.pontos >= PONTOS_FORTE
      && doDono.length === 0
      && outrosClientes.length === 0
      && outrosRecursos.length === 0
      && !(c.apenasSugerir ?? []).includes(tipo);

    const montar = (x: Par): Casamento => {
      const antes = donos.get(x.r.chave) ?? [];
      return {
        clientId: c.id, tipo, chave: x.r.chave, nome: x.r.nome, pontos: x.p.pontos, motivo: x.p.motivo,
        ...(x.r.extra ? { extra: x.r.extra } : {}),
        ...(antes.length ? { donoAnterior: antes.map((d) => `${nomeDe(d.id)} (ex-cliente)`).join(", ") } : {}),
      };
    };
    if (liga) automaticos.push(montar(top));
    else sugestoes.push(...meus.slice(0, MAX_SUGESTOES).map(montar));
  }
  return { automaticos, sugestoes };
}

/** Por que não ligou sozinho — a frase da sugestão na tela. Pura. */
export function porQueSugestao(s: Pick<Casamento, "pontos" | "donoAnterior">, totalDoCliente: number): string {
  if (s.donoAnterior) return `já esteve em ${s.donoAnterior}`;
  if (totalDoCliente > 1) return "há mais de uma opção parecida";
  if (s.pontos < PONTOS_FORTE) return "nome parecido, não igual";
  return "outro cliente também casa com este nome";
}
