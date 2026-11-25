"use client";

// Calendário estratégico (Fase 3). Roda o motor (diagnostica → objetivo → decide → executa) e
// mostra a semana pronta: cada peça com gancho/apoio/CTA/legenda/design + POR QUE AGORA. O time
// revisa e cria no board (cada card já com a decisão gravada). Human-gated.

import { useEffect, useRef, useState } from "react";
import { chamar } from "@/lib/api/chamar";
import { fraseDoResultado, type ResultadoDoPlano } from "@/lib/cs/plano-abrir";
import { ddmm } from "@/lib/conteudo/lacunas";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";

interface Bloco { rotulo: string; objetivo: string; headline: string; corpo: string; direcao_arte: string; topicos: string[] }
interface Peca { data: string; formato: string; titulo: string; objetivo_peca: string; narrativa: string; conceito_visual: string; duracao: string; blocos: Bloco[]; cta: string; legenda: string }
interface Decisao { data: string; formato: string; pilar: string; objetivo: string; posicaoFunil: string; tema: string; angulo: string; dorAlvo: string; objecaoAlvo?: string; porQueAgora: string }
interface Objetivo { objetivoPrincipal: string; narrativa: string; mixPilares: { autoridade: number; aproximacao: number; comercial: number } }
interface Plano { diagnostico: unknown; objetivo: Objetivo; decisoes: Decisao[] }

const PILAR_COR: Record<string, string> = {
  autoridade: "bg-primary/15 text-primary",
  aproximacao: "bg-lone-warning-bg text-lone-warning",
  comercial: "bg-lone-success-bg text-lone-success",
};

interface Resultado { cliente?: string; periodo?: string; modo?: Modo; plano: Plano; pecas?: Peca[]; cardsPorData?: Record<string, string> }
interface Job { status: string; clientId?: string; result?: Resultado | null; error?: string | null }
type Modo = "semana" | "quinzena" | "mes";
type Resposta = ResultadoDoPlano & { aviso?: string | null };

const ESPERA_MS = 3000;
const TENTATIVAS = 60; // ~3 min
const PLANEJANDO: Record<Modo, string> = { mes: "Planejando o mês… (pode levar 1-2 min)", quinzena: "Planejando a quinzena… (~1 min)", semana: "Planejando a semana…" };

// O que está em andamento por cliente: sair da tela no meio não perde a geração (nem o contexto digitado).
interface Guardado { jobId?: string; contexto?: string; modo?: Modo }
const chaveDe = (clientId: string) => `lone:calendario:${clientId}`;
function lerGuardado(clientId: string): Guardado {
  try { return JSON.parse(sessionStorage.getItem(chaveDe(clientId)) ?? "{}") as Guardado; } catch { return {}; }
}
function guardar(clientId: string, g: Guardado) {
  try { sessionStorage.setItem(chaveDe(clientId), JSON.stringify({ ...lerGuardado(clientId), ...g })); } catch { /* sem armazenamento: só não retoma */ }
}

export default function CalendarioEstrategico({ clientId }: { clientId: string }) {
  // Um componente por cliente: o plano de um não pode ser criado no outro ao trocar a seleção.
  return <Calendario key={clientId} clientId={clientId} />;
}

function Calendario({ clientId }: { clientId: string }) {
  const [plano, setPlano] = useState<Plano | null>(null);
  const [pecas, setPecas] = useState<Peca[]>([]);
  const [periodo, setPeriodo] = useState("");
  const [cliente, setCliente] = useState("");
  // Vinha travado em "Semana": no dia 20 o time pediu MENSAL quatro vezes e gerou SETE
  // calendários semanais sem perceber o seletor. Agora tem quinzena e o rótulo é explícito.
  const [modo, setModo] = useState<Modo>("semana");
  const [modoDoPlano, setModoDoPlano] = useState<Modo>("semana");
  const [contexto, setContexto] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  /** A geração continua no servidor, mas a tela parou de esperar. */
  const [podeContinuar, setPodeContinuar] = useState(false);
  const [resposta, setResposta] = useState<Resposta | null>(null);
  const [feedback, setFeedback] = useState("");
  const [fbMsg, setFbMsg] = useState("");
  const vivo = useRef(true);

  const faltaram = resposta?.falharam ?? [];
  const ocupadas = resposta?.ocupadas ?? [];
  const criado = !!resposta && !faltaram.length && !ocupadas.length;

  // Feedback vira REGRA do cliente (cs_client_rules escopo social) — o motor obedece na próxima geração.
  const salvarFeedback = async () => {
    const t = feedback.trim();
    if (!t) return;
    setFbMsg("");
    const r = await chamar(`/api/cs/client-rules`, { clientId, texto: t, escopo: "social" });
    setFbMsg(r.ok ? "Regra salva — o motor vai obedecer na próxima geração ✓" : `Não salvei a regra: ${r.erro} O texto continua aqui.`);
    if (r.ok) setFeedback("");
  };

  const mostrar = (r: Resultado) => {
    setPlano(r.plano); setPecas(r.pecas ?? []); setPeriodo(r.periodo ?? ""); setCliente(r.cliente ?? "");
    setModoDoPlano(r.modo ?? "semana"); setMsg(""); setErro(null);
    // Plano retomado que já tinha ido para o board: o botão não oferece criar de novo.
    const abertos = r.cardsPorData ?? {};
    const datas = r.plano.decisoes.map((d) => d.data);
    const vezes = new Map<string, number>(); // segunda peça do dia é "data#2"
    const ja = r.plano.decisoes.flatMap((d) => {
      const n = (vezes.get(d.data) ?? 0) + 1;
      vezes.set(d.data, n);
      const cardId = abertos[n === 1 ? d.data : `${d.data}#${n}`];
      return cardId ? [{ data: d.data, titulo: d.tema, cardId }] : [];
    });
    const tudo = datas.length > 0 && ja.length === datas.length;
    setResposta(tudo ? { criados: [], jaExistiam: ja, falharam: [], ocupadas: [] } : null);
  };

  /** Espera a geração. Queda de rede no meio não desiste; o tempo esgotado oferece continuar. */
  const esperar = async (id: string) => {
    setLoading(true); setPodeContinuar(false); setErro(null); setJobId(id);
    let falhas = 0;
    try {
      for (let i = 0; i < TENTATIVAS; i++) {
        const r = await chamar<Job>(`/api/cs/calendario?jobId=${id}`);
        if (!vivo.current) return;
        if (r.ok && r.data) {
          falhas = 0;
          if (r.data.clientId && r.data.clientId !== clientId) { setMsg(""); setErro("Esta geração é de outro cliente."); return; }
          if (r.data.status === "done" && r.data.result?.plano) { mostrar(r.data.result); return; }
          if (r.data.status === "error") { setMsg(""); setErro(r.data.error || "A geração falhou. Gere de novo."); guardar(clientId, { jobId: undefined }); return; }
        } else if (r.status === 404) {
          setMsg(""); setErro("Não encontrei esta geração. Gere de novo."); guardar(clientId, { jobId: undefined }); return;
        } else if (++falhas >= 5) {
          setMsg(""); setErro(`Não consigo acompanhar a geração: ${r.erro} Ela continua no servidor.`); setPodeContinuar(true); return;
        }
        await new Promise((f) => setTimeout(f, ESPERA_MS));
        if (!vivo.current) return;
      }
      setMsg(""); setErro("Passou de 3 minutos e ainda está gerando. O que já foi pedido não se perde."); setPodeContinuar(true);
    } finally { if (vivo.current) setLoading(false); }
  };

  useEffect(() => {
    vivo.current = true;
    const g = lerGuardado(clientId);
    if (g.contexto) setContexto(g.contexto);
    if (g.modo) setModo(g.modo);
    if (g.jobId) { setMsg("Retomando o calendário que estava em andamento…"); void esperar(g.jobId); }
    return () => { vivo.current = false; };
    // Só na montagem: a chave do componente já é o cliente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const gerar = async () => {
    if (loading || saving) return;
    if (plano && !criado && !window.confirm("O calendário desta tela ainda não foi todo criado no board. Gerar de novo troca por outro.\n\nGerar mesmo assim?")) return;
    setLoading(true); setErro(null); setPodeContinuar(false); setMsg(PLANEJANDO[modo]);
    const r = await chamar<{ jobId?: string }>(`/api/cs/calendario`, { clientId, modo, contexto });
    if (!vivo.current) return;
    // Não começou: o plano que estava na tela continua.
    if (!r.ok || !r.data?.jobId) { setLoading(false); setMsg(""); setErro(`Não comecei a gerar: ${r.erro ?? "o servidor não respondeu."}`); return; }
    setPlano(null); setPecas([]); setResposta(null);
    guardar(clientId, { jobId: r.data.jobId, modo });
    await esperar(r.data.jobId);
  };

  const baixarPdf = async () => {
    if (!plano) return;
    setMsg(""); setErro(null);
    try {
      const res = await authedFetch(`/api/cs/calendario/pdf`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cliente, periodo, modo: modoDoPlano, pecas }),
      });
      if (!res.ok) { setErro(`Não gerei o PDF (erro ${res.status}).`); return; }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `calendario-${cliente || "cliente"}.pdf`; a.click();
      URL.revokeObjectURL(url);
    } catch { setErro("Sem conexão para baixar o PDF. Tente de novo."); }
  };

  const criar = async () => {
    if (!plano || saving || criado) return;
    setSaving(true); setMsg(""); setErro(null);
    // Na segunda vez vão só os que faltaram. Os que já estão no board o servidor reconhece e não repete.
    // Dia que já tem outro card do plano só entra depois de a pessoa ver a lista e pedir.
    const mesmoOcupado = !faltaram.length && ocupadas.length > 0;
    const datas = new Set((mesmoOcupado ? ocupadas : faltaram).map((f) => f.data));
    const decisoes = datas.size ? plano.decisoes.filter((d) => datas.has(d.data)) : plano.decisoes;
    const r = await chamar<Resposta>(`/api/cs/calendario`, { clientId, criar: true, jobId, periodo, objetivo: plano.objetivo, decisoes, pecas, diagnostico: plano.diagnostico, mesmoOcupado });
    if (!vivo.current) return;
    setSaving(false);
    if (!r.ok || !r.data) { setErro(`${r.erro ?? "O servidor não respondeu."} O plano continua aqui — pode tentar de novo, sem duplicar.`); return; }
    const novo = r.data;
    setResposta((a) => ({ ...novo, criados: [...(a?.criados ?? []), ...novo.criados], jaExistiam: [...(a?.jaExistiam ?? []), ...novo.jaExistiam], ocupadas: [...(a?.ocupadas ?? []).filter((o) => !datas.has(o.data)), ...novo.ocupadas] }));
    setMsg(fraseDoResultado(novo));
    if (novo.aviso) setErro(novo.aviso);
  };

  const decDe = (data: string) => plano?.decisoes.find((d) => d.data === data);

  return (
    <div className="rounded-xl border border-border bg-card p-4 space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h3 className="font-semibold">Calendário estratégico (IA)</h3>
          <p className="text-sm text-muted-foreground">Monta a semana pensando no funil (não posts soltos). Revise e crie no board.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-md border border-border overflow-hidden text-sm">
            <button type="button" aria-pressed={modo === "semana"} disabled={loading} onClick={() => setModo("semana")} className={`px-3 py-1.5 ${modo === "semana" ? "bg-primary text-primary-foreground" : "bg-transparent"}`}>Semana</button>
            <button type="button" aria-pressed={modo === "quinzena"} disabled={loading} onClick={() => setModo("quinzena")} className={`px-3 py-1.5 ${modo === "quinzena" ? "bg-primary text-primary-foreground" : "bg-transparent"}`}>Quinzena</button>
            <button type="button" aria-pressed={modo === "mes"} disabled={loading} onClick={() => setModo("mes")} className={`px-3 py-1.5 ${modo === "mes" ? "bg-primary text-primary-foreground" : "bg-transparent"}`}>Mês</button>
          </div>
          <Button onClick={() => void gerar()} disabled={loading || saving}>{loading ? "Pensando…" : plano ? "Gerar de novo" : "Gerar calendário"}</Button>
        </div>
      </div>

      <div className="space-y-1">
        <Label>Contexto do período <span className="text-muted-foreground">(opcional — campanhas, promoções, datas do próximo mês)</span></Label>
        <Textarea value={contexto} onChange={(e) => { setContexto(e.target.value); guardar(clientId, { contexto: e.target.value }); }} rows={2}
          placeholder="Ex.: Em agosto a loja toda entra em promoção de aniversário; foco em porcelanato e tintas; frete grátis acima de X." />
      </div>

      {msg && <p role="status" className="text-sm font-medium">{msg}</p>}
      {erro && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
          <span>{erro}</span>
          {podeContinuar && jobId && <Button size="sm" variant="outline" onClick={() => { setMsg("Esperando a geração terminar…"); void esperar(jobId); }}>Continuar esperando</Button>}
        </div>
      )}
      {plano && pecas.length < plano.decisoes.length && (
        <p className="text-sm text-lone-warning">
          {plano.decisoes.length - pecas.length} de {plano.decisoes.length} peças não foram escritas pela IA ({plano.decisoes.filter((d) => !pecas.some((p) => p.data === d.data)).map((d) => ddmm(d.data)).join(", ")}). O card delas nasce só com o tema e o ângulo.
        </p>
      )}

      {plano && (
        <div className="space-y-4">
          <div className="rounded-lg bg-muted/40 p-3 text-sm space-y-1">
            <p><span className="font-semibold">Objetivo da semana:</span> {plano.objetivo.objetivoPrincipal}</p>
            <p className="text-muted-foreground italic">“{plano.objetivo.narrativa}”</p>
            <p className="text-xs text-muted-foreground">Mix: {plano.objetivo.mixPilares.autoridade}/{plano.objetivo.mixPilares.aproximacao}/{plano.objetivo.mixPilares.comercial} (aut/apr/com)</p>
          </div>

          {pecas.map((p) => {
            const d = decDe(p.data);
            return (
              <div key={p.data} className="rounded-lg border border-border p-3 space-y-2">
                <div className="flex items-center gap-2 flex-wrap text-xs">
                  <span className="font-semibold">{p.data}</span>
                  <span className="rounded px-1.5 py-0.5 bg-muted">{p.formato}</span>
                  {d && <span className={`rounded px-1.5 py-0.5 ${PILAR_COR[d.pilar] || "bg-muted"}`}>{d.pilar}</span>}
                  {d && <span className="rounded px-1.5 py-0.5 bg-muted">{d.objetivo}</span>}
                  {d && <span className="rounded px-1.5 py-0.5 bg-muted">funil: {d.posicaoFunil}</span>}
                </div>
                <p className="font-medium">{p.titulo}{p.duracao ? ` · ${p.duracao}` : ""}</p>
                {p.objetivo_peca && <p className="text-sm text-muted-foreground"><span className="font-medium">Objetivo:</span> {p.objetivo_peca}</p>}
                {p.narrativa && <p className="text-xs text-muted-foreground"><span className="font-medium">Narrativa:</span> {p.narrativa}</p>}
                {p.conceito_visual && <p className="text-xs text-muted-foreground"><span className="font-medium">Conceito visual:</span> {p.conceito_visual}</p>}
                <div className="space-y-2">
                  {p.blocos?.map((b, bi) => (
                    <div key={bi} className="rounded-md bg-muted/40 p-2 text-sm space-y-1">
                      <div className="text-[11px] font-semibold text-primary tracking-wide">{b.rotulo}</div>
                      {b.objetivo && <div className="text-xs text-muted-foreground"><span className="uppercase text-[10px]">objetivo</span> {b.objetivo}</div>}
                      {b.headline && <div className="font-medium">{b.headline}</div>}
                      {b.corpo && <div className="text-muted-foreground">{b.corpo}</div>}
                      {b.topicos?.length > 0 && <ul className="list-disc list-inside text-muted-foreground">{b.topicos.map((t, ti) => <li key={ti}>{t}</li>)}</ul>}
                      {b.direcao_arte && <div className="text-xs mt-1 rounded bg-primary/5 p-1.5"><span className="text-primary text-[10px] font-semibold">DIREÇÃO DE ARTE</span> {b.direcao_arte}</div>}
                    </div>
                  ))}
                </div>
                <p className="text-sm"><span className="text-muted-foreground">CTA:</span> {p.cta}</p>
                <details className="text-sm">
                  <summary className="cursor-pointer text-muted-foreground">Legenda</summary>
                  <p className="mt-1 whitespace-pre-wrap">{p.legenda}</p>
                </details>
                {d && <p className="text-xs text-muted-foreground border-t border-border pt-2"><span className="font-medium">Por que agora:</span> {d.porQueAgora}</p>}
              </div>
            );
          })}

          {faltaram.length > 0 && (
            <ul role="alert" className="rounded-lg border border-lone-danger-border bg-lone-danger-bg p-3 text-sm text-lone-danger space-y-1">
              {faltaram.map((f, i) => <li key={`${f.data}-${i}`}>{ddmm(f.data)} · {f.titulo}: {f.motivo}</li>)}
            </ul>
          )}
          {ocupadas.length > 0 && (
            <div role="status" className="rounded-lg border border-lone-warning-border bg-lone-warning-bg p-3 text-sm text-lone-warning space-y-1">
              <p>Estes dias já têm outro card do plano. Estas peças ainda não foram criadas:</p>
              <ul className="space-y-1">
                {ocupadas.map((o, i) => <li key={`${o.data}-${i}`}>{ddmm(o.data)} · “{o.titulo}” (no board: <a className="underline" href={`/social?card=${o.cardId}`}>“{o.tituloAtual}”</a>)</li>)}
              </ul>
              <p>Para trocar, arquive o card antigo no board. Para ter os dois, use o botão abaixo.</p>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-border">
            {/* O resultado também aqui embaixo: o aviso de cima fica fora da tela num mês inteiro. */}
            {resposta && <span className="text-sm text-muted-foreground mr-auto">{fraseDoResultado(resposta)}</span>}
            <Button variant="outline" onClick={() => void baixarPdf()}>Baixar PDF</Button>
            <Button onClick={() => void criar()} disabled={saving || loading || criado}>
              {saving ? "Criando…" : criado ? "No board ✓" : faltaram.length ? `Tentar ${faltaram.length === 1 ? "o que faltou" : `os ${faltaram.length} que faltaram`}` : ocupadas.length ? `Criar ${ocupadas.length === 1 ? "esta peça" : `estas ${ocupadas.length} peças`} mesmo assim` : "Criar no board"}
            </Button>
          </div>
        </div>
      )}

      <div className="space-y-1 border-t border-border pt-3">
        <Label>Não gostou de algo? O que mudar pra esse cliente? <span className="text-muted-foreground">(vira regra permanente que o motor obedece)</span></Label>
        <div className="flex gap-2">
          <Textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} rows={2}
            placeholder="Ex.: nunca prometer economia com número exato · sempre fechar com o WhatsApp · evitar tom alarmista · focar mais em abertura de MEI" />
          <Button variant="outline" onClick={salvarFeedback} className="self-end">Salvar regra</Button>
        </div>
        {fbMsg && <p className="text-sm text-muted-foreground">{fbMsg}</p>}
      </div>
    </div>
  );
}
