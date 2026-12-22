// lib/conteudo/conferir-legenda.ts — confere a legenda ANTES de programar, por regra fixa (sem IA).
//
// Pedido do Roberto (22/12/2026), depois da leitura de 45 perfis: asteriscos de formatação (**assim**)
// saíram publicados em 20 das 23 contas de uma carteira; telefone de um cliente saiu na arte de outro;
// modelo com "[PREÇO DA ARTE]" não pode ir ao ar; e a mesma abertura se repete semana após semana.
// A revisão por IA (lib/cs/revisao-post.ts) continua existindo — esta é a rede barata, que roda
// sempre e não erra o óbvio.
//
// Regra pura (tests/conferir-legenda.test.ts). Quem monta a entrada é lib/conteudo/conferir-legenda-server.ts.

export type Nivel = "erro" | "aviso" | "ok";

export interface ItemConferencia {
  codigo: "asteriscos" | "colchetes" | "contato" | "telefone_alheio" | "telefone_fora_da_ficha" | "palavra_proibida" | "abertura_repetida";
  nivel: Nivel;
  texto: string;
}

export interface EntradaConferencia {
  legenda: string;
  /** O fecho da ficha (endereço · telefone). Vazio = a ficha não tem contato. */
  contato?: string | null;
  palavrasProibidas?: readonly string[];
  /** Telefones de OUTROS clientes: nome → telefones. Pega o número trocado entre clientes/unidades. */
  telefonesDeOutros?: ReadonlyArray<{ cliente: string; telefones: readonly string[] }>;
  /** Primeiras linhas das últimas legendas do cliente, da mais recente para a mais antiga. */
  aberturasRecentes?: readonly string[];
}

export interface ResultadoConferencia {
  itens: ItemConferencia[];
  /** Há algo que não pode ir ao ar como está. */
  temErro: boolean;
}

const RE_TELEFONE = /\(?\b\d{2}\)?[\s.-]?(?:9[\s.]?)?\d{4}[\s.-]?\d{4}\b/g;

/** Os 8 últimos dígitos: igualam "(22) 99999-1234", "22999991234" e "99999 1234". */
export function chaveTelefone(t: string): string {
  const d = t.replace(/\D/g, "");
  return d.length >= 8 ? d.slice(-8) : "";
}

export function telefonesDoTexto(s: string | null | undefined): string[] {
  if (!s) return [];
  return [...new Set((s.match(RE_TELEFONE) ?? []).map(chaveTelefone).filter(Boolean))];
}

const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function palavrasIniciais(linha: string, n: number): string[] {
  return semAcento(linha)
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, n);
}

/** Primeira linha com texto (pula linhas só de emoji/vazias). */
export function primeiraLinha(legenda: string): string {
  for (const l of legenda.split(/\r?\n/)) {
    if (palavrasIniciais(l, 1).length) return l.trim();
  }
  return "";
}

/** Duas aberturas "iguais": mesmas 3 primeiras palavras, ou 60% das 8 primeiras em comum. */
export function aberturasParecidas(a: string, b: string): boolean {
  const pa = palavrasIniciais(a, 8);
  const pb = palavrasIniciais(b, 8);
  if (pa.length < 3 || pb.length < 3) return false;
  if (pa.slice(0, 3).join(" ") === pb.slice(0, 3).join(" ")) return true;
  const sa = new Set(pa);
  const comuns = [...new Set(pb)].filter((p) => sa.has(p)).length;
  return comuns / Math.max(sa.size, new Set(pb).size) >= 0.6;
}

function contemPalavra(texto: string, palavra: string): boolean {
  const p = semAcento(palavra).trim();
  if (!p) return false;
  const esc = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}($|[^\\p{L}\\p{N}])`, "u").test(semAcento(texto));
}

export function conferirLegenda(e: EntradaConferencia): ResultadoConferencia {
  const itens: ItemConferencia[] = [];
  const texto = e.legenda ?? "";

  // 1. Asteriscos de formatação: no Instagram aparecem como asterisco, não como negrito.
  const asteriscos = (texto.match(/\*\*/g) ?? []).length;
  const soltos = (texto.replace(/\*\*/g, "").match(/\*/g) ?? []).length;
  itens.push(asteriscos || soltos
    ? { codigo: "asteriscos", nivel: "erro", texto: `Tem asterisco no texto (${asteriscos ? "**" : "*"}). No Instagram ele aparece como asterisco, não como negrito: apague antes de programar.` }
    : { codigo: "asteriscos", nivel: "ok", texto: "Sem asteriscos (**) no texto." });

  // 2. Texto entre colchetes: sobra de modelo ([PREÇO DA ARTE], [DATA]).
  const colchetes = [...new Set(texto.match(/\[[^\]\n]{2,60}\]/g) ?? [])];
  itens.push(colchetes.length
    ? { codigo: "colchetes", nivel: "erro", texto: `Texto entre colchetes: ${colchetes.slice(0, 3).join(", ")}. Preencha antes de programar.` }
    : { codigo: "colchetes", nivel: "ok", texto: "Nenhum espaço de modelo sem preencher." });

  // 3. Telefones da legenda × ficha × outros clientes.
  const daLegenda = telefonesDoTexto(texto);
  const daFicha = new Set(telefonesDoTexto(e.contato));
  for (const t of daLegenda) {
    if (daFicha.has(t)) continue;
    const dono = (e.telefonesDeOutros ?? []).find((o) => o.telefones.some((x) => chaveTelefone(x) === t));
    if (dono) {
      itens.push({ codigo: "telefone_alheio", nivel: "erro", texto: `O telefone terminado em ${t.slice(-4)} é de ${dono.cliente}, não deste cliente.` });
    } else if (daFicha.size) {
      itens.push({ codigo: "telefone_fora_da_ficha", nivel: "aviso", texto: `O telefone terminado em ${t.slice(-4)} não está na ficha deste cliente. Confira se é o certo.` });
    }
  }

  // 4. Contato no fecho (regra nº 1 do guia: toda legenda fecha com contato).
  const contato = (e.contato ?? "").trim();
  if (!contato) {
    itens.push({ codigo: "contato", nivel: "aviso", texto: "A ficha do cliente não tem contato cadastrado: não dá para conferir o fecho." });
  } else {
    // Palavras de 3+ letras dos dois lados: "Rua da Praia de Fora" casa com "Rua Praia Fora".
    const palavras = (s: string) => semAcento(s).replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((p) => p.length > 2);
    const comecoEndereco = palavras(contato.split(/[·|]/)[0] ?? "").slice(0, 3).join(" ");
    const temTelefone = daLegenda.some((t) => daFicha.has(t));
    const temEndereco = !!comecoEndereco && palavras(texto).join(" ").includes(comecoEndereco);
    itens.push(temTelefone || temEndereco
      ? { codigo: "contato", nivel: "ok", texto: "Fecha com o contato da ficha." }
      : { codigo: "contato", nivel: "aviso", texto: `Falta o contato no fim. Pela ficha: ${contato}` });
  }

  // 5. Palavras proibidas da ficha.
  const proibidas = [...new Set((e.palavrasProibidas ?? []).filter((p) => contemPalavra(texto, p)))];
  itens.push(proibidas.length
    ? { codigo: "palavra_proibida", nivel: "erro", texto: `Palavra que o cliente não quer: ${proibidas.join(", ")}.` }
    : { codigo: "palavra_proibida", nivel: "ok", texto: "Nenhuma palavra proibida da ficha." });

  // 6. Abertura repetida nas últimas legendas.
  const abre = primeiraLinha(texto);
  const recentes = (e.aberturasRecentes ?? []).slice(0, 5);
  const iguais = abre ? recentes.filter((r) => aberturasParecidas(abre, r)).length : 0;
  if (recentes.length) {
    itens.push(iguais
      ? { codigo: "abertura_repetida", nivel: "aviso", texto: `A abertura é parecida com ${iguais} das últimas ${recentes.length} legendas deste cliente. Vale variar.` }
      : { codigo: "abertura_repetida", nivel: "ok", texto: `Abertura diferente das últimas ${recentes.length} legendas.` });
  }

  return { itens, temErro: itens.some((i) => i.nivel === "erro") };
}
