import * as Sentry from "@sentry/nextjs";
import { limparBreadcrumb, limparEvento } from "./lib/obs/sentry-limpeza";

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  enabled: !!process.env.SENTRY_DSN,
  environment: process.env.NODE_ENV,

  // LGPD (auditoria 01/12/2026): sem IP, cookie e header de quem chamou, e sem as variáveis locais da
  // pilha (elas levavam o corpo da requisição, token e dado do cliente inteiros para o Sentry).
  sendDefaultPii: false,
  includeLocalVariables: false,
  enableLogs: true,

  tracesSampleRate: process.env.NODE_ENV === "development" ? 1.0 : 0.1,

  beforeSend(event) {
    // Ignorar rate-limit warnings da Meta (esperado, não é bug)
    const msg = event.exception?.values?.[0]?.value ?? "";
    if (msg.includes("User request limit reached") || msg.includes("rate limit")) return null;
    // Cookie, Authorization, campos de LGPD, token de link e segredo de query: lib/obs/sentry-limpeza.ts.
    return limparEvento(event);
  },
  beforeSendTransaction: (event) => limparEvento(event),
  beforeBreadcrumb: (breadcrumb) => limparBreadcrumb(breadcrumb),
});
