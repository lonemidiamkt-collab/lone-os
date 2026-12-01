import * as Sentry from "@sentry/nextjs";
import { limparBreadcrumb, limparEvento } from "./lib/obs/sentry-limpeza";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  enabled: !!process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NODE_ENV,

  // LGPD (auditoria 01/12/2026): sem IP e cookie de quem navega.
  sendDefaultPii: false,

  // 100% em dev, 10% em prod (limite free tier)
  tracesSampleRate: process.env.NODE_ENV === "development" ? 1.0 : 0.1,

  // Replay: 5% sessões normais, 100% sessões com erro
  replaysSessionSampleRate: 0.05,
  replaysOnErrorSampleRate: 1.0,

  enableLogs: true,

  integrations: [
    // A gravação da tela mostrava tudo: CPF, endereço, números do cliente e senha digitada no cadastro.
    // Agora todo texto vira máscara e imagem/vídeo não é gravado — o replay serve para ver o CAMINHO
    // (cliques, navegação), não o conteúdo.
    Sentry.replayIntegration({ maskAllText: true, blockAllMedia: true }),
  ],

  beforeSend(event) {
    // Não capturar erros de extensões de browser
    if (event.exception?.values?.[0]?.stacktrace?.frames?.some(
      (f) => f.filename?.includes("chrome-extension") || f.filename?.includes("moz-extension")
    )) return null;
    // Cookie, Authorization, campos de LGPD, token de link e segredo de query: lib/obs/sentry-limpeza.ts.
    return limparEvento(event);
  },
  beforeSendTransaction: (event) => limparEvento(event),
  beforeBreadcrumb: (breadcrumb) => limparBreadcrumb(breadcrumb),
});

// App Router: captura transições de navegação como spans
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
