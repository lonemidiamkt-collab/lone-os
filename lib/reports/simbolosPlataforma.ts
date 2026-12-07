// lib/reports/simbolosPlataforma.ts — o símbolo de cada plataforma no título das páginas do relatório.
//
// 01/12/2026, pedido da direção: o relatório mensal junta Meta, Google Ads, Perfil da Empresa (Maps) e
// Instagram, e as páginas só se distinguiam por uma linha pequena de texto no topo. Com o símbolo de cada
// uma ao lado do título, o cliente reconhece de onde vem cada número sem ler.
//
// SVG em linha (o PDF é renderizado sem internet de fora), desenhos simplificados, nas cores de cada marca.

import { LOGO_ANCORA_PNG } from "@/lib/reports/logoAncora";

export type Plataforma = "meta" | "google" | "maps" | "instagram" | "ancora";

const SVG: Record<Plataforma, string> = {
  // Âncora CRM: a arte oficial é PNG (lib/reports/logoAncora.ts), não SVG. 07/12/2026.
  ancora: `<img src="${LOGO_ANCORA_PNG}" alt="">`,
  // Infinito da Meta.
  meta: `<svg viewBox="0 0 36 24" aria-hidden="true"><path d="M18 12c-2.6-4-5-7-8-7-3.3 0-5.5 3.2-5.5 7s2.2 7 5.5 7c3 0 5.4-3 8-7s5-7 8-7c3.3 0 5.5 3.2 5.5 7s-2.2 7-5.5 7c-3 0-5.4-3-8-7z" fill="none" stroke="#0081FB" stroke-width="3.2" stroke-linecap="round"/></svg>`,
  // "G" do Google, nas quatro cores.
  google: `<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`,
  // Alfinete do Google Maps.
  maps: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#EA4335" d="M12 1.5c-4.1 0-7.4 3.2-7.4 7.3 0 5.4 7.4 13.7 7.4 13.7s7.4-8.3 7.4-13.7c0-4.1-3.3-7.3-7.4-7.3z"/><circle cx="12" cy="8.8" r="2.8" fill="#fff"/></svg>`,
  // Câmera do Instagram, no degradê da marca.
  instagram: `<svg viewBox="0 0 24 24" aria-hidden="true"><defs><radialGradient id="simbolo-ig" cx="30%" cy="107%" r="150%"><stop offset="0" stop-color="#FDF497"/><stop offset=".05" stop-color="#FDF497"/><stop offset=".45" stop-color="#FD5949"/><stop offset=".6" stop-color="#D6249F"/><stop offset=".9" stop-color="#285AEB"/></radialGradient></defs><rect width="24" height="24" rx="6" fill="url(#simbolo-ig)"/><rect x="5" y="5" width="14" height="14" rx="4" fill="none" stroke="#fff" stroke-width="1.8"/><circle cx="12" cy="12" r="3.3" fill="none" stroke="#fff" stroke-width="1.8"/><circle cx="16.3" cy="7.7" r="1.1" fill="#fff"/></svg>`,
};

/** O símbolo da plataforma, pronto para entrar no título da página (classe `simbolo`). */
export function simboloPlataforma(p: Plataforma): string {
  return `<span class="simbolo simbolo-${p}" data-plataforma="${p}">${SVG[p]}</span>`;
}

/** Título da página com o símbolo na frente. `classeCor` mantém a cor de cada página (olho-google…). */
export function olhoComSimbolo(p: Plataforma, texto: string, classeCor = ""): string {
  return `<div class="olho olho-simbolo ${classeCor}">${simboloPlataforma(p)}<span>${texto}</span></div>`;
}

export const CSS_SIMBOLOS = `
.olho-simbolo { display: flex; align-items: center; gap: 7px; }
.simbolo { display: inline-flex; align-items: center; justify-content: center; flex: none; height: 15px; }
.simbolo svg { height: 15px; width: auto; display: block; }
.simbolo-meta svg { height: 13px; }
.simbolo-ancora img { height: 16px; width: 16px; border-radius: 22%; display: block; }
`;
