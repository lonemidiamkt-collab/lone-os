"use client";

// components/inicio/SemanaDoSocial.tsx — no Início do social: quantos posts faltam programar na
// semana e em quem. A mesma conta do mapa da tela Social (lib/conteudo/semana-social.ts).

import { useEffect, useMemo } from "react";
import Link from "next/link";
import { AlertTriangle, Check, ChevronRight } from "lucide-react";
import { useProgramacao } from "@/components/social/useProgramacao";
import Skeleton from "@/components/ui/Skeleton";
import { useRole } from "@/lib/context/RoleContext";
import { clientesDoQuadro } from "@/lib/conteudo/dono-social";
import { ddmm, segundaDaSemana } from "@/lib/conteudo/lacunas";
import { somarDias } from "@/lib/conteudo/no-ar";
import { mapaDaSemana, paraPauta, resumoDaSemana } from "@/lib/conteudo/semana-social";
import { cn, todaySP } from "@/lib/utils";
import { useClientsStore } from "@/stores/useClientsStore";
import { useContentStore } from "@/stores/useContentStore";

const MOSTRAR = 5;

export default function SemanaDoSocial() {
  const { currentUser } = useRole();
  const clients = useClientsStore((s) => s.clients);
  const clientesOk = useClientsStore((s) => s.initialized);
  const erroClientes = useClientsStore((s) => s.erro);
  const initClients = useClientsStore((s) => s.init);
  const cards = useContentStore((s) => s.contentCards);
  const cardsOk = useContentStore((s) => s.initialized);
  const erroCards = useContentStore((s) => s.loadError);
  const initContent = useContentStore((s) => s.init);
  useEffect(() => { void initClients(); void initContent(); }, [initClients, initContent]);

  const hoje = todaySP();
  const segunda = segundaDaSemana(hoje);
  const { dados, erro: erroProgramacao } = useProgramacao(segunda, somarDias(segunda, 6));
  const mapas = useMemo(() => {
    if (!dados) return null;
    const clientes = clientesDoQuadro(clients, currentUser).map(paraPauta);
    return [segunda, somarDias(segunda, 7)].map((s) => mapaDaSemana({ clientes, cards, segunda: s, hoje, programacao: dados }));
  }, [dados, clients, cards, currentUser, segunda, hoje]);

  if (!clientesOk || !cardsOk || !mapas) {
    if (erroClientes || erroCards || erroProgramacao) {
      return (
        <section className="flex items-center gap-2 rounded-xl border border-border bg-card p-5 text-[13px] text-lone-warning">
          <AlertTriangle size={14} className="shrink-0" aria-hidden /> Não consegui conferir os posts da semana agora.
        </section>
      );
    }
    return <Skeleton className="h-56 rounded-xl" />;
  }

  const [esta, proxima] = mapas;
  const comFalta = esta.linhas.filter((l) => l.faltam > 0);
  const pct = esta.contratados ? Math.round((esta.cobertos / esta.contratados) * 100) : 100;
  return (
    <section aria-label="Posts da semana" className="rounded-xl border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="mb-1 text-lone-eyebrow uppercase text-muted-foreground">Sua semana</p>
          <h2 className="text-lone-h2 tracking-tight text-foreground">
            {resumoDaSemana(esta)}
          </h2>
        </div>
        <Link href="/social" className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline">Abrir a semana <ChevronRight size={13} aria-hidden /></Link>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className={cn("h-full rounded-full", pct === 100 ? "bg-lone-success" : "bg-lone-warning")} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1.5 text-xs tabular-nums text-muted-foreground">{esta.cobertos} de {esta.contratados} posts publicados ou programados</p>

      {comFalta.length > 0 ? (
        <ul className="mt-3 space-y-0.5 border-t border-border pt-3">
          {comFalta.slice(0, MOSTRAR).map((l) => (
            <li key={l.clientId}>
              <Link href={`/social?client=${l.clientId}`} className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/60">
                <span className="truncate text-[13px] text-foreground">{l.nome}</span>
                <span className="shrink-0 text-xs tabular-nums text-lone-warning">
                  falta{l.faltam > 1 ? "m" : ""} {l.faltam}{l.programadoAte && ` · até ${ddmm(l.programadoAte)}`}
                </span>
              </Link>
            </li>
          ))}
          {comFalta.length > MOSTRAR && <li className="px-2 pt-1 text-xs text-muted-foreground">e mais {comFalta.length - MOSTRAR} cliente{comFalta.length - MOSTRAR > 1 ? "s" : ""}</li>}
        </ul>
      ) : esta.contratados > 0 && esta.clientesSemInformacao === 0 && (
        <p className="mt-3 flex items-center gap-1.5 border-t border-border pt-3 text-xs text-lone-success"><Check size={13} aria-hidden /> Todos os clientes programados nesta semana.</p>
      )}
      {esta.clientesSemInformacao > 0 && (
        <Link href="/social" className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3 text-xs text-muted-foreground hover:text-foreground">
          {comFalta.length > 0 ? `${esta.clientesSemInformacao} cliente${esta.clientesSemInformacao > 1 ? "s" : ""} sem programação informada` : "Informe até quando eles estão programados"} <ChevronRight size={13} className="shrink-0" aria-hidden />
        </Link>
      )}
      {proxima.faltam > 0 && <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">Próxima semana: <span className="tabular-nums text-foreground">{proxima.faltam}</span> posts por programar.</p>}
    </section>
  );
}
