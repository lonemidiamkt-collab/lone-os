"use client";

// components/conteudo/QualidadeDaEntrega.tsx — os 4 números da entrega (23/12/2026): % aprovada de primeira,
// ajustes por peça, horas do pedido à primeira arte e % no ar no dia combinado; por cliente, social ou designer.
// A causa aparece junto para o número servir para achar onde o processo falha, não para apontar culpado.
// Dados: GET /api/conteudo/qualidade (lib/conteudo/qualidade.ts).

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, RefreshCw, Target } from "lucide-react";
import { chamar } from "@/lib/api/chamar";
import Skeleton from "@/components/ui/Skeleton";
import { rotuloCausa } from "@/lib/conteudo/ajustes";
import type { Agrupamento, Numeros } from "@/lib/conteudo/qualidade";

interface Resposta {
  dias: number;
  por: Agrupamento;
  geral: Numeros | null;
  grupos: Numeros[];
  referencia: { com: { n: number; primeira: number | null }; sem: { n: number; primeira: number | null } };
  semCategoria: number;
}

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
const num = (v: number | null, casas = 1) => (v === null ? "—" : v.toLocaleString("pt-BR", { maximumFractionDigits: casas }));
const horas = (v: number | null) => (v === null ? "—" : v < 48 ? `${num(v)} h` : `${num(v / 24)} dias`);

function causaPrincipal(c: Numeros["causas"]): string | null {
  const [id] = Object.entries(c).filter(([k]) => k !== "indefinida").sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0] ?? [];
  return id ? rotuloCausa(id) : null;
}

export default function QualidadeDaEntrega() {
  const [dias, setDias] = useState(30);
  const [por, setPor] = useState<Agrupamento>("cliente");
  const [dados, setDados] = useState<Resposta | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    const r = await chamar<Resposta>(`/api/conteudo/qualidade?dias=${dias}&por=${por}`);
    setCarregando(false);
    if (r.ok && r.data) { setDados(r.data); setErro(null); }
    else setErro(r.erro ?? "Não consegui ler a qualidade da entrega.");
  }, [dias, por]);
  useEffect(() => { void carregar(); }, [carregar]);

  const g = dados?.geral;
  const ref = dados?.referencia;

  return (
    <section className="space-y-4" aria-labelledby="qualidade-titulo">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="qualidade-titulo" className="text-lone-h2 tracking-tight text-foreground flex items-center gap-2"><Target size={16} aria-hidden /> Qualidade da entrega</h2>
          <p className="text-lone-caption text-muted-foreground mt-0.5">Peças criadas nos últimos {dias} dias · o motivo de cada ajuste, contado</p>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="qualidade-por" className="sr-only">Agrupar por</label>
          <select id="qualidade-por" value={por} onChange={(e) => setPor(e.target.value as Agrupamento)}
            className="h-9 rounded-lg border border-input bg-card px-3 text-xs text-foreground outline-none focus:border-primary">
            <option value="cliente">Por cliente</option>
            <option value="social">Por social</option>
            <option value="designer">Por designer</option>
          </select>
          <label htmlFor="qualidade-dias" className="sr-only">Período</label>
          <select id="qualidade-dias" value={dias} onChange={(e) => setDias(Number(e.target.value))}
            className="h-9 rounded-lg border border-input bg-card px-3 text-xs text-foreground outline-none focus:border-primary">
            {[30, 60, 90].map((d) => <option key={d} value={d}>{d} dias</option>)}
          </select>
          <button onClick={() => void carregar()} disabled={carregando} title="Atualizar"
            className="h-9 w-9 grid place-items-center rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-50">
            <RefreshCw size={14} className={carregando ? "animate-spin" : ""} aria-hidden />
          </button>
        </div>
      </div>

      {erro && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-lone-danger-border bg-lone-danger-bg px-4 py-3 text-sm text-lone-danger">
          <span className="flex items-center gap-2"><AlertCircle size={15} aria-hidden /> {erro}</span>
          <button onClick={() => void carregar()} className="text-xs underline shrink-0">Tentar de novo</button>
        </div>
      )}

      {carregando && !dados ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-xl" />)}</div>
      ) : g ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { rotulo: "Aprovadas de primeira", valor: pct(g.primeira), nota: `${g.comArte} peças com arte` },
              { rotulo: "Ajustes por peça", valor: num(g.ajustesPorPeca, 2), nota: g.topCategoria ? `mais comum: ${g.topCategoria}` : "sem categoria ainda" },
              { rotulo: "Do pedido à 1ª arte", valor: horas(g.horasAteArte), nota: "mediana" },
              { rotulo: "No ar no dia combinado", valor: pct(g.noDia), nota: "posts ligados ao card" },
            ].map((k) => (
              <div key={k.rotulo} className="rounded-xl border border-border bg-card p-4">
                <p className="text-lone-caption text-muted-foreground">{k.rotulo}</p>
                <p className="text-2xl font-semibold tabular-nums text-foreground mt-1">{k.valor}</p>
                <p className="text-[11px] text-muted-foreground mt-0.5 truncate">{k.nota}</p>
              </div>
            ))}
          </div>

          {ref && ref.com.n > 0 && ref.sem.n > 0 && (
            <p className="text-xs text-muted-foreground">
              Pedido <b className="text-foreground">com referência</b>: {pct(ref.com.primeira)} aprovadas de primeira ({ref.com.n} peças) ·
              {" "}<b className="text-foreground">sem referência</b>: {pct(ref.sem.primeira)} ({ref.sem.n} peças).
            </p>
          )}

          <div className="rounded-xl border border-border bg-card overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-muted-foreground">
                <tr className="border-b border-border">
                  <th scope="col" className="text-left font-medium px-4 py-2">{por === "cliente" ? "Cliente" : por === "social" ? "Social" : "Designer"}</th>
                  <th scope="col" className="text-right font-medium px-3 py-2">Peças</th>
                  <th scope="col" className="text-right font-medium px-3 py-2">De primeira</th>
                  <th scope="col" className="text-right font-medium px-3 py-2">Ajustes/peça</th>
                  <th scope="col" className="text-right font-medium px-3 py-2">Até a 1ª arte</th>
                  <th scope="col" className="text-right font-medium px-3 py-2">No dia</th>
                  <th scope="col" className="text-left font-medium px-3 py-2">O que mais volta</th>
                  <th scope="col" className="text-left font-medium px-4 py-2">Por quê</th>
                </tr>
              </thead>
              <tbody>
                {dados!.grupos.map((l) => (
                  <tr key={l.chave} className="border-b border-border last:border-0">
                    <td className="px-4 py-2 text-foreground">{l.nome}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{l.comArte}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{pct(l.primeira)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(l.ajustesPorPeca, 2)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{horas(l.horasAteArte)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{pct(l.noDia)}</td>
                    <td className="px-3 py-2 text-muted-foreground">{l.topCategoria ?? "—"}</td>
                    <td className="px-4 py-2 text-muted-foreground">{causaPrincipal(l.causas) ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {dados!.semCategoria > 0 && (
            <p className="text-lone-caption text-muted-foreground">{dados!.semCategoria} ajuste{dados!.semCategoria === 1 ? "" : "s"} ainda sem categoria — a classificação roda a cada 30 minutos.</p>
          )}
        </>
      ) : null}
    </section>
  );
}
