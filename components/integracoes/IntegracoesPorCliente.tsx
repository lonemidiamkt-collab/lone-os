"use client";

// components/integracoes/IntegracoesPorCliente.tsx — Sistema › Integrações › Por cliente (18/12/2026).
//
// Pedido do Roberto: "na parte de Integrações, já tem que ter todos os tipos de integração do cliente: conta de
// anúncio, Âncora, grupo do WhatsApp, conta do Google, tudo que for integração. E o sistema já tem que tentar fazer
// isso de forma automática".
//
// Uma linha por cliente ativo, uma coluna por tipo, quatro estados (ligado / sugestão / falta / com erro). Clicar na
// linha abre o que dá para fazer: ligar uma sugestão (pela rota que já grava aquele campo), dizer "não é deste
// cliente", desfazer o que a descoberta ligou sozinha. Tudo que se faz aqui se desfaz aqui (docs/ERRO_RECUPERAVEL.md).

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, CircleDashed, Lightbulb, RefreshCw, Search, Undo2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { chamar } from "@/lib/api/chamar";
import { cn } from "@/lib/utils";
import {
  COLUNAS, contarPorColuna, faltaAlgo, ondeResolver, pedidoDeLigar,
  type Celula, type EstadoCelula, type LinhaCliente, type SugestaoCelula, type TipoIntegracao,
} from "@/lib/integracoes/por-cliente";
import { TIPOS_DESCOBRIVEIS, type TipoDescobrivel } from "@/lib/integracoes/casamento";

interface UltimaProcura { em: string; quem: string; ok: boolean; ligados: number; pares?: number; erros: string[]; pendencias?: string[] }
interface Resposta {
  linhas: LinhaCliente[];
  ultimaProcura: UltimaProcura | null;
  comRegistro: boolean;
  avisos: string[];
  podeLigar: { whatsapp: boolean; instagram: boolean };
}
interface ResultadoProcura { ok: boolean; seco: boolean; ligados: { cliente: string; tipo: string; nome: string; erro?: string }[]; pares?: { erro?: string }[]; sugestoes: unknown[]; erros: string[]; pendencias: string[] }

const ESTADO: Record<EstadoCelula, { rotulo: string; classe: string; Icone: typeof CheckCircle2 }> = {
  ligado: { rotulo: "Ligado", classe: "border-lone-success-border bg-lone-success-bg text-lone-success", Icone: CheckCircle2 },
  sugestao: { rotulo: "Sugestão", classe: "border-lone-info-border bg-lone-info-bg text-lone-info", Icone: Lightbulb },
  falta: { rotulo: "Falta", classe: "border-border bg-muted text-muted-foreground", Icone: CircleDashed },
  erro: { rotulo: "Com erro", classe: "border-lone-danger-border bg-lone-danger-bg text-lone-danger", Icone: XCircle },
};

const ehDescobrivel = (t: TipoIntegracao): t is TipoDescobrivel => (TIPOS_DESCOBRIVEIS as readonly string[]).includes(t);
const hora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

function Selo({ c }: { c: Celula }) {
  const e = ESTADO[c.estado];
  return (
    <div className="min-w-0">
      <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-lone-caption font-medium", e.classe)}>
        <e.Icone size={11} aria-hidden="true" /> {e.rotulo}
      </span>
      <p className="mt-1 truncate text-lone-caption text-foreground" title={c.texto}>{c.texto}</p>
      {c.detalhe && <p className="truncate text-lone-caption text-muted-foreground" title={c.detalhe}>{c.detalhe}</p>}
    </div>
  );
}

export default function IntegracoesPorCliente() {
  const [dados, setDados] = useState<Resposta | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [procurando, setProcurando] = useState(false);
  const [soFaltando, setSoFaltando] = useState(true);
  const [coluna, setColuna] = useState<TipoIntegracao | "">("");
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState<string | null>(null);
  /** Sugestão esperando o segundo clique ("Confirmar"): `${clientId}|${tipo}|${chave}`. */
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    const r = await chamar<Resposta>("/api/integracoes/clientes");
    setCarregando(false);
    if (!r.ok || !r.data) { setErro(r.erro ?? "Não consegui montar a lista dos clientes."); return; }
    setErro(null); setDados(r.data);
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  const procurar = async () => {
    setProcurando(true);
    const r = await chamar<ResultadoProcura>("/api/system/integracoes-descoberta", {});
    setProcurando(false);
    if (!r.data) { toast.error(`A procura não rodou: ${r.erro ?? "erro desconhecido"}`); return; }
    const d = r.data;
    const ligados = d.ligados.filter((l) => !l.erro);
    const pares = (d.pares ?? []).filter((p) => !p.erro).length;
    const comPares = pares ? ` ${d.seco ? "Completaria" : "Completei"} o par Instagram/Página de ${pares} cliente${pares === 1 ? "" : "s"}.` : "";
    const frase0 = d.seco
      ? `Ensaio: ligaria ${ligados.length} e sugeriria ${d.sugestoes.length} (falta a migração para gravar).`
      : `Procurei agora: ${ligados.length} ligado${ligados.length === 1 ? "" : "s"} sozinho${ligados.length === 1 ? "" : "s"}, ${d.sugestoes.length} sugest${d.sugestoes.length === 1 ? "ão" : "ões"}.`;
    const frase = frase0 + comPares;
    // Falha de uma fonte aparece como falha, com o que falhou — nunca "nada encontrado".
    if (d.erros.length) toast.warning(`${frase} Não consegui ler tudo: ${d.erros.slice(0, 3).join(" · ")}`, { duration: 12_000 });
    else if (d.pendencias.length) toast.warning(`${frase} Falta configurar: ${d.pendencias.join(" · ")}`, { duration: 12_000 });
    else toast.success(frase);
    await carregar();
  };

  const linhas = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (dados?.linhas ?? []).filter((l) =>
      (!q || l.nome.toLowerCase().includes(q)) && (!soFaltando || faltaAlgo(l, coluna || null)));
  }, [dados, busca, soFaltando, coluna]);
  const contagem = useMemo(() => contarPorColuna(dados?.linhas ?? []), [dados]);
  const total = dados?.linhas.length ?? 0;
  const colunasVisiveis = coluna ? COLUNAS.filter((c) => c.tipo === coluna) : COLUNAS;

  const desfazer = async (logId: string, rotulo: string) => {
    setOcupado(logId);
    const r = await chamar<{ aviso?: string }>("/api/integracoes/clientes", { acao: "desfazer", logId });
    setOcupado(null);
    if (!r.ok) { toast.error(r.erro ?? "Não consegui desfazer."); return; }
    toast.success(`${rotulo} desfeito. A procura não liga este par de novo.${r.data?.aviso ? ` Atenção: ${r.data.aviso}` : ""}`);
    await carregar();
  };

  const recusar = async (l: LinhaCliente, tipo: TipoDescobrivel, s: SugestaoCelula) => {
    const id = `${l.id}|${tipo}|${s.chave}`;
    setOcupado(id);
    const r = await chamar("/api/integracoes/clientes", { acao: "recusar", clientId: l.id, tipo, chave: s.chave, nome: s.nome });
    setOcupado(null);
    if (!r.ok) { toast.error(r.erro ?? "Não consegui gravar."); return; }
    toast(`"${s.nome}" não será mais sugerido para ${l.nome}.`, {
      action: { label: "Desfazer", onClick: () => { void chamar("/api/integracoes/clientes", { acao: "desfazer_recusa", clientId: l.id, tipo, chave: s.chave }).then((x) => { if (!x.ok) toast.error(x.erro ?? "Não consegui desfazer."); void carregar(); }); } },
    });
    await carregar();
  };

  const ligar = async (l: LinhaCliente, tipo: TipoDescobrivel, s: SugestaoCelula) => {
    const id = `${l.id}|${tipo}|${s.chave}`;
    if (confirmando !== id) { setConfirmando(id); return; }
    setConfirmando(null);
    setOcupado(id);
    const p = pedidoDeLigar(tipo, l.id, s);
    const r = await chamar(p.url, p.corpo);
    if (!r.ok) {
      setOcupado(null);
      // 409 = já é de outro cliente: a transferência se faz na ficha, com o aviso de lá.
      toast.error(r.status === 409 ? `${r.erro} Para transferir, faça pela ficha do cliente.` : (r.erro ?? "Não consegui ligar."), { duration: 10_000 });
      return;
    }
    const c = await chamar<{ logId: string }>("/api/integracoes/clientes", { acao: "confirmar", clientId: l.id, tipo, chave: s.chave, nome: s.nome, pontos: s.pontos, motivo: s.motivo });
    setOcupado(null);
    const rotulo = COLUNAS.find((x) => x.tipo === tipo)?.rotulo ?? tipo;
    if (!c.ok || !c.data) toast.warning(`${rotulo} ligado em ${l.nome}, mas o registro falhou (${c.erro}). Para desfazer, use a ficha.`);
    else {
      const logId = c.data.logId;
      toast.success(`${rotulo} "${s.nome}" ligado em ${l.nome}.`, { action: { label: "Desfazer", onClick: () => { void desfazer(logId, rotulo); } }, duration: 10_000 });
    }
    await carregar();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-prose space-y-1">
          <p className="text-lone-body text-muted-foreground">
            Cada cliente ativo e cada integração dele. A procura automática olha o que a Lone já acessa (Meta, Google, grupos do
            WhatsApp) e liga sozinha só o que é certo: nome igual, uma opção só e ninguém mais usando. O resto aparece como
            sugestão para você confirmar. Tudo que ela liga dá para desfazer aqui.
          </p>
          {dados?.ultimaProcura && (
            <p className={cn("text-lone-caption", dados.ultimaProcura.ok ? "text-muted-foreground" : "text-lone-warning")}>
              Última procura: {hora(dados.ultimaProcura.em)} por {dados.ultimaProcura.quem} · {dados.ultimaProcura.ligados} ligado{dados.ultimaProcura.ligados === 1 ? "" : "s"} sozinho
              {!!dados.ultimaProcura.pares && <> · {dados.ultimaProcura.pares} par{dados.ultimaProcura.pares === 1 ? "" : "es"} Instagram/Página completado{dados.ultimaProcura.pares === 1 ? "" : "s"}</>}
              {!dados.ultimaProcura.ok && dados.ultimaProcura.erros.length > 0 && <> · não leu tudo: {dados.ultimaProcura.erros.slice(0, 2).join(" · ")}</>}
            </p>
          )}
          {!!dados?.ultimaProcura?.pendencias?.length && (
            <p className="text-lone-caption text-lone-warning">Falta configurar: {dados.ultimaProcura.pendencias.join(" · ")}</p>
          )}
          {dados && !dados.comRegistro && (
            <p className="text-lone-caption text-lone-warning">
              Falta aplicar a migração 20261218120000_integracoes_cliente.sql: a procura roda só como ensaio (não liga nada) e as sugestões novas não ficam salvas.
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void carregar()} disabled={carregando}>
            <RefreshCw className={cn(carregando && "animate-spin")} /> Atualizar
          </Button>
          <Button size="sm" onClick={() => void procurar()} disabled={procurando}>
            <Search className={cn(procurando && "animate-pulse")} /> {procurando ? "Procurando… (até 1 min)" : "Procurar agora"}
          </Button>
        </div>
      </div>

      {erro && (
        <p className="rounded-lg border border-lone-danger-border bg-lone-danger-bg p-3 text-lone-body text-lone-danger">
          {erro} <button onClick={() => void carregar()} className="underline">Tentar de novo</button>
        </p>
      )}
      {dados?.avisos.map((a) => (
        <p key={a} className="flex items-start gap-2 rounded-lg border border-lone-warning-border bg-lone-warning-bg p-3 text-lone-caption text-lone-warning">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" /> {a}
        </p>
      ))}
      {!dados && !erro && <p className="text-lone-body text-muted-foreground">Juntando as integrações de cada cliente…</p>}

      {dados && (
        <>
          {/* Resumo por coluna: clicar filtra a coluna. */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            {COLUNAS.map((c) => {
              const n = contagem[c.tipo];
              const ativo = coluna === c.tipo;
              return (
                <button key={c.tipo} onClick={() => setColuna(ativo ? "" : c.tipo)} title={c.ajuda} aria-pressed={ativo}
                  className={cn("rounded-lg border p-2 text-left transition-colors", ativo ? "border-primary bg-lone-brand-bg-soft" : "border-border bg-card hover:border-lone-border-strong")}>
                  <p className="text-lone-caption text-muted-foreground">{c.rotulo}</p>
                  <p className="text-lone-h2 text-foreground">{n.ligado}<span className="text-lone-caption text-muted-foreground">/{total}</span></p>
                  <p className="text-lone-caption text-muted-foreground">
                    {n.sugestao > 0 && <span className="text-lone-info">{n.sugestao} sug. </span>}
                    {n.erro > 0 && <span className="text-lone-danger">{n.erro} erro </span>}
                    {n.falta > 0 && <span>{n.falta} falta</span>}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-lone-body text-foreground">
              <input type="checkbox" checked={soFaltando} onChange={(e) => setSoFaltando(e.target.checked)} className="h-4 w-4 accent-primary" />
              Só quem está faltando algo{coluna ? ` em ${COLUNAS.find((c) => c.tipo === coluna)?.rotulo}` : ""}
            </label>
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cliente"
              className="h-8 w-56 rounded-md border border-input bg-transparent px-3 text-lone-body placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" />
            {coluna && <button onClick={() => setColuna("")} className="text-lone-caption text-primary hover:underline">ver todas as colunas</button>}
            <span className="text-lone-caption text-muted-foreground">{linhas.length} de {total} clientes</span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full min-w-[960px] border-collapse text-left">
              <thead>
                <tr className="border-b border-border">
                  <th className="sticky left-0 z-10 bg-card p-3 text-lone-eyebrow uppercase text-muted-foreground">Cliente</th>
                  {colunasVisiveis.map((c) => <th key={c.tipo} title={c.ajuda} className="p-3 text-lone-eyebrow uppercase text-muted-foreground">{c.rotulo}</th>)}
                </tr>
              </thead>
              <tbody>
                {linhas.length === 0 && (
                  <tr><td colSpan={colunasVisiveis.length + 1} className="p-6 text-center text-lone-body text-muted-foreground">
                    {soFaltando ? "Ninguém faltando nada aqui." : "Nenhum cliente com esse nome."}
                  </td></tr>
                )}
                {linhas.map((l) => {
                  const abre = aberto === l.id;
                  return (
                    <Fragment key={l.id}>
                      <tr className={cn("cursor-pointer border-b border-border align-top hover:bg-muted/40", abre && "bg-muted/40")}
                        onClick={() => setAberto(abre ? null : l.id)} aria-expanded={abre}>
                        <td className="sticky left-0 z-10 bg-card p-3">
                          <span className="inline-flex items-center gap-1 text-lone-body font-medium text-foreground">
                            {abre ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />} {l.nome}
                          </span>
                        </td>
                        {colunasVisiveis.map((c) => <td key={c.tipo} className="max-w-[160px] p-3"><Selo c={l.celulas[c.tipo]} /></td>)}
                      </tr>
                      {abre && (
                        <tr className="border-b border-border bg-muted/20">
                          <td colSpan={colunasVisiveis.length + 1} className="p-4">
                            <Detalhe l={l} podeLigar={dados.podeLigar} comRegistro={dados.comRegistro} ocupado={ocupado} confirmando={confirmando}
                              onLigar={ligar} onRecusar={recusar} onDesfazer={desfazer} onCancelar={() => setConfirmando(null)} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function Detalhe(p: {
  l: LinhaCliente;
  podeLigar: Resposta["podeLigar"];
  comRegistro: boolean;
  ocupado: string | null;
  confirmando: string | null;
  onLigar: (l: LinhaCliente, t: TipoDescobrivel, s: SugestaoCelula) => void;
  onRecusar: (l: LinhaCliente, t: TipoDescobrivel, s: SugestaoCelula) => void;
  onDesfazer: (logId: string, rotulo: string) => void;
  onCancelar: () => void;
}) {
  const { l } = p;
  const itens = COLUNAS.filter((c) => l.celulas[c.tipo].estado !== "ligado" || l.celulas[c.tipo].automatico);
  if (!itens.length) {
    return <p className="text-lone-body text-muted-foreground">Tudo ligado. <Link href={`/clients/${l.id}?tab=admin`} className="text-primary hover:underline">Abrir a ficha</Link></p>;
  }
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {itens.map((c) => {
        const cel = l.celulas[c.tipo];
        const tipo = c.tipo;
        const semPermissao = (tipo === "whatsapp" && !p.podeLigar.whatsapp) || (tipo === "instagram" && !p.podeLigar.instagram);
        return (
          <div key={tipo} className="space-y-2 rounded-lg border border-border bg-card p-3">
            <div className="flex items-start justify-between gap-2">
              <p className="text-lone-body font-medium text-foreground">{c.rotulo}</p>
              <Link href={ondeResolver(tipo, l.id)} className="text-lone-caption text-primary hover:underline">resolver na {tipo === "whatsapp" ? "tela de grupos" : "ficha"} →</Link>
            </div>
            <Selo c={cel} />
            {cel.automatico && (
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2 text-lone-caption text-muted-foreground">
                Ligado sozinho pela procura em {hora(cel.automatico.em)}.
                <Button variant="outline" size="sm" disabled={p.ocupado === cel.automatico.logId}
                  onClick={() => p.onDesfazer(cel.automatico!.logId, c.rotulo)}>
                  <Undo2 /> Desfazer
                </Button>
              </div>
            )}
            {ehDescobrivel(tipo) && (cel.sugestoes ?? []).map((s) => {
              const id = `${l.id}|${tipo}|${s.chave}`;
              const confirmar = p.confirmando === id;
              return (
                <div key={s.chave} className="space-y-1 border-t border-border pt-2">
                  <p className="text-lone-caption text-foreground"><span className="font-medium">{s.nome}</span> · {s.motivo} · {s.pontos}%</p>
                  {s.porque && <p className="text-lone-caption text-muted-foreground">Não liguei sozinho: {s.porque}.</p>}
                  {confirmar && <p className="text-lone-caption text-lone-warning">Ligar "{s.nome}" em {l.nome}? Relatório, portal e avisos passam a usar isto.</p>}
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={p.ocupado === id || semPermissao || !p.comRegistro} onClick={() => p.onLigar(l, tipo, s)}
                      title={semPermissao ? "Só admin liga este tipo" : !p.comRegistro ? "Falta a migração" : undefined}>
                      {confirmar ? "Confirmar ligar" : "Ligar"}
                    </Button>
                    {confirmar
                      ? <Button variant="ghost" size="sm" onClick={p.onCancelar}>Cancelar</Button>
                      : <Button variant="ghost" size="sm" disabled={p.ocupado === id || !p.comRegistro} onClick={() => p.onRecusar(l, tipo, s)}>Não é deste cliente</Button>}
                  </div>
                  {semPermissao && <p className="text-lone-caption text-muted-foreground">Só admin liga {c.rotulo.toLowerCase()}.</p>}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
