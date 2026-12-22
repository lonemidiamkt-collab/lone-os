"use client";

// REUNIÕES DO CLIENTE — agendar, preparar, anexar, registrar e consultar. Tudo num lugar.
//
// PRA QUE (Roberto, 04/09, depois de olhar a tela com o time): "o social media não está tendo um
// lugar pra eles fazerem o cadastro das reuniões, agendar reunião, colocar o briefing da reunião,
// anexar o briefing da reunião."
//
// A aba tinha DOIS blocos — "Reunioes / + Agendar" e "Reuniões cadastradas / + Registrar" — que
// eram partes do mesmo trabalho, e quem chegava não sabia em qual clicar. Este componente é os
// dois, na ordem em que o trabalho acontece:
//
//   PRÓXIMAS   → o que vem aí, com a pauta e os anexos de cada uma
//   REALIZADAS → o histórico, com transcrição, análise e busca
//
// A pauta pode ser escrita à mão ou gerada do estado do cliente (risco, pendências, entregas
// atrasadas). O preparo automático já existia desde julho e só era alcançável por um comando no
// WhatsApp — aqui virou botão.

import { useEffect, useState, useCallback, useRef } from "react";
import {
  CalendarClock, Search, Plus, X, Loader2, AlertTriangle, Download, ChevronDown,
  ChevronRight, Sparkles, Paperclip, Check, Trash2, FileText, Clock, CalendarDays,
} from "lucide-react";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import { chamar } from "@/lib/api/chamar";
import { saudeDoCliente, type ReuniaoRef } from "@/lib/meetings/status";
import { generateGoogleCalendarUrl, generateICS, downloadICS } from "@/lib/calendar/icsGenerator";

interface Anexo { path: string; nome: string; tamanho: number; tipo?: string; url?: string | null }

interface Reuniao {
  id: string; quando: string; fim: string | null; responsavel: string | null;
  colaboradores: string[]; link: string | null;
  temRegistro: boolean; realizadaEm: string | null;
  estado: string; tipo: string; titulo: string | null; local: string | null;
  descricao: string | null; resumo: string | null;
  pauta: string | null; pautaOrigem: string | null;
  anexos: Anexo[];
  palavras: number; temTranscricao: boolean; temPdf: boolean;
  pontosAtencao: string[]; clima: string | null;
  contagens: { decisoes: number; acoes: number; pendencias: number; sugestoes: number };
}

interface Detalhe {
  id: string; start_at: string; responsavel: string | null; resumo: string | null;
  transcricao: string | null; transcricao_palavras: number | null;
  pauta: string | null; pauta_origem: string | null; pauta_por: string | null;
  briefing: string | null; decisoes: string | null; proximos_passos: string | null;
  briefing_em: string | null; briefing_por: string | null;
  anexos: Anexo[]; pdfUrl: string | null; location: string | null; description: string | null;
  analise: {
    decisoes?: string[];
    proximas_acoes?: { acao: string; responsavel: string | null; prazo: string | null }[];
    pendencias_cliente?: { item: string; impacto: string | null }[];
    sugestoes_briefing?: { regra: string; motivo: string }[];
  } | null;
}

const TIPOS = [
  { v: "alinhamento", l: "Alinhamento" },
  { v: "mensal", l: "Mensal (acompanhamento)" },
  { v: "kickoff", l: "Kickoff" },
  { v: "resultado", l: "Resultado" },
  { v: "estrategia", l: "Estratégia" },
];

const CLIMA_COR: Record<string, string> = {
  positivo: "text-lone-success", neutro: "text-muted-foreground",
  preocupado: "text-lone-warning", insatisfeito: "text-destructive",
};

const dataBR = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric", timeZone: "America/Sao_Paulo" });
const horaBR = (iso: string) =>
  new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

/** Converte o horário local do input datetime-local em ISO, sem escorregar de fuso. */
function paraIso(data: string, hora: string): string {
  return new Date(`${data}T${hora}:00-03:00`).toISOString();
}

export default function ReunioesCliente(
  { clientId, clientName, donos }: {
    clientId: string; clientName: string;
    /** Quem cuida deste cliente, por função. Vem da ficha — é a mesma fonte que a agenda usa. */
    donos?: { social: string | null; trafego: string | null; designer: string | null };
  },
) {
  const [lista, setLista] = useState<Reuniao[]>([]);
  const [pontos, setPontos] = useState<string[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const [agendando, setAgendando] = useState(false);
  const [form, setForm] = useState({
    tipo: "mensal", data: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    hora: "10:00", duracao: "60", local: "Online", titulo: "", pauta: "", link: "",
    // Online ou presencial: muda o que se cobra de quem vai (link ou endereço) e o que o cliente
    // lê no convite. O Calendário já perguntava; aqui não, e a reunião presencial saía como
    // "Online" no aviso ao cliente.
    modalidade: "online" as "online" | "presencial", endereco: "",
  });
  // Quem mais participa. Roberto: "o Thiago poder convidar o Carlos para aquele evento".
  const [colaboradores, setColaboradores] = useState<string[]>([]);
  // Mesma decisão que existe no Calendário: avisar o cliente é escolha de quem marca, e a escolha
  // tem que ser a MESMA nos dois lugares — a mesma ação se comportar diferente conforme a tela é
  // o tipo de coisa que faz a equipe deixar de confiar no sistema.
  const [avisarCliente, setAvisarCliente] = useState(true);

  // Lançar uma reunião que JÁ ACONTECEU e nunca esteve na agenda. É diferente de colar
  // transcrição numa reunião agendada: aqui a reunião não existe ainda em lugar nenhum, e sem
  // isso o cliente aparecia como "sem reunião no mês" tendo sido atendido.
  const [lancando, setLancando] = useState(false);
  // `null` = ninguém mexeu ainda (o mês mais recente abre sozinho); "" = tudo fechado.
  const [mesAberto, setMesAberto] = useState<string | null>(null);
  const hojeISO = new Date().toISOString().slice(0, 10);
  const [lanc, setLanc] = useState({
    data: hojeISO, hora: "10:00", duracao: "60", responsavel: "", observacao: "",
  });
  const [time, setTime] = useState<{ name: string; role: string }[]>([]);
  /**
   * Quem cuida DESTE cliente, por função.
   *
   * Roberto (08/09): a reunião tem que estar "bem vinculada à conta do social mídia e do gestor de
   * tráfego". Numa reunião mensal se fala de conteúdo E de verba — e o gestor de tráfego ficava de
   * fora porque ninguém lembrava de convidá-lo à mão. Aqui ele aparece destacado, com a função ao
   * lado, para o convite ser uma decisão e não um esquecimento.
   */


  useEffect(() => {
    // A lista vem do roster (team_members), a MESMA fonte que resolve menção no WhatsApp e o
    // filtro da agenda. Usar outra lista aqui criaria convite para um nome que o resto do
    // sistema não reconhece.
    fetch("/api/team/roster").then((r) => (r.ok ? r.json() : null))
      .then((j) => setTime((j?.profiles ?? []).map((p: { name: string; role: string }) => ({ name: p.name, role: p.role }))))
      .catch(() => { /* sem o time, o convite simplesmente não aparece */ });
  }, []);

  const [aberta, setAberta] = useState<string | null>(null);
  const [detalhe, setDetalhe] = useState<Detalhe | null>(null);
  const [editandoPauta, setEditandoPauta] = useState(false);
  const [pautaTexto, setPautaTexto] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const [registrando, setRegistrando] = useState<string | null>(null);
  const [transcricao, setTranscricao] = useState("");

  const [busca, setBusca] = useState("");
  const [resultados, setResultados] = useState<{ id: string; start_at: string; trecho?: string; resumo: string | null }[] | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);

  const carregar = useCallback(() => {
    setCarregando(true);
    setErro(null);
    // FALHA SILENCIOSA ERA O DEFEITO: a versão anterior fazia `if (!j?.ok) return`, então um 401
    // ou um erro de servidor deixavam a tela vazia, idêntica a "não há reunião nenhuma". Quem
    // olhava concluía que a funcionalidade não existia — e não havia como saber a diferença sem
    // abrir o console. Agora o erro aparece na tela, com o status.
    authedFetch(`/api/reunioes/historico?clientId=${clientId}`)
      .then(async (r) => {
        if (!r.ok) {
          const corpo = await r.json().catch(() => null);
          throw new Error(
            r.status === 401
              ? "sua sessão expirou — recarregue a página ou entre de novo"
              : (corpo?.error ?? `o servidor respondeu ${r.status}`),
          );
        }
        return r.json();
      })
      .then((j) => {
        setLista(j.reunioes ?? []);
        setPontos(j.pontosAtencao ?? []);
      })
      .catch((e: Error) => setErro(e.message))
      .finally(() => setCarregando(false));
  }, [clientId]);

  useEffect(carregar, [carregar]);

  const gerenciar = async (body: Record<string, unknown>) => {
    setOcupado(true);
    try {
      const r = await chamar<Record<string, unknown>>("/api/reunioes/gerenciar", body);
      if (!r.ok) { setAviso(r.erro ?? "não consegui"); return null; }
      return r.data;
    } finally { setOcupado(false); }
  };

  const registrarRealizada = async () => {
    const inicio = paraIso(lanc.data, lanc.hora);
    const j = await gerenciar({
      acao: "registrar_realizada", clientId, inicio,
      duracao: Number(lanc.duracao) || 60,
      responsavel: lanc.responsavel.trim() || undefined,
      observacao: lanc.observacao.trim() || undefined,
    });
    if (j?.ok) {
      const q = new Date(j.registradaEm as string).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
      setAviso(`Reunião registrada. Consta como realizada em ${dataBR(inicio)} — lançada por ${j.registradaPor} em ${q}.`);
      setLancando(false);
      setLanc({ data: hojeISO, hora: "10:00", duracao: "60", responsavel: "", observacao: "" });
      carregar();
    }
  };

  const agendar = async () => {
    const inicio = paraIso(form.data, form.hora);
    const fim = new Date(new Date(inicio).getTime() + Number(form.duracao) * 60000).toISOString();
    const j = await gerenciar({
      acao: "agendar", clientId, inicio, fim, tipo: form.tipo,
      // Presencial vai com o endereço junto: é o que o convite mostra a quem vai.
      local: form.modalidade === "presencial"
        ? (form.endereco.trim() ? `Presencial — ${form.endereco.trim()}` : "Presencial")
        : "Online",
      titulo: form.titulo.trim() || undefined, pauta: form.pauta.trim() || undefined,
      colaboradores,
      link: form.modalidade === "online" ? (form.link.trim() || undefined) : undefined,
      avisarCliente,
    });
    if (j?.ok) {
      setAviso("Reunião agendada. Vou lembrar na véspera e uma hora antes.");
      setAgendando(false);
      setForm((f) => ({ ...f, titulo: "", pauta: "", link: "" }));
      setColaboradores([]);
      carregar();
    }
  };

  const abrir = (id: string) => {
    if (aberta === id) { setAberta(null); setDetalhe(null); setEditandoPauta(false); return; }
    setAberta(id); setDetalhe(null); setEditandoPauta(false);
    authedFetch(`/api/reunioes/historico?id=${id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { setDetalhe(j?.reuniao ?? null); setPautaTexto(j?.reuniao?.pauta ?? ""); });
  };

  const gerarPauta = async (id: string) => {
    const j = await gerenciar({ acao: "gerar_pauta", reuniaoId: id });
    if (typeof j?.pauta === "string") { setPautaTexto(j.pauta); setEditandoPauta(true); setAviso("Pauta gerada do estado do cliente — revise antes da reunião."); }
  };

  const salvarPauta = async (id: string) => {
    const j = await gerenciar({ acao: "pauta", reuniaoId: id, pauta: pautaTexto });
    if (j?.ok) { setEditandoPauta(false); abrir(id); abrir(id); carregar(); setAviso("Pauta salva."); }
  };

  const anexar = async (id: string, file: File) => {
    const base64 = await new Promise<string>((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result));
      fr.onerror = rej;
      fr.readAsDataURL(file);
    });
    const j = await gerenciar({ acao: "anexar", reuniaoId: id, arquivo: { nome: file.name, tipo: file.type, base64 } });
    if (j?.ok) { setAviso(`"${file.name}" anexado.`); setAberta(null); setTimeout(() => abrir(id), 50); carregar(); }
  };

  const registrar = async (id: string | null) => {
    const t = transcricao.trim();
    if (t.split(/\s+/).filter(Boolean).length < 40) {
      setAviso("A transcrição precisa de pelo menos 40 palavras — abaixo disso é recado, não reunião.");
      return;
    }
    setOcupado(true);
    try {
      const r = await chamar<{ analisada?: boolean; pontos_atencao?: unknown[]; sugestoes_briefing?: unknown[]; aviso?: string }>(
        "/api/reunioes/transcricao",
        { clientId, reuniaoId: id ?? undefined, transcricao: t, origem: "texto" },
      );
      if (!r.ok || !r.data) { setAviso(r.erro ?? "não consegui registrar"); return; }
      const j = r.data;
      setAviso(j.analisada
        ? `Registrado. ${j.pontos_atencao?.length ?? 0} ponto(s) de atenção${j.sugestoes_briefing?.length ? ` · ${j.sugestoes_briefing.length} sugestão(ões) pro briefing` : ""}.`
        : (j.aviso ?? "Transcrição guardada."));
      setTranscricao(""); setRegistrando(null); carregar();
    } finally { setOcupado(false); }
  };

  const buscar = () => {
    const q = busca.trim();
    if (!q) { setResultados(null); return; }
    authedFetch(`/api/reunioes/historico?clientId=${clientId}&q=${encodeURIComponent(q)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setResultados(j?.reunioes ?? []));
  };

  const agora = Date.now();
  // A saúde sai da MESMA função pura que alimenta a aba Clientes e o dashboard. Recalcular aqui
  // com regra própria é como a mesma pergunta passa a ter duas respostas em duas telas.
  const mesAtual = new Date().toISOString().slice(0, 7);
  const saude = saudeDoCliente(
    lista.map((r): ReuniaoRef => ({
      id: r.id, clientId, estado: r.estado, inicio: r.quando,
      realizadaEm: r.estado === "realizada" ? r.quando : null, responsavel: r.responsavel,
    })),
    mesAtual, new Date(),
  );

  // ── CLASSIFICAR POR ESTADO, NÃO POR RELÓGIO ───────────────────────────
  //
  // Era: tudo que passou de uma hora caía em "realizadas". Uma reunião marcada para as 16h
  // aparecia como realizada às 17h sem ninguém ter dito que aconteceu — e a aba mostrava
  // "1 realizada" enquanto a ficha da mesma reunião dizia "Agendada". Duas telas, duas verdades.
  //
  // A reunião que passou e ninguém fechou não é realizada nem futura: é uma pergunta em aberto,
  // e ganha grupo próprio para alguém responder.
  const fechada = (e: string) => e === "realizada" || e === "no_show" || e === "cancelada";
  const proximas = lista.filter((r) => !fechada(r.estado) && new Date(r.quando).getTime() > agora - 3600_000);
  const aguardando = lista.filter((r) => !fechada(r.estado) && new Date(r.quando).getTime() <= agora - 3600_000);
  const realizadas = lista.filter((r) => fechada(r.estado));

  // ── HISTÓRICO POR MÊS ─────────────────────────────────────────────────
  // Roberto: "poderia ter tipo reuniões de setembro, a gente clica e aparece."
  const porMes = realizadas.reduce((acc, r) => {
    const chave = r.quando.slice(0, 7);
    (acc[chave] ??= []).push(r);
    return acc;
  }, {} as Record<string, typeof realizadas>);
  const meses = Object.keys(porMes).sort().reverse();
  const nomeMes = (chave: string) => {
    const [a, m] = chave.split("-").map(Number);
    return new Date(a, m - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  };

  return (
    <div className="card p-4">
      <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
          <CalendarClock size={14} className="text-primary" /> Reuniões
          {lista.length > 0 && <span className="text-[10px] text-muted-foreground font-normal">· {proximas.length} agendada(s) · {realizadas.filter((r) => r.estado === "realizada").length} realizada(s)
            {aguardando.length > 0 && <span className="text-lone-warning"> · {aguardando.length} sem confirmar</span>}</span>}
        </h3>
        <div className="flex gap-2 flex-wrap">
          <button
            onClick={() => { setLancando((v) => !v); setAgendando(false); setRegistrando(null); setAviso(null); }}
            className="text-[11px] px-2.5 py-1.5 rounded-lg bg-surface border border-border text-foreground font-medium flex items-center gap-1.5 hover:border-primary"
          >
            <Check size={12} /> Registrar realizada
          </button>
          {/* Renomeado: era "Registrar realizada" e fazia outra coisa — colar transcrição numa
              reunião que já existia. Dois botões com o mesmo nome e comportamentos diferentes é
              como se perde a confiança na tela. */}
          <button
            onClick={() => { setRegistrando(registrando === "nova" ? null : "nova"); setAgendando(false); setLancando(false); setAviso(null); }}
            className="text-[11px] px-2.5 py-1.5 rounded-lg bg-surface border border-border text-foreground font-medium flex items-center gap-1.5 hover:border-primary"
          >
            <FileText size={12} /> Colar transcrição
          </button>
          <button
            onClick={() => { setAgendando((v) => !v); setRegistrando(null); setAviso(null); }}
            className="text-[11px] px-2.5 py-1.5 rounded-lg bg-primary text-primary-foreground font-medium flex items-center gap-1.5 hover:opacity-90"
          >
            {agendando ? <X size={12} /> : <Plus size={12} />} {agendando ? "Cancelar" : "Agendar"}
          </button>
        </div>
      </div>

      {/* ── O PLACAR DO MÊS ──────────────────────────────────────────────
          A pergunta que o pedido de 09/09 quer responder de relance: esse cliente teve reunião?
          Verde é reunião que ACONTECEU; amarelo é promessa no calendário; vermelho é ninguém
          marcou nada. */}
      <div className="mb-4 grid grid-cols-2 sm:grid-cols-4 gap-px bg-border border border-border rounded-xl overflow-hidden">
        {[
          { r: "Última", v: saude.ultima ? dataBR(saude.ultima) : "nunca",
            s: saude.diasSemReuniao !== null ? `há ${saude.diasSemReuniao} dia(s)` : "sem histórico" },
          { r: "Próxima", v: saude.proxima ? dataBR(saude.proxima) : "—",
            s: saude.proxima ? horaBR(saude.proxima) : "nada marcado" },
          { r: "No mês", v: `${saude.realizadas}`, s: `meta ${saude.meta}` },
          {
            r: "Status",
            v: (
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full ${saude.status === "realizada" ? "bg-lone-success" : saude.status === "agendada" ? "bg-lone-warning" : "bg-lone-danger"}`} />
                {saude.status === "realizada" ? "Realizada" : saude.status === "agendada" ? "Agendada" : "Sem reunião"}
              </span>
            ),
            s: saude.metaAtingida ? "meta atingida"
              : saude.status === "realizada" ? `falta ${saude.meta - saude.realizadas}` : "",
          },
        ].map((c) => (
          <div key={c.r} className="bg-card p-2.5">
            <p className="text-[9.5px] uppercase tracking-wider text-muted-foreground">{c.r}</p>
            <p className="text-[13px] font-medium text-foreground mt-0.5">{c.v}</p>
            {c.s && <p className="text-[10px] text-muted-foreground">{c.s}</p>}
          </div>
        ))}
      </div>

      {aviso && <p className="mb-3 text-[11px] text-foreground bg-surface border border-border rounded-lg p-2.5">{aviso}</p>}

      {/* ── LANÇAR UMA QUE JÁ ACONTECEU ───────────────────────────────── */}
      {lancando && (
        <div className="mb-4 p-3 rounded-xl bg-surface border border-border space-y-2.5">
          <p className="text-[11px] text-foreground font-medium">
            Reunião que já aconteceu com {clientName}
          </p>
          <div className="grid grid-cols-3 gap-2">
            <label className="text-[10px] text-muted-foreground">Data
              <input type="date" value={lanc.data} max={hojeISO}
                     onChange={(e) => setLanc({ ...lanc, data: e.target.value })}
                     className="mt-1 w-full p-1.5 rounded-lg bg-card border border-border text-[12px] text-foreground" />
            </label>
            <label className="text-[10px] text-muted-foreground">Horário
              <input type="time" value={lanc.hora}
                     onChange={(e) => setLanc({ ...lanc, hora: e.target.value })}
                     className="mt-1 w-full p-1.5 rounded-lg bg-card border border-border text-[12px] text-foreground" />
            </label>
            <label className="text-[10px] text-muted-foreground">Duração
              <select value={lanc.duracao} onChange={(e) => setLanc({ ...lanc, duracao: e.target.value })}
                      className="mt-1 w-full p-1.5 rounded-lg bg-card border border-border text-[12px] text-foreground">
                <option value="30">30 min</option><option value="60">1 hora</option><option value="90">1h30</option>
              </select>
            </label>
          </div>
          {time.length > 0 && (
            <div>
              <p className="text-[10px] text-muted-foreground mb-1.5">Quem conduziu</p>
              <div className="flex flex-wrap gap-1.5">
                {time.map((m) => (
                  <button key={m.name} type="button" aria-pressed={lanc.responsavel === m.name}
                    onClick={() => setLanc({ ...lanc, responsavel: lanc.responsavel === m.name ? "" : m.name })}
                    className={`text-[11px] px-2 py-1 rounded-lg border transition-colors ${
                      lanc.responsavel === m.name
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-card border-border text-muted-foreground hover:text-foreground"
                    }`}>
                    {m.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          <textarea value={lanc.observacao} onChange={(e) => setLanc({ ...lanc, observacao: e.target.value })}
                    placeholder="O que foi tratado (opcional) — dá pra colar a transcrição depois"
                    className="w-full h-16 p-2 rounded-lg bg-card border border-border text-[12px] text-foreground placeholder:text-muted-foreground/60 resize-y" />
          <p className="text-[10px] text-muted-foreground">
            Entra como <strong>realizada</strong> e conta nos indicadores do mês. Fica registrado
            quem lançou e quando — é o que separa reunião esquecida de reunião inventada.
          </p>
          <div className="flex justify-end">
            <button onClick={registrarRealizada} disabled={ocupado}
                    className="text-[11px] px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-medium flex items-center gap-1.5 disabled:opacity-50">
              {ocupado ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} Registrar
            </button>
          </div>
        </div>
      )}

      {erro && (
        <div className="mb-3 p-2.5 rounded-lg bg-destructive/10 border border-destructive/30">
          <p className="text-[11.5px] text-destructive flex items-start gap-1.5">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            <span>Não consegui carregar as reuniões: {erro}</span>
          </p>
          <button onClick={carregar} className="mt-1.5 text-[10px] px-2 py-1 rounded-md bg-card border border-border text-foreground hover:border-primary">
            Tentar de novo
          </button>
        </div>
      )}

      {/* MEMÓRIA VIVA */}
      {pontos.length > 0 && !agendando && (
        <div className="mb-4 p-3 rounded-xl bg-surface border border-border">
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-2 flex items-center gap-1.5">
            <AlertTriangle size={11} className="text-lone-warning" /> Pontos de atenção deste cliente
          </p>
          <ul className="space-y-1">{pontos.map((p, i) => <li key={i} className="text-[12px] text-foreground leading-snug">• {p}</li>)}</ul>
        </div>
      )}

      {/* AGENDAR */}
      {agendando && (
        <div className="mb-4 p-3 rounded-xl bg-surface border border-border space-y-2.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <label className="text-[10px] text-muted-foreground">Tipo
              <select value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}
                      className="mt-1 w-full p-1.5 rounded-lg bg-card border border-border text-[12px] text-foreground">
                {TIPOS.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
              </select>
            </label>
            <label className="text-[10px] text-muted-foreground">Data
              <input type="date" value={form.data} onChange={(e) => setForm({ ...form, data: e.target.value })}
                     className="mt-1 w-full p-1.5 rounded-lg bg-card border border-border text-[12px] text-foreground" />
            </label>
            <label className="text-[10px] text-muted-foreground">Hora
              <input type="time" value={form.hora} onChange={(e) => setForm({ ...form, hora: e.target.value })}
                     className="mt-1 w-full p-1.5 rounded-lg bg-card border border-border text-[12px] text-foreground" />
            </label>
            <label className="text-[10px] text-muted-foreground">Duração
              <select value={form.duracao} onChange={(e) => setForm({ ...form, duracao: e.target.value })}
                      className="mt-1 w-full p-1.5 rounded-lg bg-card border border-border text-[12px] text-foreground">
                <option value="30">30 min</option><option value="60">1 hora</option><option value="90">1h30</option>
              </select>
            </label>
          </div>
          <input value={form.titulo} onChange={(e) => setForm({ ...form, titulo: e.target.value })}
                 placeholder={`Título (opcional) — padrão: "Reunião — ${clientName}"`}
                 className="w-full p-2 rounded-lg bg-card border border-border text-[12px] text-foreground placeholder:text-muted-foreground/60" />
          {/* ONLINE OU PRESENCIAL — o Calendário já perguntava e aqui não: reunião presencial saía
              como "Online" no convite que o cliente recebe. */}
          <div className="flex gap-2">
            {(["online", "presencial"] as const).map((m) => (
              <button key={m} type="button" onClick={() => setForm({ ...form, modalidade: m })}
                className={`flex-1 text-[11px] px-3 py-1.5 rounded-lg border transition-colors ${
                  form.modalidade === m
                    ? "bg-primary/15 border-primary/50 text-primary"
                    : "bg-card border-border text-muted-foreground hover:text-foreground"
                }`}>
                {m === "online" ? "Online" : "Presencial"}
              </button>
            ))}
          </div>

          {form.modalidade === "online" ? (
            <input value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })}
                   placeholder="Link da chamada (Meet, Zoom…) — entra no lembrete e no convite"
                   className="w-full p-2 rounded-lg bg-card border border-border text-[12px] text-foreground placeholder:text-muted-foreground/60" />
          ) : (
            <input value={form.endereco} onChange={(e) => setForm({ ...form, endereco: e.target.value })}
                   placeholder="Endereço — entra no lembrete e no convite"
                   className="w-full p-2 rounded-lg bg-card border border-border text-[12px] text-foreground placeholder:text-muted-foreground/60" />
          )}

          {/* CONVIDAR — o responsável já está na reunião; aqui é quem MAIS participa.
              Quem cuida DESTE cliente vem primeiro, com a função ao lado. Numa reunião mensal se
              fala de conteúdo E de verba, e o gestor de tráfego ficava de fora porque ninguém
              lembrava de convidá-lo à mão — o convite tem que ser decisão, não memória. */}
          {time.length > 0 && (() => {
            const papel: Record<string, string> = {};
            if (donos?.social) papel[donos.social] = "social";
            if (donos?.trafego) papel[donos.trafego] = "tráfego";
            if (donos?.designer) papel[donos.designer] = "design";
            // O responsável já está na reunião por definição: oferecê-lo como convidado faria
            // parecer que ele pode ficar de fora.
            const doCliente = time.filter((m) => papel[m.name] && m.name !== donos?.social);
            const resto = time.filter((m) => !papel[m.name] || m.name === donos?.social);
            const chip = (m: { name: string }, comPapel: boolean) => {
              const dentro = colaboradores.includes(m.name);
              return (
                <button key={m.name} type="button" aria-pressed={dentro}
                  onClick={() => setColaboradores((c) => dentro ? c.filter((x) => x !== m.name) : [...c, m.name])}
                  className={`text-[11px] px-2 py-1 rounded-lg border transition-colors ${
                    dentro ? "bg-primary text-primary-foreground border-primary"
                           : comPapel ? "bg-card border-primary/40 text-foreground hover:border-primary"
                                      : "bg-card border-border text-muted-foreground hover:text-foreground"
                  }`}>
                  {dentro && "✓ "}{m.name}
                  {comPapel && <span className="opacity-60"> · {papel[m.name]}</span>}
                </button>
              );
            };
            return (
              <div className="space-y-2">
                {doCliente.length > 0 && (
                  <div>
                    <p className="text-[10px] text-muted-foreground mb-1.5">
                      Quem mais cuida de {clientName}
                    </p>
                    <div className="flex flex-wrap gap-1.5">{doCliente.map((m) => chip(m, true))}</div>
                  </div>
                )}
                <div>
                  <p className="text-[10px] text-muted-foreground mb-1.5">
                    {doCliente.length > 0 ? "Outros do time" : "Convidar do time"}
                  </p>
                  <div className="flex flex-wrap gap-1.5">{resto.map((m) => chip(m, false))}</div>
                </div>
              </div>
            );
          })()}

          <textarea value={form.pauta} onChange={(e) => setForm({ ...form, pauta: e.target.value })}
                    placeholder="Pauta / briefing da reunião (opcional agora — dá pra escrever ou gerar depois)"
                    className="w-full h-20 p-2 rounded-lg bg-card border border-border text-[12px] text-foreground placeholder:text-muted-foreground/60 resize-y" />
          <label className="flex items-start gap-2 rounded-lg border border-border bg-card px-2.5 py-2 cursor-pointer">
            <input type="checkbox" checked={avisarCliente}
                   onChange={(e) => setAvisarCliente(e.target.checked)}
                   className="mt-0.5 accent-[var(--primary)]" />
            <span className="text-[11px] text-foreground leading-relaxed">
              Avisar {clientName} no grupo agora
              <span className="block text-[10px] text-muted-foreground">
                Manda a confirmação com data e link. Desmarque se você já combinou por fora.
              </span>
            </span>
          </label>

          <div className="flex justify-end">
            <button onClick={agendar} disabled={ocupado}
                    className="text-[11px] px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-medium flex items-center gap-1.5 disabled:opacity-50">
              {ocupado ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} Agendar
            </button>
          </div>
        </div>
      )}

      {/* REGISTRAR REALIZADA (sem reunião prévia) */}
      {registrando === "nova" && (
        <div className="mb-4 space-y-2">
          <textarea value={transcricao} onChange={(e) => setTranscricao(e.target.value)}
                    placeholder={`Cole a transcrição da reunião com a ${clientName} — do Meet, do Zoom, ou suas anotações.`}
                    className="w-full h-36 p-3 rounded-xl bg-surface border border-border text-[12.5px] text-foreground placeholder:text-muted-foreground/60 resize-y" />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-muted-foreground">
              {transcricao.trim() ? `${transcricao.trim().split(/\s+/).filter(Boolean).length} palavras` : "mínimo 40 palavras"}
            </span>
            <button onClick={() => registrar(null)} disabled={ocupado}
                    className="text-[11px] px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-medium flex items-center gap-1.5 disabled:opacity-50">
              {ocupado ? <Loader2 size={12} className="animate-spin" /> : <FileText size={12} />}
              {ocupado ? "Analisando…" : "Guardar e analisar"}
            </button>
          </div>
        </div>
      )}

      {/* BUSCA */}
      {realizadas.some((r) => r.temTranscricao) && !agendando && (
        <div className="flex gap-2 mb-3">
          <div className="flex-1 relative">
            <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input value={busca} onChange={(e) => { setBusca(e.target.value); if (!e.target.value.trim()) setResultados(null); }}
                   onKeyDown={(e) => e.key === "Enter" && buscar()}
                   placeholder="Buscar no que foi dito nas reuniões…"
                   className="w-full pl-7 pr-2 py-1.5 rounded-lg bg-surface border border-border text-[12px] text-foreground placeholder:text-muted-foreground/60" />
          </div>
          <button onClick={buscar} className="text-[11px] px-3 rounded-lg bg-surface border border-border text-foreground hover:border-primary">Buscar</button>
        </div>
      )}

      {resultados !== null && (
        <div className="mb-4">
          <p className="text-[10px] text-muted-foreground mb-2">
            {resultados.length ? `${resultados.length} reunião(ões) citando "${busca}"` : `Nada encontrado sobre "${busca}"`}
          </p>
          <div className="space-y-2">
            {resultados.map((r) => (
              <button key={r.id} onClick={() => abrir(r.id)} className="w-full text-left p-2.5 rounded-lg bg-surface border border-border hover:border-primary">
                <p className="text-[11px] text-muted-foreground mb-1">{dataBR(r.start_at)}</p>
                <p className="text-[12px] text-foreground leading-snug" dangerouslySetInnerHTML={{ __html: r.trecho ?? r.resumo ?? "" }} />
              </button>
            ))}
          </div>
        </div>
      )}

      {carregando && <p className="text-[11px] text-muted-foreground">Carregando…</p>}
      {!carregando && !erro && !lista.length && !agendando && registrando !== "nova" && (
        <p className="text-[11px] text-muted-foreground">
          Nenhuma reunião ainda. Use <b>Agendar</b> para a próxima (com pauta e anexos), ou{" "}
          <b>Registrar realizada</b> para guardar a transcrição de uma que já aconteceu.
        </p>
      )}

      {/* PRÓXIMAS */}
      {proximas.length > 0 && (
        <>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-2 mt-1">Próximas</p>
          <div className="space-y-2 mb-4">
            {proximas.map((r) => (
              <Cartao key={r.id} r={r} aberta={aberta === r.id} onAbrir={() => abrir(r.id)}
                      detalhe={detalhe} editandoPauta={editandoPauta} pautaTexto={pautaTexto}
                      setPautaTexto={setPautaTexto} setEditandoPauta={setEditandoPauta}
                      onGerarPauta={() => gerarPauta(r.id)} onSalvarPauta={() => salvarPauta(r.id)}
                      onAnexar={(f) => anexar(r.id, f)} fileRef={fileRef} ocupado={ocupado}
                      onRegistrar={() => setRegistrando(r.id)} registrando={registrando === r.id}
                      transcricao={transcricao} setTranscricao={setTranscricao}
                      onGuardar={() => registrar(r.id)} />
            ))}
          </div>
        </>
      )}

      {/* ── PASSOU E NINGUÉM DISSE O QUE FOI ──────────────────────────────
          O grupo que faltava. Antes essas caíam em "Realizadas" pelo relógio, inflando o número
          sem ninguém ter confirmado nada. */}
      {aguardando.length > 0 && (
        <>
          <p className="text-[10px] uppercase tracking-wide text-lone-warning mb-2 mt-1">
            Passou e ninguém confirmou · {aguardando.length}
          </p>
          <div className="space-y-2 mb-4">
            {aguardando.map((r) => (
              <Cartao key={r.id} r={r} aberta={aberta === r.id} onAbrir={() => abrir(r.id)}
                      detalhe={detalhe} editandoPauta={editandoPauta} pautaTexto={pautaTexto}
                      setPautaTexto={setPautaTexto} setEditandoPauta={setEditandoPauta}
                      onGerarPauta={() => gerarPauta(r.id)} onSalvarPauta={() => salvarPauta(r.id)}
                      onAnexar={(f) => anexar(r.id, f)} fileRef={fileRef} ocupado={ocupado}
                      onRegistrar={() => setRegistrando(r.id)} registrando={registrando === r.id}
                      transcricao={transcricao} setTranscricao={setTranscricao}
                      onGuardar={() => registrar(r.id)} />
            ))}
          </div>
        </>
      )}

      {/* ── HISTÓRICO, POR MÊS ────────────────────────────────────────────
          O mês mais recente abre sozinho; os outros ficam fechados. Quem procura o histórico
          quase sempre quer o último — e uma lista de doze meses aberta é uma lista que ninguém lê. */}
      {meses.map((chave, i) => {
        const doMes = porMes[chave];
        const feitas = doMes.filter((r) => r.estado === "realizada").length;
        const abertoMes = mesAberto === null ? i === 0 : mesAberto === chave;
        return (
          <div key={chave} className="mb-2">
            <button
              onClick={() => setMesAberto(abertoMes ? "" : chave)}
              className="w-full flex items-center gap-2 py-1.5 text-left hover:text-primary transition-colors"
            >
              <ChevronDown size={13} className={`text-muted-foreground transition-transform ${abertoMes ? "" : "-rotate-90"}`} />
              <span className="text-[11px] uppercase tracking-wide text-muted-foreground capitalize">
                {nomeMes(chave)}
              </span>
              <span className="text-[10px] text-muted-foreground/70">
                {feitas > 0 && `${feitas} realizada${feitas > 1 ? "s" : ""}`}
                {doMes.length > feitas && `${feitas > 0 ? " · " : ""}${doMes.length - feitas} outra(s)`}
              </span>
            </button>
            {abertoMes && (
              <div className="space-y-2 mt-1">
                {doMes.map((r) => (
                  <Cartao key={r.id} r={r} aberta={aberta === r.id} onAbrir={() => abrir(r.id)}
                      detalhe={detalhe} editandoPauta={editandoPauta} pautaTexto={pautaTexto}
                      setPautaTexto={setPautaTexto} setEditandoPauta={setEditandoPauta}
                      onGerarPauta={() => gerarPauta(r.id)} onSalvarPauta={() => salvarPauta(r.id)}
                      onAnexar={(f) => anexar(r.id, f)} fileRef={fileRef} ocupado={ocupado}
                      onRegistrar={() => setRegistrando(r.id)} registrando={registrando === r.id}
                      transcricao={transcricao} setTranscricao={setTranscricao}
                      onGuardar={() => registrar(r.id)} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Cartao(p: {
  r: Reuniao; aberta: boolean; onAbrir: () => void; detalhe: Detalhe | null;
  editandoPauta: boolean; pautaTexto: string; setPautaTexto: (s: string) => void;
  setEditandoPauta: (b: boolean) => void; onGerarPauta: () => void; onSalvarPauta: () => void;
  onAnexar: (f: File) => void; fileRef: React.RefObject<HTMLInputElement | null>; ocupado: boolean;
  onRegistrar: () => void; registrando: boolean;
  transcricao: string; setTranscricao: (s: string) => void; onGuardar: () => void;
}) {
  const { r, detalhe } = p;
  const futura = new Date(r.quando).getTime() > Date.now();
  return (
    <div className="rounded-xl bg-surface border border-border overflow-hidden">
      <button onClick={p.onAbrir} className="w-full text-left p-3 flex items-start justify-between gap-3 hover:bg-card/40">
        <div className="min-w-0">
          <p className="text-[12.5px] font-medium text-foreground">
            {dataBR(r.quando)} <span className="text-muted-foreground font-normal">às {horaBR(r.quando)}</span>
            {r.responsavel && <span className="text-muted-foreground font-normal"> · {r.responsavel}</span>}
            {r.clima && <span className={`ml-1.5 ${CLIMA_COR[r.clima] ?? "text-muted-foreground"}`}>· {r.clima}</span>}
          </p>
          {r.resumo && <p className="text-[11.5px] text-muted-foreground mt-0.5 line-clamp-2">{r.resumo}</p>}
          <p className="text-[10px] text-muted-foreground/70 mt-1 flex items-center gap-2 flex-wrap">
            {/* Quem mais vai, onde é e o link: é o que a pessoa confere antes da hora, e o que
                estava só no banco até agora. */}
            {(r.colaboradores ?? []).length > 0 && (
              <span className="text-primary">+ {r.colaboradores.join(", ")}</span>
            )}
            {r.local && <span>{r.local}</span>}
            {r.link && <span className="text-lone-success">com link</span>}
            {r.temRegistro && <span className="text-lone-success">✓ com registro</span>}
            {r.pauta && <span className="text-lone-success">✓ com pauta</span>}
            {r.anexos.length > 0 && <span className="flex items-center gap-0.5"><Paperclip size={9} />{r.anexos.length}</span>}
            {r.temTranscricao && <span>{r.palavras} palavras</span>}
            {!r.pauta && futura && <span className="text-lone-warning">sem pauta</span>}
            {!r.temTranscricao && !futura && <span className="text-lone-warning">sem transcrição</span>}
          </p>
        </div>
        <span className="flex items-center gap-2 shrink-0 mt-1">
          {/* O VÍNCULO COM A AGENDA. Roberto (08/09): "essa área também deveria estar vinculada à
              área do calendário." A reunião já ia para o calendário — mas não havia caminho de
              uma tela para a outra, então parecia que eram dois sistemas. */}
          {futura && (
            <a href={`/calendar?d=${r.quando.slice(0, 10)}`} onClick={(e) => e.stopPropagation()}
               title="Ver no calendário"
               className="text-[10px] px-1.5 py-1 rounded-md border border-border text-muted-foreground hover:text-primary hover:border-primary transition-colors flex items-center gap-1">
              <CalendarDays size={10} /> agenda
            </a>
          )}
          {p.aberta ? <ChevronDown size={14} className="text-muted-foreground" />
                    : <ChevronRight size={14} className="text-muted-foreground" />}
        </span>
      </button>

      {p.aberta && (
        <div className="px-3 pb-3 border-t border-border pt-3 space-y-3">
          {!detalhe && <p className="text-[11px] text-muted-foreground">Abrindo…</p>}
          {detalhe && (
            <>
              {/* ── O REGISTRO DA REUNIÃO ─────────────────────────────────
                  O que a pessoa escreveu depois. Vem ANTES da pauta porque, numa reunião que já
                  aconteceu, o que foi discutido interessa mais que o que se planejou discutir. */}
              {(detalhe.briefing || detalhe.decisoes || detalhe.proximos_passos) && (
                <div className="space-y-2">
                  {([
                    ["briefing", "O que foi discutido"],
                    ["decisoes", "Principais decisões"],
                    ["proximos_passos", "Próximos passos"],
                  ] as const).map(([campo, rotulo]) => detalhe[campo] && (
                    <div key={campo}>
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{rotulo}</p>
                      <p className="text-[12px] text-foreground whitespace-pre-wrap mt-0.5">{detalhe[campo]}</p>
                    </div>
                  ))}
                  {detalhe.briefing_em && (
                    <p className="text-[9.5px] text-muted-foreground">
                      escrito em {new Date(detalhe.briefing_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}
                      {detalhe.briefing_por ? ` por ${detalhe.briefing_por}` : ""}
                    </p>
                  )}
                </div>
              )}

              {/* PAUTA */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                    Pauta {detalhe.pauta_origem === "ia" && <span className="text-primary">· gerada</span>}
                  </p>
                  <div className="flex gap-1.5">
                    {!p.editandoPauta && (
                      <>
                        <button onClick={p.onGerarPauta} disabled={p.ocupado}
                                className="text-[10px] px-2 py-1 rounded-md bg-card border border-border text-foreground flex items-center gap-1 hover:border-primary disabled:opacity-50">
                          <Sparkles size={10} /> Gerar do cliente
                        </button>
                        <button onClick={() => p.setEditandoPauta(true)}
                                className="text-[10px] px-2 py-1 rounded-md bg-card border border-border text-foreground hover:border-primary">
                          {detalhe.pauta ? "Editar" : "Escrever"}
                        </button>
                      </>
                    )}
                    {p.editandoPauta && (
                      <button onClick={p.onSalvarPauta} disabled={p.ocupado}
                              className="text-[10px] px-2 py-1 rounded-md bg-primary text-primary-foreground flex items-center gap-1 disabled:opacity-50">
                        <Check size={10} /> Salvar
                      </button>
                    )}
                  </div>
                </div>
                {p.editandoPauta ? (
                  <textarea value={p.pautaTexto} onChange={(e) => p.setPautaTexto(e.target.value)}
                            className="w-full h-40 p-2.5 rounded-lg bg-card border border-border text-[12px] text-foreground resize-y" />
                ) : detalhe.pauta ? (
                  <p className="text-[12px] text-foreground whitespace-pre-wrap leading-relaxed">{detalhe.pauta}</p>
                ) : (
                  <p className="text-[11.5px] text-muted-foreground">
                    Sem pauta. <b>Gerar do cliente</b> monta uma a partir do risco, das pendências e das entregas atrasadas.
                  </p>
                )}
              </div>

              {/* ANEXOS */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Anexos</p>
                  <label className="text-[10px] px-2 py-1 rounded-md bg-card border border-border text-foreground flex items-center gap-1 cursor-pointer hover:border-primary">
                    <Paperclip size={10} /> Anexar
                    <input type="file" className="hidden"
                           onChange={(e) => { const f = e.target.files?.[0]; if (f) p.onAnexar(f); e.target.value = ""; }} />
                  </label>
                </div>
                {detalhe.anexos?.length ? (
                  <ul className="space-y-1">
                    {detalhe.anexos.map((a) => (
                      <li key={a.path} className="flex items-center justify-between gap-2 text-[11.5px]">
                        {a.url
                          ? <a href={a.url} target="_blank" rel="noreferrer" className="text-primary hover:underline truncate">{a.nome}</a>
                          : <span className="text-foreground truncate">{a.nome}</span>}
                        <span className="text-muted-foreground shrink-0">{kb(a.tamanho)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11.5px] text-muted-foreground">Nenhum arquivo. Briefing, apresentação, relatório — o que ajudar na reunião.</p>
                )}
              </div>

              <div className="flex items-center gap-3 flex-wrap">
                {detalhe.pdfUrl && (
                  <a href={detalhe.pdfUrl} target="_blank" rel="noreferrer"
                     className="inline-flex items-center gap-1.5 text-[11px] text-primary hover:underline">
                    <Download size={11} /> Abrir a ata em PDF
                  </a>
                )}
                {/* O compromisso vive no Lone OS e o lembrete sai pelo WhatsApp — mas quem quiser
                    ver na agenda pessoal leva num clique. É conveniência, não integração: nada
                    aqui depende do Google estar conectado. */}
                {futura && (
                  <>
                    <a href={generateGoogleCalendarUrl({
                         title: r.titulo || `Reunião — ${detalhe.responsavel ?? ""}`.trim(),
                         description: detalhe.pauta || detalhe.description || "",
                         startAt: r.quando, endAt: r.fim || r.quando,
                         location: detalhe.location || "Online",
                       })}
                       target="_blank" rel="noreferrer"
                       className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground">
                      <CalendarClock size={11} /> Google Agenda
                    </a>
                    <button
                      // downloadICS(filename, content) — nesta ordem, e ela mesma acrescenta a
                      // extensão. Os dois parâmetros são string, então inverter não quebra o
                      // build: sairia um arquivo com o .ics inteiro no nome.
                      onClick={() => downloadICS(`reuniao-${r.quando.slice(0, 10)}`, generateICS({
                        title: r.titulo || "Reunião",
                        description: detalhe.pauta || detalhe.description || "",
                        startAt: r.quando, endAt: r.fim || r.quando,
                        location: detalhe.location || "Online",
                      }))}
                      className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground">
                      <Download size={11} /> .ics
                    </button>
                  </>
                )}
              </div>

              {/* ANÁLISE */}
              <Secao titulo="Decisões" itens={detalhe.analise?.decisoes ?? []} />
              <Secao titulo="O que a Lone vai fazer"
                     itens={(detalhe.analise?.proximas_acoes ?? []).map((a) => `${a.acao}${a.responsavel ? ` — ${a.responsavel}` : ""}${a.prazo ? ` (${a.prazo})` : ""}`)} />
              <Secao titulo="O que o cliente ficou de fazer"
                     itens={(detalhe.analise?.pendencias_cliente ?? []).map((x) => `${x.item}${x.impacto ? ` — ${x.impacto}` : ""}`)} />
              <Secao titulo="Sugestões pro briefing"
                     itens={(detalhe.analise?.sugestoes_briefing ?? []).map((s) => `${s.regra} — ${s.motivo}`)} />

              {/* TRANSCRIÇÃO ou registrar */}
              {detalhe.transcricao ? (
                <details>
                  <summary className="text-[10px] uppercase tracking-wide text-muted-foreground cursor-pointer">
                    Transcrição completa ({detalhe.transcricao_palavras} palavras)
                  </summary>
                  <p className="mt-2 text-[11.5px] text-muted-foreground whitespace-pre-wrap leading-relaxed max-h-96 overflow-y-auto">
                    {detalhe.transcricao}
                  </p>
                </details>
              ) : p.registrando ? (
                <div className="space-y-2">
                  <textarea value={p.transcricao} onChange={(e) => p.setTranscricao(e.target.value)}
                            placeholder="Cole aqui a transcrição desta reunião."
                            className="w-full h-32 p-2.5 rounded-lg bg-card border border-border text-[12px] text-foreground resize-y" />
                  <button onClick={p.onGuardar} disabled={p.ocupado}
                          className="text-[10px] px-2.5 py-1.5 rounded-md bg-primary text-primary-foreground flex items-center gap-1 disabled:opacity-50">
                    {p.ocupado ? <Loader2 size={10} className="animate-spin" /> : <FileText size={10} />} Guardar e analisar
                  </button>
                </div>
              ) : !futura ? (
                <button onClick={p.onRegistrar}
                        className="text-[10px] px-2.5 py-1.5 rounded-md bg-card border border-border text-foreground flex items-center gap-1 hover:border-primary">
                  <FileText size={10} /> Registrar a transcrição desta reunião
                </button>
              ) : (
                <p className="text-[10.5px] text-muted-foreground flex items-center gap-1.5">
                  <Clock size={10} /> Depois da reunião, volte aqui para colar a transcrição.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Secao({ titulo, itens }: { titulo: string; itens: string[] }) {
  if (!itens.length) return null;
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">{titulo}</p>
      <ul className="space-y-0.5">{itens.map((i, k) => <li key={k} className="text-[12px] text-foreground leading-snug">• {i}</li>)}</ul>
    </div>
  );
}
