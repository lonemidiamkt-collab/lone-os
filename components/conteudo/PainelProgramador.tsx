"use client";

// components/conteudo/PainelProgramador.tsx — o Programador na aba Semana do Social (22/12/2026).
//
// Mostra só o que pede gente: pausas abertas, posts segurados, que falharam, que precisam reconfirmar ou que estão
// sendo conferidos, e a fila parada. Daqui se pausa e se retoma. Sem nada pendente, o social não vê nada; a gestão
// vê uma linha com a última rodada e o botão de pausar tudo.

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CalendarClock, Loader, Pause, Play, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import { isoParaSaoPaulo, type Destino, type EstadoPublicacao } from "@/lib/conteudo/programador";

interface Pausa { id: string; clientId: string | null; cliente: string | null; motivo: string; causa: string; automatica: boolean; pausadoPor: string; pausadoEm: string }
interface Pendente { id: string; cardId: string | null; titulo: string; clientId: string; cliente: string; destino: Destino; estado: EstadoPublicacao; publicarEm: string; motivo: string | null }
interface PreProgramar { clientId: string; cliente: string; desde: string | null }
interface Leitura { ligado: boolean; gestao: boolean; semTabela: boolean; pausas: Pausa[]; pendentes: Pendente[]; batida: { ultimaRodada: string | null; ultimoOk: boolean | null } | null; preProgramar?: PreProgramar[] }

const NOME: Record<Destino, string> = { instagram: "Instagram", facebook: "Facebook" };
const ESTADO: Partial<Record<EstadoPublicacao, string>> = {
  segurado: "Segurado",
  falhou: "Falhou",
  precisa_reconfirmar: "Precisa reconfirmar",
  duvida: "Conferindo se saiu",
};
const TOM: Partial<Record<EstadoPublicacao, string>> = { falhou: "text-destructive", segurado: "text-lone-warning", precisa_reconfirmar: "text-lone-warning" };
const botao =
  "inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-border bg-card text-foreground hover:border-primary/40 transition-colors disabled:opacity-40 disabled:pointer-events-none";
const campo = "h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground";
const PARADA_MIN = 5;

const quando = (iso: string) => { const q = isoParaSaoPaulo(iso); return `${q.data.split("-").reverse().slice(0, 2).join("/")} às ${q.hora}`; };
const novaOperacao = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export default function PainelProgramador({ clientes, onAbrirCard, onAbrirProgramar }: { clientes: { id: string; nome: string }[]; onAbrirCard: (cardId: string) => void; onAbrirProgramar?: () => void }) {
  const [leitura, setLeitura] = useState<Leitura | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [oculto, setOculto] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [pausando, setPausando] = useState<null | "geral" | "cliente" | "pre">(null);
  const [motivo, setMotivo] = useState("");
  const [clienteId, setClienteId] = useState("");
  const [agora, setAgora] = useState(() => Date.now());

  const ler = useCallback(async () => {
    try {
      const r = await authedFetch("/api/conteudo/publicacoes/pausa");
      if (r.status === 403 || r.status === 401) { setOculto(true); return; }
      const d = (await r.json().catch(() => null)) as (Leitura & { error?: string }) | null;
      if (!r.ok || !d) { setErro(d?.error || `Não consegui ler o Programador (erro ${r.status}).`); return; }
      setErro(null);
      setLeitura(d);
      setAgora(Date.now());
    } catch {
      setErro("Sem conexão para ler o Programador.");
    }
  }, []);

  useEffect(() => {
    void ler();
    const t = setInterval(() => void ler(), 60_000);
    return () => clearInterval(t);
  }, [ler]);

  const enviar = async (corpo: Record<string, unknown>, sucesso: (d: Record<string, unknown>) => string) => {
    setOcupado(true);
    try {
      const r = await authedFetch("/api/conteudo/publicacoes/pausa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...corpo, operationId: novaOperacao() }),
      });
      const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      if (!r.ok) { toast.error((d.error as string) || `O servidor recusou (erro ${r.status}). Nada mudou.`); return; }
      toast.success(sucesso(d));
      setPausando(null);
      setMotivo("");
      setClienteId("");
      await ler();
    } catch {
      toast.error("Sem conexão. Nada mudou; tente de novo.");
    } finally {
      setOcupado(false);
    }
  };

  if (oculto || leitura?.semTabela) return null;
  if (!leitura) return erro ? <p className="text-xs text-destructive">{erro} <button type="button" className="underline" onClick={() => void ler()}>Tentar de novo</button></p> : null;

  const geral = leitura.pausas.find((p) => !p.clientId);
  const doCliente = leitura.pausas.filter((p) => p.clientId);
  const ultima = leitura.batida?.ultimaRodada ? Date.parse(leitura.batida.ultimaRodada) : null;
  const parada = ultima !== null && agora - ultima > PARADA_MIN * 60_000;
  const temAlgo = Boolean(geral) || doCliente.length > 0 || leitura.pendentes.length > 0 || parada || leitura.batida?.ultimoOk === false;
  if (!temAlgo && !leitura.gestao) return null;

  const retomar = (p: Pausa) =>
    void enviar({ acao: "retomar", pausaId: p.id }, (d) => {
      const n = Number(d.segurados ?? 0);
      return n ? `Retomado. ${n} post(s) segurado(s) continuam parados: decida cada um abaixo.` : "Retomado.";
    });

  return (
    <section className="rounded-xl border border-border bg-card p-4 space-y-3" aria-label="Programador">
      <div className="flex flex-wrap items-center gap-2">
        <CalendarClock size={15} className="text-primary" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-foreground">Programador</h2>
        {!leitura.ligado && <span className="text-[10px] uppercase tracking-wide text-muted-foreground">teste da gestão</span>}
        <span className="text-[11px] text-muted-foreground">
          {ultima ? `última rodada ${quando(leitura.batida!.ultimaRodada!)}` : "ainda não rodou"}
        </span>
        <div className="ml-auto flex gap-2">
          {!pausando && <button type="button" className={botao} disabled={ocupado} onClick={() => setPausando("cliente")}><Pause size={13} /> Pausar um cliente</button>}
          {!pausando && leitura.gestao && !geral && <button type="button" className={botao} disabled={ocupado} onClick={() => setPausando("geral")}><Pause size={13} /> Pausar tudo</button>}
          {!pausando && leitura.gestao && <button type="button" className={botao} disabled={ocupado} onClick={() => setPausando("pre")}><Sparkles size={13} /> Pré-programar ao aprovar</button>}
        </div>
      </div>

      {pausando === "pre" && (
        <div className="space-y-2 rounded-lg border border-border p-3 text-xs">
          <p className="text-muted-foreground">
            Para os clientes ligados aqui, cada card que o cliente aprovar daqui para a frente já fica <span className="text-foreground">sugerido</span> na data de postagem do card. Sugerido não sai sozinho: o social confere no card e confirma. Card aprovado antes de ligar fica de fora (pode estar no mLabs).
          </p>
          {(leitura.preProgramar ?? []).length > 0 && (
            <ul className="space-y-1">
              {(leitura.preProgramar ?? []).map((p) => (
                <li key={p.clientId} className="flex items-center gap-2">
                  <Sparkles size={12} className="text-primary" aria-hidden="true" />
                  <span className="text-foreground">{p.cliente}</span>
                  {p.desde && <span className="text-muted-foreground">desde {quando(p.desde)}</span>}
                  <button type="button" className={`${botao} ml-auto`} disabled={ocupado} onClick={() => void enviar({ acao: "pre_programar", clientId: p.clientId, ligar: false }, () => "Pré-programação desligada. O que já foi sugerido continua no card.")}>Desligar</button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <select className={campo} value={clienteId} onChange={(e) => setClienteId(e.target.value)} aria-label="Cliente para pré-programar">
              <option value="">Cliente…</option>
              {clientes.filter((c) => !(leitura.preProgramar ?? []).some((p) => p.clientId === c.id)).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
            <button type="button" className={botao} disabled={ocupado || !clienteId} onClick={() => void enviar({ acao: "pre_programar", clientId: clienteId, ligar: true }, () => "Ligado. O próximo card aprovado deste cliente já fica sugerido.")}>
              {ocupado ? <Loader size={13} className="animate-spin" /> : <Sparkles size={13} />} Ligar para este cliente
            </button>
            <button type="button" className={botao} disabled={ocupado} onClick={() => setPausando(null)}>Fechar</button>
          </div>
        </div>
      )}

      {pausando && pausando !== "pre" && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {pausando === "cliente" && (
            <select className={campo} value={clienteId} onChange={(e) => setClienteId(e.target.value)} aria-label="Cliente">
              <option value="">Cliente…</option>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          )}
          <input className={`${campo} min-w-[16rem] flex-1`} placeholder="Motivo (quem retomar precisa saber)" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={500} />
          <button type="button" className={botao} disabled={ocupado || motivo.trim().length < 3 || (pausando === "cliente" && !clienteId)}
            onClick={() => void enviar({ acao: "pausar", clientId: pausando === "cliente" ? clienteId : null, motivo }, () => (pausando === "geral" ? "Programador pausado. Nada sai até retomar." : "Cliente pausado. Os posts dele não saem até retomar."))}>
            {ocupado ? <Loader size={13} className="animate-spin" /> : <Pause size={13} />} {pausando === "geral" ? "Pausar tudo agora" : "Pausar este cliente"}
          </button>
          <button type="button" className={botao} disabled={ocupado} onClick={() => setPausando(null)}>Voltar</button>
        </div>
      )}

      {geral && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs flex flex-wrap items-center gap-2">
          <AlertTriangle size={14} className="text-destructive" aria-hidden="true" />
          <span className="font-medium text-foreground">Programador pausado: nenhum post sai.</span>
          <span className="text-muted-foreground">{geral.motivo} ({geral.automatica ? "pausa automática" : geral.pausadoPor}, {quando(geral.pausadoEm)})</span>
          {leitura.gestao && <button type="button" className={`${botao} ml-auto`} disabled={ocupado} onClick={() => retomar(geral)}><Play size={13} /> Retomar</button>}
        </div>
      )}

      {(parada || leitura.batida?.ultimoOk === false) && !geral && (
        <p className="text-xs text-lone-warning flex items-center gap-1.5">
          <AlertTriangle size={13} aria-hidden="true" />
          {parada ? `A fila não roda há mais de ${PARADA_MIN} minutos. Posts programados podem não sair: avise a gestão.` : "A última rodada da fila deu erro. A gestão já foi avisada se continuar."}
        </p>
      )}

      {doCliente.length > 0 && (
        <ul className="space-y-1">
          {doCliente.map((p) => (
            <li key={p.id} className="text-xs flex flex-wrap items-center gap-2">
              <Pause size={12} className="text-lone-warning" aria-hidden="true" />
              <span className="font-medium text-foreground">{p.cliente}</span>
              <span className="text-muted-foreground">pausado: {p.motivo} ({p.automatica ? "automático" : p.pausadoPor}, {quando(p.pausadoEm)})</span>
              <button type="button" className={`${botao} ml-auto`} disabled={ocupado} onClick={() => retomar(p)}><Play size={13} /> Retomar</button>
            </li>
          ))}
        </ul>
      )}

      {leitura.pendentes.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-medium text-foreground">Precisa de você ({leitura.pendentes.length})</p>
          <ul className="divide-y divide-border">
            {leitura.pendentes.map((p) => (
              <li key={p.id} className="py-1.5 text-xs flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className={`font-medium ${TOM[p.estado] ?? "text-foreground"}`}>{ESTADO[p.estado] ?? p.estado}</span>
                <span className="text-foreground">{p.cliente}</span>
                <span className="text-muted-foreground truncate max-w-[18rem]">{p.titulo}</span>
                <span className="text-muted-foreground">{NOME[p.destino]} · {quando(p.publicarEm)}</span>
                {p.cardId ? (
                  <button type="button" className="ml-auto text-primary underline" onClick={() => onAbrirCard(p.cardId!)}>Abrir card</button>
                ) : onAbrirProgramar ? (
                  <button type="button" className="ml-auto text-primary underline" onClick={onAbrirProgramar}>Abrir na aba Programar</button>
                ) : null}
                {p.motivo && <span className="basis-full text-muted-foreground">{p.motivo}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {erro && <p className="text-xs text-destructive">{erro}</p>}
    </section>
  );
}
