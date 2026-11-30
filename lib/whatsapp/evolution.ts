// lib/whatsapp/evolution.ts — client da Evolution API (WhatsApp).
// Usado para disparar alertas de saldo a um grupo do gestor de tráfego.
//
// Config por env (segredos NÃO vão pro banco):
//   EVOLUTION_API_URL   — base da instância, ex: https://evo.lonemidia.com
//   EVOLUTION_API_KEY   — apikey global/da instância
//   EVOLUTION_INSTANCE  — nome da instância conectada
//
// Princípios: timeout + 1 retry, retorno estruturado { ok, error }, NUNCA lança
// pra dentro do cron (um WhatsApp fora do ar não pode derrubar o digest).
//
// ENVIO NÃO SE REPETE NO ESCURO (21/10/2026). Mandar mensagem não é idempotente: timeout ou 5xx
// genérico podem ter entregado — repetir mandava em dobro pro cliente. Nos envios, só a falha
// CERTA (conexão recusada, "Connection Closed") ganha a segunda tentativa; a incerta volta com
// `incerto: true` e quem chamou avisa o time. Ver lib/whatsapp/desfecho-envio.ts.

import { erroParaLog, falhaDeExcecao, falhaDeResposta } from "./desfecho-envio";

export interface EvoResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
  status?: number;
  /** Envio que pode ter chegado (timeout, 5xx genérico). Não repetir nem trocar de número. */
  incerto?: boolean;
}

interface EvoConfig {
  baseUrl: string;
  apiKey: string;
  instance: string;
}

export function getEvolutionConfig(): EvoConfig | null {
  const baseUrl = process.env.EVOLUTION_API_URL?.replace(/\/+$/, "");
  const apiKey = process.env.EVOLUTION_API_KEY;
  const instance = process.env.EVOLUTION_INSTANCE;
  if (!baseUrl || !apiKey || !instance) return null;
  return { baseUrl, apiKey, instance };
}

export function isEvolutionConfigured(): boolean {
  return getEvolutionConfig() !== null;
}

async function evoFetch<T>(
  path: string,
  init: RequestInit,
  cfg: EvoConfig,
  /** `envio`: a chamada MANDA mensagem — falha incerta não se repete (ver o topo do arquivo). */
  { retries = 1, timeoutMs = 10_000, envio = false } = {},
): Promise<EvoResult<T>> {
  let lastError = "erro desconhecido";
  let lastStatus: number | undefined;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1000 * attempt));
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${cfg.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        headers: { "Content-Type": "application/json", apikey: cfg.apiKey },
      });
      clearTimeout(timeout);
      lastStatus = res.status;

      const text = await res.text();
      let json: unknown = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* corpo não-JSON */ }

      if (!res.ok) {
        const msg =
          (json as { message?: string; error?: string } | null)?.message ??
          (json as { error?: string } | null)?.error ??
          `HTTP ${res.status}`;
        // 4xx (config/destino inválido) não adianta repetir
        if (res.status >= 400 && res.status < 500) {
          return { ok: false, error: String(msg), status: res.status };
        }
        // 5xx num ENVIO: se a Evolution não disse que não mandou, pode ter mandado.
        if (envio && falhaDeResposta(res.status, text).incerto) {
          // 30/11/2026: o número do gestor caiu em 24/11 (aparelho removido) e a Evolution passou a
          // responder "Internal Server Error" a todo envio. Como 5xx genérico é incerto, os alertas
          // de saldo, os urgentes e 44 relatórios ficaram "pode ter saído" — sem cair para o número
          // do agente e sem poder reenviar. Socket FECHADO não manda nada: aí a falha é certa.
          const estado = await estadoDaInstancia(cfg);
          if (estado === "close") {
            return { ok: false, error: `${msg} — número desconectado do WhatsApp (estado close), nada saiu`, status: res.status };
          }
          return { ok: false, error: `${msg} — pode ter saído`, status: res.status, incerto: true };
        }
        lastError = String(msg);
        continue;
      }
      return { ok: true, data: (json as T) ?? undefined, status: res.status };
    } catch (err) {
      clearTimeout(timeout);
      if (envio) {
        // Timeout ou conexão que caiu no meio: a mensagem pode ter chegado. Não repete.
        const f = falhaDeExcecao(err, timeoutMs);
        if (f.incerto) return { ok: false, error: f.erro, incerto: true };
        lastError = f.erro;
        continue;
      }
      lastError = err instanceof Error
        ? (err.name === "AbortError" ? `timeout (${timeoutMs}ms)` : err.message)
        : String(err);
    }
  }
  return { ok: false, error: lastError, status: lastStatus };
}

/** Estado do socket da instância ("open", "close", "connecting") ou null se não deu para ler. */
async function estadoDaInstancia(cfg: EvoConfig): Promise<string | null> {
  try {
    const res = await fetch(`${cfg.baseUrl}/instance/connectionState/${encodeURIComponent(cfg.instance)}`, {
      headers: { apikey: cfg.apiKey }, signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    const j = (await res.json().catch(() => null)) as { instance?: { state?: string }; state?: string } | null;
    return j?.instance?.state ?? j?.state ?? null;
  } catch {
    return null;
  }
}

/**
 * Envia texto para um número (só dígitos, DDI+DDD) ou JID de grupo (`...@g.us`).
 * `delayMs` opcional: a Evolution exibe "digitando" por esse tempo antes de enviar.
 */
export async function sendText(to: string, text: string, delayMs?: number): Promise<EvoResult> {
  const cfg = getEvolutionConfig();
  if (!cfg) return { ok: false, error: "Evolution não configurada (env ausente)" };
  if (!to) return { ok: false, error: "destino (número/JID) vazio" };
  const body: Record<string, unknown> = { number: to, text };
  if (delayMs && delayMs > 0) body.delay = delayMs;
  // instance pode ter espaço (ex: "Ph lone midia") → SEMPRE encode na rota.
  return evoFetch(`/message/sendText/${encodeURIComponent(cfg.instance)}`, {
    method: "POST",
    body: JSON.stringify(body),
  }, cfg, { envio: true });
}

/**
 * Atalho semântico: envia para o JID de um grupo — e REGISTRA a saída.
 *
 * O registro existia só pro número do agente. Como relatório, suporte, calendário e broadcast
 * saem por AQUI (número do gestor), metade da conversa com o cliente era invisível pro sistema.
 * Foi assim que, em 27/07, o mesmo grupo recebeu "bom dia" às 08:48 com o relatório e "bom começo
 * de semana" às 10:02 na pergunta de agosto: a segunda rotina não tinha como saber da primeira.
 *
 * `origem` diz qual rotina falou. Best-effort: registro nunca derruba envio.
 */
export async function sendGroupText(groupJid: string, text: string, origem = "gestor"): Promise<EvoResult> {
  const r = await sendText(groupJid, text);
  try {
    const { registrarSaida } = await import("@/lib/cs/ja-falamos");
    await registrarSaida(groupJid, text, r.ok, r.ok ? null : erroParaLog(r), { origem, destino: "cliente" });
  } catch { /* registro é secundário */ }
  return r;
}

/**
 * Envia um documento (ex.: PDF) para um número ou JID de grupo.
 * `base64` = conteúdo do arquivo em base64 (sem prefixo data:).
 */
export async function sendMediaDocument(
  to: string,
  base64: string,
  fileName: string,
  caption?: string,
  mimetype = "application/pdf",
): Promise<EvoResult> {
  const cfg = getEvolutionConfig();
  if (!cfg) return { ok: false, error: "Evolution não configurada (env ausente)" };
  if (!to) return { ok: false, error: "destino (número/JID) vazio" };
  if (!base64) return { ok: false, error: "documento vazio" };
  const r = await evoFetch<unknown>(`/message/sendMedia/${encodeURIComponent(cfg.instance)}`, {
    method: "POST",
    body: JSON.stringify({
      number: to,
      mediatype: "document",
      mimetype,
      media: base64,
      fileName,
      ...(caption ? { caption } : {}),
    }),
  }, cfg, { retries: 1, timeoutMs: 60_000, envio: true });
  // O PDF do relatório vai com a legenda de "bom dia" — é uma FALA no grupo e precisa contar
  // como contato do dia, senão a próxima rotina cumprimenta como se fosse a primeira.
  try {
    const { registrarSaida } = await import("@/lib/cs/ja-falamos");
    await registrarSaida(to, caption || `[documento] ${fileName}`, r.ok, r.ok ? null : erroParaLog(r),
      { origem: "relatorio", destino: "cliente" });
  } catch { /* registro é secundário */ }
  return r;
}

/**
 * Envia uma IMAGEM (arte) para um número ou JID de grupo. `media` pode ser a URL pública
 * da imagem (o bucket `arts` é público → a Evolution baixa direto) ou base64. Usado pra
 * mandar as artes entregues pro grupo do cliente aprovar.
 */
export async function sendMediaImage(
  to: string,
  media: string,          // URL pública OU base64
  caption?: string,
  fileName = "arte.png",
): Promise<EvoResult> {
  const cfg = getEvolutionConfig();
  if (!cfg) return { ok: false, error: "Evolution não configurada (env ausente)" };
  if (!to) return { ok: false, error: "destino (número/JID) vazio" };
  if (!media) return { ok: false, error: "imagem vazia" };
  return evoFetch(`/message/sendMedia/${encodeURIComponent(cfg.instance)}`, {
    method: "POST",
    body: JSON.stringify({
      number: to,
      mediatype: "image",
      mimetype: "image/png",
      media,
      fileName,
      ...(caption ? { caption } : {}),
    }),
  }, cfg, { retries: 1, timeoutMs: 45_000, envio: true });
}

/** Estado da conexão da instância. `connected=true` quando state==="open". */
export async function checkInstance(): Promise<EvoResult<{ state: string; connected: boolean }>> {
  const cfg = getEvolutionConfig();
  if (!cfg) return { ok: false, error: "Evolution não configurada (env ausente)" };
  const res = await evoFetch<{ instance?: { state?: string }; state?: string }>(
    `/instance/connectionState/${encodeURIComponent(cfg.instance)}`,
    { method: "GET" },
    cfg,
    { retries: 0 },
  );
  if (!res.ok) return { ok: false, error: res.error, status: res.status };
  const state = res.data?.instance?.state ?? res.data?.state ?? "unknown";
  return { ok: true, data: { state, connected: state === "open" } };
}

export interface EvoGroup { id: string; subject: string }

// Cache em memória dos grupos (fetchAllGroups é lento ~25s). TTL 10 min.
let groupsCache: { at: number; data: EvoGroup[] } | null = null;
const GROUPS_TTL_MS = 10 * 60_000;

/**
 * Lista os grupos da instância. Usa cache (10 min); se a Evolution falhar mas
 * houver cache antigo, devolve o cache (degrada em vez de falhar).
 */
export async function listGroups(force = false): Promise<EvoResult<EvoGroup[]>> {
  const cfg = getEvolutionConfig();
  if (!cfg) return { ok: false, error: "Evolution não configurada (env ausente)" };

  if (!force && groupsCache && Date.now() - groupsCache.at < GROUPS_TTL_MS) {
    return { ok: true, data: groupsCache.data };
  }

  const res = await evoFetch<Array<{ id: string; subject: string }> | { groups?: Array<{ id: string; subject: string }> }>(
    `/group/fetchAllGroups/${encodeURIComponent(cfg.instance)}?getParticipants=false`,
    { method: "GET" },
    cfg,
    { retries: 0, timeoutMs: 40_000 },
  );
  if (!res.ok) {
    if (groupsCache) return { ok: true, data: groupsCache.data }; // usa cache velho
    return { ok: false, error: res.error, status: res.status };
  }
  const raw = Array.isArray(res.data) ? res.data : (res.data?.groups ?? []);
  const groups = raw.map((g) => ({ id: g.id, subject: g.subject })).filter((g) => g.id);
  groupsCache = { at: Date.now(), data: groups };
  return { ok: true, data: groups };
}
