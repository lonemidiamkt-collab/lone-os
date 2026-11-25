"use client";

// components/calendar/CriacaoRapidaModal.tsx — criação rápida da agenda (tarefa, card, lembrete, reunião).
// Saiu de app/calendar/Agenda.tsx (Onda 2) para poder ser testado.

import { useAvisarAoSair } from "@/lib/hooks/useAvisarAoSair";
import { mesmaPessoa } from "@/lib/equipe/pessoa";
import { useState, useMemo, useRef, useEffect } from "react";
import { Calendar, Check, X, User, Save, Plus, Bell, Instagram, Palette, TrendingUp, Briefcase, Clock, ExternalLink, CalendarClock, Video, MapPin } from "lucide-react";
import { chamar } from "@/lib/api/chamar";
import { useClientsStore } from "@/stores/useClientsStore";
import { useRole } from "@/lib/context/RoleContext";
import type { ContentCard, Task, Priority, Reminder, Role } from "@/lib/types";
import { MarkdownEditor } from "@/components/Markdown";
import { toast } from "sonner";
import { statusDaEtapa } from "@/lib/conteudo/etapas";
import { chaveDoEnvio, novoFormulario } from "@/lib/conteudo/chave-envio";
import { useFecharComEsc } from "@/lib/hooks/useFecharComEsc";
import { podeDescartar } from "@/lib/ui/descarte";

export const PRIORITY_LABELS: Record<Priority, string> = {
  low: "Baixa",
  medium: "Média",
  high: "Alta",
  critical: "Crítica",
};

type CreateType = "task" | "social" | "reminder" | "meeting";

// ─── Quick Create Modal ────────────────────────────────────────
export default function CriacaoRapidaModal({
  date,
  clients,
  currentUser,
  role,
  onClose,
  onCreateTask,
  onCreateContent,
  onCreateReminder,
  onSaveAndOpen,
  onReuniaoSalva,
}: {
  date: string;
  clients: { id: string; name: string; assignedSocial: string; assignedTraffic: string; assignedDesigner: string }[];
  currentUser: string;
  role: Role;
  onClose: () => void;
  /** Lança quando não gravou. */
  onCreateTask: (task: Omit<Task, "id">) => Promise<void>;
  /** Lança quando não gravou; false = já existia um igual (a pessoa foi avisada, a janela fica). */
  onCreateContent: (card: Omit<ContentCard, "id">, chave: string) => Promise<boolean>;
  onCreateReminder: (rem: Omit<Reminder, "id">) => void;
  onReuniaoSalva?: () => void;
  onSaveAndOpen: (task: Omit<Task, "id">) => Promise<void>;
}) {
  const { profiles } = useRole();   // equipe do banco, não lista em arquivo
  const [createType, setCreateType] = useState<CreateType>("task");
  // Três estados que pareciam um só. "Nenhum cliente na sua carteira" aparecia ENQUANTO a lista
  // ainda carregava (ou depois de falhar) — e a mensagem culpava o cadastro. O social lia aquilo,
  // achava que a gestão tinha esquecido dele, e o problema era o store nunca ter sido iniciado.
  const clientesCarregando = useClientsStore((s) => s.loading);
  const clientesCarregados = useClientsStore((s) => s.initialized);
  const avisoCarteira = clientesCarregando
    ? { tom: "text-muted-foreground", texto: "Carregando sua carteira…" }
    : !clientesCarregados
      ? { tom: "text-lone-danger", texto: "Não consegui carregar os clientes. Recarregue a página." }
      : { tom: "text-lone-warning", texto: "Nenhum cliente na sua carteira. Fale com a gestão — é o cadastro do cliente que define quem cuida dele." };
  // Social/designer/traffic só veem seus próprios clientes na carteira
  const visibleClients = useMemo(() => {
    if (role === "social") return clients.filter((c) => mesmaPessoa(c.assignedSocial, currentUser));
    if (role === "designer") return clients.filter((c) => mesmaPessoa(c.assignedDesigner, currentUser));
    if (role === "traffic") return clients.filter((c) => mesmaPessoa(c.assignedTraffic, currentUser));
    return clients;
  }, [clients, role, currentUser]);

  const [title, setTitle] = useState("");
  const [clientId, setClientId] = useState("");

  // ── O SELECT QUE PARECIA TER CLIENTE ESCOLHIDO E NÃO TINHA ────────────
  //
  // `useState(visibleClients[0]?.id)` roda UMA vez, no primeiro quadro — quando o store de
  // clientes ainda está vazio. O estado nascia "" e nunca se corrigia.
  //
  // Um <select> cujo `value` não casa com nenhuma <option> mostra visualmente a PRIMEIRA opção.
  // Então o social media abria "Social Media", via o nome de um cliente no campo, e salvava
  // achando que tinha escolhido — com `clientId` vazio. Não era não conseguir escolher: era o
  // campo dizer uma coisa e o formulário guardar outra.
  //
  // Agora, assim que a carteira chega, o estado passa a apontar para o que a tela mostra.
  useEffect(() => {
    if (!visibleClients.length) return;
    const valido = visibleClients.some((c) => c.id === clientId);
    // Em tarefa e lembrete o vazio é legítimo ("— Sem cliente —"); nos demais, não existe opção
    // vazia, e deixar o estado em "" é justamente o que produzia o engano.
    const permiteVazio = createType === "task" || createType === "reminder";
    if (!valido && !(permiteVazio && clientId === "")) setClientId(visibleClients[0].id);
  }, [visibleClients, clientId, createType]);
  const [sector, setSector] = useState<"social" | "designer" | "traffic">("social");
  // Colaborador(es) da tarefa: pode escolher MAIS DE UM (cria uma tarefa por pessoa). Social Media
  // também escolhe o responsável (single) — antes vinha só do cliente.
  const [assignees, setAssignees] = useState<string[]>([currentUser]);
  const [socialAssignee, setSocialAssignee] = useState<string>("");
  const toggleAssignee = (name: string) =>
    setAssignees((prev) => prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]);
  const [priority, setPriority] = useState<Priority>("medium");
  const [description, setDescription] = useState("");
  const [briefing, setBriefing] = useState("");
  const [format, setFormat] = useState("Post Feed (1:1)");
  const [time, setTime] = useState("");
  const [endDate, setEndDate] = useState(date);
  // Reunião: o link é clicável e vai para o lembrete; a modalidade muda o que se cobra de quem vai
  // (link vs endereço), e sem ela o convite não diz se a pessoa precisa sair do escritório.
  const [linkReuniao, setLinkReuniao] = useState("");
  const [modalidade, setModalidade] = useState<"online" | "presencial">("online");
  // Avisar o cliente fica LIGADO por padrão — marcar reunião e não contar ao cliente é o caso
  // raro. Mas é uma escolha visível: quem já combinou por telefone desmarca antes de salvar, e
  // nada é escrito no grupo dele.
  const [avisarCliente, setAvisarCliente] = useState(true);
  const [duracao, setDuracao] = useState("60");
  const [salvandoReuniao, setSalvandoReuniao] = useState(false);
  const [erroReuniao, setErroReuniao] = useState<string | null>(null);

  // Autoresize do textarea de descrição (briefing usa MarkdownEditor que cuida sozinho)
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = descriptionRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [description]);

  const selectedClient = visibleClients.find((c) => c.id === clientId);

  // Tarefa agora vai pra PESSOA escolhida (assignee). Mantém o fallback pro responsável do cliente
  // naquele setor se por algum motivo não houver pessoa selecionada.
  const getAssignedTo = () => {
    if (assignees[0]) return assignees[0];
    if (!selectedClient) return currentUser;
    if (sector === "social") return selectedClient.assignedSocial;
    if (sector === "designer") return selectedClient.assignedDesigner;
    if (sector === "traffic") return selectedClient.assignedTraffic;
    return currentUser;
  };

  const formulario = useRef(novoFormulario());
  const [criando, setCriando] = useState(false);
  const escreveu = !!(title.trim() || description.trim() || briefing.trim() || linkReuniao.trim());
  /** Clique fora, Esc, X e Cancelar: no meio do envio não fecha; com algo digitado, pergunta (2.8). */
  const fechar = () => {
    if (criando || salvandoReuniao) return;
    if (podeDescartar(escreveu, "O que você escreveu")) onClose();
  };
  useFecharComEsc(fechar);
  useAvisarAoSair(escreveu);

  const handleSave = async (openDetails = false) => {
    if (criando || salvandoReuniao) return;
    if (!title.trim() && createType !== "meeting") return;

    // ── REUNIÃO ────────────────────────────────────────────────────────────
    //
    // Vai para `meetings`, não para `tasks`: é o que faz ela entrar no histórico do cliente, nos
    // OKRs ("quem teve reunião") e no cron de lembrete. Gravar como tarefa a deixaria fora dos
    // três — foi por isso que o tipo precisou existir aqui em vez de virar "tarefa de reunião".
    if (createType === "meeting") {
      if (!clientId) { setErroReuniao("Reunião precisa de um cliente."); return; }
      setErroReuniao(null);
      setSalvandoReuniao(true);
      try {
        const inicio = new Date(`${date}T${time || "10:00"}:00-03:00`).toISOString();
        const fim = new Date(new Date(inicio).getTime() + Number(duracao) * 60000).toISOString();
        const r = await chamar("/api/reunioes/gerenciar", {
            acao: "agendar", clientId, inicio, fim,
            tipo: "alinhamento",
            titulo: title.trim() || undefined,
            local: modalidade === "online" ? "Online" : "Presencial",
            link: modalidade === "online" ? (linkReuniao.trim() || undefined) : undefined,
            pauta: description.trim() || undefined,
            colaboradores: assignees.filter((a) => a !== currentUser),
          avisarCliente,
        });
        if (!r.ok) { setErroReuniao(r.erro ?? "Não consegui agendar a reunião."); onReuniaoSalva?.(); return; }
        onReuniaoSalva?.();
        onClose();
      } finally {
        setSalvandoReuniao(false);
      }
      return;
    }

    if (createType === "reminder") {
      onCreateReminder({
        title: title.trim(),
        date,
        time: time || undefined,
        description: description || undefined,
        createdBy: currentUser,
        clientId: clientId || undefined,
        clientName: selectedClient?.name,
        done: false,
      });
      return;
    }

    setCriando(true);
    try { await criar(openDetails); } finally { setCriando(false); }
  };

  const motivo = (err: unknown) => (err instanceof Error && err.message ? `: ${err.message}` : ".");
  const criar = async (openDetails: boolean) => {
    if (createType === "social") {
      const card = {
        title: title.trim(),
        clientId,
        clientName: selectedClient?.name || "",
        socialMedia: socialAssignee || selectedClient?.assignedSocial || currentUser,
        status: statusDaEtapa("pauta"),
        priority,
        format,
        dueDate: endDate,
        briefing: briefing || undefined,
        statusChangedAt: new Date().toISOString(),
        columnEnteredAt: { ideas: new Date().toISOString() },
      } as Omit<ContentCard, "id">;
      try {
        if (await onCreateContent(card, chaveDoEnvio(formulario.current))) onClose();
      } catch (err) {
        toast.error(`Não consegui criar o card "${title.trim()}"${motivo(err)} O que você escreveu continua aqui.`);
      }
      return;
    }

    // Task — cria UMA tarefa por colaborador escolhido (fallback: o do cliente/atual).
    const alvos = assignees.length ? assignees : [getAssignedTo()];
    const mkTask = (quem: string): Omit<Task, "id"> => ({
      title: title.trim(),
      clientId: clientId || "",
      clientName: selectedClient?.name || "",
      assignedTo: quem,
      role: sector as Role,
      status: "pending",
      priority,
      startDate: date,
      dueDate: endDate,
      description: description || undefined,
      createdBy: currentUser,
    });

    if (openDetails && alvos.length === 1) {
      try { await onSaveAndOpen(mkTask(alvos[0])); }
      catch (err) { toast.error(`Não consegui criar a tarefa${motivo(err)} O que você escreveu continua aqui.`); }
      return;
    }
    // Uma por vez: falhou em alguém, só essa pessoa fica marcada e "Salvar" não repete as outras.
    const falharam: string[] = [];
    let erro: unknown = null;
    for (const quem of alvos) {
      try { await onCreateTask(mkTask(quem)); } catch (err) { falharam.push(quem); erro = err; }
    }
    if (!falharam.length) { onClose(); return; }
    setAssignees(falharam);
    toast.error(falharam.length === alvos.length
      ? `Não consegui criar a tarefa${motivo(erro)} O que você escreveu continua aqui.`
      : `A tarefa não foi criada para ${falharam.join(", ")}${motivo(erro)} As outras foram. Salve de novo para tentar só ${falharam.length === 1 ? "essa" : "essas"}.`);
  };

  const CREATE_TYPES: { key: CreateType; label: string; icon: typeof Check; desc: string }[] = [
    { key: "task", label: "Tarefa", icon: Briefcase, desc: "Tarefa para qualquer setor" },
    { key: "social", label: "Social Media", icon: Instagram, desc: "Card de conteúdo com briefing" },
    { key: "reminder", label: "Lembrete", icon: Bell, desc: "Aviso simples sem design" },
    { key: "meeting", label: "Reunião", icon: CalendarClock, desc: "Com cliente — entra no histórico dele" },
  ];

  const dateParts = date.split("-");
  const dateLabel = `${dateParts[2]}/${dateParts[1]}/${dateParts[0]}`;

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-overlay backdrop-blur-sm" onClick={fechar} />
      <div className="relative w-full max-w-2xl max-h-[90vh] flex flex-col bg-card border border-border rounded-2xl animate-fade-in overflow-hidden">
        {/* Top glow bar */}
        <div className="h-px w-full bg-gradient-to-r from-transparent via-primary/40 to-transparent" />

        <div className="p-6 space-y-5 overflow-y-auto">
          {/* Header */}
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
                <Plus size={18} className="text-primary" />
                Criação Rápida
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1">
                <Calendar size={11} /> {dateLabel}
              </p>
            </div>
            <button onClick={fechar} className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-card/5 transition-all">
              <X size={16} />
            </button>
          </div>

          {/* Type selector */}
          <div className="grid grid-cols-3 gap-2">
            {CREATE_TYPES.map((ct) => {
              const Icon = ct.icon;
              const active = createType === ct.key;
              return (
                <button
                  key={ct.key}
                  onClick={() => setCreateType(ct.key)}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    active
                      ? "border-primary/50 bg-primary/[0.06]"
                      : "border-border bg-card hover:border-border"
                  }`}
                >
                  <Icon size={16} className={active ? "text-primary" : "text-muted-foreground"} />
                  <p className={`text-xs font-medium mt-1.5 ${active ? "text-foreground" : "text-muted-foreground"}`}>{ct.label}</p>
                  <p className="text-[9px] text-muted-foreground mt-0.5">{ct.desc}</p>
                </button>
              );
            })}
          </div>

          {/* Title */}
          <div className="space-y-1.5">
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Título</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                createType === "reminder" ? "Ex: Reunião com cliente às 14h" :
                createType === "social" ? "Ex: Reel: 5 dicas de investimento" :
                "Ex: Revisar campanhas Google Ads"
              }
              className="w-full bg-card border border-border rounded-xl px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary/50 outline-none transition-all"
              autoFocus
            />
          </div>

          {/* Cliente + setor. Reunião NÃO entra aqui: ela tem o próprio seletor, com horário e
              duração ao lado. Eu tinha deixado os dois aparecendo — duas caixas "Cliente" na
              mesma tela, e nenhuma pista de qual valia. */}
          {createType !== "reminder" && createType !== "meeting" && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Cliente{createType === "task" ? " (opcional)" : ""}</label>
                <select
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  className="w-full bg-card border border-border rounded-xl px-3 py-2.5 text-xs text-foreground focus:border-primary/50 outline-none"
                >
                  {createType === "task" && <option value="">— Sem cliente —</option>}
                  {visibleClients.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                {!visibleClients.length && createType !== "task" && (
                  <p className={`text-[10px] ${avisoCarteira.tom}`}>{avisoCarteira.texto}</p>
                )}
              </div>

              {createType === "task" && (
                <div className="space-y-1.5">
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Setor Responsável</label>
                  <div className="flex gap-1">
                    {([
                      { key: "social", icon: Instagram, label: "Social" },
                      { key: "designer", icon: Palette, label: "Design" },
                      { key: "traffic", icon: TrendingUp, label: "Tráfego" },
                    ] as const).map((s) => {
                      const Icon = s.icon;
                      const active = sector === s.key;
                      return (
                        <button
                          key={s.key}
                          onClick={() => setSector(s.key)}
                          className={`flex-1 flex flex-col items-center gap-1 py-2 rounded-lg border text-[9px] transition-all ${
                            active
                              ? "border-primary/40 bg-primary/10 text-primary"
                              : "border-border text-muted-foreground hover:border-border"
                          }`}
                        >
                          <Icon size={12} />
                          {s.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {createType === "social" && (
                <div className="space-y-1.5">
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Formato</label>
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value)}
                    className="w-full bg-card border border-border rounded-xl px-3 py-2.5 text-xs text-foreground focus:border-primary/50 outline-none"
                  >
                    <option>Post Feed (1:1)</option>
                    <option>Reel (9:16)</option>
                    <option>Story (9:16)</option>
                    <option>Carrossel</option>
                    <option>Vídeo</option>
                  </select>
                </div>
              )}
            </div>
          )}

          {/* Colaborador(es) da tarefa — pode escolher MAIS DE UM (cria uma tarefa por pessoa). Cada
              um recebe no painel dele e o Lone CS cobra individualmente. */}
          {createType === "task" && (
            <div className="space-y-1.5">
              <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                Colaborador{assignees.length > 1 ? `es (${assignees.length})` : ""}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {profiles.map((p) => {
                  const on = assignees.includes(p.name);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleAssignee(p.name)}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] transition-all ${on ? "border-primary/50 bg-primary/15 text-primary font-medium" : "border-border bg-card text-muted-foreground hover:text-foreground hover:border-border"}`}
                    >
                      {on ? "✓ " : ""}{p.name}
                    </button>
                  );
                })}
              </div>
              {assignees.length > 1 && <p className="text-[9px] text-muted-foreground">Vai criar {assignees.length} tarefas — uma pra cada.</p>}
            </div>
          )}

          {/* Colaborador do Social Media (responsável pelo card) — antes vinha só do cliente. */}
          {createType === "social" && (
            <div className="space-y-1.5">
              <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Responsável (social)</label>
              <select
                value={socialAssignee}
                onChange={(e) => setSocialAssignee(e.target.value)}
                className="w-full bg-card border border-border rounded-xl px-3 py-2.5 text-xs text-foreground focus:border-primary/50 outline-none"
              >
                <option value="">{selectedClient?.assignedSocial ? `Padrão do cliente (${selectedClient.assignedSocial})` : "— Escolher —"}</option>
                {profiles.filter((p) => ["social", "admin", "manager"].includes(p.role)).map((p) => (
                  <option key={p.id} value={p.name}>{p.name}</option>
                ))}
              </select>
            </div>
          )}

          {/* For reminder: optional client + time */}
          {createType === "reminder" && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Cliente (opcional)</label>
                <select
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  className="w-full bg-card border border-border rounded-xl px-3 py-2.5 text-xs text-foreground focus:border-primary/50 outline-none"
                >
                  <option value="">Nenhum</option>
                  {visibleClients.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                  <Clock size={10} /> Horário (opcional)
                </label>
                <input
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  className="w-full bg-card border border-border rounded-xl px-3 py-2.5 text-xs text-foreground focus:border-primary/50 outline-none"
                />
              </div>
            </div>
          )}

          {/* ── REUNIÃO: cliente, horário, modalidade, link e duração ─────────── */}
          {createType === "meeting" && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Cliente</label>
                  <select
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    className="w-full bg-card border border-border rounded-xl px-3 py-2.5 text-xs text-foreground focus:border-primary/50 outline-none"
                  >
                    <option value="">Escolha o cliente</option>
                    {visibleClients.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                  {/* Carteira vazia produz o MESMO sintoma de "não consigo escolher cliente", com
                      outra causa: não é a tela, é o cadastro. Dizer isso evita a pessoa achar que
                      o sistema quebrou. */}
                  {!visibleClients.length && (
                    <p className={`text-[10px] ${avisoCarteira.tom} mt-1`}>{avisoCarteira.texto}</p>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1.5">
                    <label className="text-[10px] text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                      <Clock size={10} /> Horário
                    </label>
                    <input
                      type="time" value={time || "10:00"} onChange={(e) => setTime(e.target.value)}
                      className="w-full bg-card border border-border rounded-xl px-3 py-2.5 text-xs text-foreground focus:border-primary/50 outline-none"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Duração</label>
                    <select
                      value={duracao} onChange={(e) => setDuracao(e.target.value)}
                      className="w-full bg-card border border-border rounded-xl px-3 py-2.5 text-xs text-foreground focus:border-primary/50 outline-none"
                    >
                      <option value="30">30 min</option>
                      <option value="60">1 hora</option>
                      <option value="90">1h30</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Online ou presencial muda o que se cobra de quem vai: link ou endereço. */}
              <div className="space-y-1.5">
                <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Modalidade</label>
                <div className="flex gap-2">
                  {([["online", "Online", Video], ["presencial", "Presencial", MapPin]] as const).map(([v2, l, Ic]) => (
                    <button
                      key={v2} type="button" onClick={() => setModalidade(v2)}
                      className={`flex-1 flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs border transition-all ${
                        modalidade === v2
                          ? "bg-primary/15 border-primary/50 text-primary"
                          : "bg-card border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <Ic size={12} /> {l}
                    </button>
                  ))}
                </div>
              </div>

              {modalidade === "online" && (
                <div className="space-y-1.5">
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Link da chamada</label>
                  <input
                    value={linkReuniao} onChange={(e) => setLinkReuniao(e.target.value)}
                    placeholder="Cole o convite do Meet, Zoom…  (entra no lembrete que o cliente recebe)"
                    className="w-full bg-card border border-border rounded-xl px-3 py-2.5 text-xs text-foreground placeholder:text-muted-foreground/50 focus:border-primary/50 outline-none"
                  />
                </div>
              )}

              {/* O único ponto desta tela que escreve no grupo do CLIENTE. Fica explícito, com o
                  texto do que sai, porque grupo de cliente não se desfaz. */}
              <label className="flex items-start gap-2.5 rounded-xl border border-border bg-card px-3 py-2.5 cursor-pointer">
                <input
                  type="checkbox" checked={avisarCliente}
                  onChange={(e) => setAvisarCliente(e.target.checked)}
                  className="mt-0.5 accent-[var(--primary)]"
                />
                <span className="text-[11px] text-foreground leading-relaxed">
                  Avisar o cliente no grupo agora
                  <span className="block text-[10.5px] text-muted-foreground">
                    Manda “Reunião confirmada — {"{data}"}” com o link. Desmarque se você já combinou
                    com ele por fora.
                  </span>
                </span>
              </label>

              <p className="text-[10.5px] text-muted-foreground leading-relaxed">
                Entra no histórico do cliente e nos indicadores de reunião do mês. Quem você
                convidar é avisado na hora no grupo da equipe, e o Lone lembra os dois lados na
                véspera e uma hora antes.
              </p>
            </div>
          )}

          {/* Priority + End Date (tasks/social) */}
          {createType !== "reminder" && createType !== "meeting" && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Prioridade</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as Priority)}
                  className="w-full bg-card border border-border rounded-xl px-3 py-2.5 text-xs text-foreground focus:border-primary/50 outline-none"
                >
                  {(Object.entries(PRIORITY_LABELS) as [Priority, string][]).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Data Final</label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full bg-card border border-border rounded-xl px-3 py-2.5 text-xs text-foreground focus:border-primary/50 outline-none"
                />
              </div>
            </div>
          )}

          {/* Briefing (social) — Markdown editor */}
          {createType === "social" && (
            <div className="space-y-1.5">
              <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Briefing</label>
              <MarkdownEditor
                value={briefing}
                onChange={setBriefing}
                placeholder={"Use markdown — **negrito**, listas, links\nReferências, tom de voz, CTAs, hashtags..."}
                minHeight={140}
              />
              <p className="text-[9px] text-muted-foreground">
                Markdown puro. Designer vê formatado.
              </p>
            </div>
          )}

          {createType === "task" && (
            <div className="space-y-1.5">
              <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Descrição (opcional)</label>
              <textarea
                ref={descriptionRef}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Detalhes adicionais sobre a tarefa..."
                rows={3}
                className="w-full bg-card border border-border rounded-xl px-4 py-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary/50 outline-none resize-none leading-relaxed min-h-[80px] overflow-hidden"
              />
            </div>
          )}

          {/* Routing info */}
          {((createType === "social" && selectedClient) || createType === "task") && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-primary/[0.03] border border-primary/10">
              <User size={12} className="text-primary shrink-0" />
              <span className="text-[10px] text-muted-foreground">
                {createType === "social"
                  ? `Será enviado para o board de ${socialAssignee || selectedClient?.assignedSocial}`
                  : `Atribuído a ${assignees.length ? assignees.join(", ") : getAssignedTo()}${selectedClient ? ` · ${selectedClient.name}` : ""} → o Lone CS cobra se tiver prazo`
                }
              </span>
            </div>
          )}

          {createType === "meeting" && erroReuniao && (
            <p className="text-xs text-destructive">{erroReuniao}</p>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
            <button onClick={fechar} className="px-4 py-2 rounded-xl text-xs text-muted-foreground hover:text-foreground hover:bg-card/5 transition-all">
              Cancelar
            </button>
            {createType === "task" && (
              <button
                onClick={() => handleSave(true)}
                disabled={!title.trim() || criando}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs text-foreground bg-card/5 border border-border hover:bg-card/10 transition-all disabled:opacity-30"
              >
                <ExternalLink size={12} /> Salvar e Abrir Detalhes
              </button>
            )}
            <button
              onClick={() => handleSave(false)}
              disabled={!title.trim() || criando}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/80 transition-all disabled:opacity-30 disabled:shadow-none"
            >
              <Save size={12} /> {criando ? "Salvando…" : "Salvar"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
