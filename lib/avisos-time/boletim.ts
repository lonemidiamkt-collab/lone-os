// lib/avisos-time/boletim.ts — monta o texto do boletim do time (vira PDF em lib/reports/avisoPdf.ts).
//
// Ordem fixa: primeiro o que pede DECISÃO (com o código para responder no grupo), depois os avisos.
// Nada é descartado: todo item da fila entra, com o texto inteiro como foi escrito.

export interface ItemFila {
  id: string;
  created_at: string;
  prioridade: "decisao" | "info";
  titulo: string;
  texto: string;
  codigo: string | null;
  mencionados: string[] | null;
}

export interface Boletim {
  titulo: string;
  texto: string;
  resumo: string;
  mencionados: string[];
  decisoes: number;
  avisos: number;
}

const hora = (iso: string) =>
  new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

/**
 * O aviso nasceu para o grupo e diz "👉 Responde aqui: ok". No PDF não há "aqui" para responder: a linha
 * de ação sai e o código, logo acima, diz como responder. Só a linha que começa com 👉 sai.
 */
export function semLinhaDeAcao(texto: string): string {
  return texto.split("\n").filter((l) => !/^\s*👉/u.test(l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** "Boletim das 11h". A hora vem de quem chama (o cron), em BRT. */
export function tituloDoBoletim(agora: Date): string {
  const h = Number(agora.toLocaleTimeString("en-GB", { hour: "2-digit", hour12: false, timeZone: "America/Sao_Paulo" }));
  return `Boletim das ${h}h`;
}

export function montarBoletim(itens: ItemFila[], agora: Date): Boletim {
  const ordem = [...itens].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const decisoes = ordem.filter((i) => i.prioridade === "decisao");
  const avisos = ordem.filter((i) => i.prioridade === "info");
  const partes: string[] = [];

  if (decisoes.length) {
    partes.push(`*✅ PRECISA DE DECISÃO (${decisoes.length})*`);
    partes.push("_Responda aqui no grupo com *ok* ou *não* e o código. Ex.: ok a1b2_");
    for (const d of decisoes) {
      partes.push("———");
      partes.push(`*${d.titulo}*`);
      partes.push(d.codigo ? `_${hora(d.created_at)} · Responder: *ok ${d.codigo}* · *não ${d.codigo}*_` : `_${hora(d.created_at)}_`);
      partes.push(d.codigo ? semLinhaDeAcao(d.texto) : d.texto);
    }
  }

  if (avisos.length) {
    if (partes.length) partes.push("———");
    partes.push(`*📋 AVISOS (${avisos.length})*`);
    for (const a of avisos) {
      partes.push("———");
      partes.push(`*${a.titulo}*`);
      partes.push(`_${hora(a.created_at)}_`);
      partes.push(a.texto);
    }
  }

  const resumoPartes = [
    decisoes.length ? plural(decisoes.length, "decisão", "decisões") : "",
    avisos.length ? plural(avisos.length, "aviso", "avisos") : "",
  ].filter(Boolean);
  const mencionados = [...new Set(ordem.flatMap((i) => i.mencionados ?? []))];

  return {
    titulo: tituloDoBoletim(agora),
    texto: partes.join("\n"),
    resumo: resumoPartes.join(" e ") + (decisoes.length ? " — responda com ok + código" : ""),
    mencionados,
    decisoes: decisoes.length,
    avisos: avisos.length,
  };
}
