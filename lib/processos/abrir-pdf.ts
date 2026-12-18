// lib/processos/abrir-pdf.ts — "Ver PDF" e "Baixar" de uma rota autenticada, no navegador.
//
// As rotas de PDF pedem o token da sessão (authedFetch), então não dá para usar um <a href> direto.
// VER: a aba nova é aberta NA HORA do clique (antes do await) — o Safari do iPhone bloqueia
// window.open feito depois de uma espera — e recebe o PDF quando ele fica pronto. Se o PDF falhar, a
// aba fecha e o erro volta para a tela (falha aparece como falha, nunca como aba em branco).
// BAIXAR: o arquivo vem como blob e é salvo com o nome que a rota mandou.

import { authedFetch } from "@/lib/supabase/authed-fetch";

function nomeDoCabecalho(r: Response, padrao: string): string {
  const cd = r.headers.get("Content-Disposition") ?? "";
  const m = /filename="([^"]+)"/.exec(cd);
  return m?.[1] ?? padrao;
}

async function erroDe(r: Response): Promise<string> {
  const j = await r.json().catch(() => null) as { error?: string } | null;
  if (j?.error) return j.error;
  if (r.status === 502 || r.status === 503 || r.status === 504) return "O gerador de PDF está ocupado. Tente de novo em alguns segundos.";
  return `Não consegui gerar o PDF (erro ${r.status}).`;
}

/** Devolve null se deu certo, ou a frase do erro para mostrar. */
export async function abrirPdf(url: string, modo: "ver" | "baixar", nomePadrao = "processo.pdf"): Promise<string | null> {
  const aba = modo === "ver" ? window.open("", "_blank") : null;
  if (aba) {
    try { aba.document.title = "Gerando PDF…"; aba.document.body.innerHTML = '<p style="font:16px -apple-system,sans-serif;padding:24px;color:#555">Gerando o PDF…</p>'; } catch { /* aba de outra origem */ }
  }
  try {
    const r = await authedFetch(modo === "baixar" ? `${url}${url.includes("?") ? "&" : "?"}baixar=1` : url);
    if (!r.ok) { aba?.close(); return await erroDe(r); }
    const blob = await r.blob();
    const link = URL.createObjectURL(blob);
    if (modo === "ver") {
      if (aba) aba.location.href = link;
      else window.location.href = link; // pop-up bloqueado: abre na própria aba
      setTimeout(() => URL.revokeObjectURL(link), 60_000);
    } else {
      const a = document.createElement("a");
      a.href = link; a.download = nomeDoCabecalho(r, nomePadrao);
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(link), 5_000);
    }
    return null;
  } catch {
    aba?.close();
    return "Sem conexão com o servidor. Tente de novo.";
  }
}
