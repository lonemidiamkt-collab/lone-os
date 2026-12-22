"use client";

// O PLANEJAMENTO DO MÊS do cliente (lib/conteudo/plano-do-mes.ts): foco, objetivo e o que acontece em
// cada dia — post planejado, data comemorativa, promoção, evento do cliente. A legenda usa o tema do dia
// do card; o Loninho usa o foco e os próximos dias quando o cliente pede algo no grupo.
//
// Erro recuperável (docs/ERRO_RECUPERAVEL.md): cada linha se remove; o erro aparece na linha onde nasce;
// o rascunho fica guardado no aparelho enquanto edita; salvar oferece "Desfazer"; se outra pessoa salvou
// antes, nada é sobrescrito e o que foi digitado fica na tela.

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Loader, Pencil, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import {
  MAX_DIAS, ROTULO_TIPO, TIPOS_DE_DIA, mesDe, nomeDoMes, somarMes,
  type DiaDoPlano, type PlanoDoMes as Plano, type TipoDeDia,
} from "@/lib/conteudo/plano-do-mes";

interface Rascunho { foco: string; objetivo: string; observacoes: string; dias: Array<{ dia: string; tipo: TipoDeDia; tema: string; obs: string }> }

const campo = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";
const COR_TIPO: Record<TipoDeDia, string> = {
  post: "bg-primary/10 text-primary",
  data: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  promo: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  evento: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
};

const chaveRascunho = (clientId: string, mes: string) => `plano-do-mes:${clientId}:${mes}`;
const ultimoDia = (mes: string) => {
  const [a, m] = mes.split("-").map(Number);
  return `${mes}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, "0")}`;
};
const dataCurta = (d: string) => {
  const dt = new Date(`${d}T12:00:00-03:00`);
  return `${dt.toLocaleDateString("pt-BR", { weekday: "short", timeZone: "America/Sao_Paulo" }).replace(".", "")} ${d.slice(8, 10)}/${d.slice(5, 7)}`;
};

function paraRascunho(p: Plano): Rascunho {
  return {
    foco: p.foco ?? "", objetivo: p.objetivo ?? "", observacoes: p.observacoes ?? "",
    dias: p.dias.map((d) => ({ dia: d.dia, tipo: d.tipo, tema: d.tema, obs: d.obs ?? "" })),
  };
}

/** O erro de cada linha, na própria linha (antes de mandar). */
function errosDasLinhas(r: Rascunho, mes: string): Record<number, string> {
  const e: Record<number, string> = {};
  r.dias.forEach((d, i) => {
    if (!d.dia) e[i] = "Escolha o dia.";
    else if (d.dia.slice(0, 7) !== mes) e[i] = `O dia precisa ser de ${nomeDoMes(mes)}.`;
    else if (d.tema.trim().length < 2) e[i] = "Escreva o tema do dia.";
    else if (d.tema.length > 200) e[i] = "Tema com até 200 caracteres.";
  });
  return e;
}

export default function PlanoDoMes({ clientId }: { clientId: string }) {
  const [mes, setMes] = useState(() => mesDe(new Date()));
  const [plano, setPlano] = useState<Plano | null>(null);
  const [podeEditar, setPodeEditar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [editando, setEditando] = useState(false);
  const [rascunho, setRascunho] = useState<Rascunho | null>(null);
  const [mostrarErros, setMostrarErros] = useState(false);
  const [erroSalvar, setErroSalvar] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const ler = useCallback(async (m: string) => {
    setErro(null); setPlano(null);
    try {
      const r = await authedFetch(`/api/clients/${clientId}/plano-do-mes?mes=${m}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErro(j.error ?? "Não consegui ler o planejamento."); return; }
      setPlano(j.plano as Plano);
      setPodeEditar(!!j.podeEditar);
    } catch { setErro("Sem conexão para ler o planejamento."); }
  }, [clientId]);
  useEffect(() => { void ler(mes); }, [ler, mes]);

  // Rascunho guardado no aparelho enquanto edita: recarregar a página ou cair a rede não perde nada.
  useEffect(() => {
    if (!editando || !rascunho) return;
    try { localStorage.setItem(chaveRascunho(clientId, mes), JSON.stringify(rascunho)); } catch { /* aparelho sem espaço: segue */ }
  }, [editando, rascunho, clientId, mes]);

  const erros = useMemo(() => (rascunho ? errosDasLinhas(rascunho, mes) : {}), [rascunho, mes]);

  function comecarEdicao() {
    if (!plano) return;
    let guardado: Rascunho | null = null;
    try { guardado = JSON.parse(localStorage.getItem(chaveRascunho(clientId, mes)) ?? "null"); } catch { guardado = null; }
    if (guardado && Array.isArray(guardado.dias)) {
      setRascunho(guardado);
      toast.info("Voltei com o rascunho que estava sem salvar neste aparelho.", {
        action: { label: "Descartar", onClick: () => setRascunho(paraRascunho(plano)) },
      });
    } else {
      setRascunho(paraRascunho(plano));
    }
    setMostrarErros(false); setErroSalvar(null); setEditando(true);
  }

  function cancelar() {
    try { localStorage.removeItem(chaveRascunho(clientId, mes)); } catch { /* nada */ }
    setEditando(false); setRascunho(null); setErroSalvar(null);
  }

  const mudar = (patch: Partial<Rascunho>) => setRascunho((r) => (r ? { ...r, ...patch } : r));
  const mudarDia = (i: number, patch: Partial<Rascunho["dias"][number]>) =>
    setRascunho((r) => (r ? { ...r, dias: r.dias.map((d, j) => (j === i ? { ...d, ...patch } : d)) } : r));
  const removerDia = (i: number) => setRascunho((r) => (r ? { ...r, dias: r.dias.filter((_, j) => j !== i) } : r));
  const adicionarDia = () => setRascunho((r) => {
    if (!r) return r;
    const ultimo = r.dias[r.dias.length - 1]?.dia;
    return { ...r, dias: [...r.dias, { dia: ultimo && ultimo.slice(0, 7) === mes ? ultimo : `${mes}-01`, tipo: "post", tema: "", obs: "" }] };
  });

  async function gravar(dados: Rascunho, base: string | null): Promise<{ ok: true; plano: Plano; anterior: Plano | null } | { ok: false; erro: string }> {
    try {
      const r = await authedFetch(`/api/clients/${clientId}/plano-do-mes`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mes, base,
          foco: dados.foco, objetivo: dados.objetivo, observacoes: dados.observacoes,
          dias: dados.dias.map((d) => ({ dia: d.dia, tipo: d.tipo, tema: d.tema, obs: d.obs || null })),
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return { ok: false, erro: j.error ?? "Não consegui salvar o planejamento." };
      return { ok: true, plano: j.plano as Plano, anterior: (j.anterior as Plano | null) ?? null };
    } catch {
      return { ok: false, erro: "Sem conexão. O planejamento não foi salvo; o que você digitou continua na tela." };
    }
  }

  async function salvar() {
    if (!rascunho || !plano) return;
    if (Object.keys(erros).length) { setMostrarErros(true); setErroSalvar("Corrija as linhas marcadas em vermelho."); return; }
    setSalvando(true); setErroSalvar(null);
    const r = await gravar(rascunho, plano.atualizadoEm ?? null);
    setSalvando(false);
    if (!r.ok) { setErroSalvar(r.erro); return; }
    try { localStorage.removeItem(chaveRascunho(clientId, mes)); } catch { /* nada */ }
    setPlano(r.plano); setEditando(false); setRascunho(null);
    const anterior = r.anterior;
    const salvoEm = r.plano.atualizadoEm ?? null;
    toast.success(`Planejamento de ${nomeDoMes(mes)} salvo. A legenda e o Loninho já usam.`, {
      duration: 8000,
      action: {
        label: "Desfazer",
        onClick: async () => {
          const volta = await gravar(anterior ? paraRascunho(anterior) : { foco: "", objetivo: "", observacoes: "", dias: [] }, salvoEm);
          if (!volta.ok) { toast.error(`Não consegui desfazer: ${volta.erro}`); return; }
          setPlano(volta.plano);
          toast.success("Voltei o planejamento como estava.");
        },
      },
    });
  }

  const cabecalho = (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-1">
        <button type="button" disabled={editando} onClick={() => setMes((m) => somarMes(m, -1))} className="p-1.5 rounded-md hover:bg-muted disabled:opacity-40" aria-label="Mês anterior"><ChevronLeft size={16} /></button>
        <span className="text-sm font-medium text-foreground min-w-[150px] text-center capitalize">{nomeDoMes(mes)}</span>
        <button type="button" disabled={editando} onClick={() => setMes((m) => somarMes(m, 1))} className="p-1.5 rounded-md hover:bg-muted disabled:opacity-40" aria-label="Próximo mês"><ChevronRight size={16} /></button>
      </div>
      {!editando && podeEditar && plano && (
        <button type="button" onClick={comecarEdicao} className="text-xs flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-border hover:bg-muted">
          <Pencil size={12} aria-hidden /> Editar
        </button>
      )}
    </div>
  );

  if (erro) return <div className="space-y-2">{cabecalho}<p className="text-xs text-destructive" role="alert">{erro} <button type="button" onClick={() => void ler(mes)} className="underline">Tentar de novo</button></p></div>;
  if (!plano) return <div className="space-y-2">{cabecalho}<p className="text-xs text-muted-foreground flex items-center gap-1.5"><Loader size={12} className="animate-spin" aria-hidden /> Lendo o planejamento…</p></div>;

  if (editando && rascunho) {
    return (
      <div className="space-y-3">
        {cabecalho}
        <label className="block space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Foco do mês</span>
          <input className={campo} maxLength={300} value={rascunho.foco} onChange={(e) => mudar({ foco: e.target.value })} placeholder="Ex.: verão — pisos para área externa" />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Objetivo</span>
          <textarea className={campo} rows={2} maxLength={600} value={rascunho.objetivo} onChange={(e) => mudar({ objetivo: e.target.value })} placeholder="O que o mês precisa entregar para o cliente" />
        </label>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Dias do mês ({rascunho.dias.length}/{MAX_DIAS})</span>
          </div>
          {rascunho.dias.length === 0 && <p className="text-xs text-muted-foreground">Nenhum dia ainda. Adicione os posts planejados, as datas comemorativas, as promoções e os eventos do cliente.</p>}
          {rascunho.dias.map((d, i) => {
            const e = mostrarErros ? erros[i] : undefined;
            return (
              <div key={i} className={`rounded-lg border p-2 space-y-1.5 ${e ? "border-destructive" : "border-border"}`}>
                <div className="flex flex-wrap gap-1.5 items-center">
                  <input type="date" className={`${campo} w-auto`} min={`${mes}-01`} max={ultimoDia(mes)} value={d.dia} onChange={(ev) => mudarDia(i, { dia: ev.target.value })} aria-label={`Dia da linha ${i + 1}`} />
                  <select className={`${campo} w-auto`} value={d.tipo} onChange={(ev) => mudarDia(i, { tipo: ev.target.value as TipoDeDia })} aria-label={`Tipo da linha ${i + 1}`}>
                    {TIPOS_DE_DIA.map((t) => <option key={t} value={t}>{ROTULO_TIPO[t]}</option>)}
                  </select>
                  <button type="button" onClick={() => removerDia(i)} className="ml-auto p-1.5 rounded-md hover:bg-muted text-muted-foreground" aria-label={`Remover a linha ${i + 1}`}><X size={14} /></button>
                </div>
                <input className={campo} maxLength={200} value={d.tema} onChange={(ev) => mudarDia(i, { tema: ev.target.value })} placeholder="Tema (ex.: Dia do Pedreiro — homenagem com oferta de ferramentas)" aria-label={`Tema da linha ${i + 1}`} />
                <input className={campo} maxLength={300} value={d.obs} onChange={(ev) => mudarDia(i, { obs: ev.target.value })} placeholder="Observação (opcional)" aria-label={`Observação da linha ${i + 1}`} />
                {e && <p className="text-xs text-destructive" role="alert">{e}</p>}
              </div>
            );
          })}
          <button type="button" disabled={rascunho.dias.length >= MAX_DIAS} onClick={adicionarDia} className="text-xs flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-dashed border-border hover:bg-muted disabled:opacity-40">
            <Plus size={12} aria-hidden /> Adicionar dia
          </button>
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Observações</span>
          <textarea className={campo} rows={2} maxLength={1500} value={rascunho.observacoes} onChange={(e) => mudar({ observacoes: e.target.value })} placeholder="Combinados do mês, o que evitar, o que o cliente pediu" />
        </label>

        {erroSalvar && <p className="text-xs text-destructive" role="alert">{erroSalvar}</p>}
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={cancelar} disabled={salvando} className="text-xs px-3 py-1.5 rounded-md border border-border hover:bg-muted">Descartar mudanças</button>
          <button type="button" onClick={() => void salvar()} disabled={salvando} className="text-xs px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:opacity-90 flex items-center gap-1.5">
            {salvando && <Loader size={12} className="animate-spin" aria-hidden />} Salvar planejamento
          </button>
        </div>
      </div>
    );
  }

  const vazio = !plano.foco && !plano.objetivo && !plano.observacoes && plano.dias.length === 0;
  return (
    <div className="space-y-3">
      {cabecalho}
      {vazio ? (
        <div className="rounded-lg border border-dashed border-border p-4 text-center space-y-2">
          <CalendarDays size={18} className="mx-auto text-muted-foreground" aria-hidden />
          <p className="text-xs text-muted-foreground">Sem planejamento para {nomeDoMes(mes)}. A legenda e o Loninho seguem só com a ficha do cliente.</p>
          {podeEditar && <button type="button" onClick={comecarEdicao} className="text-xs px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:opacity-90">Planejar o mês</button>}
        </div>
      ) : (
        <>
          {(plano.foco || plano.objetivo) && (
            <div className="space-y-1">
              {plano.foco && <p className="text-sm text-foreground"><span className="text-muted-foreground">Foco:</span> {plano.foco}</p>}
              {plano.objetivo && <p className="text-sm text-foreground"><span className="text-muted-foreground">Objetivo:</span> {plano.objetivo}</p>}
            </div>
          )}
          {plano.dias.length > 0 && (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {plano.dias.map((d: DiaDoPlano, i) => (
                <li key={`${d.dia}-${i}`} className="flex items-start gap-2 px-3 py-2">
                  <span className="text-xs text-muted-foreground w-16 shrink-0 pt-0.5 capitalize">{dataCurta(d.dia)}</span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${COR_TIPO[d.tipo]}`}>{ROTULO_TIPO[d.tipo]}</span>
                  <span className="text-sm text-foreground">{d.tema}{d.obs && <span className="text-muted-foreground"> — {d.obs}</span>}</span>
                </li>
              ))}
            </ul>
          )}
          {plano.observacoes && <p className="text-xs text-muted-foreground whitespace-pre-line">{plano.observacoes}</p>}
          {plano.atualizadoPor && <p className="text-[11px] text-muted-foreground">Atualizado por {plano.atualizadoPor}{plano.atualizadoEm ? ` em ${new Date(plano.atualizadoEm).toLocaleDateString("pt-BR")}` : ""}.</p>}
        </>
      )}
    </div>
  );
}
