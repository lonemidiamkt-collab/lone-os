import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";
import { cabecalhosDeSeguranca } from "./lib/seguranca/cabecalhos";

const SUPABASE_INTERNAL = process.env.SUPABASE_INTERNAL_URL ?? "http://supabase-kong-1:8000";

const nextConfig: NextConfig = {
  output: "standalone",
  // Não anuncia "X-Powered-By: Next.js" (auditoria 01/12/2026).
  poweredByHeader: false,
  // nosniff, Referrer-Policy (no-referrer nas páginas com token), frame-ancestors e Permissions-Policy.
  // HSTS fica na Cloudflare. Ver lib/seguranca/cabecalhos.ts.
  async headers() {
    return cabecalhosDeSeguranca();
  },
  // Deploy mais rápido: type-check e lint NÃO rodam no build da VPS (1 vCPU).
  // O type-check roda localmente (repo rápido ~15s) ANTES de cada deploy; lint não é gate.
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
  // @react-pdf/renderer tem o próprio reconciler React. Se o webpack do Next o
  // empacotar, os elementos JSX ficam com shape incompatível e o render quebra com
  // "Minified React error #31" (mesmo em PDFs triviais). Externalizando, ele é
  // carregado como módulo node em runtime, com uma instância de React consistente.
  serverExternalPackages: ["@react-pdf/renderer",
    // pg-boss/pg: módulos node puros, carregados em runtime pelo worker (instrumentation.ts).
    "pg-boss", "pg"],
  // Permite bodies até 51MB em route handlers (5 artes × 10MB + 1MB overhead multipart).
  // Sem isso, Next.js 15 trunca bodies >10MB e req.formData() falha com erro opaco.
  // A validação real por arquivo (10MB card / 25MB misc) é feita em upload-art/route.ts.
  experimental: {
    middlewareClientMaxBodySize: "51mb",
  },
  // Force Next.js build tracer to bundle contract-templates/*.docx into standalone output.
  // `app/api/contracts/download-docx/route.ts` reads these via fs at runtime — without this,
  // the tracer can't detect them (they're loaded from `process.cwd()`) and they'd be missing
  // from the Docker production image, causing 500 "Template não encontrado" errors.
  outputFileTracingIncludes: {
    "/api/contracts/download-docx": ["./contract-templates/*.docx"],
  },
  // lib/supabase/queries.ts importa lib/supabase/server.ts também no NAVEGADOR (LONE-004), e
  // server.ts agora carrega lib/obs/correlacao.ts, que usa AsyncLocalStorage (async_hooks). No
  // bundle do cliente o módulo resolve para vazio e o contexto vira no-op — sem isto o webpack
  // derruba o build inteiro ("Module not found: async_hooks").
  webpack(config, { isServer }) {
    if (!isServer) {
      config.resolve.fallback = { ...(config.resolve.fallback ?? {}), async_hooks: false };
    }
    return config;
  },
  async rewrites() {
    // Prévia do painel (app/portal-preview, só desenvolvimento): as LEITURAS do portal vão para produção.
    // Só com PORTAL_PREVIEW_ORIGIN definido (no .env.local de quem desenvolve) — em produção fica vazio.
    const previa = process.env.NODE_ENV !== "production" && process.env.PORTAL_PREVIEW_ORIGIN
      ? ["snapshot", "google", "crm"].map((r) => ({ source: `/api/portal/:token/${r}`, destination: `${process.env.PORTAL_PREVIEW_ORIGIN}/api/portal/:token/${r}` }))
        .concat([
          { source: "/api/meta/instagram/:path*", destination: `${process.env.PORTAL_PREVIEW_ORIGIN}/api/meta/instagram/:path*` },
          // Miniaturas dos criativos e posts (arquivos públicos do storage).
          { source: "/supabase/storage/v1/object/public/:path*", destination: `${process.env.PORTAL_PREVIEW_ORIGIN}/supabase/storage/v1/object/public/:path*` },
        ])
      : [];
    return {
      beforeFiles: previa,
      afterFiles: [
        // Proxy /supabase/* to internal Kong API gateway
        { source: "/supabase/rest/:path*", destination: `${SUPABASE_INTERNAL}/rest/:path*` },
        { source: "/supabase/auth/:path*", destination: `${SUPABASE_INTERNAL}/auth/:path*` },
        { source: "/supabase/storage/:path*", destination: `${SUPABASE_INTERNAL}/storage/:path*` },
      ],
      fallback: [],
    };
  },
};

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG ?? "lone-midia",
  project: process.env.SENTRY_PROJECT ?? "lone-os-portal",
  authToken: process.env.SENTRY_AUTH_TOKEN,

  // Upload source maps mais abrangente para stack traces legíveis
  widenClientFileUpload: true,

  // Tunnel route: evita bloqueio por ad-blockers
  tunnelRoute: "/monitoring",

  silent: !process.env.CI,
  telemetry: false,
});
