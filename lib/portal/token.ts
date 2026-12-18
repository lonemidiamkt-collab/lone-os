// lib/portal/token.ts — o cliente dono de um link do portal.
//
// Mesma regra para a página (app/portal/[token]/page.tsx) e para todas as rotas públicas do portal:
// link revogado, portal desligado, ex-cliente (inativo/arquivado) e cliente pausado não acessam.
//
// ERRO DO BANCO NÃO É LINK INVÁLIDO (26/10/2026). Quando o banco oscilava por um instante (a queda de
// 16/10, o 22/10 às 16h46), a leitura falhava e caía no mesmo caminho do link errado: o cliente via
// "página não encontrada" num link que funciona — e o time ouvia "o link do painel não funciona".
// Agora a leitura tem três desfechos: ok, inválido (404) e indisponível (503 / "tente de novo").

import { supabaseAdmin } from "@/lib/supabase/server";
import { estaPausado } from "@/lib/clients/pausa";

/** Colunas que a regra de acesso precisa — toda leitura do link inclui estas. */
export const COLUNAS_ACESSO = "public_report_enabled, public_report_token_revoked_at, active, churned_at, paused_at, paused_until";

export interface LinhaDeAcesso {
  public_report_enabled?: boolean | null;
  public_report_token_revoked_at?: string | null;
  active?: boolean | null;
  churned_at?: string | null;
  paused_at?: string | null;
  paused_until?: string | null;
}

export type LeituraDoLink<T> =
  | { estado: "ok"; linha: T }
  | { estado: "invalido" }
  | { estado: "indisponivel"; erro: string };

/**
 * Todo link do portal é um UUID (a coluna é uuid). Link cortado ao colar no WhatsApp ou digitado errado
 * nem vai ao banco: lá ele vira erro de sintaxe (22P02), que não é o banco fora do ar (26/10/2026).
 */
const FORMATO_DO_LINK = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * LINK QUE CHEGOU CORTADO (01/12/2026). Celulares abriram o link do painel com só o começo do código —
 * 10 caracteres em 16/11, 8 em 30/11, sempre num iPhone e com o link inteiro na mensagem do grupo — e
 * viam "link expirado ou inválido", como se o painel tivesse morrido. Um começo de UUID (com ou sem os
 * hífens até ali) é link cortado, não link errado: a tela pede o link de novo em vez de dar o painel
 * por perdido. Desde 11/12/2026 a página ainda tenta abrir o link inteiro pelo pedaço, com travas
 * (memória do aparelho; ou 8+ caracteres de um único link ativo, com limite de tentativas) — ver
 * lib/portal/link-cortado.ts.
 */
const MOLDE_DO_UUID = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx";

export function pareceLinkCortado(token: string): boolean {
  const t = (token || "").trim();
  // Link novo, sem hífens (09/12/2026): o começo dele também é link cortado.
  if (/^[0-9a-f]{4,31}$/i.test(t)) return true;
  if (t.length < 4 || t.length >= MOLDE_DO_UUID.length) return false;
  // Cada caractere no lugar certo do molde: hexadecimal onde vai "x", hífen onde vai "-".
  return [...t].every((ch, i) => (MOLDE_DO_UUID[i] === "-" ? ch === "-" : /[0-9a-f]/i.test(ch)));
}

/**
 * Link INTEIRO com sobra no fim (ponto ou parêntese da frase, espaço, caractere invisível que o WhatsApp ou o
 * "copiar" trouxe junto): devolve o UUID para a página redirecionar ao link limpo. null = não começa com um UUID
 * inteiro (cortado ou errado). 09/12/2026.
 *
 * LINK SEM HÍFENS (09/12/2026, à tarde). Os cortes no iPhone caíam sempre onde começava um trecho com cara de
 * telefone ("…-1234-5678…"): o detector de número do WhatsApp no iPhone parte o link ali, e o toque abre só o
 * pedaço de antes. O link que sai agora é o mesmo código sem os hífens (32 caracteres colados, sem forma de
 * telefone); desde 11/12 ele abre direto, sem redirect (ver abaixo). Os links antigos, com hífens, continuam abrindo.
 */
export function uuidComSobra(token: string): string | null {
  let t = token || "";
  try { t = decodeURIComponent(t); } catch { /* fica como veio */ }
  const m = t.match(/^([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})(?![0-9a-f])/i);
  if (!m) return null;
  const uuid = m.slice(1, 6).join("-").toLowerCase();
  // SEM 307 PARA O LINK SEM HÍFENS (11/12/2026). Desde 09/12 os 32 caracteres colados passavam por um redirect para o
  // formato com hífens — e o service worker (public/sw.js) buscava essa abertura com fetch(), onde o WebKit pode
  // tratar mal o redirect. O redirect não é preciso para ler o banco: a página e as rotas aceitam os 32 direto
  // (tokenCanonico). Só a sobra no fim continua indo para o link limpo.
  return t.length > m[0].length ? uuid : null;
}

/**
 * O token no formato do banco: os 32 caracteres colados (link novo) ou o UUID com hífens viram o UUID com hífens em
 * minúsculo; qualquer outra coisa volta como veio (e a leitura recusa). 11/12/2026.
 */
export function tokenCanonico(token: string): string {
  const m = (token || "").match(/^([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})$/i);
  return m ? m.slice(1, 6).join("-").toLowerCase() : token;
}

/** Família do aparelho para o log (nunca o user-agent inteiro): "iphone-safari", "iphone-app", "android"… */
export function aparelhoDoLog(ua: string | null | undefined): string {
  const u = ua || "";
  if (/iPhone|iPad/i.test(u)) return /Safari\//.test(u) ? (/CriOS/.test(u) ? "iphone-chrome" : "iphone-safari") : (/WhatsApp/i.test(u) ? "iphone-whatsapp" : "iphone-app");
  if (/Android/i.test(u)) return /wv\)/.test(u) ? "android-webview" : "android";
  return u ? "computador" : "desconhecido";
}

/** Motivo do link que não abriu, para o log (o cliente vê só a tela). */
export function motivoDoInvalido(token: string): "cortado" | "formato" | "nao_liberado" {
  if (pareceLinkCortado(token)) return "cortado";
  return FORMATO_DO_LINK.test(tokenCanonico(token || "")) ? "nao_liberado" : "formato";
}

/** Frase para o cliente quando a leitura falhou (não é o link). */
export const FRASE_INDISPONIVEL = "Não consegui abrir seu painel agora. Tente de novo em instantes.";

/** O link pode abrir? (revogado, desligado, ex-cliente e pausado não.) */
export function linkLiberado(c: LinhaDeAcesso, agora: Date = new Date()): boolean {
  return !!c.public_report_enabled && !c.public_report_token_revoked_at && c.active !== false && !c.churned_at
    && !estaPausado(c, agora);
}

/**
 * Decide pelo resultado da leitura. `PGRST116` é o "nenhuma linha" do `.single()` e `22P02` é o texto
 * que não é UUID — isso sim é link que não existe. Qualquer outro erro é o banco indisponível, não o link.
 */
export function estadoDaLeitura<T extends LinhaDeAcesso>(
  linha: T | null,
  erro: { message?: string; code?: string } | null,
  agora: Date = new Date(),
): LeituraDoLink<T> {
  if (erro && erro.code !== "PGRST116" && erro.code !== "22P02") return { estado: "indisponivel", erro: erro.message || "erro ao ler o link" };
  if (!linha || !linkLiberado(linha, agora)) return { estado: "invalido" };
  return { estado: "ok", linha };
}

/** Lê o cliente do link com as colunas pedidas (mais as da regra de acesso). Nunca lança. */
export async function lerLinkDoPortal<T extends LinhaDeAcesso = LinhaDeAcesso & { id: string }>(
  token: string,
  colunas = "id",
): Promise<LeituraDoLink<T>> {
  // Link sem hífens (o que sai desde 09/12/2026) lê o mesmo cliente, sem redirect (11/12/2026).
  token = tokenCanonico(token);
  if (!token || !FORMATO_DO_LINK.test(token)) return { estado: "invalido" };
  try {
    const { data, error } = await supabaseAdmin
      .from("clients")
      .select(`${colunas}, ${COLUNAS_ACESSO}`)
      .eq("public_report_token", token)
      .maybeSingle();
    const leitura = estadoDaLeitura((data as unknown as T | null) ?? null, error);
    if (leitura.estado === "indisponivel") console.error("[portal] leitura do link falhou:", leitura.erro);
    return leitura;
  } catch (e) {
    const erro = e instanceof Error ? e.message : String(e);
    console.error("[portal] leitura do link falhou:", erro);
    return { estado: "indisponivel", erro };
  }
}

export interface ClienteDoPortal { id: string; nome: string }

/** O cliente do link para as rotas que só precisam de id e nome. */
export async function clienteDoLink(token: string): Promise<LeituraDoLink<ClienteDoPortal>> {
  const l = await lerLinkDoPortal<LinhaDeAcesso & { id: string; name?: string | null; nome_fantasia?: string | null }>(token, "id, name, nome_fantasia");
  if (l.estado !== "ok") return l;
  return { estado: "ok", linha: { id: l.linha.id, nome: l.linha.nome_fantasia || l.linha.name || "Cliente" } };
}

/** Compatível com quem só quer "o cliente ou null" (trata indisponível como ausente — prefira clienteDoLink). */
export async function clienteDoToken(token: string): Promise<ClienteDoPortal | null> {
  const l = await clienteDoLink(token);
  return l.estado === "ok" ? l.linha : null;
}
