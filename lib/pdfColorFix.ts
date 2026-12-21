/**
 * html2canvas 1.4.x só entende cores rgb()/rgba()/hex/hsl e nomes. O tema do Lone OS usa
 * oklch() em CSS vars (e color-mix() em alguns pontos), e o Chrome devolve esses valores
 * como estão em getComputedStyle — o html2canvas então falha com
 * "Attempting to parse an unsupported color function oklch".
 *
 * Solução: no `onclone` do html2canvas, percorremos o documento clonado e reescrevemos as
 * propriedades de cor computadas como rgba(), convertidas pelo próprio navegador (pintando
 * 1 pixel num canvas 2D e lendo o valor). Uso:
 *
 *   html2canvas(el, { ..., onclone: (doc) => prepareCloneForCapture(doc) })
 */

/** Funções de cor que o html2canvas 1.4.1 não sabe interpretar. */
const UNSUPPORTED_FN = /\b(oklch|oklab|lch|lab|color|color-mix|hwb)\(/i;

/** Propriedades lidas pelo html2canvas (ou serializadas em SVG) que podem conter cor. */
const COLOR_PROPS = [
  "color",
  "background-color",
  "background-image",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "outline-color",
  "text-decoration-color",
  "text-shadow",
  "box-shadow",
  "-webkit-text-stroke-color",
  "column-rule-color",
  "caret-color",
  "fill",
  "stroke",
  "stop-color",
  "flood-color",
  "lighting-color",
] as const;

let probeCtx: CanvasRenderingContext2D | null = null;
const cache = new Map<string, string>();

function getProbe(): CanvasRenderingContext2D | null {
  if (probeCtx) return probeCtx;
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  probeCtx = canvas.getContext("2d", { willReadFrequently: true });
  return probeCtx;
}

/** Converte qualquer cor CSS que o navegador entenda em rgba()/rgb(). */
export function cssColorToRgb(color: string): string {
  const key = color.trim();
  const hit = cache.get(key);
  if (hit) return hit;

  let out = "rgba(0, 0, 0, 0)";
  const ctx = getProbe();
  if (ctx) {
    // Sentinela para detectar valor inválido (o canvas ignora atribuições que não entende)
    ctx.fillStyle = "#010203";
    ctx.fillStyle = key;
    const parsed = String(ctx.fillStyle);
    if (parsed !== "#010203" || /^#010203$/i.test(key)) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      out = a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${+(a / 255).toFixed(3)})`;
    }
  }
  cache.set(key, out);
  return out;
}

/**
 * Substitui, dentro de um valor CSS (ex.: box-shadow, linear-gradient), cada função de cor
 * não suportada — com parênteses aninhados — pelo equivalente em rgb()/rgba().
 */
export function replaceUnsupportedColors(value: string): string {
  if (!value || !UNSUPPORTED_FN.test(value)) return value;
  const re = /\b(oklch|oklab|lch|lab|color|color-mix|hwb)\(/gi;
  let result = "";
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(value))) {
    const start = m.index;
    let depth = 0;
    let end = -1;
    for (let i = start + m[0].length - 1; i < value.length; i++) {
      const ch = value[i];
      if (ch === "(") depth++;
      else if (ch === ")") {
        depth--;
        if (depth === 0) { end = i; break; }
      }
    }
    if (end === -1) break;
    result += value.slice(last, start) + cssColorToRgb(value.slice(start, end + 1));
    last = end + 1;
    re.lastIndex = last;
  }
  return result + value.slice(last);
}

/**
 * Reescreve, como estilo inline, todas as cores computadas não suportadas do documento
 * (normalmente o clone que o html2canvas entrega no `onclone`).
 */
export function fixUnsupportedColors(doc: Document): void {
  const win = doc.defaultView;
  if (!win) return;
  const elements = [doc.documentElement, ...Array.from(doc.querySelectorAll<HTMLElement | SVGElement>("*"))];
  for (const el of elements) {
    const style = (el as HTMLElement).style;
    if (!style) continue;
    let cs: CSSStyleDeclaration;
    try {
      cs = win.getComputedStyle(el);
    } catch {
      continue;
    }
    for (const prop of COLOR_PROPS) {
      const value = cs.getPropertyValue(prop);
      if (value && UNSUPPORTED_FN.test(value)) {
        style.setProperty(prop, replaceUnsupportedColors(value), "important");
      }
    }
  }
}

/**
 * Congela animações e transições no clone. Sem isso, elementos com `animate-fade-in`
 * reiniciam a animação no clone e são capturados com opacidade 0 (PDF em branco).
 */
export function disableAnimations(doc: Document): void {
  const style = doc.createElement("style");
  style.setAttribute("data-pdf-capture", "");
  style.textContent =
    "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}";
  (doc.head || doc.documentElement).appendChild(style);
}

/** Prepara o documento clonado pelo html2canvas: sem animações e com cores em rgb(). */
export function prepareCloneForCapture(doc: Document): void {
  disableAnimations(doc);
  fixUnsupportedColors(doc);
}

/** Cor de fundo do documento atual em rgb(), útil como `backgroundColor` do html2canvas. */
export function resolvedBackground(el: Element = document.body, fallback = "#ffffff"): string {
  try {
    const bg = getComputedStyle(el).backgroundColor;
    if (!bg || bg === "transparent" || /rgba\(0, 0, 0, 0\)/.test(bg)) return fallback;
    return cssColorToRgb(bg);
  } catch {
    return fallback;
  }
}
