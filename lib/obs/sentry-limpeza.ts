// lib/obs/sentry-limpeza.ts — o que NUNCA vai para o Sentry (auditoria de segurança, 01/12/2026).
//
// Os links do cliente levam a chave NA URL: /portal/<token>, /ficha/<token>, /onboarding/<token> e
// /onboarding/acesso/<token>. Quem tem a URL abre o painel, a ficha ou o cadastro (com CPF e endereço)
// do cliente — então ela não pode ficar guardada num serviço de terceiro, nem no erro, nem no rastro de
// navegação, nem no span de desempenho. O mesmo vale para cookie de sessão, header Authorization e
// segredo de webhook em query (`?secret=`, `?token=`, `?access_token=`).
//
// Uma função pura, usada no beforeSend / beforeSendTransaction / beforeBreadcrumb das três configs
// (navegador, servidor e edge), para a mesma regra valer em todo lugar. Testes:
// tests/sentry-limpeza.test.ts.

/** Marca que entra no lugar do que foi tirado. */
export const OCULTO = "[oculto]";
export const TOKEN_OCULTO = "[token]";

/**
 * Logo depois destes segmentos vem a chave do link. `portal-preview` é a prévia de desenvolvimento,
 * com o mesmo token do portal.
 */
const RE_TOKEN_NA_ROTA = /\/(portal|portal-preview|ficha|onboarding)\/(acesso\/)?([^/?#\s"'<>]+)/gi;

/**
 * Segmentos que vêm logo depois de /portal/ ou /onboarding/ e NÃO são token (são rotas do próprio app:
 * /clients/<id>/portal/rotate, /api/onboarding/cnpj...). Ficam como estão para o erro continuar legível.
 */
const ROTAS_FIXAS = new Set(["rotate", "revoke", "settings", "generate-token", "stats", "cnpj", "acesso", "upload"]);

/** Parâmetros de query que são chave de acesso. */
const PARAMS_SECRETOS = new Set(["secret", "token", "access_token", "refresh_token", "id_token", "apikey", "api_key"]);
const RE_PARAM_SECRETO = /([?&;](?:secret|token|access_token|refresh_token|id_token|apikey|api_key)=)[^&#\s"'<>]*/gi;

/** Headers que nunca saem (sessão, chave do Supabase, segredo do webhook). */
const HEADERS_PROIBIDOS = new Set(["cookie", "set-cookie", "authorization", "proxy-authorization", "apikey", "x-cs-secret", "x-api-key"]);

/** Campos do corpo que não saem (LGPD e credenciais) — a lista que já estava nas configs. */
const CAMPOS_SENSIVEIS = new Set([
  "cpf_cnpj", "contact_cpf", "contactcpf", "password", "senha", "facebook_password", "facebook_login",
  "token", "access_token", "refresh_token", "meta_token", "service_role_key", "secret",
]);

/** Tira o token das rotas do cliente e os segredos da query de qualquer texto que tenha URL. */
export function limparUrl(texto: string): string {
  if (!texto) return texto;
  return texto
    .replace(RE_TOKEN_NA_ROTA, (inteiro, base: string, acesso: string | undefined, segmento: string) => {
      if (!acesso && ROTAS_FIXAS.has(segmento.toLowerCase())) return inteiro;
      return `/${base}/${acesso ?? ""}${TOKEN_OCULTO}`;
    })
    .replace(RE_PARAM_SECRETO, `$1${OCULTO}`);
}

/** Query string do evento (texto, objeto ou lista de pares). */
function limparQuery(q: unknown): unknown {
  if (typeof q === "string") {
    // Sem o "?" na frente: prefixa para o mesmo regex servir, e tira depois.
    const limpa = limparUrl(`?${q}`).slice(1);
    return limpa;
  }
  if (Array.isArray(q)) {
    return q.map((par) => (Array.isArray(par) && PARAMS_SECRETOS.has(String(par[0]).toLowerCase()) ? [par[0], OCULTO] : par));
  }
  if (q && typeof q === "object") {
    const saida: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(q as Record<string, unknown>)) {
      saida[k] = PARAMS_SECRETOS.has(k.toLowerCase()) ? OCULTO : v;
    }
    return saida;
  }
  return q;
}

function limparHeaders(h: unknown): unknown {
  if (!h || typeof h !== "object") return h;
  const saida: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(h as Record<string, unknown>)) {
    if (HEADERS_PROIBIDOS.has(k.toLowerCase())) continue;
    // Referer e afins carregam a URL da página — com o token do cliente.
    saida[k] = typeof v === "string" ? limparUrl(v) : v;
  }
  return saida;
}

/** Corpo da requisição: tira os campos sensíveis (só no 1º nível, como antes) e limpa texto solto. */
function limparCorpo(d: unknown): unknown {
  if (typeof d === "string") return limparUrl(d);
  if (!d || typeof d !== "object" || Array.isArray(d)) return d;
  const saida: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d as Record<string, unknown>)) {
    if (CAMPOS_SENSIVEIS.has(k.toLowerCase())) continue;
    saida[k] = typeof v === "string" ? limparUrl(v) : v;
  }
  return saida;
}

/** Objeto raso de dados (breadcrumb.data, span.data): limpa todo valor de texto e tira chaves secretas. */
function limparDados(d: unknown): unknown {
  if (!d || typeof d !== "object" || Array.isArray(d)) return d;
  const saida: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d as Record<string, unknown>)) {
    const chave = k.toLowerCase();
    if (HEADERS_PROIBIDOS.has(chave) || PARAMS_SECRETOS.has(chave)) { saida[k] = OCULTO; continue; }
    if (chave === "http.query" && typeof v === "string") { saida[k] = limparQuery(v.replace(/^\?/, "")); continue; }
    saida[k] = typeof v === "string" ? limparUrl(v) : v;
  }
  return saida;
}

type Registro = Record<string, unknown>;

/** Um breadcrumb (navegação, fetch, console) sem token nem segredo. */
export function limparBreadcrumb<T>(b: T): T {
  if (!b || typeof b !== "object") return b;
  const c = { ...(b as Registro) };
  if (typeof c.message === "string") c.message = limparUrl(c.message);
  if (c.data) c.data = limparDados(c.data);
  return c as T;
}

/**
 * O evento inteiro (erro ou transação) sem cookie, Authorization, token de link nem segredo de query.
 * Não muda o evento recebido: devolve uma cópia rasa com as partes limpas.
 */
export function limparEvento<T>(evento: T): T {
  if (!evento || typeof evento !== "object") return evento;
  const e = { ...(evento as Registro) };

  if (e.request && typeof e.request === "object") {
    const r = { ...(e.request as Registro) };
    delete r.cookies;
    if (typeof r.url === "string") r.url = limparUrl(r.url);
    if (r.query_string !== undefined) r.query_string = limparQuery(r.query_string);
    if (r.headers) r.headers = limparHeaders(r.headers);
    if (r.data !== undefined) r.data = limparCorpo(r.data);
    e.request = r;
  }

  if (typeof e.transaction === "string") e.transaction = limparUrl(e.transaction);
  if (typeof e.message === "string") e.message = limparUrl(e.message);

  if (Array.isArray(e.breadcrumbs)) e.breadcrumbs = e.breadcrumbs.map((b) => limparBreadcrumb(b));

  // Mensagem do erro: "falhou ao buscar https://.../api/portal/<token>/snapshot" leva o token junto.
  const exc = e.exception as { values?: Registro[] } | undefined;
  if (exc && Array.isArray(exc.values)) {
    e.exception = {
      ...exc,
      values: exc.values.map((v) => (typeof v.value === "string" ? { ...v, value: limparUrl(v.value) } : v)),
    };
  }

  // Spans da transação (fetch, navegação): a descrição e os dados têm a URL chamada.
  if (Array.isArray(e.spans)) {
    e.spans = (e.spans as Registro[]).map((s) => {
      if (!s || typeof s !== "object") return s;
      const span = { ...s };
      if (typeof span.description === "string") span.description = limparUrl(span.description);
      if (span.data) span.data = limparDados(span.data);
      return span;
    });
  }

  // Contexto de trace (a transação raiz também tem data com url).
  const ctx = e.contexts as Registro | undefined;
  if (ctx && typeof ctx === "object" && ctx.trace && typeof ctx.trace === "object") {
    const trace = { ...(ctx.trace as Registro) };
    if (trace.data) trace.data = limparDados(trace.data);
    if (typeof trace.description === "string") trace.description = limparUrl(trace.description);
    e.contexts = { ...ctx, trace };
  }

  // Com sendDefaultPii desligado o SDK não manda IP; se algum dia voltar, sai aqui também.
  if (e.user && typeof e.user === "object") {
    const u = { ...(e.user as Registro) };
    delete u.ip_address;
    e.user = u;
  }

  return e as T;
}
