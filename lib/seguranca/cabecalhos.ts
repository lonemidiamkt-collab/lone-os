// lib/seguranca/cabecalhos.ts — cabeçalhos de segurança de toda resposta (auditoria 01/12/2026).
// Usado em next.config.ts (headers()). Teste: tests/cabecalhos-seguranca.test.ts.
//
// O que fica de fora, e por quê:
//   • HSTS: quem fala HTTPS com o navegador é a Cloudflare; o HSTS é ligado lá, não aqui.
//   • CSP completo (nem como Report-Only): o app tem script inline (registro do service worker em
//     app/layout.tsx e os do próprio Next), imagem de vários CDNs (Meta, Instagram, Google, storage) e
//     nenhum endpoint para receber os relatórios. Um Report-Only sem destino só enche o console; fazer
//     direito pede nonce no layout e um coletor — fica para uma leva própria.
//   • geolocation e fullscreen no Permissions-Policy: a aba Rota do comercial embute o app da rota com
//     allow="geolocation" e a tela de metas usa tela cheia. O padrão do navegador (só o próprio site e
//     quem ele delega) já é o que se quer.

export interface Cabecalho { key: string; value: string }
export interface RegraDeCabecalho { source: string; headers: Cabecalho[] }

/**
 * Ninguém de fora embute o painel num iframe (clickjacking). O próprio app embute só arquivo do mesmo
 * endereço (prévia de documento em Cadastros Pendentes) e blob (prévia do contrato) — os dois seguem.
 * A CSP só com frame-ancestors não restringe mais nada; o X-Frame-Options cobre navegador antigo.
 */
export const CSP_FRAME = "frame-ancestors 'self'";

/** Recursos que o painel não usa: desligados para qualquer script ou iframe. */
export const PERMISSIONS_POLICY = [
  "camera=()", "microphone=()", "payment=()", "usb=()", "serial=()", "hid=()", "bluetooth=()",
  "magnetometer=()", "gyroscope=()", "accelerometer=()", "display-capture=()", "browsing-topics=()",
].join(", ");

/**
 * Páginas cujo endereço É a chave do cliente: /portal/<token>, /ficha/<token>, /onboarding/<token>
 * (e /onboarding/acesso/<token>). Clicar num link de fora a partir delas não pode mandar o endereço
 * no Referer — por isso no-referrer, e não o strict-origin do resto.
 */
export const ROTAS_COM_TOKEN = ["/portal/:path*", "/portal-preview/:path*", "/ficha/:path*", "/onboarding/:path*"];

export function cabecalhosDeSeguranca(): RegraDeCabecalho[] {
  return [
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Content-Security-Policy", value: CSP_FRAME },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
      ],
    },
    // Vem DEPOIS da regra geral: no Next, a última regra que casa ganha na mesma chave.
    ...ROTAS_COM_TOKEN.map((source) => ({
      source,
      headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
    })),
  ];
}
