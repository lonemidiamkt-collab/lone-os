// lib/traffic/renderPdf.ts — converte HTML → PDF via container browserless
// (headless chrome isolado na rede interna do compose). Sem chromium na imagem do app.

const BROWSERLESS_URL = process.env.BROWSERLESS_URL || "http://chromium:3000";

export interface PdfResult {
  ok: boolean;
  buffer?: Buffer;
  error?: string;
}

/**
 * Opcional: rodapé do Chromium em toda página (footerTemplate, com <span class="pageNumber"> e
 * <span class="totalPages">). Ele ocupa a margem de baixo definida no `@page` do próprio HTML —
 * quem pede rodapé precisa deixar margem inferior no CSS. Sem opções, o PDF sai como sempre saiu.
 */
export interface PdfOpcoes {
  rodapeHtml?: string;
}

/** Pausa entre tentativas (ms). Exportado só para os testes zerarem. */
export const pdfRetry = { esperaMs: 3_000, tentativas: 3 };

/**
 * Renderiza uma string HTML em PDF A4. Nunca lança — retorna { ok, error }.
 * O Chromium do browserless cai de vez em quando ("Failed to launch the browser
 * process", HTTP 500) e volta sozinho em segundos: falha 5xx ou de conexão tenta
 * de novo (até 3 vezes no total). Tempo esgotado NÃO repete — 60s × 3 estouraria
 * o tempo das rotas que geram vários PDFs em sequência.
 */
export async function htmlToPdf(html: string, opcoes?: PdfOpcoes): Promise<PdfResult> {
  let ultimo: PdfResult & { repetir?: boolean } = { ok: false, error: "sem tentativa" };
  for (let i = 0; i < pdfRetry.tentativas; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, pdfRetry.esperaMs * i));
    ultimo = await umaTentativa(html, opcoes);
    if (ultimo.ok || !ultimo.repetir) break;
  }
  const { repetir: _r, ...resto } = ultimo;
  return resto;
}

async function umaTentativa(html: string, opcoes?: PdfOpcoes): Promise<PdfResult & { repetir?: boolean }> {
  const token = process.env.BROWSERLESS_TOKEN ?? "";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);
  try {
    const res = await fetch(`${BROWSERLESS_URL}/pdf?token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        html,
        // espera imagens (logo) e fontes carregarem antes de imprimir
        gotoOptions: { waitUntil: "networkidle2", timeout: 30_000 },
        options: {
          format: "A4",
          printBackground: true,
          margin: { top: "0", bottom: "0", left: "0", right: "0" },
          ...(opcoes?.rodapeHtml
            ? { displayHeaderFooter: true, headerTemplate: "<span></span>", footerTemplate: opcoes.rodapeHtml }
            : {}),
        },
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      // 5xx = Chromium caiu ou fila cheia (429 também): vale tentar de novo.
      const repetir = res.status >= 500 || res.status === 429;
      return { ok: false, repetir, error: `browserless HTTP ${res.status}: ${txt.slice(0, 200)}` };
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length < 1000) {
      return { ok: false, error: `PDF suspeito (${buffer.length} bytes)` };
    }
    return { ok: true, buffer };
  } catch (err) {
    clearTimeout(timeout);
    const abortou = err instanceof Error && err.name === "AbortError";
    const msg = err instanceof Error
      ? (abortou ? "timeout (60s) no browserless" : err.message)
      : String(err);
    // Conexão recusada / container reiniciando: repete. Tempo esgotado: não.
    return { ok: false, repetir: !abortou, error: msg };
  }
}

/** Health-check simples do browserless. */
export async function checkBrowserless(): Promise<{ ok: boolean; error?: string }> {
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 8_000);
    const res = await fetch(`${BROWSERLESS_URL}/`, { signal: controller.signal });
    clearTimeout(t);
    return res.ok || res.status === 404 ? { ok: true } : { ok: false, error: `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
