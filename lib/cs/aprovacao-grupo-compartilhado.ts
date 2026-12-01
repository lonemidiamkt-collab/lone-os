// lib/cs/aprovacao-grupo-compartilhado.ts — DE QUAL CLIENTE é a mensagem num grupo de WhatsApp que
// é de mais de um cliente. Puro (sem banco): quem lê é ./aprovacao-grupo-compartilhado-server.ts.
//
// POR QUE (auditoria 01/12/2026, B11). Há grupos ligados a dois cadastros (clients.whatsapp_group_jid
// igual — filiais que dividem um grupo). O inbound pegava `clients[0]`, que é qualquer um dos dois,
// e com ele decidia a aprovação: o "aprovado" do cliente B marcava o card do cliente A.
//
// A regra: num grupo assim, só se age quando a MENSAGEM diz de quem é —
//   1) resposta citando a arte que o sistema mandou (o id da mensagem fica no envio da arte);
//   2) o id do card escrito na mensagem;
//   3) o nome de UM dos clientes do grupo (a parte do nome que o distingue dos outros).
// Sem isso não se chuta: a aprovação não é marcada e a equipe é avisada para confirmar à mão.

import { infoEtapa } from "@/lib/conteudo/etapas";
import { juntarNomes } from "@/lib/whatsapp/grupo-compartilhado";

export interface ClienteDoGrupo { id: string; nome: string }

export interface CardDaMensagem { id: string; clientId: string }

export type PorOndeSoube = "arte_citada" | "id_do_card" | "nome";

export type QualCliente =
  | { tipo: "cliente"; clienteId: string; por: PorOndeSoube; /** O card exato, quando a mensagem aponta um. */ cardId: string | null }
  | { tipo: "incerto" };

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

/** Ids de card (uuid) escritos na mensagem — o banco diz de quem é cada um. */
export function idsDeCardNoTexto(...textos: Array<string | null | undefined>): string[] {
  const out = new Set<string>();
  for (const t of textos) for (const m of (t ?? "").match(UUID) ?? []) out.add(m.toLowerCase());
  return [...out];
}

const normalizar = (s: string) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, " ").trim();

/** Palavras que não distinguem um cadastro do outro. */
const GENERICAS = new Set([
  "de", "da", "do", "das", "dos", "e", "a", "o", "em", "no", "na", "nos", "nas", "the", "and",
  "ltda", "me", "eireli", "epp", "sa", "cia", "filial", "unidade", "loja", "matriz",
]);

const palavras = (s: string) => normalizar(s).split(" ").filter((w) => w.length >= 3 && !GENERICAS.has(w));

/**
 * O cliente cujo nome a mensagem cita. Conta só a parte do nome que é DELE (some o que os outros
 * clientes do grupo também têm: "Exemplo Centro" e "Exemplo Norte" se distinguem por "centro" e
 * "norte"). Vale se a mensagem traz todas essas palavras, ou uma delas com 5 letras ou mais.
 * Dois clientes citados, ou nenhum → null.
 */
export function clientePeloNome(clientes: readonly ClienteDoGrupo[], ...textos: Array<string | null | undefined>): string | null {
  const ditas = new Set(textos.flatMap((t) => normalizar(t ?? "").split(" ")).filter(Boolean));
  if (!ditas.size) return null;
  const dePalavras = clientes.map((c) => ({ id: c.id, ps: new Set(palavras(c.nome)) }));
  const citados = new Set<string>();
  for (const c of dePalavras) {
    const dele = [...c.ps].filter((w) => dePalavras.every((o) => o.id === c.id || !o.ps.has(w)));
    if (!dele.length) continue;
    const presentes = dele.filter((w) => ditas.has(w));
    if (presentes.length === dele.length || presentes.some((w) => w.length >= 5)) citados.add(c.id);
  }
  return citados.size === 1 ? [...citados][0] : null;
}

/**
 * De qual cliente do grupo é a mensagem. `arteCitada` e `cardsNoTexto` vêm do banco (o card da arte
 * citada e os cards cujo id aparece no texto). Card de cliente que não é deste grupo não conta.
 */
export function clienteDaMensagem(p: {
  clientes: readonly ClienteDoGrupo[];
  arteCitada?: CardDaMensagem | null;
  cardsNoTexto?: readonly CardDaMensagem[];
  texto: string;
  textoCitado?: string | null;
}): QualCliente {
  const doGrupo = new Set(p.clientes.map((c) => c.id));

  // 1) Resposta à arte: é a prova mais forte — o cliente apontou a peça.
  if (p.arteCitada && doGrupo.has(p.arteCitada.clientId)) {
    return { tipo: "cliente", clienteId: p.arteCitada.clientId, por: "arte_citada", cardId: p.arteCitada.id };
  }

  // 2) Id do card escrito na mensagem: só se todos os cards citados forem do mesmo cliente.
  const cards = (p.cardsNoTexto ?? []).filter((k) => doGrupo.has(k.clientId));
  const donos = new Set(cards.map((k) => k.clientId));
  if (donos.size === 1) {
    return { tipo: "cliente", clienteId: [...donos][0], por: "id_do_card", cardId: cards.length === 1 ? cards[0].id : null };
  }
  if (donos.size > 1) return { tipo: "incerto" };

  // 3) O nome de um dos clientes (na mensagem ou no que ela cita).
  const peloNome = clientePeloNome(p.clientes, p.texto, p.textoCitado);
  if (peloNome) return { tipo: "cliente", clienteId: peloNome, por: "nome", cardId: null };

  return { tipo: "incerto" };
}

/** O aviso à equipe quando o "aprovado" veio de um grupo de mais de um cliente e não deu para saber de quem. */
export function textoAprovacaoGrupoCompartilhado(nomes: readonly string[], cards: ReadonlyArray<{ title: string; cliente: string }>): string {
  const unicos = [...new Set(nomes.map((n) => n.trim()).filter(Boolean))];
  const quem = juntarNomes(unicos) || "mais de um cliente";
  const lista = cards.slice(0, 6).map((k) => `• ${k.title || "arte sem título"} (${k.cliente})`).join("\n");
  const resto = cards.length > 6 ? `\n_e mais ${cards.length - 6}._` : "";
  return `🎉 Chegou um "aprovado" no grupo de *${quem}*, mas esse grupo é de *${unicos.length > 1 ? unicos.length : "mais de um"} clientes* `
    + `e a mensagem não diz de qual é a arte.${lista ? `\nArtes esperando aprovação:\n${lista}${resto}` : ""}\n\n`
    + `Não marquei nenhuma pra não aprovar o card do cliente errado. Confirma no grupo qual foi e move o card certo pra *${infoEtapa("agendado").rotulo}* à mão. `
    + `_(Da próxima vez, se o cliente responder citando a arte, eu acerto sozinho.)_`;
}
