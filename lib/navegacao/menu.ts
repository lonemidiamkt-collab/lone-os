// lib/navegacao/menu.ts — o menu do Lone OS numa definição só.
//
// POR QUE ISTO EXISTE (Leva 3, set/2026). O rail lateral tinha 24 ícones do mesmo peso: quem abria o
// sistema via uma parede de ícones e decorava posição em vez de entender onde as coisas moram. Agora
// são 9 áreas; cada tela antiga continua existindo como SUBTELA da área dela, no painel secundário.
//
// Quem lê daqui: a barra lateral (components/Sidebar.tsx), a barra inferior do celular
// (components/MobileBottomNav.tsx) e a busca ⌘K (components/GlobalSearch.tsx). Mudou um nome, um papel
// ou uma rota? Muda AQUI e os três acompanham — e os testes em tests/navegacao-menu.test.ts conferem
// que nenhum papel ganhou nem perdeu tela.
//
// Módulo puro: sem React, sem store, sem window. Só dados e funções.

import {
  LayoutDashboard, Inbox, TrendingUp, Clapperboard, Users, Handshake, Bot, Briefcase, Settings,
  Sun, ClipboardCheck, Calendar, BookOpen,
  Activity, HeartPulse, ShieldAlert, MessageCircle, Plug, Users2, Megaphone, Wallet,
  Instagram, CalendarClock, Palette, Layers, Columns3, UserCheck, History, BarChart2, ShieldCheck,
  AlertTriangle, Target, FileSignature,
  Radar, ListOrdered, Building2, MessageSquare, Settings2, BarChart3,
  Lock, Zap, Info, CalendarCheck, ShoppingBag, DatabaseZap, MapPin,
  Trophy, BrainCircuit, Blocks, Anchor, SearchCheck,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { Role } from "@/lib/types";

// ─── Tipos ─────────────────────────────────────────────────────────────────

/** Contadores que a barra lateral calcula a partir dos stores e pendura nos itens. */
export type ChaveBadge =
  | "atRisk" | "socialPending" | "socialApproval" | "socialOnboarding"
  | "designQueued" | "trafficRotina";

export interface ItemMenu {
  /** Chave estável (React key, ⌘K, testes). Única no menu inteiro. */
  id: string;
  rotulo: string;
  icone: LucideIcon;
  /** Para onde ir. Pode ter query (`/my-work?view=tarefas`). */
  href: string;
  /** Aba DENTRO da página (consumida via NavContext.pendingTab). */
  aba?: string;
  /** Quem vê. Em item de seção, ausente = herda da subtela dona. */
  papeis?: readonly Role[];
  badge?: ChaveBadge;
  /** Subtítulo na busca ⌘K. */
  descricao?: string;
  /** Sinônimos para a busca (quem procura "calendário" acha a Agenda). */
  termos?: readonly string[];
  /** Endereços antigos que contam como esta tela (redirecionam pra cá) — acendem o item e a área. */
  tambemEm?: readonly string[];
  /** Abas/filtros internos da tela — aparecem no painel quando você ESTÁ nela. */
  secoes?: readonly SecaoMenu[];
}

export interface SecaoMenu {
  titulo?: string;
  itens: readonly ItemMenu[];
}

export interface GrupoMenu {
  id: string;
  rotulo: string;
  icone: LucideIcon;
  itens: readonly ItemMenu[];
}

// ─── Papéis ────────────────────────────────────────────────────────────────

export const TODOS: readonly Role[] = ["admin", "manager", "traffic", "social", "designer", "comercial"];
/** Quem trabalha na operação (todo mundo menos o comercial). */
export const OPERACAO: readonly Role[] = ["admin", "manager", "traffic", "social", "designer"];
export const GESTAO: readonly Role[] = ["admin", "manager"];
const TRAFEGO: readonly Role[] = ["admin", "manager", "traffic"];
const CONTEUDO: readonly Role[] = ["admin", "manager", "social", "designer"];

/** Quem procura pelo nome de uma das três telas antigas acha a Saúde da carteira. */
const TERMOS_SAUDE: readonly string[] = [
  "risco", "em risco", "churn", "termômetro", "termometro", "jornada", "jornada cs", "cs", "sucesso do cliente",
  "carteira", "próxima ação", "proxima acao", "saúde", "saude", "health",
];

// ─── O menu ────────────────────────────────────────────────────────────────
// Ordem do rail: Início, Meu Trabalho, Tráfego, Conteúdo, Clientes, Comercial, Agente Lone, Gestão,
// Sistema. Dentro de cada área, o PRIMEIRO item visível pro papel é para onde o clique no rail leva.

export const MENU: readonly GrupoMenu[] = [
  {
    id: "inicio", rotulo: "Início", icone: LayoutDashboard,
    itens: [
      { id: "inicio", rotulo: "Início", icone: LayoutDashboard, href: "/", papeis: [...OPERACAO, "comercial"],
        descricao: "Visão geral do dia", termos: ["dashboard", "painel", "home"] },
    ],
  },
  {
    id: "meu-trabalho", rotulo: "Meu Trabalho", icone: Inbox,
    itens: [
      { id: "meu-trabalho-hoje", rotulo: "Hoje", icone: Sun, href: "/my-work", papeis: OPERACAO,
        descricao: "O que está com você agora", termos: ["meu trabalho", "pendências"] },
      // /tarefas e /calendar viraram VISTAS do Meu Trabalho: eram três lugares para as mesmas tarefas.
      // As rotas antigas continuam de pé e redirecionam pra cá (links de notificação e WhatsApp).
      { id: "meu-trabalho-tarefas", rotulo: "Tarefas", icone: ClipboardCheck, href: "/my-work?view=tarefas",
        papeis: OPERACAO, tambemEm: ["/tarefas"],
        descricao: "Tarefas do time, prazos e conclusão", termos: ["to-do", "pendências"] },
      // O comercial não tem Meu Trabalho: para ele, Tarefas continua sendo a tela própria.
      { id: "tarefas-comercial", rotulo: "Tarefas", icone: ClipboardCheck, href: "/tarefas", papeis: ["comercial"],
        descricao: "Tarefas do time, prazos e conclusão" },
      { id: "meu-trabalho-agenda", rotulo: "Agenda", icone: Calendar, href: "/my-work?view=agenda",
        papeis: OPERACAO, tambemEm: ["/calendar"],
        descricao: "Calendário de posts, tarefas, reuniões e lembretes", termos: ["calendário", "calendario", "calendário de conteúdo", "datas de post"] },
      { id: "processos", rotulo: "Processos", icone: BookOpen, href: "/processos", papeis: TODOS,
        descricao: "Como cada coisa é feita aqui", termos: ["manual", "procedimento"] },
    ],
  },
  {
    id: "trafego", rotulo: "Tráfego", icone: TrendingUp,
    itens: [
      // Leva 4: a Rotina Diária virou "Hoje" (o cockpit do gestor) e a Defesa Ativa virou aba daqui —
      // /defesa redireciona para /traffic?aba=defesa e continua acendendo este item.
      { id: "trafego-pago", rotulo: "Tráfego Pago", icone: TrendingUp, href: "/traffic", papeis: TRAFEGO, tambemEm: ["/defesa"],
        descricao: "Hoje, alertas, status dos clientes e anúncios", termos: ["meta ads", "campanhas"],
        secoes: [
          { titulo: "Tráfego Pago", itens: [
            // Mesa do gestor (26/10/2026): a fila do dia do gestor de tráfego, com conferência do "Já fiz".
            { id: "trafego-mesa", rotulo: "Mesa do gestor", icone: ClipboardCheck, href: "/traffic", aba: "mesa",
              termos: ["mesa", "tarefas", "fila", "prioridades", "o que fazer", "já fiz", "pendências do tráfego"] },
            { id: "trafego-hoje", rotulo: "Hoje", icone: Sun, href: "/traffic", aba: "hoje",
              termos: ["rotina", "rotina diária", "cockpit", "alertas", "saldo"] },
            { id: "trafego-defesa", rotulo: "Defesa Ativa", icone: ShieldAlert, href: "/traffic", aba: "defesa",
              termos: ["anomalia", "alertas", "queda"] },
            { id: "trafego-status", rotulo: "Status dos Clientes", icone: Users2, href: "/traffic", aba: "status" },
            { id: "trafego-anuncios", rotulo: "Anúncios Meta", icone: Megaphone, href: "/traffic", aba: "anuncios" },
            // Leva 7A: o que mexeram (retrato diário de status e orçamento), vendas × investimento e
            // onde falta dado da Meta.
            { id: "trafego-mudancas", rotulo: "O que mudou", icone: History, href: "/traffic", aba: "mudancas",
              termos: ["mudanças", "mudancas", "o que mexeram", "orçamento", "orcamento", "pausou", "histórico"] },
            { id: "trafego-vendas", rotulo: "Vendas", icone: ShoppingBag, href: "/traffic", aba: "vendas",
              termos: ["vendas", "custo por venda", "roas", "retorno", "faturamento do cliente"] },
            { id: "trafego-cobertura", rotulo: "Cobertura de dados", icone: DatabaseZap, href: "/traffic", aba: "cobertura",
              termos: ["cobertura", "sem dados", "buraco", "falha de leitura", "dados da meta"] },
          ] },
        ] },
      // Leva 4: "Saldos, Verba & Alertas" + a aba Investimento viraram uma tela só (saldo, limite e ritmo
      // do mês). A verba se edita só aqui. O id fica o mesmo (testes, ⌘K).
      { id: "trafego-saldos", rotulo: "Contas & Verba", icone: Wallet, href: "/traffic/budgets", papeis: TRAFEGO,
        descricao: "Saldo, limite e ritmo do mês de cada conta; verba e alertas",
        termos: ["saldo", "saldos", "budget", "verba", "investimento", "ritmo", "aporte", "alertas de verba"] },
      // 19/11/2026: o Google dentro do Tráfego. Antes só aparecia no relatório e no portal do cliente.
      { id: "trafego-google-ads", rotulo: "Google Ads", icone: SearchCheck, href: "/traffic/google-ads", papeis: TRAFEGO,
        descricao: "Verba e ritmo do Google, buscas perdidas por verba, campanhas travadas e conversões",
        termos: ["google", "google ads", "adwords", "pesquisa", "performance max", "pmax", "verba google", "parcela de impressões"] },
      { id: "trafego-meu-negocio", rotulo: "Google Meu Negócio", icone: MapPin, href: "/traffic/meu-negocio", papeis: TRAFEGO,
        descricao: "Perfil da Empresa: ligações, rotas, nota e avaliações sem resposta",
        termos: ["google meu negócio", "meu negocio", "gmb", "perfil da empresa", "google maps", "avaliações", "avaliacoes", "reviews", "rotas", "ligações"] },
      { id: "trafego-criativos", rotulo: "Saúde dos Criativos", icone: HeartPulse, href: "/traffic/criativos", papeis: TRAFEGO,
        descricao: "Criativos cansados, o que replicar e o ranking por cliente e nicho", termos: ["criativo", "fadiga", "ranking", "melhores criativos", "nicho"] },
      { id: "grupos-clientes", rotulo: "Grupos dos Clientes", icone: MessageCircle, href: "/settings/grupos", papeis: TRAFEGO,
        descricao: "Grupos de WhatsApp e envio de relatórios", termos: ["whatsapp"] },
    ],
  },
  {
    id: "conteudo", rotulo: "Conteúdo", icone: Clapperboard,
    itens: [
      // Leva 5a: a Carteira saiu daqui (a lista de clientes é uma só: Clientes › Meus Clientes) e
      // Métricas + Entregas Mensais viraram Resultados, contados no Instagram real.
      { id: "social", rotulo: "Social Media", icone: Instagram, href: "/social", papeis: CONTEUDO,
        descricao: "Quadro de produção, aprovação e resultados", termos: ["kanban", "board", "posts", "instagram", "pauta", "produção"],
        secoes: [
          { titulo: "Social Media", itens: [
            // Leva 5b: o quadro é um só (o mesmo do Designer), com as seis etapas e três vistas.
            { id: "social-semana", rotulo: "Semana", icone: CalendarCheck, href: "/social", aba: "semana",
              termos: ["posts faltando", "lacunas de pauta", "mapa da semana", "o que fazer hoje"] },
            { id: "social-board", rotulo: "Produção", icone: Layers, href: "/social", aba: "kanban", badge: "socialPending",
              termos: ["board de produção", "kanban", "quadro", "pauta", "com o designer", "revisão interna", "com o cliente"] },
            { id: "social-aprovacao", rotulo: "Inbox de Aprovação", icone: Inbox, href: "/social", aba: "aprovacao", badge: "socialApproval" },
            // 23/12/2026: a fila do Programador e o post avulso (imagem, carrossel ou vídeo). Designer não programa.
            { id: "social-programar", rotulo: "Programar", icone: CalendarClock, href: "/social", aba: "programar", papeis: ["admin", "manager", "social", "traffic"],
              termos: ["programar post", "agendar post", "programar vídeo", "reels", "post avulso", "business suite"] },
          ] },
          { titulo: "Análise", itens: [
            { id: "social-resultados", rotulo: "Resultados", icone: BarChart2, href: "/social", aba: "resultados",
              termos: ["métricas", "metricas", "entregas", "entregas mensais", "no prazo", "atrasados", "formatos"] },
          ] },
          { titulo: "Arquivos", itens: [
            { id: "social-onboarding", rotulo: "Onboarding", icone: ClipboardCheck, href: "/social", aba: "onboarding", badge: "socialOnboarding" },
            { id: "social-acessos", rotulo: "Acessos & Senhas", icone: ShieldCheck, href: "/social", aba: "acessos" },
          ] },
        ] },
      // O Radar mora DENTRO do Planejamento (/radar redireciona pra cá).
      { id: "planejamento", rotulo: "Planejamento", icone: CalendarClock, href: "/planejamento", papeis: CONTEUDO,
        descricao: "Radar de referências e calendário estratégico", termos: ["radar", "pauta"] },
      { id: "designer", rotulo: "Designer", icone: Palette, href: "/design", papeis: CONTEUDO, badge: "designQueued",
        descricao: "Fila de artes e quadros dos designers", termos: ["design", "arte"],
        // "Clientes do Quadro" saiu na Leva 5a: a carteira é a lista única (Clientes › Meus Clientes).
        secoes: [
          { titulo: "Designer", itens: [
            // Leva 5b: "Kanbans Social Media" e "Quadro de Tarefas" viraram o quadro de produção (o mesmo
            // do Social). Set/2026: o designer abre na fila de artes (colunas dele); a gestão troca para o
            // quadro. Os endereços antigos (#kanbans, #requests) abrem no lugar certo.
            { id: "design-producao", rotulo: "Fila de artes", icone: Columns3, href: "/design", aba: "producao", badge: "designQueued",
              termos: ["produção", "kanbans", "quadro de tarefas", "fila", "demandas", "pedidos de arte", "por designer", "ajustes"] },
            { id: "design-performance", rotulo: "Performance", icone: Activity, href: "/design", aba: "performance" },
            { id: "design-historico", rotulo: "Histórico", icone: History, href: "/design", aba: "history" },
          ] },
        ] },
    ],
  },
  {
    id: "clientes", rotulo: "Clientes", icone: Users,
    itens: [
      { id: "clientes", rotulo: "Clientes", icone: Users, href: "/clients", papeis: GESTAO,
        descricao: "Base completa de clientes", termos: ["cadastro"],
        secoes: [
          { titulo: "Filtros", itens: [
            { id: "clientes-meus", rotulo: "Meus clientes", icone: UserCheck, href: "/clients?resp=mine" },
            { id: "clientes-risco", rotulo: "Em Risco", icone: AlertTriangle, href: "/clients?filter=at_risk", badge: "atRisk" },
            { id: "clientes-objetivos", rotulo: "Objetivos", icone: Target, href: "/clients?filter=goals" },
          ] },
        ] },
      // A carteira de quem EXECUTA (tráfego, social, designer). Leva 5a: uma lista só — é a mesma
      // tela de Clientes, aberta no filtro "Meus clientes". /meus-clientes redireciona pra cá, e a
      // ficha do cliente (/clients/…) acende este item. A gestão tem o item Clientes (com o mesmo filtro).
      { id: "meus-clientes", rotulo: "Meus Clientes", icone: UserCheck, href: "/clients?resp=mine", papeis: ["traffic", "social", "designer"],
        tambemEm: ["/meus-clientes", "/clients"],
        descricao: "Sua carteira e o briefing de cada cliente", termos: ["briefing", "carteira", "clientes do quadro"] },
      // Leva 6A: Termômetro de Churn, Jornada CS e Carteira viraram UMA tela — três respostas diferentes
      // para "este cliente está em risco?" viraram a do modelo único (lib/saude/carteira.ts). As rotas
      // antigas redirecionam para a vista equivalente e continuam acendendo este item. O social, que
      // tinha só a Jornada, continua só com ela (o mesmo item, com o endereço antigo dele).
      { id: "saude-carteira", rotulo: "Saúde da carteira", icone: HeartPulse, href: "/saude", papeis: GESTAO,
        tambemEm: ["/churn", "/jornada", "/carteira"],
        descricao: "Quem está em risco, por quê e a próxima ação de cada cliente", termos: TERMOS_SAUDE },
      { id: "saude-carteira-social", rotulo: "Saúde da carteira", icone: HeartPulse, href: "/saude", papeis: ["social"],
        tambemEm: ["/jornada"],
        descricao: "Quem está em risco, por quê e a próxima ação de cada cliente", termos: TERMOS_SAUDE },
      { id: "contratos", rotulo: "Contratos", icone: FileSignature, href: "/contratos", papeis: GESTAO,
        descricao: "Lista global de contratos" },
    ],
  },
  {
    id: "comercial", rotulo: "Comercial", icone: Handshake,
    itens: [
      // Só quem entra no comercial (lib/crm/acesso.ts): guarda mensalidade e meta de MRR novo.
      { id: "crm", rotulo: "Comercial", icone: Handshake, href: "/crm", papeis: ["admin"],
        descricao: "Funil de vendas, agenda e relatórios", termos: ["crm", "leads", "vendas"],
        secoes: [
          { titulo: "Resultados", itens: [
            { id: "crm-hoje", rotulo: "Hoje", icone: Sun, href: "/crm", aba: "hoje" },
            { id: "crm-dashboard", rotulo: "Dashboard", icone: LayoutDashboard, href: "/crm", aba: "dashboard" },
          ] },
          { titulo: "Operação", itens: [
            { id: "crm-funil", rotulo: "Funil", icone: Layers, href: "/crm", aba: "funil" },
            { id: "crm-fechados", rotulo: "Fechados", icone: Trophy, href: "/crm", aba: "fechados" },
            { id: "crm-agenda", rotulo: "Agenda", icone: Calendar, href: "/crm", aba: "agenda" },
            { id: "crm-rota", rotulo: "Rota", icone: MapPin, href: "/crm/rota" },
          ] },
          { titulo: "Análise", itens: [
            { id: "crm-relatorios", rotulo: "Relatórios", icone: BarChart2, href: "/crm", aba: "relatorios" },
          ] },
        ] },
      // Prospecção (Piloto SDR Rafaela) DESLIGADA em 17/10/2026: fora do menu para todos. A página e os
      // dados (prospects) continuam; religar = voltar papeis para GESTAO.
      { id: "prospeccao", rotulo: "Prospecção", icone: Radar, href: "/prospeccao", papeis: [],
        descricao: "Piloto SDR e fila do dia", termos: ["sdr", "prospect"],
        secoes: [
          { titulo: "Piloto", itens: [
            { id: "prosp-visao", rotulo: "Visão geral", icone: LayoutDashboard, href: "/prospeccao", aba: "visao" },
            { id: "prosp-fila", rotulo: "Fila do dia", icone: ListOrdered, href: "/prospeccao", aba: "fila" },
          ] },
          { titulo: "Operação", itens: [
            { id: "prosp-prospects", rotulo: "Prospects", icone: Building2, href: "/prospeccao", aba: "prospects" },
            { id: "prosp-conversas", rotulo: "Conversas", icone: MessageSquare, href: "/prospeccao", aba: "conversas" },
            { id: "prosp-agenda", rotulo: "Agenda", icone: Calendar, href: "/prospeccao", aba: "agenda" },
          ] },
          { titulo: "Gestão", itens: [
            { id: "prosp-configuracao", rotulo: "Configuração", icone: Settings2, href: "/prospeccao", aba: "configuracao" },
            { id: "prosp-relatorios", rotulo: "Relatórios", icone: BarChart3, href: "/prospeccao", aba: "relatorios" },
          ] },
        ] },
    ],
  },
  {
    id: "agente", rotulo: "Agente Lone", icone: Bot,
    itens: [
      // Leva 6A: o CS começa o dia AQUI. O feed de prioridades do agente é o "Hoje" do CS (a área abre
      // nele); acurácia, aprendizado e estilo foram para a vista Desempenho, na mesma tela.
      { id: "agente", rotulo: "Hoje", icone: Sun, href: "/agente", papeis: GESTAO,
        descricao: "Hoje do CS: o que precisa de você, de todas as fontes, com o porquê",
        termos: ["cs", "hoje do cs", "prioridades", "o que fazer", "ia", "agente lone", "feed"] },
      { id: "agente-desempenho", rotulo: "Desempenho do agente", icone: Activity, href: "/agente?view=desempenho", papeis: GESTAO,
        descricao: "Acurácia, aprendizado e estilo de comunicação do agente",
        termos: ["acurácia", "acuracia", "aprendizado", "estilo", "ia"] },
    ],
  },
  {
    id: "gestao", rotulo: "Gestão", icone: Briefcase,
    itens: [
      { id: "metas", rotulo: "Metas & OKRs", icone: Target, href: "/goals", papeis: GESTAO,
        descricao: "Objetivos do time", termos: ["okr", "objetivos"] },
      // Leva 7D (N32): postado no Instagram × contratado (seg/qua/sex), cliente por semana.
      { id: "mapa-postagem", rotulo: "Mapa de postagem", icone: CalendarCheck, href: "/mapa-postagem", papeis: GESTAO,
        descricao: "Postado no Instagram × contratado, cliente por semana",
        termos: ["postagem", "posts", "contratado", "seg qua sex", "frequência", "frequencia", "grade", "semana"] },
      { id: "area-ceo", rotulo: "Área CEO", icone: Lock, href: "/ceo", papeis: ["admin"],
        descricao: "Visão da diretoria", termos: ["diretoria"] },
      { id: "comunicados", rotulo: "Comunicados", icone: Megaphone, href: "/broadcasts", papeis: GESTAO,
        descricao: "Envio em massa para clientes", termos: ["broadcast", "aviso"] },
    ],
  },
  {
    id: "sistema", rotulo: "Sistema", icone: Settings,
    itens: [
      { id: "automacoes", rotulo: "Central de Automações", icone: Zap, href: "/automations", papeis: GESTAO,
        descricao: "Rotinas agendadas do servidor", termos: ["automações", "cron"] },
      { id: "agentes", rotulo: "Central de Agentes", icone: BrainCircuit, href: "/agentes", papeis: GESTAO,
        descricao: "Os agentes de IA: o que fazem, o que os desliga e se estão funcionando",
        termos: ["agentes", "ia", "inteligência artificial", "loninho", "openai", "desligar loninho"] },
      // 09/11/2026: a conexão do Google saiu do Comercial e veio para cá, com o estado de cada aplicativo que o
      // sistema usa (lib/integracoes/). A Meta segue com tela própria (Conexão Meta), que o tráfego também abre.
      { id: "integracoes", rotulo: "Integrações", icone: Blocks, href: "/integracoes", papeis: GESTAO,
        descricao: "Os aplicativos que o Lone OS usa — Google, Meta, WhatsApp, IA, D4Sign —, conferidos agora",
        termos: ["integrações", "integração", "aplicativos", "google", "google agenda", "google drive", "drive", "conectar google",
          "whatsapp", "evolution", "openai", "d4sign", "resend", "e-mail", "pdf"] },
      // 12/11/2026: o acesso de cada cliente ao Âncora CRM — gerar o link de cadastro, copiar e acompanhar
      // (lib/integracoes/ancora.ts). Gestão: admin e gestor geram o link (decisão do Roberto).
      { id: "ancora", rotulo: "Âncora", icone: Anchor, href: "/ancora", papeis: GESTAO,
        descricao: "O acesso de cada cliente ao Âncora CRM: gerar o link de cadastro e ver quem já entrou",
        termos: ["âncora", "ancora", "crm do cliente", "link de cadastro", "convite", "acesso do cliente", "parceria"] },
      // Leva 4: a única integração real (as outras 10 de /integrations eram simuladas). Saiu do Tráfego
      // para cá; /integrations redireciona e continua acendendo este item.
      { id: "conexao-meta", rotulo: "Conexão Meta", icone: Plug, href: "/conexao-meta", papeis: TRAFEGO,
        tambemEm: ["/integrations"],
        descricao: "Token da Meta que alimenta saldos, anúncios e relatórios",
        termos: ["integração", "integrações", "token", "facebook", "meta ads", "reconectar"] },
      { id: "sobre", rotulo: "Sobre o Sistema", icone: Info, href: "/sobre", papeis: OPERACAO,
        descricao: "Manual vivo do Lone OS", termos: ["ajuda", "documentação"] },
      // Já abria pra todo papel pelo ícone de engrenagem da barra do topo.
      { id: "configuracoes", rotulo: "Configurações", icone: Settings, href: "/settings", papeis: TODOS,
        descricao: "Perfil, senha e preferências", termos: ["perfil", "senha", "conta"] },
    ],
  },
];

// ─── Painel ancorado ───────────────────────────────────────────────────────
// Telas em que o painel secundário fica ABERTO ao lado do conteúdo (o AppShell reserva 240px para ele).
// Nas outras, o painel abre por cima, como menu flutuante, e fecha ao escolher — assim nenhuma tela
// perde largura só por pertencer a uma área. Espelha SECONDARY_ROUTES de components/AppShell.tsx:
// se um mudar, o outro precisa mudar junto (o ideal é o AppShell importar esta lista).
export const ROTAS_COM_PAINEL_FIXO: readonly string[] = ["/traffic", "/social", "/design", "/clients", "/crm", "/prospeccao"];

export function temPainelFixo(pathname: string): boolean {
  return ROTAS_COM_PAINEL_FIXO.some((r) => pathname === r || pathname.startsWith(r + "/"));
}

// ─── Funções ───────────────────────────────────────────────────────────────

function podeVerItem(item: ItemMenu, role: Role, herdado?: readonly Role[]): boolean {
  const papeis = item.papeis ?? herdado;
  return !papeis || papeis.includes(role);
}

/** O menu que ESTE papel vê: itens filtrados, seções filtradas, áreas vazias somem. */
export function menuDoPapel(role: Role, menu: readonly GrupoMenu[] = MENU): GrupoMenu[] {
  return menu
    .map((g) => ({
      ...g,
      itens: g.itens
        .filter((it) => podeVerItem(it, role))
        .map((it) => it.secoes
          ? {
              ...it,
              secoes: it.secoes
                .map((s) => ({ ...s, itens: s.itens.filter((sub) => podeVerItem(sub, role, it.papeis)) }))
                .filter((s) => s.itens.length > 0),
            }
          : it),
    }))
    .filter((g) => g.itens.length > 0);
}

/** A área tem o que mostrar no painel secundário (mais de uma tela, ou abas internas)? */
export function grupoTemPainel(g: GrupoMenu): boolean {
  return g.itens.length > 1 || g.itens.some((it) => (it.secoes?.length ?? 0) > 0);
}

function separar(href: string): { path: string; query: URLSearchParams } {
  const [path, q = ""] = href.split("?");
  return { path, query: new URLSearchParams(q) };
}

/**
 * Quanto `href` casa com a URL atual. -1 = não casa. Caminho mais comprido ganha (/traffic/budgets
 * vence /traffic; /settings/grupos vence /settings); empate é decidido pela query (?view=agenda vence
 * o /my-work puro).
 */
export function pontuarHref(href: string, pathname: string, busca: string | URLSearchParams = ""): number {
  const { path, query } = separar(href);
  const exato = pathname === path;
  const casaCaminho = path === "/" ? pathname === "/" : exato || pathname.startsWith(path + "/");
  if (!casaCaminho) return -1;
  const params = typeof busca === "string" ? new URLSearchParams(busca.replace(/^\?/, "")) : busca;
  let extras = 0;
  for (const [k, v] of query.entries()) {
    if (params.get(k) !== v) return -1;
    extras++;
  }
  return path.length * 10 + (exato ? 5 : 0) + extras;
}

export interface Casamento {
  grupo: GrupoMenu;
  item: ItemMenu;
}

/** Qual área e qual subtela correspondem à URL atual (entre as que o papel vê). */
export function casarRota(grupos: readonly GrupoMenu[], pathname: string, busca: string | URLSearchParams = ""): Casamento | null {
  let melhor: Casamento | null = null;
  let melhorNota = -1;
  for (const grupo of grupos) {
    for (const item of grupo.itens) {
      for (const href of [item.href, ...(item.tambemEm ?? [])]) {
        const nota = pontuarHref(href, pathname, busca);
        if (nota > melhorNota) { melhorNota = nota; melhor = { grupo, item }; }
      }
    }
  }
  return melhor;
}

/** Todas as rotas (href + endereços antigos) que o papel alcança pelo menu. */
export function rotasDoPapel(role: Role, menu: readonly GrupoMenu[] = MENU): Set<string> {
  const rotas = new Set<string>();
  for (const g of menuDoPapel(role, menu)) {
    for (const it of g.itens) {
      rotas.add(it.href);
      it.tambemEm?.forEach((r) => rotas.add(r));
      it.secoes?.forEach((s) => s.itens.forEach((sub) => { if (!sub.aba) rotas.add(sub.href); }));
    }
  }
  return rotas;
}

/** O papel alcança essa rota pelo menu? (Usado pra decidir redirecionamentos, ex.: /tarefas.) */
export function papelVe(role: Role, rota: string): boolean {
  return rotasDoPapel(role).has(rota);
}

// ─── Busca ⌘K ──────────────────────────────────────────────────────────────

export interface TelaBusca {
  id: string;
  titulo: string;
  /** Onde fica (ex.: "Conteúdo · Social Media") + descrição. */
  subtitulo: string;
  href: string;
  aba?: string;
  icone: LucideIcon;
  /** Texto normalizado usado no casamento (título, área, descrição, sinônimos). */
  texto: string;
}

export function normalizar(s: string | null | undefined): string {
  return (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Telas e abas que o papel pode abrir, achatadas para a busca. */
export function telasParaBusca(role: Role, menu: readonly GrupoMenu[] = MENU): TelaBusca[] {
  const out: TelaBusca[] = [];
  for (const g of menuDoPapel(role, menu)) {
    for (const it of g.itens) {
      const onde = it.rotulo === g.rotulo ? g.rotulo : `${g.rotulo} · ${it.rotulo}`;
      out.push({
        id: `tela-${it.id}`,
        // "Hoje" existe em mais de uma área (Meu Trabalho, Agente): na busca vai com o nome da área.
        titulo: it.rotulo === "Hoje" ? `${g.rotulo} — Hoje` : it.rotulo,
        subtitulo: [it.rotulo === g.rotulo ? null : g.rotulo, it.descricao].filter(Boolean).join(" · "),
        href: it.href,
        aba: it.aba,
        icone: it.icone,
        texto: normalizar([it.rotulo, g.rotulo, it.descricao, ...(it.termos ?? [])].join(" ")),
      });
      for (const s of it.secoes ?? []) {
        for (const sub of s.itens) {
          out.push({
            id: `tela-${sub.id}`,
            titulo: sub.rotulo,
            subtitulo: onde,
            href: sub.href,
            aba: sub.aba,
            icone: sub.icone,
            texto: normalizar([sub.rotulo, it.rotulo, g.rotulo, s.titulo, ...(sub.termos ?? [])].join(" ")),
          });
        }
      }
    }
  }
  return out;
}

// ─── Barra inferior do celular ─────────────────────────────────────────────

/** O que cada papel mais abre no celular (até 4; o 5º botão é "Mais", que abre o menu inteiro). */
const PRIORIDADE_MOBILE: Record<Role, readonly string[]> = {
  admin:     ["inicio", "trafego-pago", "social", "clientes"],
  manager:   ["inicio", "trafego-pago", "social", "clientes"],
  traffic:   ["inicio", "trafego-pago", "meu-trabalho-hoje", "meus-clientes"],
  social:    ["inicio", "social", "meu-trabalho-agenda", "meu-trabalho-hoje"],
  designer:  ["inicio", "designer", "meu-trabalho-hoje", "meu-trabalho-agenda"],
  comercial: ["crm", "tarefas-comercial", "processos"],
};

/** Rótulos curtos pro espaço apertado do celular. */
const ROTULO_CURTO: Record<string, string> = {
  "meu-trabalho-hoje": "Trabalho",
  "trafego-pago": "Tráfego",
  "social": "Social",
  "meus-clientes": "Clientes",
  "meu-trabalho-agenda": "Agenda",
};

export interface AtalhoMobile {
  id: string;
  rotulo: string;
  href: string;
  icone: LucideIcon;
}

export function atalhosMobile(role: Role, menu: readonly GrupoMenu[] = MENU): AtalhoMobile[] {
  const itens = menuDoPapel(role, menu).flatMap((g) => g.itens);
  const escolhidos = (PRIORIDADE_MOBILE[role] ?? [])
    .map((id) => itens.find((it) => it.id === id))
    .filter((it): it is ItemMenu => !!it);
  return (escolhidos.length > 0 ? escolhidos : itens).slice(0, 4).map((it) => ({
    id: it.id,
    rotulo: ROTULO_CURTO[it.id] ?? it.rotulo,
    href: it.href,
    icone: it.icone,
  }));
}
