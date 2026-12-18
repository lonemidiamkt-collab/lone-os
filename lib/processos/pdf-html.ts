// lib/processos/pdf-html.ts — o HTML do PDF de um processo (e da gaveta inteira), para o mesmo
// renderizador dos outros PDFs do sistema (lib/traffic/renderPdf.ts → container de Chromium).
//
// Pedido do Roberto (18/12/2026): "a pessoa clica na gaveta e tem o PDF todo bonitinho, bem
// estruturado, para eles conseguirem usar". Usar = imprimir e ticar, ou abrir no celular no meio do
// trabalho. Por isso: capa limpa, um resumo que cabe na primeira folha, passos numerados com quadrado
// de checklist, e um "checklist rápido" no fim, de uma página, para imprimir e marcar.
//
// Puro (string → string): o teste monta o HTML de um processo inventado sem subir nada. O logo vai
// como SVG embutido (as formas de public/logo-lone.svg): o renderizador não precisa buscar arquivo
// e a marca sai nítida em qualquer zoom. O rodapé (versão e página) vai no rodapeProcesso(), que a
// rota passa ao renderizador — numeração de página é coisa do Chromium, não do HTML.

import type { DocProcesso } from "./documento";

const BRAND = "#0d4af5";
const TINTA = "#111118";

export function esc(s: string | null | undefined): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** A marca da Lone (L + M), desenhada: L na cor do texto, M no azul da marca. */
export function logoSvg(tamanho = 34, corL = TINTA): string {
  return `<svg width="${tamanho}" height="${tamanho}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-label="Lone Mídia">`
    + `<polygon points="15,10 50,55 50,90 15,90" fill="${corL}"/>`
    + `<polygon points="50,20 50,90 85,90 85,10 50,55" fill="${BRAND}"/></svg>`;
}

const CSS = `
  @page { size: A4; margin: 18mm 16mm 20mm 16mm; }
  @page capa { margin: 0; }
  * { margin:0; padding:0; box-sizing:border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: Inter, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color:${TINTA}; font-size:10pt; line-height:1.5; }

  /* ── Capa ─────────────────────────────────────────────── */
  .capa { page: capa; width:210mm; height:297mm; position:relative; overflow:hidden; break-after: page; display:flex; flex-direction:column; }
  .capa .topo { padding:22mm 20mm 0; display:flex; align-items:center; gap:10pt; }
  .capa .marca { font-size:12pt; font-weight:700; letter-spacing:0.2pt; }
  .capa .marca small { display:block; font-size:7.5pt; font-weight:500; letter-spacing:1.6pt; text-transform:uppercase; color:#6b7280; }
  .capa .miolo { padding:0 20mm; margin-top:58mm; }
  .capa .eyebrow { font-size:8.5pt; font-weight:600; letter-spacing:2pt; text-transform:uppercase; color:${BRAND}; }
  .capa h1 { font-size:30pt; line-height:1.12; font-weight:700; margin-top:8pt; letter-spacing:-0.4pt; max-width:160mm; }
  .capa .resumo { font-size:11.5pt; color:#4b5563; margin-top:12pt; max-width:150mm; }
  /* A faixa termina 14mm antes do pé: o rodapé do Chromium (versão e página) cai no branco, legível. */
  .capa .faixa { margin-top:auto; margin-bottom:14mm; background:${BRAND}; color:#ffffff; padding:14mm 20mm 15mm; display:flex; gap:14mm; flex-wrap:wrap; }
  .capa .faixa div { min-width:28mm; }
  .capa .faixa dt { font-size:7pt; letter-spacing:1.6pt; text-transform:uppercase; opacity:0.75; }
  .capa .faixa dd { font-size:13pt; font-weight:600; margin-top:3pt; }
  .capa .risco { display:block; width:16mm; height:2.2pt; background:${BRAND}; margin-bottom:10pt; }

  /* ── Miolo ────────────────────────────────────────────── */
  .cab { display:flex; align-items:center; justify-content:space-between; border-bottom:0.75pt solid #e5e7eb; padding-bottom:6pt; margin-bottom:14pt; }
  .cab .esq { display:flex; align-items:center; gap:7pt; font-size:8pt; color:#6b7280; letter-spacing:0.4pt; }
  .cab .esq b { color:${TINTA}; font-weight:600; }
  .cab .cod { font-family: "SF Mono", Menlo, Consolas, monospace; font-size:8pt; color:#6b7280; }
  h2 { font-size:8pt; font-weight:700; letter-spacing:1.8pt; text-transform:uppercase; color:${BRAND}; margin:18pt 0 8pt; }
  h2:first-of-type { margin-top:0; }
  .resumo-grid { display:grid; grid-template-columns: 1fr 1fr; gap:10pt 18pt; border:0.75pt solid #e5e7eb; border-radius:8pt; padding:12pt 14pt; break-inside: avoid; }
  .resumo-grid .cheio { grid-column: 1 / -1; }
  .rot { font-size:7pt; font-weight:600; letter-spacing:1.4pt; text-transform:uppercase; color:#6b7280; margin-bottom:2pt; }
  .val { font-size:10pt; white-space:pre-line; }
  .chips { display:flex; flex-wrap:wrap; gap:4pt; }
  .chip { font-size:8.5pt; padding:1.5pt 7pt; border-radius:20pt; background:#eef2ff; color:#1e3a8a; }

  .passo { display:flex; gap:10pt; padding:10pt 0; border-bottom:0.75pt solid #f1f2f4; break-inside: avoid; }
  .passo:last-child { border-bottom:0; }
  .num { flex:0 0 22pt; height:22pt; border-radius:50%; background:${BRAND}; color:#fff; font-weight:700; font-size:10pt; display:flex; align-items:center; justify-content:center; }
  .passo .corpo { flex:1; min-width:0; }
  .passo h3 { font-size:11pt; font-weight:650; }
  .passo h3 small { font-weight:400; color:#6b7280; font-size:8.5pt; }
  .passo .inst { color:#374151; margin-top:3pt; white-space:pre-line; }
  .passo .meta { font-size:8pt; color:#6b7280; margin-top:5pt; }
  .passo .meta span + span::before { content:"·"; margin:0 5pt; color:#c5c9d0; }
  ul.check { list-style:none; margin-top:6pt; }
  ul.check li { display:flex; gap:7pt; align-items:flex-start; font-size:9pt; padding:1.5pt 0; }
  .box { flex:0 0 9pt; height:9pt; border:1pt solid #9ca3af; border-radius:2pt; margin-top:2.5pt; }

  .pronto { background:#eef2ff; border-left:3pt solid ${BRAND}; border-radius:0 8pt 8pt 0; padding:10pt 14pt; white-space:pre-line; break-inside: avoid; }
  .pronto .qual { margin-top:6pt; color:#374151; font-size:9pt; }
  .erro { display:flex; gap:9pt; padding:7pt 0; border-bottom:0.75pt solid #f1f2f4; break-inside: avoid; }
  .erro:last-child { border-bottom:0; }
  .erro .ex { flex:0 0 14pt; height:14pt; border-radius:50%; background:#fef3c7; color:#92400e; font-weight:700; font-size:8.5pt; display:flex; align-items:center; justify-content:center; margin-top:1pt; }
  .erro b { font-weight:600; }
  .erro p { color:#374151; font-size:9pt; margin-top:1pt; }

  .rapido { break-before: page; }
  .rapido .linha { display:flex; gap:9pt; align-items:flex-start; padding:7pt 0; border-bottom:0.75pt dashed #e5e7eb; }
  .rapido .linha .box { flex-basis:12pt; height:12pt; margin-top:1pt; }
  .rapido .n { font-weight:700; color:${BRAND}; min-width:16pt; }
  .rapido .q { margin-left:auto; color:#6b7280; font-size:8.5pt; white-space:nowrap; }
  .assina { margin-top:18pt; display:flex; gap:16pt; font-size:8.5pt; color:#6b7280; }
  .assina div { flex:1; border-top:0.75pt solid #9ca3af; padding-top:4pt; }

  /* ── Gaveta ───────────────────────────────────────────── */
  .indice h1 { font-size:20pt; font-weight:700; margin-bottom:4pt; }
  .indice .sub { color:#6b7280; margin-bottom:14pt; }
  .indice a { color:inherit; text-decoration:none; display:flex; gap:10pt; align-items:baseline; padding:8pt 0; border-bottom:0.75pt solid #f1f2f4; }
  .indice .i { font-weight:700; color:${BRAND}; min-width:18pt; }
  .indice .c { font-family: "SF Mono", Menlo, Consolas, monospace; font-size:8pt; color:#6b7280; min-width:44pt; }
  .indice .t { flex:1; font-weight:600; }
  .indice .v { font-size:8.5pt; color:#6b7280; white-space:nowrap; }
  .indice .anexos { margin-top:16pt; font-size:9pt; color:#374151; }
  .processo-gaveta { break-before: page; }
  .abertura { border-bottom:2pt solid ${BRAND}; padding-bottom:10pt; margin-bottom:16pt; }
  .abertura .eyebrow { font-size:8pt; font-weight:600; letter-spacing:1.8pt; text-transform:uppercase; color:${BRAND}; }
  .abertura h1 { font-size:19pt; line-height:1.2; font-weight:700; margin-top:4pt; }
  .abertura .meta { font-size:8.5pt; color:#6b7280; margin-top:4pt; }
  .vazio { color:#6b7280; font-style:italic; }
`;

function capa(eyebrow: string, titulo: string, resumo: string | null, faixa: [string, string][]): string {
  return `<section class="capa">
    <div class="topo">${logoSvg(40)}<div class="marca">Lone Mídia<small>Processos da casa</small></div></div>
    <div class="miolo">
      <span class="risco"></span>
      <div class="eyebrow">${esc(eyebrow)}</div>
      <h1>${esc(titulo)}</h1>
      ${resumo ? `<p class="resumo">${esc(resumo)}</p>` : ""}
    </div>
    <dl class="faixa">${faixa.filter(([, v]) => v).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
  </section>`;
}

function campo(rotulo: string, valor: string | null, cheio = false): string {
  if (!valor) return "";
  return `<div class="${cheio ? "cheio" : ""}"><div class="rot">${esc(rotulo)}</div><div class="val">${esc(valor)}</div></div>`;
}

/** O corpo do processo (tudo menos a capa). Usado sozinho no PDF da gaveta. */
export function corpoDoProcesso(d: DocProcesso): string {
  const resumo = [
    campo("Objetivo", d.objetivo, true),
    d.quemFaz.length
      ? `<div><div class="rot">Quem faz</div><div class="chips">${d.quemFaz.map((q) => `<span class="chip">${esc(q)}</span>`).join("")}</div></div>`
      : "",
    campo("Prazo", d.prazo),
    campo("Quando acontece", d.quando),
    campo("Frequência", d.frequencia),
    campo("O que entra", d.entradas),
    campo("O que sai", d.saidas),
  ].join("");

  const passos = d.passos.length
    ? d.passos.map((s) => {
        const meta = [s.quem ? `<span>Quem: ${esc(s.quem)}</span>` : "", s.onde ? `<span>Onde: ${esc(s.onde)}</span>` : "",
          s.prazo ? `<span>Prazo: ${esc(s.prazo)}</span>` : ""].join("");
        return `<div class="passo"><div class="num">${s.n}</div><div class="corpo">
          <h3>${esc(s.titulo)}${s.opcional ? ` <small>(opcional)</small>` : ""}</h3>
          ${s.instrucao ? `<p class="inst">${esc(s.instrucao)}</p>` : ""}
          ${meta ? `<div class="meta">${meta}</div>` : ""}
          <ul class="check">${s.checklist.map((c) => `<li><span class="box"></span><span>${esc(c)}</span></li>`).join("")}</ul>
        </div></div>`;
      }).join("")
    : `<p class="vazio">Este processo ainda não tem passos escritos.</p>`;

  const pronto = d.pronto || d.qualidade
    ? `<h2>Como saber que ficou pronto</h2><div class="pronto">${esc(d.pronto ?? "")}${d.qualidade ? `<div class="qual"><b>Qualidade:</b> ${esc(d.qualidade)}</div>` : ""}</div>`
    : "";

  const erros = d.errosComuns.length
    ? `<h2>Erros comuns</h2>${d.errosComuns.map((e) => `<div class="erro"><span class="ex">!</span><div><b>${esc(e.erro)}</b>${e.comoEvitar ? `<p>${esc(e.comoEvitar)}</p>` : ""}</div></div>`).join("")}`
    : "";

  const rapido = d.passos.length > 1
    ? `<section class="rapido"><h2>Checklist rápido — ${esc(d.codigo)}</h2>
        ${d.passos.map((s) => `<div class="linha"><span class="box"></span><span class="n">${s.n}</span><span>${esc(s.titulo)}</span>${s.quem ? `<span class="q">${esc(s.quem)}</span>` : ""}</div>`).join("")}
        <div class="assina"><div>Quem executou</div><div>Data</div></div>
      </section>`
    : "";

  return `${resumo ? `<h2>Em resumo</h2><div class="resumo-grid">${resumo}</div>` : ""}
    ${d.problema ? `<h2>Por que existe</h2><p class="val">${esc(d.problema)}</p>` : ""}
    <h2>Passo a passo</h2>${passos}
    ${pronto}${erros}${rapido}`;
}

function cabecalho(d: DocProcesso): string {
  return `<div class="cab"><div class="esq">${logoSvg(14)}<b>Lone Mídia</b> · ${esc(d.setor)}</div><span class="cod">${esc(d.codigo)} · v${esc(d.versao)}</span></div>`;
}

function documento(corpo: string, titulo: string): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>${CSS}</style></head><body>${corpo}</body></html>`;
}

/** PDF de UM processo: capa + resumo + passos + pronto + erros + checklist rápido. */
export function htmlDoProcesso(d: DocProcesso): string {
  const c = capa(`${d.tipo ?? "Processo"} · ${d.setor}`, d.titulo, d.resumo, [
    ["Setor", d.setor], ["Código", d.codigo], ["Versão", d.versao], ["Publicado em", d.data ?? ""],
  ]);
  return documento(`${c}${cabecalho(d)}${corpoDoProcesso(d)}`, `${d.codigo} — ${d.titulo}`);
}

export interface AnexoNoIndice { titulo: string; arquivo: string }

/** PDF da GAVETA inteira: capa do setor, índice clicável e cada processo a partir de página nova. */
export function htmlDaGaveta(setor: string, docs: DocProcesso[], geradoEm: string, anexos: AnexoNoIndice[] = []): string {
  const c = capa("Gaveta de processos", setor, `Os processos publicados do setor, na versão em vigor. Gerado em ${geradoEm}.`, [
    ["Setor", setor], ["Processos", String(docs.length)], ["Gerado em", geradoEm],
  ]);
  const indice = `<section class="indice">
    <h1>Índice</h1><p class="sub">${docs.length} ${docs.length === 1 ? "processo publicado" : "processos publicados"} · toque no nome para ir direto.</p>
    ${docs.map((d, i) => `<a href="#p-${i + 1}"><span class="i">${i + 1}</span><span class="c">${esc(d.codigo)}</span><span class="t">${esc(d.titulo)}</span><span class="v">v${esc(d.versao)}${d.data ? ` · ${esc(d.data)}` : ""}</span></a>`).join("")}
    ${docs.length === 0 ? `<p class="vazio">Nenhum processo publicado nesta gaveta ainda.</p>` : ""}
    ${anexos.length ? `<div class="anexos"><div class="rot">PDFs anexados a esta gaveta (abrem pelo painel, em Processos)</div>${anexos.map((a) => `<div>· ${esc(a.titulo)} <span class="cod">(${esc(a.arquivo)})</span></div>`).join("")}</div>` : ""}
  </section>`;
  const corpos = docs.map((d, i) => `<section class="processo-gaveta" id="p-${i + 1}">
      <div class="abertura"><div class="eyebrow">${i + 1} · ${esc(d.codigo)} · ${esc(d.tipo ?? "Processo")}</div><h1>${esc(d.titulo)}</h1>
      <div class="meta">Versão ${esc(d.versao)}${d.data ? ` · publicada em ${esc(d.data)}` : ""}</div></div>
      ${corpoDoProcesso(d)}
    </section>`).join("");
  return documento(`${c}${indice}${corpos}`, `Gaveta ${setor}`);
}

/** Rodapé do Chromium (footerTemplate): texto à esquerda, "Página X de Y" à direita. */
export function rodapeHtml(texto: string): string {
  return `<div style="width:100%;font-family:Helvetica,Arial,sans-serif;font-size:7.5px;color:#6b7280;padding:0 16mm;display:flex;justify-content:space-between;align-items:center;">`
    + `<span>${esc(texto)}</span><span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div>`;
}

export function rodapeProcesso(d: DocProcesso): string {
  return rodapeHtml(`Lone Mídia · ${d.codigo} — ${d.titulo} · versão ${d.versao}${d.data ? ` de ${d.data}` : ""}`);
}

export function rodapeGaveta(setor: string, geradoEm: string): string {
  return rodapeHtml(`Lone Mídia · Gaveta ${setor} · versões em vigor em ${geradoEm}`);
}

/** Nome de arquivo sem acento nem espaço. */
export function nomeDeArquivo(base: string): string {
  return base.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "processo";
}
