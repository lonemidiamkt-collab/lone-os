// lib/cs/marcar-aprovacao.ts — grava o "aprovado" do cliente no grupo: entrega inferida (se for o caso) + Agendado.
// Server-only. Quem escolhe o card é lib/cs/aprovacao-cliente.ts.
//
// Revisão da Onda 4 (25/11/2026): o bloco morava dentro do inbound, sem teste. Card "Com o cliente" sem a data da
// entrega (foi levado à mão) não estava na lista de etapas aceitas: a entrega gravava, a aprovação NÃO, e ninguém era
// avisado. Aqui só há dois desfechos: marcou, ou a frase de por que não marcou.

import { executarTransicao, trocarEtapa } from "@/lib/conteudo/producao-server";
import { rotuloCompleto, statusDaEtapa } from "@/lib/conteudo/etapas";
import type { CardCandidato } from "@/lib/cs/aprovacao-cliente";

export type ResultadoAprovacao = { ok: true } | { ok: false; erro: string };

const semPonto = (s: string) => s.replace(/\.$/, "");

export async function marcarAprovacaoDoCliente(card: CardCandidato, op: { inferirEntrega: boolean; designer: string | null }): Promise<ResultadoAprovacao> {
  // A entrega inferida passa pela transição de design: grava a entrega E fecha o pedido de arte. Antes da aprovação:
  // assim o aceite fica depois da entrega e não cai com ela.
  if (op.inferirEntrega) {
    const ent = await executarTransicao(card.id, { tipo: "entregue", quem: op.designer }, { quem: "CS (aprovação no grupo)" });
    if (!ent.ok) return { ok: false, erro: `não consegui registrar a entrega (${ent.erro})` };
  }
  const r = await trocarEtapa(card.id, statusDaEtapa("agendado"), {
    quem: "Cliente (grupo)",
    // Com a entrega inferida o card acabou de ser mexido aqui; sem ela, tem que estar onde foi escolhido, com a mesma arte.
    visto: op.inferirEntrega ? undefined : { status: card.status, entrega: card.designerDeliveredAt },
    soDe: op.inferirEntrega ? ["com_designer", "revisao", "com_cliente"] : ["com_cliente"],
    extras: (_c, agora) => ({ client_approved_at: agora }),
  });
  // A entrega inferida fica: o cliente viu a arte. Só a aprovação faltou, e a frase diz isso.
  const ficou = op.inferirEntrega ? " A entrega ficou registrada." : "";
  if (!r.ok) return { ok: false, erro: `${semPonto(r.erro)}.${ficou}` };
  if (r.semEfeito) return { ok: false, erro: `o card já estava em ${rotuloCompleto(r.card.status as string)} quando a aprovação chegou — confira e marque à mão.${ficou}` };
  return { ok: true };
}

/** Está na Revisão, mas já esteve com o cliente nos últimos 21 dias: a arte que ele viu foi trocada. */
export function voltouDoCliente(status: string, entrouEm: Record<string, string> | null | undefined, agora: Date): boolean {
  const t = entrouEm?.[statusDaEtapa("com_cliente")];
  return status === statusDaEtapa("revisao") && !!t && agora.getTime() - new Date(t).getTime() < 21 * 86400_000;
}
