"use client";

import { artePronta } from "@/lib/conteudo/arte-pronta";
import { useMemo } from "react";
import { CheckCircle2, Clock, CalendarCheck } from "lucide-react";
import LinhaPendencia from "@/components/ui/LinhaPendencia";
import type { ContentCard } from "@/lib/types";

// 📅 Fechamento do dia — pro social ver, num relance, se JÁ tem arte de TODOS os clientes que têm
// post programado pra HOJE. Base: os cards com dueDate = hoje. Arte "pronta" = designer entregou ou o
// card já está agendado/publicado (imagem no card pode ser referência — Onda 4, 4.9). Puramente client-side (usa os cards
// que a página já carregou); não bate no banco.

/** Postagem é seg/qua/sex (playbook §4). Terça e quinta ninguém deve ter card — e sem isso o
 *  painel gritaria "22 sem card nenhum" toda terça, que é o tipo de alarme falso que faz o time
 *  parar de olhar justamente o painel criado pra evitar cliente esquecido. */
const DIAS_DE_POSTAGEM = new Set([1, 3, 5]);
/** Quarta é dia LEVE: nem todo cliente posta (playbook — quarta é vídeo pra quem grava). Cobrar
 *  card de todo mundo na quarta acusaria gente que está certa. */
const DIA_FIRME = new Set([1, 5]);

const hojeLocal = (): string => {
  // YYYY-MM-DD no fuso LOCAL do navegador (BRT) — due_date é uma date "seca".
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
};

interface ClienteDia {
  clientId: string;
  clientName: string;
  total: number;
  prontas: number;
  /** Próxima data JÁ agendada por ele (YYYY-MM-DD), quando não há card pra hoje. Quem adiantou
   *  arte pra quarta não está esquecido — é o contrário, está na frente. */
  proxima?: string;
}

export default function DailyClosePanel({ cards, clientes, carregado }: {
  cards: ContentCard[]; clientes: { id: string; name: string }[];
  /** Cards e clientes já chegaram. Antes disso o painel dizia "sem card nenhum" para a carteira inteira. */
  carregado: boolean;
}) {
  const diaSemana = new Date().getDay();
  const ehDiaDePostagem = DIAS_DE_POSTAGEM.has(diaSemana);
  const cobraTodos = DIA_FIRME.has(diaSemana);

  const { lista, prontosCount, comPost, semCard, adiantados } = useMemo(() => {
    const hoje = hojeLocal();
    const doDia = cards.filter((c) => c.dueDate === hoje);
    // O QUE ELE JÁ AGENDOU PRA FRENTE. O painel julgava só pelo dia de hoje: quem adiantou arte
    // pra quarta aparecia igualzinho a quem não fez nada. São situações opostas — uma é
    // organização, a outra é esquecimento — e tratá-las igual ensina o time a ignorar a lista.
    const futuroPorCliente = new Map<string, string>();
    for (const c of cards) {
      if (!c.dueDate || c.dueDate <= hoje) continue;
      const atual = futuroPorCliente.get(c.clientId);
      if (!atual || c.dueDate < atual) futuroPorCliente.set(c.clientId, c.dueDate);
    }
    const map = new Map<string, ClienteDia>();

    // A CARTEIRA INTEIRA É A BASE, NÃO SÓ QUEM TEM CARD. Antes o denominador contava apenas os
    // clientes COM card do dia: quem foi esquecido não entrava na conta e o painel mostrava
    // "15/16" parecendo quase perfeito, escondendo 14 clientes sem nada. Foi assim que dois
    // clientes ficaram semanas sem post sem ninguém ver (Bazar Ribeiro, 35 dias).
    // Esquecer de criar o card É a falha — então ela tem que aparecer, não sumir.
    // Só nos dias FIRMES (seg/sex) a carteira inteira entra na conta. Na quarta o painel volta a
    // olhar apenas quem tem card, porque quarta nem todo cliente posta.
    if (cobraTodos) {
      for (const cl of clientes) {
        map.set(cl.id, {
          clientId: cl.id, clientName: cl.name || "Cliente", total: 0, prontas: 0,
          proxima: futuroPorCliente.get(cl.id),
        });
      }
    }

    for (const c of doDia) {
      const cur = map.get(c.clientId) ?? { clientId: c.clientId, clientName: c.clientName || "Cliente", total: 0, prontas: 0 };
      cur.total += 1;
      if (artePronta(c)) cur.prontas += 1;
      map.set(c.clientId, cur);
    }
    const lista = [...map.values()].sort((a, b) => {
      // Sem card nenhum é o pior caso — vai no topo, antes até de quem tem arte pendente.
      // 0 = não tem nada (pior) · 1 = tem card hoje faltando arte · 2 = adiantou pra frente
      // 3 = pronto. "Adiantado" fica ANTES de "pronto" só pra ficar visível, não como cobrança.
      const rank = (c: ClienteDia) =>
        c.total === 0 ? (c.proxima ? 2 : 0) : c.prontas >= c.total ? 3 : 1;
      const d = rank(a) - rank(b);
      return d !== 0 ? d : a.clientName.localeCompare(b.clientName);
    });
    const prontosCount = lista.filter((c) => c.total > 0 && c.prontas >= c.total).length;
    // "Sem card" agora é só quem não tem NADA — nem hoje, nem agendado pra frente.
    const semCard = lista.filter((c) => c.total === 0 && !c.proxima).length;
    const adiantados = lista.filter((c) => c.total === 0 && !!c.proxima).length;
    return { lista, prontosCount, comPost: lista.length, semCard, adiantados };
  }, [cards, clientes, cobraTodos]);

  // Terça e quinta não são dia de postagem: o painel some em vez de acusar o dia inteiro.
  if (!carregado || !ehDiaDePostagem || comPost === 0) return null;

  // Quem não tem card NENHUM também é pendência — e a mais grave: as outras esperam arte, essa
  // esperou alguém lembrar do cliente.
  // Quem adiantou pra frente sai da lista de pendência — cobrar quem se organizou é o caminho
  // mais rápido pro time deixar de confiar no painel.
  const pendentes = lista.filter((c) => (c.total === 0 && !c.proxima) || (c.total > 0 && c.prontas < c.total));
  const tudoPronto = pendentes.length === 0;

  return (
    <LinhaPendencia
      icone={tudoPronto ? CheckCircle2 : CalendarCheck}
      titulo="Fechamento do dia"
      tom={tudoPronto ? "ok" : semCard > 0 ? "critico" : "atencao"}
      resumo={tudoPronto && adiantados === 0 ? "todos com arte" : [
        `${prontosCount}/${comPost} com arte`,
        semCard > 0 && `${semCard} sem card`,
        adiantados > 0 && `${adiantados} adiantado${adiantados > 1 ? "s" : ""}`,
      ].filter(Boolean).join(" · ")}
    >
        <div className="space-y-1.5">
          {pendentes.length === 0 ? (
            <p className="text-xs text-lone-success flex items-center gap-1.5">
              <CheckCircle2 size={13} /> Todos os {comPost} clientes com post hoje já têm arte.
            </p>
          ) : (
            <>
              <p className="text-[11px] text-muted-foreground uppercase tracking-wide font-medium">Pendentes hoje ({pendentes.length})</p>
              {pendentes.map((c) => (
                <div key={c.clientId} className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border ${
                  c.total === 0
                    ? "bg-destructive/[0.08] border-destructive/30"
                    : "bg-lone-warning-bg border-lone-warning-border"
                }`}>
                  <span className="text-xs font-medium text-foreground truncate">{c.clientName}</span>
                  <span className="text-[11px] text-lone-warning flex items-center gap-1 shrink-0">
                    <Clock size={11} />
                    {c.total === 0 ? "sem card pra hoje" : `${c.total - c.prontas} de ${c.total} sem arte`}
                  </span>
                </div>
              ))}
            </>
          )}
          {adiantados > 0 && (
            <div className="pt-1">
              <p className="text-[11px] text-muted-foreground uppercase tracking-wide font-medium mb-1.5">
                Adiantados ({adiantados})
              </p>
              {lista.filter((c) => c.total === 0 && c.proxima).map((c) => (
                <div key={c.clientId} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-lone-success-bg border border-lone-success-border mb-1.5">
                  <span className="text-xs font-medium text-foreground truncate">{c.clientName}</span>
                  <span className="text-[11px] text-lone-success shrink-0">
                    já agendado p/ {c.proxima!.split("-").reverse().slice(0, 2).join("/")}
                  </span>
                </div>
              ))}
            </div>
          )}

          {lista.some((c) => c.total > 0 && c.prontas >= c.total) && (
            <>
              <p className="text-[11px] text-muted-foreground uppercase tracking-wide font-medium pt-1.5">Prontos</p>
              <div className="flex flex-wrap gap-1.5">
                {lista.filter((c) => c.prontas >= c.total).map((c) => (
                  <span key={c.clientId} className="text-[11px] px-2 py-1 rounded-lg bg-lone-success-bg text-lone-success border border-lone-success-border flex items-center gap-1">
                    <CheckCircle2 size={11} /> {c.clientName}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
    </LinhaPendencia>
  );
}
