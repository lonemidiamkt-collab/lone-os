import * as Sentry from "@sentry/nextjs";
import { limparBreadcrumb, limparEvento } from "./lib/obs/sentry-limpeza";

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  enabled: !!process.env.SENTRY_DSN,
  environment: process.env.NODE_ENV,

  // LGPD (auditoria 01/12/2026): nada de IP, cookie ou header de quem chamou. Token de link e segredo
  // de query saem em lib/obs/sentry-limpeza.ts.
  sendDefaultPii: false,
  enableLogs: true,

  tracesSampleRate: process.env.NODE_ENV === "development" ? 1.0 : 0.1,

  beforeSend: (event) => limparEvento(event),
  beforeSendTransaction: (event) => limparEvento(event),
  beforeBreadcrumb: (breadcrumb) => limparBreadcrumb(breadcrumb),
});
