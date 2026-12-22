"use client";

import { mesmaPessoa } from "@/lib/equipe/pessoa";
import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { Calendar, ChevronLeft, ChevronRight, FileText, Check, ClipboardCheck, Filter, X, AlertTriangle, User, Flag, Sparkles, Edit3, Save, Plus, Bell, Instagram, CalendarClock } from "lucide-react";
import { chamar } from "@/lib/api/chamar";
import FichaReuniao, { type ReuniaoResumida } from "@/components/FichaReuniao";
import { useAppState } from "@/lib/context/AppStateContext"; // kept for reminders (localStorage-only, no DB equivalent)
import { useClientsStore } from "@/stores/useClientsStore";
import { useContentStore } from "@/stores/useContentStore";
import ErroCargaCards from "@/components/conteudo/ErroCargaCards";
import { useOperationalStore } from "@/stores/useOperationalStore";
import { useTrafficStore } from "@/stores/useTrafficStore";
import { linkDoCard } from "@/lib/notificacoes/destino";
import { useRole } from "@/lib/context/RoleContext";
import DriveButton from "@/components/DriveButton";
import type { ContentCard, Task, TrafficRoutineCheck, TaskStatus, Priority, Reminder } from "@/lib/types";
import HolidaysPdfButton from "@/components/HolidaysPdfButton";
import MonthObservancesAlert from "@/components/MonthObservancesAlert";
import { toast } from "sonner";
import { todaySP, spDateStr } from "@/lib/utils";
import { estaNoAr, rotuloEtapa, VERIFICADO_PELO_INSTAGRAM } from "@/lib/conteudo/no-ar";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import type { AgendadoNoMapa, DadosDaProgramacao } from "@/lib/conteudo/programacao";
import CriacaoRapidaModal, { PRIORITY_LABELS } from "@/components/calendar/CriacaoRapidaModal";

/** "YYYY-MM-DD" das partes LOCAIS de um Date (toISOString daria o dia em UTC). */
function ymdLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** Toast para promessa do store que falhou (o store já desfez o otimista). */
const avisarFalha = (acao: string) => () => { toast.error(`${acao}. Tenta de novo?`); };

const MONTHS = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];
const MONTHS_SHORT = ["Jan","Fev","Mar","Abr","Mai","Jun","Jul","Ago","Set","Out","Nov","Dez"];
const WEEKDAYS = ["Dom","Seg","Ter","Qua","Qui","Sex","Sáb"];

/**
 * Sábado ou domingo, pela posição na grade.
 *
 * A semana começa no domingo (índice 0) e termina no sábado (6) — a grade tem 7 colunas fixas, e o
 * resto da divisão é a coluna. Serve só para apagar um pouco o fim de semana: a equipe não trabalha
 * nele, e a grade fica mais fácil de ler quando os blocos de semana se separam sozinhos.
 */
const fimDeSemana = (indice: number) => indice % 7 === 0 || indice % 7 === 6;

type EventType = "content" | "task" | "routine" | "reminder" | "meeting";

interface CalendarEvent {
  id: string;
  type: EventType;
  title: string;
  clientName: string;
  date: string;
  startDate?: string;
  dueDate?: string;
  color: string;
  detail: string;
  raw: ContentCard | Task | TrafficRoutineCheck | Reminder;
  /** Post programado lido da Meta: não é card, então não abre nem se arrasta. */
  daMeta?: { social: string };
  isDeadline?: boolean;
}

interface TaskBar {
  taskId: string;
  title: string;
  clientName: string;
  assignedTo: string;
  startDay: number;
  endDay: number;
  status: TaskStatus;
  priority: Priority;
  raw: Task;
}

// Uma cor por tipo: com tudo em bg-primary o ponto colorido não dizia nada.
const TYPE_COLORS: Record<EventType, string> = {
  content: "bg-primary",
  task: "bg-chart-2",
  routine: "bg-muted-foreground",
  reminder: "bg-chart-4",
  // A reunião com cliente é o único compromisso com HORA MARCADA e outra pessoa esperando do
  // outro lado. Cor própria porque perder uma custa diferente de perder um prazo interno.
  meeting: "bg-lone-success",
};

const TODOS_OS_TIPOS: EventType[] = ["content", "task", "routine", "reminder", "meeting"];

const TYPE_LABELS: Record<EventType, string> = {
  content: "Conteúdo",
  task: "Tarefa",
  routine: "Rotina",
  reminder: "Lembrete",
  meeting: "Reunião",
};

const TYPE_ICONS: Record<EventType, typeof FileText> = {
  meeting: CalendarClock,
  content: FileText,
  task: Check,
  routine: ClipboardCheck,
  reminder: Bell,
};

const STATUS_LABELS: Record<TaskStatus, string> = {
  pending: "Aguardando",
  in_progress: "Em execução",
  review: "Validação",
  done: "Entregue",
};

const STATUS_COLORS: Record<TaskStatus, string> = {
  pending: "text-muted-foreground bg-muted border-border",
  in_progress: "text-primary bg-primary/10 border-primary/20",
  review: "text-lone-warning bg-lone-warning-bg border-lone-warning-border",
  done: "text-lone-success bg-lone-success-bg border-lone-success-border",
};


const PRIORITY_COLORS: Record<Priority, string> = {
  low: "text-muted-foreground",
  medium: "text-primary",
  high: "text-lone-warning",
  critical: "text-destructive",
};

// "meeting" entrou em 08/09: o Criação Rápida do calendário só oferecia tarefa, card e lembrete,
// então marcar reunião exigia abrir o cliente. Roberto: "ainda não aparece para eu selecionar de
// forma descritiva se é uma tarefa, um lembrete ou uma reunião, e nem o link caso for uma reunião".

// A agenda da agência (posts, tarefas, rotina de tráfego, reuniões e lembretes). Mora aqui e aparece
// como a vista "Agenda" do Meu Trabalho (/my-work?view=agenda); /calendar redireciona pra lá.
// `embutido`: sem o título próprio — quem mostra o título é o Meu Trabalho.
export default function Agenda({ embutido = false }: { embutido?: boolean }) {
  // reminders/addReminder/toggleReminder/updateReminder stay on AppStateContext (localStorage-only)
  const { reminders, addReminder, toggleReminder, updateReminder } = useAppState();
  const clients = useClientsStore((s) => s.clients);
  const contentCards = useContentStore((s) => s.contentCards);
  const addContentCard = useContentStore((s) => s.addContentCard);
  const updateContentCard = useContentStore((s) => s.updateContentCard);
  const tasks = useOperationalStore((s) => s.tasks);
  const addTask = useOperationalStore((s) => s.addTask);
  const updateTask = useOperationalStore((s) => s.updateTask);
  const trafficRoutineChecks = useTrafficStore((s) => s.trafficRoutineChecks);
  const { role, currentUser } = useRole();

  // Hoje de São Paulo como Date "local": à noite o relógio UTC já virou o dia (e às vezes o mês).
  const hojeStr = todaySP();
  const today = (() => { const [a, m, d] = hojeStr.split("-").map(Number); return new Date(a, m - 1, d); })();
  // Arrastar a data de post de um card é decisão de quem cuida do conteúdo, não de qualquer papel.
  const podeMoverCard = role === "admin" || role === "manager" || role === "social";
  // `?d=YYYY-MM-DD` abre o calendário JÁ no dia certo. É o que liga a aba Reuniões do cliente a
  // esta tela: sem isso, "ver no calendário" jogava a pessoa no mês corrente e ela tinha que
  // procurar a reunião — e uma agenda que obriga a procurar não é a mesma agenda.
  const alvo = (() => {
    if (typeof window === "undefined") return null;
    const d = new URLSearchParams(window.location.search).get("d");
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
    const [a, m, dd] = d.split("-").map(Number);
    return { ano: a, mes: m - 1, dia: dd };
  })();
  const [viewYear, setViewYear] = useState(alvo?.ano ?? today.getFullYear());
  const [viewMonth, setViewMonth] = useState(alvo?.mes ?? today.getMonth());
  const [selectedDay, setSelectedDay] = useState<number | null>(alvo?.dia ?? null);
  // Painel do dia é uma sidebar que, em tela estreita, empilha EMBAIXO do calendário — parecia que
  // "não abria". Ao clicar num dia, rola o painel pra vista (só se estiver fora da tela).
  const dayPanelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selectedDay && dayPanelRef.current) {
      dayPanelRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [selectedDay]);
  const [filterTypes, setFilterTypes] = useState<EventType[]>(TODOS_OS_TIPOS);
  const [filterClient, setFilterClient] = useState<string>("all");
  // ── CONTEÚDO (Leva 5a) ─────────────────────────────────────────────
  // As datas de conteúdo moram AQUI: o calendário pequeno que repetia este (datas do mês no topo do
  // Social) saiu. "Conteúdo" mostra só os posts planejados — e quem é de quem —, com o que já foi ao
  // ar marcado (o Instagram fecha o card sozinho). `?tipo=conteudo` abre direto nele.
  const [filterSocial, setFilterSocial] = useState<string>("all");
  const soConteudo = filterTypes.length === 1 && filterTypes[0] === "content";
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tipo") === "conteudo") setFilterTypes(["content"]);
  }, []);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);

  // Drag & Drop state
  const [dragOverDay, setDragOverDay] = useState<number | null>(null);
  const draggedEventRef = useRef<CalendarEvent | null>(null);

  // Feriados oficiais (nacionais/estaduais/municipais) + datas comemorativas — fetch por ano
  type ObservanceCategory = "national" | "estadual" | "municipal" | "comercial" | "cultural" | "awareness_month" | "profissao";
  type Observance = { date: string; name: string; category: ObservanceCategory; nichos?: string[]; monthLong?: boolean; uf?: string; cities?: string[] };
  const [observances, setObservances] = useState<Observance[]>([]);
  // As reuniões agendadas do mês em exibição. Vêm de /api/reunioes (que já filtra por pessoa:
  // cada um vê a própria carteira, gestão vê tudo) — não do store, que não conhece `meetings`.
  const [reunioes, setReunioes] = useState<{ id: string; cliente: string; quando: string; responsavel: string | null; estado: string; clientId: string }[]>([]);
  // ── AÇÕES RÁPIDAS DO DIA ──────────────────────────────────────────────
  //
  // Roberto (09/09): "quando chegar o dia da reunião, permitir marcar como realizada, reagendar,
  // cancelar, cliente não compareceu."
  //
  // É aqui que o indicador se separa da agenda: enquanto ninguém disser que aconteceu, a reunião
  // é só uma promessa no calendário e não conta para "esse cliente teve reunião no mês".
  const [fechando, setFechando] = useState<string | null>(null);
  const [feito, setFeito] = useState<Record<string, string>>({});
  const fecharReuniao = async (id: string, acao: "concluir" | "no_show" | "cancelar") => {
    setFechando(id);
    try {
      const r = await chamar("/api/reunioes/gerenciar", { acao, reuniaoId: id });
      if (!r.ok) { setFeito((f) => ({ ...f, [id]: r.erro ?? "não consegui" })); return; }
      setFeito((f) => ({
        ...f,
        [id]: acao === "concluir" ? "Marcada como realizada"
          : acao === "no_show" ? "cliente não compareceu" : "cancelada",
      }));
      // "Aconteceu" fecha em UM clique e só então abre a ficha para complementar. Um modal
      // obrigatório antes de marcar faria a pessoa desistir de marcar — e é o clique que faz o
      // indicador virar. O resumo pode esperar; o registro do fato, não.
      if (acao === "concluir") {
        const r = reunioes.find((x) => x.id === id);
        if (r) setReuniaoAberta({ ...r, estado: "realizada" });
      }
      // Muda de estado, NÃO sai da agenda. Tirar daqui era a mesma ideia errada do filtro: o
      // registro continua sendo o histórico daquele dia.
      setReunioes((rs) => rs.map((x) => x.id === id
        ? { ...x, estado: acao === "concluir" ? "realizada" : acao === "no_show" ? "no_show" : "cancelada" }
        : x));
    } finally { setFechando(null); }
  };
  useEffect(() => {
    let cancelled = false;
    async function loadHolidays() {
      try {
        const res = await fetch(`/api/holidays/${viewYear}`);
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setObservances(data.holidays ?? []);
      } catch { /* silent — calendar funciona sem */ }
    }
    loadHolidays();
    return () => { cancelled = true; };
  }, [viewYear]);

  // Prioridade visual quando múltiplas categorias caem no mesmo dia
  const CATEGORY_PRIORITY: Record<ObservanceCategory, number> = useMemo(() => ({
    national: 6, estadual: 5, municipal: 4, comercial: 3, cultural: 2, profissao: 1, awareness_month: 0,
  }), []);

  // Map dia-do-mês → observância dominante da célula (categoria com maior prioridade)
  const observanceByDay = useMemo(() => {
    const map: Record<number, Observance & { allInDay: Observance[] }> = {};
    const prefix = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-`;
    for (const o of observances) {
      if (!o.date.startsWith(prefix) || o.monthLong) continue;
      const day = parseInt(o.date.slice(8, 10), 10);
      if (!Number.isFinite(day)) continue;
      const existing = map[day];
      if (!existing || CATEGORY_PRIORITY[o.category] > CATEGORY_PRIORITY[existing.category]) {
        map[day] = { ...o, allInDay: existing ? [...existing.allInDay, o] : [o] };
      } else {
        existing.allInDay.push(o);
      }
    }
    return map;
  }, [observances, viewYear, viewMonth, CATEGORY_PRIORITY]);

  // Próximos 60 dias (ordenado, separa feriados de comemorativas)
  const upcomingObservances = useMemo(() => {
    const [a, m, d] = hojeStr.split("-").map(Number);
    const cutoffIso = ymdLocal(new Date(a, m - 1, d + 60));
    return observances
      .filter((o) => !o.monthLong && o.date >= hojeStr && o.date <= cutoffIso)
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [observances, hojeStr]);

  const handleDragStart = useCallback((e: React.DragEvent, event: CalendarEvent) => {
    // Rotina e reunião não se arrastam: reunião tem hora, convidados e aviso ao cliente — reagenda na ficha.
    if (event.type === "routine" || event.type === "meeting" || event.daMeta) return;
    draggedEventRef.current = event;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", event.id);
    (e.target as HTMLElement).style.opacity = "0.4";
  }, []);

  const handleDragEnd = useCallback((e: React.DragEvent) => {
    (e.target as HTMLElement).style.opacity = "1";
    draggedEventRef.current = null;
    setDragOverDay(null);
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent, day: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDragOverDay(day);
  }, []);

  const handleDragLeave = useCallback(() => {
    setDragOverDay(null);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent, day: number) => {
    e.preventDefault();
    setDragOverDay(null);
    const event = draggedEventRef.current;
    if (!event) return;
    draggedEventRef.current = null;

    const newDate = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (newDate === event.date) return; // same day, no-op

    if (event.type === "content") {
      if (!podeMoverCard) { toast.error("Só a gestão e o social mudam a data de post de um card."); return; }
      const card = event.raw as ContentCard;
      updateContentCard(card.id, { dueDate: newDate }).catch(() => {}); // o store já avisa a falha
    } else if (event.type === "task") {
      const task = event.raw as Task;
      const updates: Partial<Task> = { dueDate: newDate };
      // If task has a start date, shift it proportionally
      if (task.startDate && task.dueDate) {
        const oldStart = new Date(task.startDate + "T00:00:00");
        const oldEnd = new Date(task.dueDate + "T00:00:00");
        const diff = oldEnd.getTime() - oldStart.getTime();
        const newEnd = new Date(newDate + "T00:00:00");
        const newStart = new Date(newEnd.getTime() - diff);
        updates.startDate = ymdLocal(newStart);
      }
      updateTask(task.id, updates).catch(avisarFalha("Não consegui reagendar a tarefa"));
    } else if (event.type === "reminder") {
      const rem = event.raw as Reminder;
      updateReminder(rem.id, { date: newDate });
    }
  }, [viewYear, viewMonth, updateContentCard, updateTask, updateReminder, podeMoverCard]);

  // Quick Create state
  const [showCreate, setShowCreate] = useState(false);
  const [createDate, setCreateDate] = useState("");

  // Posts programados na Meta (a rotina social-agendados lê a cada 30 min). Só quem cuida de conteúdo.
  const veProgramados = podeMoverCard || role === "designer";
  const [programados, setProgramados] = useState<AgendadoNoMapa[]>([]);
  const [erroProgramados, setErroProgramados] = useState(false);
  useEffect(() => {
    if (!veProgramados) return;
    let saiu = false;
    const de = ymdLocal(new Date(viewYear, viewMonth, 1)), ate = ymdLocal(new Date(viewYear, viewMonth + 1, 0));
    void (async () => {
      try {
        const r = await authedFetch(`/api/conteudo/programacao?de=${de}&ate=${ate}`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = (await r.json()) as DadosDaProgramacao;
        if (!saiu) { setProgramados(j.agendados); setErroProgramados(false); }
      } catch { if (!saiu) setErroProgramados(true); }
    })();
    return () => { saiu = true; };
  }, [veProgramados, viewYear, viewMonth]);

  // Build events from all sources
  const allEvents = useMemo<CalendarEvent[]>(() => {
    const events: CalendarEvent[] = [];

    contentCards.forEach((card) => {
      if (!card.dueDate) return;
      const noAr = estaNoAr(card.status);
      const designTag = noAr ? ""
        : card.designerDeliveredAt
        ? (card.socialConfirmedAt ? "arte confirmada" : "arte entregue")
        : card.designRequestId ? "aguardando design" : "";
      const etapa = noAr && card.publishVerifiedBy === VERIFICADO_PELO_INSTAGRAM ? "no ar (conferido no Instagram)" : rotuloEtapa(card.status);
      events.push({
        id: `c-${card.id}`,
        type: "content",
        title: card.title,
        clientName: card.clientName,
        date: card.dueDate,
        dueDate: card.dueDate,
        color: noAr ? "bg-lone-success" : card.designerDeliveredAt ? "bg-lone-info" : card.designRequestId ? "bg-lone-warning" : TYPE_COLORS.content,
        detail: `${card.format ? `${card.format} · ` : ""}${etapa}${designTag ? ` · ${designTag}` : ""}${card.socialMedia ? ` · ${card.socialMedia}` : ""}`,
        raw: card,
      });
    });

    tasks.forEach((task) => {
      if (!task.dueDate) return;
      if (task.startDate && task.startDate !== task.dueDate) {
        events.push({
          id: `t-start-${task.id}`,
          type: "task",
          title: task.title,
          clientName: task.clientName,
          date: task.startDate,
          startDate: task.startDate,
          dueDate: task.dueDate,
          color: TYPE_COLORS.task,
          detail: `Início · ${task.priority} · ${task.assignedTo}`,
          raw: task,
          isDeadline: false,
        });
      }
      events.push({
        id: `t-${task.id}`,
        type: "task",
        title: task.title,
        clientName: task.clientName,
        date: task.dueDate,
        startDate: task.startDate,
        dueDate: task.dueDate,
        color: TYPE_COLORS.task,
        detail: `${task.priority} · ${task.status.replace(/_/g, " ")}`,
        raw: task,
        isDeadline: true,
      });
    });

    trafficRoutineChecks.forEach((check) => {
      events.push({
        id: `r-${check.id}`,
        type: "routine",
        title: `${check.type === "support" ? "Suporte" : check.type === "report" ? "Relatório" : check.type === "feedback" ? "Feedback" : "Análise"}`,
        clientName: check.clientName,
        date: check.date,
        color: TYPE_COLORS.routine,
        detail: `por ${check.completedBy}`,
        raw: check,
      });
    });

    reminders.forEach((rem) => {
      events.push({
        id: `rem-${rem.id}`,
        type: "reminder",
        title: rem.title,
        clientName: rem.clientName || "",
        date: rem.date,
        color: TYPE_COLORS.reminder,
        detail: rem.done ? "✓ Concluído" : (rem.time ? `às ${rem.time}` : "Lembrete"),
        raw: rem,
      });
    });

    // ── REUNIÕES COM CLIENTE ────────────────────────────────────────────
    //
    // Sem isto, a reunião que o Loninho marca fica invisível: era gravada em `meetings` e não
    // aparecia no calendário, nem no Meu Trabalho — só na aba daquele cliente, se alguém fosse
    // procurar. Compromisso que não aparece na agenda não é compromisso agendado.
    reunioes.forEach((r) => {
      // Cada estado tem uma cara. O que já passou fica mais discreto que o que ainda vai
      // acontecer — mas continua visível, que é o ponto.
      const cara = r.estado === "realizada" ? { sufixo: " · realizada", cor: "bg-lone-success" }
        : r.estado === "no_show" ? { sufixo: " · não compareceu", cor: "bg-lone-warning" }
        : r.estado === "cancelada" ? { sufixo: " · cancelada", cor: "bg-muted-foreground" }
        : { sufixo: "", cor: TYPE_COLORS.meeting };
      events.push({
        id: `reu-${r.id}`,
        type: "meeting",
        title: `Reunião — ${r.cliente}${cara.sufixo}`,
        clientName: r.cliente,
        // Dia de SP: reunião às 21h BRT já é o dia seguinte em UTC.
        date: spDateStr(r.quando),
        color: cara.cor,
        detail: `${new Date(r.quando).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })}${r.responsavel ? ` · ${r.responsavel}` : ""}`,
        raw: r as unknown as Reminder,
      });
    });

    const cliente = new Map(clients.map((c) => [c.id, c]));
    programados.forEach((p) => {
      const c = cliente.get(p.clientId);
      if (!c) return;
      const falhou = p.estado !== "programado";
      events.push({
        id: `meta-${p.id}`,
        type: "content",
        title: `${p.hora} ${c.nomeFantasia || c.name}`,
        clientName: c.nomeFantasia || c.name,
        date: p.data,
        color: falhou ? "bg-lone-danger" : "bg-lone-success",
        detail: `${p.estado === "so_facebook" ? "saiu só no Facebook" : falhou ? "não publicou" : "programado na Meta"}${p.legenda ? ` · ${p.legenda.slice(0, 80)}` : ""}`,
        raw: {} as ContentCard,
        daMeta: { social: c.assignedSocial ?? "" },
      });
    });

    return events;
  }, [contentCards, tasks, trafficRoutineChecks, reminders, reunioes, programados, clients]);

  // Busca as reuniões do mês em exibição. Refaz ao trocar de mês porque o ciclo é mensal — puxar
  // tudo de uma vez traria meses de histórico que o calendário não mostra.
  // RECARREGA (18/09): só recarregava ao trocar de mês. Reunião marcada na Criação Rápida — ou pelo
  // Loninho no WhatsApp — não aparecia até o F5; a pessoa marcava de novo e batia na duplicata.
  const [versaoReunioes, setVersaoReunioes] = useState(0);
  const recarregarReunioes = useCallback(() => setVersaoReunioes((v) => v + 1), []);
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") recarregarReunioes(); };
    const i = setInterval(tick, 60_000);
    window.addEventListener("focus", tick);
    return () => { clearInterval(i); window.removeEventListener("focus", tick); };
  }, [recarregarReunioes]);
  const [erroReunioes, setErroReunioes] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    const mes = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}`;
    type Linha = { reuniaoId: string; clientId: string; cliente: string; quando: string | null; responsavel: string | null; estado: string };
    chamar<{ reunioes?: Linha[] }>(`/api/reunioes?mes=${mes}`)
      .then((resp) => {
        if (!vivo) return;
        // Sem este aviso, a falha parecia "nenhuma reunião no mês".
        if (!resp.ok) { setErroReunioes(resp.erro); return; }
        setErroReunioes(null);
        const j = resp.data;
        if (!j?.reunioes) return;
        setReunioes(
          // ── AQUI ESTAVA O BUG ──────────────────────────────────────────
          //
          // Era `.filter(x => x.estado === "agendada")`. Ao marcar "Aconteceu", o estado virava
          // `realizada` e a reunião SUMIA do calendário — parecia apagada, e não estava: o
          // registro seguia intacto no banco. Reunião realizada é memória do relacionamento com
          // o cliente; ela para de ser compromisso, não de existir.
          //
          // `pendente` fica de fora porque não é reunião: é a linha de "esse cliente ainda não
          // marcou", que a agenda do ciclo usa e não tem data para desenhar.
          j.reunioes
            .filter((x) => !!x.quando && x.estado !== "pendente")
            .map((x) => ({
              id: x.reuniaoId, clientId: x.clientId, cliente: x.cliente, quando: x.quando as string,
              responsavel: x.responsavel, estado: x.estado,
            })),
        );
      });
    return () => { vivo = false; };
  }, [viewYear, viewMonth, versaoReunioes]);

  const filteredEvents = useMemo(() => {
    return allEvents.filter((e) => {
      if (!filterTypes.includes(e.type)) return false;
      if (filterClient !== "all" && e.clientName !== filterClient) return false;
      if (filterSocial !== "all" && e.type === "content" && !mesmaPessoa(e.daMeta ? e.daMeta.social : (e.raw as ContentCard).socialMedia, filterSocial)) return false;
      return true;
    });
  }, [allEvents, filterTypes, filterClient, filterSocial]);

  const eventsByDay = useMemo(() => {
    const map: Record<number, CalendarEvent[]> = {};
    filteredEvents.forEach((e) => {
      const [y, m, d] = e.date.split("-").map(Number);
      if (y === viewYear && m - 1 === viewMonth) {
        if (!map[d]) map[d] = [];
        map[d].push(e);
      }
    });
    return map;
  }, [filteredEvents, viewYear, viewMonth]);

  const taskBars = useMemo<TaskBar[]>(() => {
    if (!filterTypes.includes("task")) return [];
    return tasks
      .filter((task) => {
        if (!task.startDate || !task.dueDate) return false;
        if (filterClient !== "all" && task.clientName !== filterClient) return false;
        const monthStart = new Date(viewYear, viewMonth, 1);
        const monthEnd = new Date(viewYear, viewMonth + 1, 0);
        const [sy, sm, sd] = task.startDate.split("-").map(Number);
        const [ey, em, ed] = task.dueDate.split("-").map(Number);
        const taskStart = new Date(sy, sm - 1, sd);
        const taskEnd = new Date(ey, em - 1, ed);
        return taskStart <= monthEnd && taskEnd >= monthStart;
      })
      .map((task) => {
        const [, , sd] = task.startDate!.split("-").map(Number);
        const [, , ed] = task.dueDate!.split("-").map(Number);
        const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
        const [sy, sm] = task.startDate!.split("-").map(Number);
        const [ey, em] = task.dueDate!.split("-").map(Number);
        const startInMonth = (sy === viewYear && sm - 1 === viewMonth) ? sd : 1;
        const endInMonth = (ey === viewYear && em - 1 === viewMonth) ? ed : daysInMonth;
        return {
          taskId: task.id,
          title: task.title,
          clientName: task.clientName,
          assignedTo: task.assignedTo,
          startDay: startInMonth,
          endDay: endInMonth,
          status: task.status,
          priority: task.priority,
          raw: task,
        };
      });
  }, [tasks, viewYear, viewMonth, filterTypes, filterClient]);

  const firstDay = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const cells: (number | null)[] = [];
  for (let i = 0; i < firstDay; i++) cells.push(null);
  for (let i = 1; i <= daysInMonth; i++) cells.push(i);

  const isToday = (day: number) =>
    day === today.getDate() && viewMonth === today.getMonth() && viewYear === today.getFullYear();

  const goToPrev = () => {
    if (viewMonth === 0) { setViewMonth(11); setViewYear(viewYear - 1); }
    else setViewMonth(viewMonth - 1);
    setSelectedDay(null);
  };
  const goToNext = () => {
    if (viewMonth === 11) { setViewMonth(0); setViewYear(viewYear + 1); }
    else setViewMonth(viewMonth + 1);
    setSelectedDay(null);
  };
  const goToToday = () => {
    setViewYear(today.getFullYear());
    setViewMonth(today.getMonth());
    setSelectedDay(today.getDate());
  };

  const toggleType = (t: EventType) => {
    setFilterTypes((prev) =>
      prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]
    );
  };

  const uniqueClients = [...new Set(allEvents.map((e) => e.clientName).filter(Boolean))].sort();
  const sociais = [...new Set(contentCards.map((c) => c.socialMedia).filter(Boolean))].sort();
  const totalThisMonth = Object.values(eventsByDay).flat().length;
  const selectedDayEvents = selectedDay ? (eventsByDay[selectedDay] ?? []) : [];

  const isDueDateDay = useCallback((day: number) => {
    const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return tasks.some((t) => t.dueDate === dateStr && t.status !== "done");
  }, [tasks, viewYear, viewMonth]);

  const barsForDay = useCallback((day: number) => {
    return taskBars.filter((b) => day >= b.startDay && day <= b.endDay);
  }, [taskBars]);

  const remindersForDay = useCallback((day: number) => {
    const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return reminders.filter((r) => r.date === dateStr);
  }, [reminders, viewYear, viewMonth]);

  const upcomingEvents = useMemo(() => {
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    return filteredEvents
      .filter((e) => {
        const d = new Date(e.date + "T00:00:00");
        return d >= start && d < end;
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [filteredEvents]);

  const upcomingDeadlines = useMemo(() => {
    return tasks
      .filter((t) => t.dueDate && t.status !== "done" && t.dueDate >= hojeStr)
      .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))
      .slice(0, 8);
  }, [tasks, hojeStr]);

  // Clicar numa reunião abre a ficha dela. Antes não fazia nada: o clique existia só para tarefa
  // e lembrete, e a reunião — que é o registro mais denso do calendário — não tinha para onde
  // levar.
  const [reuniaoAberta, setReuniaoAberta] = useState<ReuniaoResumida | null>(null);

  const handleEventClick = (event: CalendarEvent) => {
    if (event.daMeta) return;
    if (event.type === "content") {
      // O card abre no board, onde se edita (o do papel da pessoa).
      window.location.assign(linkDoCard((event.raw as ContentCard).id, role));
    } else if (event.type === "task") {
      setSelectedTask(event.raw as Task);
    } else if (event.type === "reminder") {
      toggleReminder((event.raw as Reminder).id);
    } else if (event.type === "meeting") {
      const r = event.raw as unknown as ReuniaoResumida;
      if (r?.id) setReuniaoAberta(r);
    }
  };

  const handleBarClick = (bar: TaskBar) => {
    setSelectedTask(bar.raw);
  };

  const handleDayClick = (day: number) => {
    setSelectedDay(selectedDay === day ? null : day);
  };

  const openQuickCreate = (day: number) => {
    const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    setCreateDate(dateStr);
    setShowCreate(true);
  };

  return (
    <div className={embutido ? "space-y-6" : "p-6 space-y-6 animate-fade-in"}>
      {/* Posts que não carregaram não viram agenda vazia (25/10/2026, onda 5). */}
      <ErroCargaCards variante="faixa" />
      {erroProgramados && (
        <p className="flex items-center gap-1.5 text-xs text-lone-warning"><AlertTriangle size={12} className="shrink-0" aria-hidden /> Não consegui ler os posts programados na Meta: eles podem não estar na agenda.</p>
      )}
      {/* Header */}
      <div className={`flex items-center gap-3 ${embutido ? "justify-end" : "justify-between"}`}>
        {!embutido && (
          <div>
            <h1 className="text-lone-h1 tracking-tight text-foreground flex items-center gap-3">
              <Calendar size={22} className="text-primary" />
              Agenda
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              Planeje, crie e visualize todas as atividades da agência
            </p>
          </div>
        )}
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setCreateDate(hojeStr);
              setShowCreate(true);
            }}
            className={embutido
              // No Meu Trabalho o botão principal é o "Nova tarefa" do cabeçalho; aqui fica secundário.
              ? "flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border bg-card text-foreground text-xs font-medium hover:bg-accent transition-all"
              : "flex items-center gap-1.5 px-3 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/80 transition-all"}
          >
            <Plus size={14} /> {embutido ? "Criar na agenda" : "Criar"}
          </button>
          <button onClick={goToToday} className="btn-ghost text-xs">Hoje</button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <Filter size={12} /> Filtros:
        </div>
        {/* Atalho: tudo × só conteúdo (as datas de post da agência inteira num lugar só). */}
        <div className="flex items-center gap-0.5 rounded-lg bg-muted p-0.5" role="group" aria-label="O que mostrar">
          {([["tudo", "Tudo"], ["conteudo", "Conteúdo"]] as const).map(([k, rotulo]) => {
            const ativo = k === "conteudo" ? soConteudo : !soConteudo;
            return (
              <button key={k} type="button" aria-pressed={ativo}
                onClick={() => { setFilterTypes(k === "conteudo" ? ["content"] : TODOS_OS_TIPOS); if (k === "tudo") setFilterSocial("all"); }}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${ativo ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                {rotulo}
              </button>
            );
          })}
        </div>
        {soConteudo && sociais.length > 0 && (
          <select value={filterSocial} onChange={(e) => setFilterSocial(e.target.value)} aria-label="Social media"
            className="bg-card border border-border rounded-lg px-3 py-1.5 text-xs text-foreground">
            <option value="all">Todos os sociais</option>
            {sociais.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        )}
        {!soConteudo && (["content", "task", "routine", "reminder"] as EventType[]).map((t) => {
          const Icon = TYPE_ICONS[t];
          const active = filterTypes.includes(t);
          return (
            <button
              key={t}
              onClick={() => toggleType(t)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all border ${
                active
                  ? "bg-card/5 border-border text-foreground"
                  : "border-transparent text-muted-foreground/50 line-through"
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${TYPE_COLORS[t]} ${!active ? "opacity-30" : ""}`} />
              <Icon size={12} />
              {TYPE_LABELS[t]}
            </button>
          );
        })}

        <div className="h-4 w-px bg-border mx-1" />

        <select
          value={filterClient}
          onChange={(e) => setFilterClient(e.target.value)}
          className="bg-card border border-border rounded-lg px-3 py-1.5 text-xs text-foreground"
        >
          <option value="all">Todos os clientes</option>
          {uniqueClients.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>

        {filterClient !== "all" && (
          <button onClick={() => setFilterClient("all")} className="text-muted-foreground hover:text-foreground">
            <X size={14} />
          </button>
        )}

        <span className="ml-auto text-xs text-muted-foreground">
          {totalThisMonth} evento(s) este mês
        </span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-6">
        {/* Calendar Grid */}
        <div className="card">
          <div className="flex items-center justify-between mb-6 gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <button onClick={goToPrev} className="p-2 rounded-lg hover:bg-muted transition-colors">
                <ChevronLeft size={18} className="text-muted-foreground" />
              </button>
              <h2 className="text-lg font-semibold text-foreground min-w-[140px] text-center">
                {MONTHS[viewMonth]} {viewYear}
              </h2>
              <button onClick={goToNext} className="p-2 rounded-lg hover:bg-muted transition-colors">
                <ChevronRight size={18} className="text-muted-foreground" />
              </button>
            </div>
            <HolidaysPdfButton month={viewMonth + 1} year={viewYear} label="Baixar PDF" />
          </div>

          {/* Uma linha só. Os cinco blocos coloridos (com feriado de cidade de fora da carteira)
              empurravam a grade para baixo; o dia continua marcado na própria célula. */}
          <div className="mb-3 space-y-1">
            <MonthObservancesAlert
              year={viewYear}
              month={viewMonth + 1}
              compact
              title="Datas do mês"
              only={["national", "comercial", "cultural", "awareness_month"]}
            />
            {erroReunioes && (
              <p className="text-xs text-destructive">Não consegui carregar as reuniões do mês: {erroReunioes}</p>
            )}
          </div>

          <div className="grid grid-cols-7 gap-1 mb-1">
            {WEEKDAYS.map((d) => (
              <div key={d} className="text-center text-xs text-muted-foreground font-medium py-2">{d}</div>
            ))}
          </div>

          {/* Day Cells */}
          <div className="grid grid-cols-7 gap-1">
            {cells.map((day, i) => {
              const dayEvents = day ? (eventsByDay[day] ?? []) : [];
              const todayFlag = day ? isToday(day) : false;
              const selected = day === selectedDay;
              const hasDeadline = day ? isDueDateDay(day) : false;
              const dayBars = day ? barsForDay(day) : [];
              const dayReminders = day ? remindersForDay(day) : [];
              const nonReminderEvents = dayEvents.filter((e) => e.type !== "reminder" && !(e.type === "task" && e.startDate && e.dueDate && e.startDate !== e.dueDate));

              return (
                <div
                  key={i}
                  onClick={() => day && handleDayClick(day)}
                  onDragOver={day ? (e) => handleDragOver(e, day) : undefined}
                  onDragLeave={day ? handleDragLeave : undefined}
                  onDrop={day ? (e) => handleDrop(e, day) : undefined}
                  // O DIA PRECISA TER CORPO.
                  //
                  // As células com dia vinham `border-transparent` e sem fundo: num mês sem
                  // evento sobravam só os números soltos no escuro, e a tela parecia quebrada —
                  // não parecia um calendário vazio, parecia um calendário que não carregou.
                  // Dia útil tem fundo e borda discretos; fim de semana fica mais apagado; célula
                  // de outro mês continua invisível, que é o certo.
                  className={`group min-h-[48px] sm:min-h-[70px] rounded-lg p-1 sm:p-1.5 flex flex-col transition-all border relative ${
                    dragOverDay === day
                      ? "bg-primary/15 border-primary/50 ring-1 ring-primary/30"
                      : todayFlag
                      ? "bg-primary/10 border-primary/40"
                      : selected
                      ? "bg-card border-primary/40"
                      : day
                      ? `${fimDeSemana(i) ? "bg-card/30" : "bg-card/60"} border-border/60 hover:bg-muted/50 hover:border-border cursor-pointer`
                      : "border-transparent"
                  }`}
                >
                  {day && (
                    <>
                      <div className="flex items-center justify-between mb-0.5">
                        {(() => {
                          const obs = observanceByDay[day];
                          const isNational = obs?.category === "national";
                          const isState = obs?.category === "estadual";
                          const isMunicipal = obs?.category === "municipal";
                          const isFeriado = isNational || isState || isMunicipal;
                          const isCommemorative = obs && !isFeriado;
                          const titleAttr = obs ? obs.allInDay.map((x) => x.name).join(" • ") : undefined;
                          // Cores por escopo de feriado: nacional=âmbar, estadual=laranja, municipal=lima
                          const dayColor = hasDeadline
                            ? "text-destructive font-semibold"
                            : todayFlag
                            ? "text-primary font-semibold"
                            : isNational
                            ? "text-lone-warning font-semibold"
                            : isState
                            ? "text-lone-warning font-semibold"
                            : isMunicipal
                            ? "text-chart-5 font-semibold"
                            : isCommemorative
                            ? "text-chart-4 font-medium"
                            : "text-foreground";
                          const flagColor = isNational ? "text-lone-warning" : isState ? "text-lone-warning" : isMunicipal ? "text-chart-5" : "";
                          return (
                            <span className={`text-xs font-medium flex items-center gap-1 ${dayColor}`} title={titleAttr}>
                              {day}
                              {hasDeadline && (
                                <AlertTriangle size={10} className="text-destructive" />
                              )}
                              {!hasDeadline && isFeriado && (
                                <Flag size={9} className={flagColor} aria-label={obs!.name} />
                              )}
                              {!hasDeadline && isCommemorative && (
                                <Sparkles size={9} className="text-chart-4" aria-label={obs!.name} />
                              )}
                            </span>
                          );
                        })()}
                        {/* Quick create + icon */}
                        <button
                          onClick={(e) => { e.stopPropagation(); openQuickCreate(day); }}
                          className="w-4 h-4 rounded flex items-center justify-center text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-primary hover:bg-primary/10 transition-all"
                          title="Criar evento"
                        >
                          <Plus size={10} />
                        </button>
                      </div>

                      {/* Reminder dots */}
                      {dayReminders.length > 0 && filterTypes.includes("reminder") && (
                        <div className="flex items-center gap-1 mb-0.5">
                          {dayReminders.slice(0, 3).map((rem) => {
                            const remEvent: CalendarEvent = { id: `rem-${rem.id}`, type: "reminder", title: rem.title, clientName: rem.clientName || "", date: rem.date, color: TYPE_COLORS.reminder, detail: "", raw: rem };
                            return (
                            <button
                              key={rem.id}
                              draggable
                              onDragStart={(e) => handleDragStart(e, remEvent)}
                              onDragEnd={handleDragEnd}
                              onClick={(e) => { e.stopPropagation(); toggleReminder(rem.id); }}
                              title={`${rem.done ? "✓ " : ""}${rem.title}${rem.time ? ` às ${rem.time}` : ""} — arraste para reagendar`}
                              className={`w-[18px] h-[18px] rounded-md flex items-center justify-center transition-all cursor-grab active:cursor-grabbing ${
                                rem.done
                                  ? "bg-lone-success-bg border border-lone-success-border"
                                  : "bg-primary/10 border border-primary/25"
                              }`}
                            >
                              {rem.done ? (
                                <Check size={8} className="text-lone-success" />
                              ) : (
                                <Bell size={8} className="text-primary" />
                              )}
                            </button>
                            );
                          })}
                          {dayReminders.length > 3 && (
                            <span className="text-[8px] text-muted-foreground">+{dayReminders.length - 3}</span>
                          )}
                        </div>
                      )}

                      {/* Task timeline bars */}
                      {dayBars.length > 0 && (
                        <div className="flex flex-col gap-px mb-0.5">
                          {dayBars.slice(0, 2).map((bar) => {
                            const isStart = bar.startDay === day;
                            const isEnd = bar.endDay === day;
                            const isDone = bar.status === "done";
                            return (
                              <button
                                key={bar.taskId}
                                onClick={(e) => { e.stopPropagation(); handleBarClick(bar); }}
                                className={`h-[17px] flex items-center text-[10px] font-medium truncate transition-all hover:brightness-125 ${
                                  isDone ? "bg-lone-success-bg text-lone-success" : "bg-lone-brand-bg-soft text-foreground"
                                } ${isStart ? "rounded-l-sm pl-1" : "pl-0.5"} ${isEnd ? "rounded-r-sm pr-1" : "pr-0"}`}
                                title={`${bar.title} — ${bar.clientName} (${bar.assignedTo})`}
                              >
                                {isStart && <span className="truncate">{bar.title}</span>}
                                {isEnd && !isStart && <span className="truncate opacity-70">{bar.title}</span>}
                              </button>
                            );
                          })}
                          {dayBars.length > 2 && (
                            <span className="text-[8px] text-muted-foreground pl-0.5">+{dayBars.length - 2}</span>
                          )}
                        </div>
                      )}

                      {/* Regular events */}
                      <div className="flex flex-col gap-0.5 flex-1">
                        {nonReminderEvents.slice(0, 2).map((e) => {
                          const isTaskDeadline = e.type === "task" && e.isDeadline && (e.raw as Task).status !== "done";
                          const isDraggable = !e.daMeta && e.type !== "routine" && e.type !== "meeting" && (e.type !== "content" || podeMoverCard);
                          return (
                            <button
                              key={e.id}
                              draggable={isDraggable}
                              onDragStart={isDraggable ? (ev) => handleDragStart(ev, e) : undefined}
                              onDragEnd={isDraggable ? handleDragEnd : undefined}
                              // Post na grade: o clique cai no dia (abre o painel do dia, com o link do
                              // card e do post). Sair da Agenda num clique miúdo na grade assusta.
                              onClick={(ev) => { if (e.type === "content") return; ev.stopPropagation(); handleEventClick(e); }}
                              className={`flex items-center gap-1 px-1.5 py-1 rounded-md text-[11px] truncate text-left transition-all ${isDraggable ? "cursor-grab active:cursor-grabbing" : ""} ${
                                isTaskDeadline
                                  ? "bg-destructive/15 text-destructive font-semibold"
                                  : e.type === "content" ? "bg-primary/15 text-primary" :
                                    "bg-muted text-foreground"
                              } hover:brightness-125`}
                              title={`${e.clientName}: ${e.title}`}
                            >
                              {isTaskDeadline && <AlertTriangle size={10} className="shrink-0" aria-label="Prazo" />}
                              <span className={`w-1 h-1 rounded-full shrink-0 ${isTaskDeadline ? "bg-destructive" : e.color}`} />
                              <span className="truncate">{e.title}</span>
                            </button>
                          );
                        })}
                        {nonReminderEvents.length > 2 && (
                          <span className="text-[10px] text-muted-foreground px-1">+{nonReminderEvents.length - 2} mais</span>
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Sidebar */}
        <div className="space-y-4">
          {/* Selected Day Detail */}
          {selectedDay && (
            <div ref={dayPanelRef} className="card animate-fade-in scroll-mt-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-semibold text-foreground text-sm">
                  {selectedDay} de {MONTHS[viewMonth]}
                </h3>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => openQuickCreate(selectedDay)}
                    className="w-6 h-6 rounded-md flex items-center justify-center text-primary hover:bg-primary/10 transition-all"
                    title="Criar evento neste dia"
                  >
                    <Plus size={14} />
                  </button>
                  <button onClick={() => setSelectedDay(null)} className="text-muted-foreground hover:text-foreground">
                    <X size={14} />
                  </button>
                </div>
              </div>
              {selectedDayEvents.length === 0 ? (
                <div className="text-center py-4">
                  <p className="text-xs text-muted-foreground mb-2">Nenhum evento neste dia.</p>
                  <button
                    onClick={() => openQuickCreate(selectedDay)}
                    className="text-xs text-primary hover:underline flex items-center gap-1 mx-auto"
                  >
                    <Plus size={12} /> Criar evento
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {selectedDayEvents.map((e) => {
                    const Icon = TYPE_ICONS[e.type];
                    const isTaskDeadline = e.type === "task" && e.isDeadline && (e.raw as Task).status !== "done";
                    const isReminder = e.type === "reminder";
                    const rem = isReminder ? e.raw as Reminder : null;
                    return (
                      <div key={e.id}>
                      <button
                        onClick={() => handleEventClick(e)}
                        className={`w-full text-left p-3 rounded-lg border transition-all ${
                          isTaskDeadline
                            ? "bg-destructive/5 border-destructive/20 hover:border-destructive/40"
                            : isReminder
                            ? (rem?.done ? "bg-lone-success-bg border-lone-success-border" : "bg-primary/5 border-primary/20 hover:border-primary/40")
                            : "bg-muted/50 border-border/50 hover:border-border"
                        } ${e.type === "task" || e.type === "content" || isReminder ? "cursor-pointer hover:bg-muted/80" : ""}`}
                        title={e.type === "content" ? "Abrir o card no board" : undefined}
                      >
                        <div className="flex items-center gap-2 mb-1">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${
                            isReminder && rem?.done ? "bg-lone-success" :
                            isTaskDeadline ? "bg-destructive" : e.color
                          }`} />
                          <Icon size={12} className={
                            isReminder ? (rem?.done ? "text-lone-success" : "text-primary") :
                            isTaskDeadline ? "text-destructive" : "text-muted-foreground"
                          } />
                          <span className={`text-xs font-medium truncate ${
                            isReminder && rem?.done ? "text-lone-success line-through" :
                            isTaskDeadline ? "text-destructive font-semibold" : "text-foreground"
                          }`}>
                            {e.title}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 ml-[18px]">
                          {e.clientName && <span className="text-[10px] text-muted-foreground">{e.clientName}</span>}
                          {e.clientName && <span className="text-[10px] text-muted-foreground/50">·</span>}
                          <span className="text-[10px] text-muted-foreground">{e.detail}</span>
                        </div>
                        {isTaskDeadline && (
                          <div className="ml-[18px] mt-1">
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-destructive/10 text-destructive font-semibold border border-destructive/20">
                              PRAZO FINAL
                            </span>
                          </div>
                        )}
                        {isReminder && !rem?.done && (
                          <div className="ml-[18px] mt-1">
                            <span className="text-[9px] text-muted-foreground">Clique para marcar como concluído</span>
                          </div>
                        )}
                      </button>
                      {/* Irmãs do botão, não filhas: botão dentro de botão é HTML inválido e o
                          clique de dentro dispara o de fora. */}
                      {e.type === "content" && !e.daMeta && (e.raw as ContentCard).igPermalink && (
                        <a href={(e.raw as ContentCard).igPermalink} target="_blank" rel="noopener noreferrer"
                          className="ml-[18px] mt-1 inline-flex items-center gap-1 text-[10px] text-lone-success hover:underline">
                          <Instagram size={10} aria-hidden /> Ver o post no Instagram
                        </a>
                      )}
                      {e.type === "meeting" && (() => {
                        const idReu = e.id.replace(/^reu-/, "");
                        // Só depois da hora: oferecer "marcou como realizada" numa reunião que
                        // ainda não começou convida a marcar o que não aconteceu.
                        const jaPassou = e.date <= hojeStr;
                        if (feito[idReu]) {
                          return <p className="ml-[18px] mt-1 text-[10px] text-lone-success">{feito[idReu]}</p>;
                        }
                        // Reunião já fechada não oferece botão de fechar de novo — mostra o que
                        // ela é. Sem isso, "Aconteceu" apareceria numa reunião já realizada.
                        const reu = reunioes.find((x) => x.id === idReu);
                        if (reu && reu.estado !== "agendada") {
                          const rot = reu.estado === "realizada" ? "Realizada"
                            : reu.estado === "no_show" ? "Cliente não compareceu" : "Cancelada";
                          return <p className="ml-[18px] mt-1 text-[10px] text-muted-foreground">{rot}</p>;
                        }
                        if (!jaPassou) return null;
                        return (
                          <div className="flex flex-wrap gap-1.5 mt-1.5 ml-[18px]">
                            {([
                              ["concluir", "Aconteceu", "border-lone-success-border text-lone-success hover:bg-lone-success-bg"],
                              ["no_show", "Não veio", "border-lone-warning-border text-lone-warning hover:bg-lone-warning-bg"],
                              ["cancelar", "Cancelar", "border-border text-muted-foreground hover:text-foreground"],
                            ] as const).map(([acao, rotulo, cor]) => (
                              <button key={acao} type="button" disabled={fechando === idReu}
                                onClick={(ev) => { ev.stopPropagation(); fecharReuniao(idReu, acao); }}
                                className={`text-[10px] px-2 py-1 rounded-md bg-card border transition-colors disabled:opacity-50 ${cor}`}>
                                {fechando === idReu ? "…" : rotulo}
                              </button>
                            ))}
                          </div>
                        );
                      })()}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Upcoming Deadlines */}
          {upcomingDeadlines.length > 0 && (
            <div className="card animate-fade-in">
              <h3 className="font-semibold text-foreground text-sm mb-3 flex items-center gap-2">
                <AlertTriangle size={14} className="text-destructive" />
                Prazos Próximos
              </h3>
              <div className="space-y-2">
                {upcomingDeadlines.map((task) => {
                  const [, m, d] = task.dueDate!.split("-").map(Number);
                  const isTaskToday = task.dueDate === hojeStr;
                  const tomorrow = new Date(today);
                  tomorrow.setDate(tomorrow.getDate() + 1);
                  const tomorrowStr = ymdLocal(tomorrow);
                  const isTomorrow = task.dueDate === tomorrowStr;
                  return (
                    <button
                      key={task.id}
                      onClick={() => setSelectedTask(task)}
                      className="w-full text-left flex items-center gap-2 py-1.5 hover:bg-muted/50 rounded-md px-1 transition-all"
                    >
                      <span className={`text-[10px] w-10 shrink-0 text-right font-medium ${
                        isTaskToday ? "text-destructive font-semibold" : isTomorrow ? "text-lone-warning" : "text-muted-foreground"
                      }`}>
                        {isTaskToday ? "HOJE" : isTomorrow ? "Amanhã" : `${d} ${MONTHS_SHORT[m - 1]}`}
                      </span>
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        isTaskToday ? "bg-destructive" : "bg-primary"
                      }`} />
                      <div className="flex-1 min-w-0">
                        <span className={`text-xs truncate block ${isTaskToday ? "text-destructive font-semibold" : "text-foreground"}`}>
                          {task.title}
                        </span>
                        <span className="text-[10px] text-muted-foreground">{task.clientName} · {task.assignedTo}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Upcoming 7 days */}
          <div className="card">
            <h3 className="font-semibold text-foreground text-sm mb-3 flex items-center gap-2">
              <Calendar size={14} className="text-primary" />
              Próximos 7 dias
            </h3>
            {upcomingEvents.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nenhum evento nos próximos 7 dias.</p>
            ) : (
              <div className="space-y-2">
                {upcomingEvents.slice(0, 15).map((e) => {
                  const Icon = TYPE_ICONS[e.type];
                  const [, m, d] = e.date.split("-").map(Number);
                  return (
                    <button
                      key={e.id}
                      onClick={() => handleEventClick(e)}
                      className="w-full text-left flex items-center gap-2 py-1.5 hover:bg-muted/50 rounded-md px-1 transition-all"
                    >
                      <span className="text-[10px] text-muted-foreground w-10 shrink-0 text-right">
                        {d} {MONTHS_SHORT[m - 1]}
                      </span>
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${e.color}`} />
                      <Icon size={11} className="text-muted-foreground shrink-0" />
                      <div className="flex-1 min-w-0">
                        <span className="text-xs text-foreground truncate block">{e.title}</span>
                        <span className="text-[10px] text-muted-foreground">{e.clientName}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Próximas datas (60 dias) — feriados oficiais + comemorativas */}
          <div className="card">
            <h3 className="font-semibold text-foreground text-sm mb-3 flex items-center gap-2">
              <Calendar size={14} className="text-primary" />
              Próximas datas
            </h3>
            {upcomingObservances.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nenhuma data nos próximos 60 dias.</p>
            ) : (
              <div className="space-y-2">
                {upcomingObservances.map((o, idx) => {
                  const [, m, d] = o.date.split("-").map(Number);
                  const weekday = new Date(o.date + "T12:00:00Z").toLocaleDateString("pt-BR", { weekday: "long", timeZone: "America/Sao_Paulo" });
                  const isOfficial = o.category === "national";
                  const Icon = isOfficial ? Flag : Sparkles;
                  return (
                    <div key={`${o.date}-${idx}`} className="flex items-center gap-2 py-1.5 px-1">
                      <span className={`text-[10px] w-10 shrink-0 text-right font-medium ${isOfficial ? "text-lone-warning" : "text-chart-4"}`}>
                        {d} {MONTHS_SHORT[m - 1]}
                      </span>
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${isOfficial ? "bg-lone-warning" : "bg-chart-4"}`} />
                      <Icon size={11} className={`shrink-0 ${isOfficial ? "text-lone-warning" : "text-chart-4 opacity-70"}`} />
                      <div className="flex-1 min-w-0">
                        <span className="text-xs text-foreground truncate block">{o.name}</span>
                        <span className="text-[10px] text-muted-foreground">{weekday}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

        </div>
      </div>

      {/* Task Detail Modal */}
      {reuniaoAberta && (
        <FichaReuniao
          reuniao={reuniaoAberta}
          onFechar={() => setReuniaoAberta(null)}
          // Salvar na ficha pode ter mudado o estado; a agenda relê para não ficar defasada.
          onMudou={recarregarReunioes}
        />
      )}

      {selectedTask && (
        <TaskDetailModal
          task={selectedTask}
          onClose={() => setSelectedTask(null)}
          onUpdate={(id, updates) => {
            const antes = selectedTask;
            setSelectedTask((prev) => prev ? { ...prev, ...updates } : null);
            updateTask(id, updates).catch(() => {
              setSelectedTask((prev) => (prev && prev.id === id ? antes : prev));
              toast.error("Não consegui salvar a tarefa. Tenta de novo?");
            });
          }}
          driveLink={clients.find((c) => c.id === selectedTask.clientId)?.driveLink}
        />
      )}

      {/* Quick Create Modal */}
      {showCreate && (
        <CriacaoRapidaModal
          date={createDate}
          clients={clients}
          currentUser={currentUser}
          role={role}
          onClose={() => setShowCreate(false)}
          onReuniaoSalva={recarregarReunioes}
          // A janela só fecha depois do sim do servidor (Onda 2, 2.8): fechava no clique e, se a gravação
          // falhasse, o briefing digitado já tinha sumido.
          onCreateTask={async (task) => { await addTask(task); }}
          onCreateContent={async (card, chave) => (await addContentCard(card, { chave, criadoPor: currentUser })).jaExistia !== true}
          onCreateReminder={(rem) => {
            addReminder(rem);
            setShowCreate(false);
          }}
          onSaveAndOpen={async (task) => {
            const created = await addTask(task);
            setShowCreate(false);
            setSelectedTask(created);
          }}
        />
      )}
    </div>
  );
}

// ─── Task Detail Modal ─────────────────────────────────────────
function TaskDetailModal({
  task,
  onClose,
  onUpdate,
  driveLink,
}: {
  task: Task;
  onClose: () => void;
  onUpdate: (id: string, updates: Partial<Task>) => void;
  driveLink?: string;
}) {
  const { profiles } = useRole();
  const [editing, setEditing] = useState(false);
  const [editStatus, setEditStatus] = useState<TaskStatus>(task.status);
  const [editPriority, setEditPriority] = useState<Priority>(task.priority);
  const [editAssignedTo, setEditAssignedTo] = useState(task.assignedTo);
  const [editDescription, setEditDescription] = useState(task.description || "");

  const handleSave = () => {
    onUpdate(task.id, {
      status: editStatus,
      priority: editPriority,
      assignedTo: editAssignedTo,
      description: editDescription || undefined,
    });
    setEditing(false);
  };

  const isDeadlinePassed = task.dueDate && task.dueDate < todaySP() && task.status !== "done";

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center">
      <div className="absolute inset-0 bg-overlay backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-lg mx-4 bg-card border border-border rounded-2xl shadow-2xl animate-fade-in overflow-hidden">
        <div className={`h-1 w-full ${task.status === "done" ? "bg-lone-success" : isDeadlinePassed ? "bg-destructive" : "bg-primary"}`} />

        <div className="p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex-1 min-w-0">
              <h2 className="text-lg font-semibold text-foreground leading-tight">{task.title}</h2>
              <div className="flex items-center gap-2 mt-1">
                <p className="text-sm text-muted-foreground">{task.clientName}</p>
                <DriveButton driveLink={driveLink} clientName={task.clientName} size="sm" />
              </div>
            </div>
            <button onClick={onClose} className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-all shrink-0">
              <X size={16} />
            </button>
          </div>

          {isDeadlinePassed && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-destructive/10 border border-destructive/20">
              <AlertTriangle size={14} className="text-destructive shrink-0" />
              <span className="text-xs text-destructive font-semibold">Prazo vencido — entrega era {task.dueDate}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[10px] text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                <Check size={10} /> Status
              </label>
              {editing ? (
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as TaskStatus)}
                  className="w-full bg-muted border border-border rounded-lg px-2 py-1.5 text-xs text-foreground"
                >
                  {(Object.entries(STATUS_LABELS) as [TaskStatus, string][]).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              ) : (
                <span className={`inline-flex px-2 py-1 rounded-md text-xs font-medium border ${STATUS_COLORS[task.status]}`}>
                  {STATUS_LABELS[task.status]}
                </span>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-[10px] text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                <Flag size={10} /> Prioridade
              </label>
              {editing ? (
                <select
                  value={editPriority}
                  onChange={(e) => setEditPriority(e.target.value as Priority)}
                  className="w-full bg-muted border border-border rounded-lg px-2 py-1.5 text-xs text-foreground"
                >
                  {(Object.entries(PRIORITY_LABELS) as [Priority, string][]).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              ) : (
                <span className={`text-xs font-medium ${PRIORITY_COLORS[task.priority]}`}>
                  {PRIORITY_LABELS[task.priority]}
                </span>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-[10px] text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                <User size={10} /> Responsável
              </label>
              {editing ? (
                // Da equipe, não texto livre: nome digitado errado virava tarefa de ninguém.
                <select
                  value={editAssignedTo}
                  onChange={(e) => setEditAssignedTo(e.target.value)}
                  className="w-full bg-muted border border-border rounded-lg px-2 py-1.5 text-xs text-foreground"
                >
                  {!profiles.some((p) => p.name === editAssignedTo) && <option value={editAssignedTo}>{editAssignedTo || "— Escolha —"}</option>}
                  {profiles.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
                </select>
              ) : (
                <span className="text-xs text-foreground">{task.assignedTo}</span>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-[10px] text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                <Calendar size={10} /> Período
              </label>
              <div className="text-xs text-foreground">
                {task.startDate && (
                  <span className="text-muted-foreground">{task.startDate.split("-").reverse().join("/")} → </span>
                )}
                {task.dueDate ? (
                  <span className={isDeadlinePassed ? "text-destructive font-semibold" : ""}>
                    {task.dueDate.split("-").reverse().join("/")}
                  </span>
                ) : (
                  <span className="text-muted-foreground">Sem prazo</span>
                )}
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Descrição</label>
            {editing ? (
              <textarea
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                className="w-full bg-muted border border-border rounded-lg px-3 py-2 text-xs text-foreground min-h-[80px] resize-none"
                placeholder="Adicionar descrição..."
              />
            ) : (
              <p className="text-xs text-foreground/80">
                {task.description || <span className="text-muted-foreground italic">Sem descrição</span>}
              </p>
            )}
          </div>

          {!editing && task.status !== "done" && (
            <div className="flex items-center gap-2 pt-2 border-t border-border/50">
              <span className="text-[10px] text-muted-foreground">Ação rápida:</span>
              {task.status === "pending" && (
                <button
                  onClick={() => onUpdate(task.id, { status: "in_progress" })}
                  className="text-[11px] px-3 py-1 rounded-lg bg-primary/10 text-primary border border-primary/20 hover:bg-primary/20 transition-all font-medium"
                >
                  Iniciar
                </button>
              )}
              {task.status === "in_progress" && (
                <button
                  onClick={() => onUpdate(task.id, { status: "review" })}
                  className="text-[11px] px-3 py-1 rounded-lg bg-lone-warning-bg text-lone-warning border border-lone-warning-border hover:bg-lone-warning-bg transition-all font-medium"
                >
                  Enviar p/ Revisão
                </button>
              )}
              {task.status === "review" && (
                <button
                  onClick={() => onUpdate(task.id, { status: "done" })}
                  className="text-[11px] px-3 py-1 rounded-lg bg-lone-success-bg text-lone-success border border-lone-success-border hover:bg-lone-success-bg transition-all font-medium"
                >
                  Concluir
                </button>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border/50">
            {editing ? (
              <>
                <button onClick={() => setEditing(false)} className="btn-ghost text-xs">Cancelar</button>
                <button onClick={handleSave} className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/80 transition-all">
                  <Save size={12} /> Salvar
                </button>
              </>
            ) : (
              <button onClick={() => setEditing(true)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-card/5 border border-border text-xs text-foreground hover:bg-card/10 transition-all">
                <Edit3 size={12} /> Editar
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
