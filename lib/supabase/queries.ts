/**
 * DÉBITO TÉCNICO — Service role bypass via typeof window
 *
 * Esta solução é TEMPORÁRIA. queries.ts usa supabaseAdmin (que
 * bypassa RLS) quando rodando server-side, e supabase (browser
 * client com session) quando rodando client-side.
 *
 * Riscos atuais:
 * - RLS deixa de ser defesa em profundidade nas 9 API routes que
 *   usam essas funções
 * - API routes precisam fazer filtro de role/auth manualmente
 * - typeof window é frágil em SSR/edge runtimes
 *
 * Plano de remoção: refatorar para receber SupabaseClient como
 * parâmetro explícito em cada função. Ver BACKLOG.
 *
 * Histórico:
 * - Implementado em hotfix/queries-server-context (27/Mai/2026)
 * - Causa: remoção da senha-mestra expôs que API routes nunca
 *   passaram contexto de auth pro Supabase. Sistema antigo com
 *   LocalSession mascarava esse problema.
 */
import { artesDaEntrega, entregaAtualPorCard } from "@/lib/conteudo/artes-da-entrega";
import { primeiraEntregaPorCard } from "@/lib/conteudo/arte-pronta";
import { supabase } from "./client";
import { supabaseAdmin } from "./server";
import { normalizarEtapa } from "@/lib/crm/etapas";
import { avisosDaPessoa } from "@/lib/notificacoes/lidas";
import { observacaoParaFicha, type LinhaCadastro, type ObservacaoCadastro } from "@/lib/onboarding/observacao-ficha";
import type {
  Client, Task, ContentCard, DesignRequest, AppNotification,
  TimelineEntry, ChatMessage, OnboardingItem,
  MoodEntry, MoodType, CreativeAsset, SocialProofEntry,
  Notice, QuinzReport, ClientAccess,
  TrafficRoutineCheck, ContentApproval,
  Role, CardAttachment, CsClientRule, CrmLead, CrmEstagio, CrmLeadActivity, CrmAtividadeTipo, CrmMeta,
} from "@/lib/types";

// No servidor (API routes), supabase browser client não tem session → RLS bloqueia tudo.
// supabaseAdmin usa service_role e bypassa RLS — correto para chamadas server-side.
// No browser, usa supabase normal com a session do usuário.
const db = typeof window !== "undefined" ? supabase : supabaseAdmin;

// SENHAS DE PLATAFORMA (facebookPassword, instagramPassword, googleAdsPassword)
// NÃO viajam mais pelo estado do Client. São lidas server-side via /api/client-vault/reveal
// quando admin clica em "mostrar senha". Isso previne:
//   - Senha ficar em memória do browser sem necessidade
//   - Supabase RLS leak hipotético (se RLS relaxar algum dia)
//   - Chance de vazamento via React DevTools / state inspection
// snakeToClient continua recebendo a coluna do banco mas DESCARTA o valor da senha.

// ═══════════════════════════════════════════════════════════
// CLIENTS
// ═══════════════════════════════════════════════════════════

function snakeToClient(row: Record<string, unknown>): Client {
  return {
    id: row.id as string,
    name: row.name as string,
    logo: (row.logo as string) ?? undefined,
    industry: (row.industry as string) ?? "Outro",
    monthlyBudget: Number(row.monthly_budget ?? 0),
    dailyBudget: row.daily_budget != null ? Number(row.daily_budget) : undefined,
    status: (row.status as Client["status"]) ?? "onboarding",
    active: (row.active as boolean) ?? true,
    churnedAt: (row.churned_at as string) ?? undefined,
    churnReason: (row.churn_reason as string) ?? undefined,
    attentionLevel: (row.attention_level as Client["attentionLevel"]) ?? "medium",
    statusMotivo: (row.status_motivo as string) ?? null,
    statusOrigem: (row.status_origem as Client["statusOrigem"]) ?? null,
    tags: (row.tags as string[]) ?? [],
    assignedTraffic: (row.assigned_traffic as string) ?? "",
    assignedSocial: (row.assigned_social as string) ?? "",
    assignedDesigner: (row.assigned_designer as string) ?? "",
    lastPostDate: (row.last_post_date as string) ?? undefined,
    joinDate: (row.join_date as string) ?? new Date().toISOString().slice(0, 10),
    createdAt: (row.created_at as string) ?? undefined,
    paymentMethod: (row.payment_method as Client["paymentMethod"]) ?? "pix",
    notes: (row.notes as string) ?? undefined,
    contractEnd: (row.contract_end as string) ?? undefined,
    toneOfVoice: (row.tone_of_voice as Client["toneOfVoice"]) ?? undefined,
    pausedAt: (row.paused_at as string) ?? null,
    pausedReason: (row.paused_reason as string) ?? null,
    pausedUntil: (row.paused_until as string) ?? null,
    currentHealthScore: row.current_health_score == null ? null : Number(row.current_health_score),
    currentHealthLevel: (row.current_health_level as Client["currentHealthLevel"]) ?? null,
    pausedBy: (row.paused_by as string) ?? null,
    driveLink: (row.drive_link as string) ?? undefined,
    instagramUser: (row.instagram_user as string) ?? undefined,
    postsThisMonth: (row.posts_this_month as number) ?? 0,
    postsGoal: (row.posts_goal as number) ?? 12,
    serviceType: (row.service_type as Client["serviceType"]) ?? "lone_growth",
    perfilConteudo: (row.perfil_conteudo as Client["perfilConteudo"]) ?? undefined,
    draftStatus: (row.draft_status as Client["draftStatus"]) ?? null,
    contactName: (row.contact_name as string) ?? undefined,
    contactRole: (row.contact_role as string) ?? undefined,
    idade: (row.idade as string) ?? undefined,
    nicho: (row.nicho as string) ?? undefined,
    faturamentoFaixa: (row.faturamento_faixa as string) ?? null,
    porteReceita: (row.porte_receita as string) ?? null,
    cnaePrincipal: (row.cnae_principal as string) ?? null,
    cnaeDescricao: (row.cnae_descricao as string) ?? null,
    situacaoCadastral: (row.situacao_cadastral as string) ?? null,
    receitaConsultadaEm: (row.receita_consultada_em as string) ?? null,
    razaoSocial: (row.razao_social as string) ?? undefined,
    nomeFantasia: (row.nome_fantasia as string) ?? undefined,
    cnpj: (row.cnpj as string) ?? undefined,
    endereco: (row.endereco as string) ?? undefined,
    enderecoRua: (row.endereco_rua as string) ?? undefined,
    enderecoNumero: (row.endereco_numero as string) ?? undefined,
    enderecoBairro: (row.endereco_bairro as string) ?? undefined,
    enderecoCidade: (row.endereco_cidade as string) ?? undefined,
    enderecoEstado: (row.endereco_estado as string) ?? undefined,
    enderecoCep: (row.endereco_cep as string) ?? undefined,
    emailCorporativo: (row.email_corporativo as string) ?? undefined,
    docContratoSocial: (row.doc_contrato_social as string) ?? undefined,
    docIdentidade: (row.doc_identidade as string) ?? undefined,
    docLogo: (row.doc_logo as string) ?? undefined,
    lastKanbanActivity: (row.last_kanban_activity as string) ?? undefined,
    campaignBriefing: (row.campaign_briefing as string) ?? undefined,
    fixedBriefing: (row.fixed_briefing as string) ?? undefined,
    agenteAtivo: (row.agente_ativo as boolean) ?? true,
    metaAdAccountId: (row.meta_ad_account_id as string) ?? undefined,
    metaAdAccountName: (row.meta_ad_account_name as string) ?? undefined,
    cpfCnpj: (row.cpf_cnpj as string) ?? undefined,
    birthDate: (row.birth_date as string) ?? undefined,
    phone: (row.phone as string) ?? undefined,
    companyPhone: (row.company_phone as string) ?? undefined,
    contactPhone: (row.contact_phone as string) ?? undefined,
    email: (row.email as string) ?? undefined,
    leadSource: (row.lead_source as Client["leadSource"]) ?? undefined,
    facebookLogin: (row.facebook_login as string) ?? undefined,
    // Senhas NÃO saem do banco pelo caminho do estado. Admin chama /api/client-vault/reveal quando precisar.
    facebookPassword: undefined,
    googleAdsLogin: (row.google_ads_login as string) ?? undefined,
    googleAdsPassword: undefined,
    instagramLogin: (row.instagram_login as string) ?? undefined,
    instagramPassword: undefined,
    budgetAlertPct: (row.budget_alert_pct as number) ?? undefined,
    firstValueDeliveredAt: (row.first_value_delivered_at as string) ?? undefined,
    activatedAt: (row.activated_at as string) ?? undefined,
    ttvDays: (row.ttv_days as number) ?? undefined,
    // Portal público
    publicReportToken: (row.public_report_token as string) ?? undefined,
    publicReportTokenCreatedAt: (row.public_report_token_created_at as string) ?? undefined,
    publicReportTokenRevokedAt: (row.public_report_token_revoked_at as string) ?? undefined,
    publicReportEnabled: (row.public_report_enabled as boolean) ?? false,
    whatsappTeamPhone: (row.whatsapp_team_phone as string) ?? undefined,
    // Ficha Viva (link do cliente)
    fichaVivaToken: (row.ficha_viva_token as string) ?? undefined,
    fichaVivaRaioxToken: (row.ficha_viva_raiox_token as string) ?? undefined,
    fichaVivaTokenCreatedAt: (row.ficha_viva_token_created_at as string) ?? undefined,
    fichaVivaTokenRevokedAt: (row.ficha_viva_token_revoked_at as string) ?? undefined,
    fichaVivaEnabled: (row.ficha_viva_enabled as boolean) ?? false,
  };
}

function clientToSnake(c: Partial<Client>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if (c.name !== undefined) row.name = c.name;
  if (c.logo !== undefined) row.logo = c.logo;
  if (c.industry !== undefined) row.industry = c.industry;
  if (c.monthlyBudget !== undefined) row.monthly_budget = c.monthlyBudget;
  if (c.status !== undefined) row.status = c.status;
  if (c.active !== undefined) row.active = c.active;
  if (c.churnedAt !== undefined) row.churned_at = c.churnedAt;
  if (c.churnReason !== undefined) row.churn_reason = c.churnReason;
  if (c.attentionLevel !== undefined) row.attention_level = c.attentionLevel;
  if (c.tags !== undefined) row.tags = c.tags;
  if (c.paymentMethod !== undefined) row.payment_method = c.paymentMethod;
  if (c.joinDate !== undefined) row.join_date = c.joinDate;
  if (c.contractEnd !== undefined) row.contract_end = c.contractEnd;
  if (c.lastPostDate !== undefined) row.last_post_date = c.lastPostDate;
  if (c.notes !== undefined) row.notes = c.notes;
  if (c.assignedTraffic !== undefined) row.assigned_traffic = c.assignedTraffic;
  if (c.assignedSocial !== undefined) row.assigned_social = c.assignedSocial;
  if (c.assignedDesigner !== undefined) row.assigned_designer = c.assignedDesigner;
  if (c.toneOfVoice !== undefined) row.tone_of_voice = c.toneOfVoice;
  if (c.driveLink !== undefined) row.drive_link = c.driveLink;
  if (c.instagramUser !== undefined) row.instagram_user = c.instagramUser;
  if (c.postsThisMonth !== undefined) row.posts_this_month = c.postsThisMonth;
  if (c.postsGoal !== undefined) row.posts_goal = c.postsGoal;
  if (c.serviceType !== undefined) row.service_type = c.serviceType;
  if (c.perfilConteudo !== undefined) row.perfil_conteudo = c.perfilConteudo;
  if (c.draftStatus !== undefined) row.draft_status = c.draftStatus;
  if (c.contactName !== undefined) row.contact_name = c.contactName;
  if (c.contactRole !== undefined) row.contact_role = c.contactRole;
  if (c.idade !== undefined) row.idade = c.idade;
  if (c.nicho !== undefined) row.nicho = c.nicho;
  if (c.faturamentoFaixa !== undefined) row.faturamento_faixa = c.faturamentoFaixa;
  if (c.razaoSocial !== undefined) row.razao_social = c.razaoSocial;
  if (c.nomeFantasia !== undefined) row.nome_fantasia = c.nomeFantasia;
  if (c.cnpj !== undefined) row.cnpj = c.cnpj;
  if (c.endereco !== undefined) row.endereco = c.endereco;
  if (c.companyPhone !== undefined) row.company_phone = c.companyPhone;
  if (c.contactPhone !== undefined) row.contact_phone = c.contactPhone;
    if (c.enderecoRua !== undefined) row.endereco_rua = c.enderecoRua;
  if (c.enderecoNumero !== undefined) row.endereco_numero = c.enderecoNumero;
  if (c.enderecoBairro !== undefined) row.endereco_bairro = c.enderecoBairro;
  if (c.enderecoCidade !== undefined) row.endereco_cidade = c.enderecoCidade;
  if (c.enderecoEstado !== undefined) row.endereco_estado = c.enderecoEstado;
  if (c.enderecoCep !== undefined) row.endereco_cep = c.enderecoCep;
  if (c.emailCorporativo !== undefined) row.email_corporativo = c.emailCorporativo;
  if (c.docContratoSocial !== undefined) row.doc_contrato_social = c.docContratoSocial;
  if (c.docIdentidade !== undefined) row.doc_identidade = c.docIdentidade;
  if (c.docLogo !== undefined) row.doc_logo = c.docLogo;
  if (c.lastKanbanActivity !== undefined) row.last_kanban_activity = c.lastKanbanActivity;
  if (c.campaignBriefing !== undefined) row.campaign_briefing = c.campaignBriefing;
  if (c.fixedBriefing !== undefined) row.fixed_briefing = c.fixedBriefing;
  if (c.metaAdAccountId !== undefined) row.meta_ad_account_id = c.metaAdAccountId;
  if (c.metaAdAccountName !== undefined) row.meta_ad_account_name = c.metaAdAccountName;
  if (c.cpfCnpj !== undefined) row.cpf_cnpj = c.cpfCnpj;
  if (c.birthDate !== undefined) row.birth_date = c.birthDate;
  if (c.phone !== undefined) row.phone = c.phone;
  if (c.email !== undefined) row.email = c.email;
  if (c.leadSource !== undefined) row.lead_source = c.leadSource;
  if (c.facebookLogin !== undefined) row.facebook_login = c.facebookLogin;
  // Senhas NÃO são escritas via updateClientDb (que roda no browser sem o VAULT_KEY).
  // Admin edita via /api/client-vault/update que faz encrypt server-side antes de persistir.
  // Se alguém tentar burlar passando facebookPassword, é ignorado (defense in depth).
  if (c.googleAdsLogin !== undefined) row.google_ads_login = c.googleAdsLogin;
  // google_ads_password: via /api/client-vault/update
  if (c.instagramLogin !== undefined) row.instagram_login = c.instagramLogin;
  // instagram_password: via /api/client-vault/update
  return row;
}

// SEGURANÇA — colunas que NÃO vão nas LISTAS (carregadas em massa em TODO browser logado).
// Tirar daqui: tokens de acesso público (dão acesso sem login à ficha/portal do cliente),
// logins/senhas de plataforma, e PII sensível (cpf, endereço, docs, nascimento, pix, telefone
// financeiro). Quem precisa desses campos (tela de detalhe do cliente, aprovação de cadastro)
// puxa o registro COMPLETO, 1 cliente por vez, por rota gated no servidor (fetchClientById /
// fetchDraftClientsFull → /api/clients/[id]). Allowlist é fail-safe: coluna nova só aparece na
// lista se for adicionada aqui de propósito.
const CLIENT_LEAN_COLS = [
  "id", "name", "logo", "logo_url", "doc_logo", "industry", "nicho", "monthly_budget", "daily_budget",
  "status", "status_motivo", "status_origem", "active", "churned_at", "churn_reason", "attention_level", "tags",
  "assigned_traffic", "assigned_social", "assigned_designer", "last_post_date", "join_date", "created_at",
  "updated_at", "payment_method", "notes", "contract_end", "tone_of_voice", "drive_link", "instagram_user",
  "paused_at", "paused_reason", "paused_until", "paused_by",
  "posts_this_month", "posts_goal", "service_type", "perfil_conteudo", "draft_status", "contact_name",
  "contact_role", "razao_social", "nome_fantasia", "cnpj", "email", "email_corporativo", "phone",
  // Dado público da Receita. A faixa de faturamento NÃO entra na lista magra: vem só pela ficha completa.
  "porte_receita", "cnae_principal", "cnae_descricao", "situacao_cadastral", "receita_consultada_em",
  "company_phone", "contact_phone",
  "last_kanban_activity", "campaign_briefing", "fixed_briefing", "agente_ativo", "meta_ad_account_id",
  "meta_ad_account_name", "lead_source", "budget_alert_pct", "first_value_delivered_at",
  "activated_at", "ttv_days", "public_report_enabled", "ficha_viva_enabled", "whatsapp_team_phone",
  "whatsapp_group_jid", "whatsapp_group_name", "portal_welcome_message", "brand_color", "fb_page_id",
  "ig_business_account_id", "ig_public_username", "ig_username_cache", "current_health_level",
  "current_health_score", "health_computed_at", "last_client_msg_at",
].join(",");

// Clientes ATIVOS (carteira atual). Ex-clientes (active=false) ficam de fora de
// toda a operação — listagens, /social, automação que lê o estado do app.
// Arquivados são carregados sob demanda por fetchChurnedClients (view de arquivados / métricas).
// 24/10/2026 (auditoria 3.11): erro de leitura LANÇA. Devolver [] fazia a carteira aparecer como
// "Nenhum cliente" — falha com cara de verdade. Quem chama decide como mostrar a falha.
export async function fetchClients(): Promise<Client[]> {
  const { data, error } = await db.from("clients").select(CLIENT_LEAN_COLS).is("draft_status", null).neq("active", false).order("name");
  if (error) { console.error("[DB] fetchClients:", error); throw error; }
  const clientes = (data ?? []).map((r) => snakeToClient(r as unknown as Record<string, unknown>));
  return completarDriveLink(clientes);
}

// clients.drive_link estava vazio em 52 de 52 clientes (14/09) — todo pedido de arte abria com o aviso
// "sem pasta Drive" mesmo com Drive/Figma cadastrados em client_brand_assets. O link de marca vale
// como Drive do cliente (Drive primeiro, Figma depois). Falha aqui não derruba a lista.
async function completarDriveLink(clientes: Client[]): Promise<Client[]> {
  const semLink = clientes.filter((c) => !c.driveLink).map((c) => c.id);
  if (!semLink.length) return clientes;
  const { data, error } = await db.from("client_brand_assets").select("client_id, tipo, url").in("client_id", semLink).in("tipo", ["link_drive", "link_figma"]).order("created_at", { ascending: false });
  if (error || !data?.length) return clientes;
  const link = new Map<string, string>();
  for (const tipo of ["link_drive", "link_figma"]) for (const r of data) if (r.tipo === tipo && !link.has(r.client_id as string)) link.set(r.client_id as string, r.url as string);
  return clientes.map((c) => (!c.driveLink && link.has(c.id) ? { ...c, driveLink: link.get(c.id) } : c));
}

/** Quem cuida de cada cliente da carteira, sem o resto da ficha: a tela confere de tempos em tempos (25/11/2026). */
export async function fetchEquipeDaCarteira(): Promise<{ id: string; assignedTraffic: string; assignedSocial: string; assignedDesigner: string }[]> {
  const { data, error } = await db.from("clients").select("id, assigned_traffic, assigned_social, assigned_designer").is("draft_status", null).neq("active", false);
  if (error) { console.error("[DB] fetchEquipeDaCarteira:", error); throw error; }
  return (data ?? []).map((r) => ({
    id: r.id as string, assignedTraffic: (r.assigned_traffic as string) ?? "",
    assignedSocial: (r.assigned_social as string) ?? "", assignedDesigner: (r.assigned_designer as string) ?? "",
  }));
}

// Ex-clientes (churned). Para a aba "Arquivados" e métricas de carteira. Erro lança (mesma razão
// de fetchClients): "Nenhum cliente arquivado" só quando o banco respondeu que não há nenhum.
export async function fetchChurnedClients(): Promise<Client[]> {
  const { data, error } = await db.from("clients").select(CLIENT_LEAN_COLS).is("draft_status", null).eq("active", false).order("churned_at", { ascending: false });
  if (error) { console.error("[DB] fetchChurnedClients:", error); throw error; }
  return (data ?? []).map((r) => snakeToClient(r as unknown as Record<string, unknown>));
}

// Rascunhos (cadastros em onboarding, pré-aprovação). Lista fica MAGRA; a tela de aprovação
// puxa os campos completos via fetchDraftClientsFull (gated, server).
export async function fetchDraftClients(): Promise<Client[]> {
  const { data, error } = await db.from("clients").select(CLIENT_LEAN_COLS).not("draft_status", "is", null).order("created_at", { ascending: false });
  if (error) { console.error("[DB] fetchDraftClients:", error); throw error; }
  return (data ?? []).map((r) => snakeToClient(r as unknown as Record<string, unknown>));
}

// COMPLETO — 1 cliente. SÓ server (service_role). Usado pela rota gated /api/clients/[id] pra
// alimentar a tela de detalhe (form Dados, cards de link público). Senhas continuam fora (snakeToClient
// as descarta; admin revela via /api/client-vault/reveal).
export async function fetchClientById(id: string): Promise<Client | null> {
  const { data, error } = await supabaseAdmin.from("clients").select("*").eq("id", id).maybeSingle();
  if (error) { console.error("[DB] fetchClientById:", error); return null; }
  return data ? snakeToClient(data) : null;
}

// A observação que o CLIENTE escreveu no link de cadastro (client_onboarding_submissions.notes), para a
// aba Admin da ficha — separada das notas internas (`clients.notes`). SÓ server (service_role).
// Lança no erro: a ficha diz "não consegui ler", nunca "o cliente não escreveu nada" (25/10/2026).
export async function fetchObservacaoCadastro(clientId: string): Promise<{ observacao: ObservacaoCadastro | null; temCadastro: boolean }> {
  const { data, error } = await supabaseAdmin.from("client_onboarding_submissions")
    .select("notes, status, submitted_at, created_at")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw new Error(error.message);
  const linhas = (data ?? []) as unknown as LinhaCadastro[];
  return { observacao: observacaoParaFicha(linhas), temCadastro: linhas.length > 0 };
}

// COMPLETO — rascunhos. SÓ server (service_role). Alimenta a tela de aprovação de cadastro.
export async function fetchDraftClientsFull(): Promise<Client[]> {
  const { data, error } = await supabaseAdmin.from("clients").select("*").not("draft_status", "is", null).order("created_at", { ascending: false });
  if (error) { console.error("[DB] fetchDraftClientsFull:", error); throw error; }
  return (data ?? []).map(snakeToClient);
}

export async function insertClient(client: Omit<Client, "id"> & { id?: string }): Promise<{ id: string }> {
  const row = clientToSnake(client as Partial<Client>);
  row.join_date = client.joinDate ?? new Date().toISOString().slice(0, 10);
  const { data, error } = await db.from("clients").insert(row).select("id").single();
  if (error) { console.error("[DB] insertClient:", error); throw error; }
  return { id: data.id as string };
}

export async function updateClientDb(id: string, updates: Partial<Client>): Promise<void> {
  const { authedFetch } = await import("@/lib/supabase/authed-fetch");
  const res = await authedFetch("/api/clients/update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, ...updates }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    console.error("[DB] updateClient:", data.error ?? `HTTP ${res.status}`);
    throw new Error(data.error || `Falha ao salvar cliente (HTTP ${res.status})`);
  }
}

// ═══════════════════════════════════════════════════════════
// TASKS
// ═══════════════════════════════════════════════════════════

function snakeToTask(row: Record<string, unknown>): Task {
  return {
    id: row.id as string,
    title: row.title as string,
    clientId: (row.client_id as string) ?? "",
    clientName: (row.client_name as string) ?? "",
    assignedTo: row.assigned_to as string,
    role: row.role as Task["role"],
    status: row.status as Task["status"],
    priority: row.priority as Task["priority"],
    startDate: (row.start_date as string) ?? undefined,
    dueDate: (row.due_date as string) ?? undefined,
    description: (row.description as string) ?? undefined,
    createdBy: (row.created_by as string) ?? undefined,
    workStartedAt: (row.work_started_at as string) ?? undefined,
    totalTimeSpentMs: (row.total_time_spent_ms as number) ?? 0,
  };
}

export async function fetchTasks(): Promise<Task[]> {
  const { data, error } = await db.from("tasks").select("*").order("created_at", { ascending: false });
  // 25/10/2026 (auditoria 13.4/6.4): leitura que falha LANÇA. Devolver [] fazia a lista dizer "Nenhuma tarefa em
  // aberto" e o Hoje dizer "Tudo em dia!" — falha com cara de dia tranquilo. Quem chama decide como mostrar.
  if (error) { console.error("[DB] fetchTasks:", error); throw new Error(`Não consegui ler as tarefas (${error.message}).`); }
  return (data ?? []).map(snakeToTask);
}

export async function insertTask(task: Omit<Task, "id">): Promise<{ id: string }> {
  const { authedFetch } = await import("@/lib/supabase/authed-fetch");
  const res = await authedFetch("/api/tasks/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(task),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) { console.error("[DB] insertTask:", data); throw new Error(data.error || "Falha ao criar tarefa"); }
  return { id: data.id as string };
}

export async function updateTaskDb(id: string, updates: Partial<Task>): Promise<void> {
  const { authedFetch } = await import("@/lib/supabase/authed-fetch");
  const res = await authedFetch("/api/tasks/update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, ...updates }),
  });
  if (!res.ok) console.error("[DB] updateTask: HTTP", res.status);
}

// ═══════════════════════════════════════════════════════════
// CONTENT CARDS
// ═══════════════════════════════════════════════════════════

export function snakeToContentCard(row: Record<string, unknown>): ContentCard {
  return {
    id: row.id as string,
    title: row.title as string,
    clientId: row.client_id as string,
    clientName: row.client_name as string,
    socialMedia: (row.social_media as string) ?? "",
    status: (row.status as ContentCard["status"]) ?? "ideas",
    priority: (row.priority as ContentCard["priority"]) ?? "medium",
    format: (row.format as string) ?? "",
    platform: (row.platform as ContentCard["platform"]) ?? undefined,
    dueDate: (row.due_date as string) ?? undefined,
    dueTime: (row.due_time as string) ?? undefined,
    briefing: (row.briefing as string) ?? undefined,
    caption: (row.caption as string) ?? undefined,
    hashtags: (row.hashtags as string) ?? undefined,
    imageUrl: (row.image_url as string) ?? undefined,
    createdAt: (row.created_at as string) ?? undefined,
    archivedAt: (row.archived_at as string) ?? undefined,
    observations: (row.observations as string) ?? undefined,
    statusChangedAt: (row.status_changed_at as string) ?? undefined,
    columnEnteredAt: (row.column_entered_at as Record<string, string>) ?? undefined,
    designRequestId: (row.design_request_id as string) ?? undefined,
    designerDeliveredAt: (row.designer_delivered_at as string) ?? undefined,
    designerDeliveredBy: (row.designer_delivered_by as string) ?? undefined,
    socialConfirmedAt: (row.social_confirmed_at as string) ?? undefined,
    socialConfirmedBy: (row.social_confirmed_by as string) ?? undefined,
    clientApprovedAt: (row.client_approved_at as string) ?? undefined,
    nonDeliveryReason: (row.non_delivery_reason as string) ?? undefined,
    nonDeliveryReportedBy: (row.non_delivery_reported_by as string) ?? undefined,
    nonDeliveryReportedAt: (row.non_delivery_reported_at as string) ?? undefined,
    workStartedAt: (row.work_started_at as string) ?? undefined,
    totalTimeSpentMs: (row.total_time_spent_ms as number) ?? 0,
    publishVerifiedAt: (row.publish_verified_at as string) ?? undefined,
    publishVerifiedBy: (row.publish_verified_by as string) ?? undefined,
    igMediaId: (row.ig_media_id as string) ?? undefined,
    igPermalink: (row.ig_permalink as string) ?? undefined,
    alteracaoPendenteEm: (row.alteracao_pendente_em as string) ?? undefined,
    alteracaoMotivo: (row.alteracao_motivo as string) ?? undefined,
    blockedReason: (row.blocked_reason as string) ?? undefined,
    blockedBy: (row.blocked_by as string) ?? undefined,
    blockedAt: (row.blocked_at as string) ?? undefined,
    scheduledAt: (row.scheduled_at as string) ?? undefined,
    requestedByTraffic: (row.requested_by_traffic as string) ?? undefined,
    trafficSuggestion: (row.traffic_suggestion as string) ?? undefined,
  };
}

export async function fetchContentCards(filter?: { socialMedia?: string; archived?: boolean }): Promise<ContentCard[]> {
  // A LISTA DE ARQUIVADAS ORDENA POR QUANDO FOI ARQUIVADA, não por quando o card nasceu.
  // Ordenar por created_at fazia um card antigo arquivado HOJE aparecer embaixo de um card novo
  // arquivado semana passada — e quem arquivou sem querer procura o item no topo, não no meio de
  // uma lista de 200. Foi o "aparece um arquivado semana passada na frente dos recentes".
  const campoOrdem = filter?.archived ? "archived_at" : "created_at";
  let query = db.from("content_cards").select("*").order(campoOrdem, { ascending: false });
  if (filter?.socialMedia) query = query.eq("social_media", filter.socialMedia);
  // Por padrão o board mostra só demandas ativas. archived=true traz só as arquivadas (tela "Arquivadas").
  query = filter?.archived ? query.not("archived_at", "is", null) : query.is("archived_at", null);
  // 25/10/2026 (onda 5 do erro recuperável): leitura que falha LANÇA — cards, comentários ou anexos. Devolver []
  // fazia o raio-x dizer "nada travado" e o quadro abrir vazio (ou sem as artes, ou sem os comentários) como se
  // fosse verdade. Quem chama decide como mostrar a falha (rota: 503; rotina: ok:false).
  // Arquivadas: só as mais recentes (uma página) — a lista inteira tem milhares.
  const linhas = await paginas(query.order("id") as unknown as Consulta, "os cards", filter?.archived ? 1 : undefined);
  return completarCards(linhas.map(snakeToContentCard));
}

const PAGINA = 1000; // teto padrão do PostgREST: sem página, a linha 1001 some calada (25/11/2026, Onda 3, 3.10)
let maiorPagina = 0;
type Consulta = { range: (de: number, ate: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> };

/** Todas as páginas de uma consulta ordenada por algo único. Falha LANÇA: meia lista não é a lista. */
async function paginas(consulta: Consulta, oQue: string, max = 50): Promise<Record<string, unknown>[]> {
  const linhas = new Map<unknown, Record<string, unknown>>(); // por id: linha nova no meio da leitura empurra a página e repetiria
  let de = 0;
  for (let n = 0; n < max; n++) {
    const { data, error } = await consulta.range(de, de + PAGINA - 1);
    if (error) { console.error(`[DB] ler ${oQue}:`, error.message); throw new Error(`Não consegui ler ${oQue} (${error.message}).`); }
    for (const l of (data ?? []) as Record<string, unknown>[]) linhas.set(l.id, l);
    const vieram = data?.length ?? 0;
    de += vieram;
    // Fim = página menor que a maior já vista. Comparar com 1000 pararia na 1ª se o teto do servidor fosse menor (250, 500…).
    if (vieram < maiorPagina || !vieram) break;
    maiorPagina = vieram;
  }
  return [...linhas.values()];
}

/** As linhas de uma tabela filha, em lotes de 60 cards: `in.(…)` longo estourava o header do PostgREST (502, 15/09). */
async function dosCards(ids: string[], montar: (lote: string[]) => Consulta, oQue: string) {
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < ids.length; i += 60) out.push(...await paginas(montar(ids.slice(i, i + 60)), oQue));
  return out;
}

/** Comentários e artes de cada card. Usado no quadro e no card aberto por link (arquivado inclusive — 3.8). */
export async function completarCards(cards: ContentCard[]): Promise<ContentCard[]> {
  if (!cards.length) return cards;
  const ids = cards.map((c) => c.id);
  const porId = new Map(cards.map((c) => [c.id, c]));
  // Comentários e artes ao mesmo tempo: o quadro busca isto a cada 20 s.
  const [comentarios, artes, entregas] = await Promise.all([dosCards(ids, (lote) => db.from("card_comments").select("*").in("card_id", lote).order("created_at").order("id") as unknown as Consulta, "os comentários dos cards"),
    // Falha na leitura das artes também lança: card sem as artes parecia "sem entrega" na fila do designer.
    dosCards(ids, (lote) => db.from("card_attachments").select("id, card_id, url, path, position, created_at, tipo, delivery_id").in("card_id", lote)
      .order("position", { ascending: true }).order("id") as unknown as Consulta, "as artes dos cards"),
    // Qual versão vale (Onda 4, 4.2): pelos anexos não dá para saber (reentrega e entrega por link não mudam a data deles).
    dosCards(ids, (lote) => db.from("creative_deliveries").select("id, card_id, version, status, delivered_at").in("card_id", lote)
      .order("id") as unknown as Consulta, "as entregas dos cards")]);
  for (const c of comentarios) {
    const card = porId.get(c.card_id as string);
    if (card) (card.comments ??= []).push({ id: c.id as string, author: c.author as string, role: (c.role as Role) ?? "social", text: c.text as string, createdAt: c.created_at as string });
  }
  for (const a of artes) {
    const card = porId.get(a.card_id as string);
    if (card) (card.cardAttachments ??= []).push(a as unknown as CardAttachment);
  }
  const versoes = entregas as unknown as { id: string; card_id: string; version: number; status: string; delivered_at: string }[];
  const atual = entregaAtualPorCard(versoes.filter((e) => e.status === "entregue"));
  const primeira = primeiraEntregaPorCard(versoes);
  // Capa = 1ª arte da entrega atual; sem nenhuma, o 1º anexo (pode ser referência: não prova arte pronta).
  for (const card of cards) {
    const lista = card.cardAttachments;
    card.entregaAtualId = atual.get(card.id) ?? null;
    card.primeiraEntregaEm = primeira.get(card.id) ?? null;
    if (!lista?.length) continue;
    const artes = artesDaEntrega(lista, card.entregaAtualId, card.imageUrl).artes;
    card.imageUrl = artes[0]?.url ?? (card.imageUrl || lista[0].url);
  }
  return cards;
}

export async function insertContentCard(card: Omit<ContentCard, "id">): Promise<{ id: string }> {
  const { authedFetch } = await import("@/lib/supabase/authed-fetch");
  const res = await authedFetch("/api/content-cards/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(card),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) { console.error("[DB] insertContentCard:", data); throw new Error(data.error || "Falha ao criar card"); }
  return { id: data.id as string };
}

export async function updateContentCardDb(id: string, updates: Record<string, unknown>): Promise<{ error: Error | null }> {
  if (Object.keys(updates).length === 0) return { error: null };
  const { authedFetch } = await import("@/lib/supabase/authed-fetch");
  const res = await authedFetch("/api/content-cards/update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, ...updates }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const err = new Error(data.error || `HTTP ${res.status}`);
    console.error("[DB] updateContentCard:", err.message);
    return { error: err };
  }
  return { error: null };
}

// ═══════════════════════════════════════════════════════════
// DESIGN REQUESTS
// ═══════════════════════════════════════════════════════════

export function snakeToDesignRequest(row: Record<string, unknown>): DesignRequest {
  return {
    id: row.id as string,
    title: row.title as string,
    clientId: row.client_id as string,
    clientName: row.client_name as string,
    requestedBy: row.requested_by as string,
    priority: (row.priority as DesignRequest["priority"]) ?? "medium",
    status: (row.status as DesignRequest["status"]) ?? "queued",
    format: (row.format as string) ?? "",
    briefing: (row.briefing as string) ?? "",
    attachments: (row.attachments as string[]) ?? [],
    contentCardId: (row.content_card_id as string) ?? undefined,
    deadline: (row.deadline as string) ?? undefined,
    createdAt: (row.created_at as string) ?? undefined,
    designerNote: (row.designer_note as string) ?? undefined,
    assignedDesigner: (row.assigned_designer as string) ?? undefined,
    briefingIa: (row.briefing_ia as string) ?? undefined,
    origem: (row.origem as string) ?? undefined,
    parentAdId: (row.parent_ad_id as string) ?? null,
    variavel: (row.variavel as string) ?? null,
  };
}

export async function fetchDesignRequests(filter?: { assignedSocialClients?: string[]; historico?: boolean }): Promise<DesignRequest[]> {
  let query = db.from("design_requests").select("*").order("created_at", { ascending: false });
  if (filter?.assignedSocialClients?.length) query = query.in("client_id", filter.assignedSocialClients);
  // RECORTE (16/09): 789 demandas, 783 concluídas, TODAS iam no payload de toda tela a cada 20 s
  // (971 KB de 1,2 MB — briefing + briefing IA + anexos de coisa entregue em junho). O quadro
  // mostra as abertas e o que foi concluído nos últimos 30 dias; histórico completo só quem pedir.
  if (!filter?.historico) {
    const desde = new Date(Date.now() - 30 * 86_400_000).toISOString();
    query = query.or(`status.neq.done,updated_at.gte.${desde}`);
  }
  // 25/10/2026 (onda 5): lança como fetchContentCards — vem no mesmo pacote do quadro (/api/data/content), e []
  // fazia o polling apagar a fila do designer no meio do trabalho.
  return (await paginas(query.order("id") as unknown as Consulta, "os pedidos de arte")).map(snakeToDesignRequest);
}

export async function insertDesignRequest(req: Omit<DesignRequest, "id">): Promise<{ id: string }> {
  const { authedFetch } = await import("@/lib/supabase/authed-fetch");
  const res = await authedFetch("/api/design-requests/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
  });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) { console.error("[DB] insertDesignRequest:", data); throw new Error(data.error || "Falha ao criar demanda"); }
  return { id: data.id as string };
}

export async function updateDesignRequestDb(id: string, updates: Partial<DesignRequest>): Promise<{ error: Error | null }> {
  const { authedFetch } = await import("@/lib/supabase/authed-fetch");
  const res = await authedFetch("/api/design-requests/update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, ...updates }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const err = new Error(data.error || `HTTP ${res.status}`);
    console.error("[DB] updateDesignRequest:", err.message);
    return { error: err };
  }
  return { error: null };
}

// ═══════════════════════════════════════════════════════════
// NOTIFICATIONS
// ═══════════════════════════════════════════════════════════

// forUser = nome do colaborador logado. Retorna as GLOBAIS (target_user null) + as direcionadas A ELE.
// Sem forUser (compat) → todas. Assim uma notificação de "nova tarefa pro Pedro" só chega ao Pedro.
//
// FALHA ≠ VAZIO (24/10/2026, auditoria 4.11): a leitura que falhava devolvia [] e o sino mostrava "Tudo
// em dia". `lerNotificacoes` devolve o erro; a rota do sino responde 503 e a tela diz que não carregou.
// `fetchNotifications` continua devolvendo [] na falha só para a carga geral do AppState (que não pode cair).
export async function lerNotificacoes(forUser?: string): Promise<{ ok: true; notifications: AppNotification[] } | { ok: false; erro: string }> {
  let q = db.from("notifications").select("*").order("created_at", { ascending: false }).limit(50);
  if (forUser) q = q.or(`target_user.is.null,target_user.eq.${forUser}`);
  const { data, error } = await q;
  if (error) { console.error("[DB] lerNotificacoes:", error); return { ok: false, erro: error.message }; }
  return { ok: true, notifications: (data ?? []).map(linhaParaAviso) };
}

export async function fetchNotifications(forUser?: string): Promise<AppNotification[]> {
  const r = await lerNotificacoes(forUser);
  return r.ok ? r.notifications : [];
}

function linhaParaAviso(row: Record<string, unknown>): AppNotification {
  return {
    id: row.id as string,
    type: (row.type as AppNotification["type"]) ?? "system",
    title: row.title as string,
    body: (row.body as string) ?? "",
    clientId: (row.client_id as string) ?? undefined,
    cardId: (row.card_id as string) ?? undefined,
    read: (row.read as boolean) ?? false,
    createdAt: row.created_at as string,
    falar: row.falar === true,
    avisoId: (row.aviso_id as string) ?? undefined,
    paraMim: row.target_user != null,
  };
}

/** Devolve a linha criada — a tela precisa dela pra TROCAR o item otimista pelo real. Sem isso o
 *  temporário (id "temp-…") nunca casa com o id do banco: fica preso no topo da lista pra sempre
 *  e ainda duplica o aviso que volta na próxima leitura. */
export async function insertNotification(n: { type: string; title: string; body?: string; clientId?: string; cardId?: string; read?: boolean }): Promise<AppNotification | null> {
  const { data, error } = await db.from("notifications").insert({
    type: n.type, title: n.title, body: n.body,
    client_id: n.clientId, card_id: n.cardId ?? null, read: false,
  }).select("*").maybeSingle();
  if (error) { console.error("[DB] insertNotification:", error); return null; }
  if (!data) return null;
  const row = data as Record<string, unknown>;
  return {
    id: row.id as string,
    type: (row.type as AppNotification["type"]) ?? "system",
    title: row.title as string,
    body: (row.body as string) ?? "",
    clientId: (row.client_id as string) ?? undefined,
    cardId: (row.card_id as string) ?? undefined,
    read: (row.read as boolean) ?? false,
    createdAt: row.created_at as string,
  };
}

export async function markNotificationReadDb(id: string): Promise<void> {
  const { error } = await db.from("notifications").update({ read: true }).eq("id", id);
  if (error) console.error("[DB] markNotificationRead:", error);
}

/**
 * Marca (lida = true) ou desmarca (o "Desfazer") SÓ os avisos pedidos, e só os que esta pessoa vê:
 * os dela e os do time todo (lib/notificacoes/lidas.ts). Até 21/10/2026 o "Marcar todas como lidas"
 * gravava em toda linha não lida da tabela — limpava o sino do time inteiro. Devolve o erro em vez
 * de engolir: falha não pode parecer que marcou.
 */
export async function marcarAvisosLidosDb(ids: string[], quem: string | null, lida: boolean): Promise<{ error: string | null; marcados: string[] }> {
  if (!ids.length) return { error: null, marcados: [] };
  const { data, error } = await db.from("notifications").select("id, target_user").in("id", ids);
  if (error) { console.error("[DB] marcarAvisosLidos (leitura):", error.message); return { error: error.message, marcados: [] }; }
  const permitidos = avisosDaPessoa((data ?? []) as { id: string; target_user: string | null }[], quem);
  if (!permitidos.length) return { error: null, marcados: [] };
  const { error: errUp } = await db.from("notifications").update({ read: lida }).in("id", permitidos);
  if (errUp) { console.error("[DB] marcarAvisosLidos:", errUp.message); return { error: errUp.message, marcados: [] }; }
  return { error: null, marcados: permitidos };
}

// ═══════════════════════════════════════════════════════════
// TIMELINE ENTRIES
// ═══════════════════════════════════════════════════════════

export async function fetchTimeline(): Promise<Record<string, TimelineEntry[]>> {
  const { data, error } = await db.from("timeline_entries").select("*").order("created_at", { ascending: false }).limit(500);
  if (error) { console.error("[DB] fetchTimeline:", error); return {}; }
  const result: Record<string, TimelineEntry[]> = {};
  for (const row of data ?? []) {
    const entry: TimelineEntry = {
      id: row.id as string,
      clientId: row.client_id as string,
      type: row.type as TimelineEntry["type"],
      actor: row.actor as string,
      description: row.description as string,
      timestamp: row.timestamp as string,
    };
    if (!result[entry.clientId]) result[entry.clientId] = [];
    result[entry.clientId].push(entry);
  }
  return result;
}

export async function insertTimelineEntry(entry: Omit<TimelineEntry, "id">): Promise<void> {
  const { error } = await db.from("timeline_entries").insert({
    client_id: entry.clientId,
    type: entry.type,
    actor: entry.actor,
    description: entry.description,
    timestamp: entry.timestamp,
  });
  if (error) console.error("[DB] insertTimelineEntry:", error);
}

// ═══════════════════════════════════════════════════════════
// CLIENT CHATS
// ═══════════════════════════════════════════════════════════

export async function fetchClientChats(): Promise<Record<string, ChatMessage[]>> {
  const { data, error } = await db.from("client_chats").select("*").order("created_at");
  if (error) { console.error("[DB] fetchClientChats:", error); return {}; }
  const result: Record<string, ChatMessage[]> = {};
  for (const row of data ?? []) {
    const clientId = row.client_id as string;
    if (!result[clientId]) result[clientId] = [];
    result[clientId].push({
      id: row.id as string,
      user: row.user as string,
      text: row.text as string,
      timestamp: row.timestamp as string,
    });
  }
  return result;
}

export async function insertClientChatMessage(clientId: string, user: string, text: string): Promise<void> {
  // timeZone SP explícito: sem isso, se rodar no servidor (VPS UTC) o horário sai 3h adiantado.
  const timestamp = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const { error } = await db.from("client_chats").insert({
    client_id: clientId, user, text, timestamp,
  });
  if (error) console.error("[DB] insertClientChat:", error);
}

// (Chat Interno — global_chat — saiu na Leva 5a: sem tela desde a Leva 1. A tabela fica.)

// ═══════════════════════════════════════════════════════════
// ONBOARDING ITEMS
// ═══════════════════════════════════════════════════════════

export async function fetchOnboardingItems(): Promise<Record<string, OnboardingItem[]>> {
  try { return await lerOnboardingItems(); } catch { return {}; }
}

/** Como `fetchOnboardingItems`, mas a falha LANÇA: erro de leitura não é "0 etapas" (Onda 2, 2.11). */
export async function lerOnboardingItems(): Promise<Record<string, OnboardingItem[]>> {
  const { data, error } = await db.from("onboarding_items").select("*").order("sort_order");
  if (error) { console.error("[DB] fetchOnboardingItems:", error); throw new Error(error.message); }
  const result: Record<string, OnboardingItem[]> = {};
  for (const row of data ?? []) {
    const clientId = row.client_id as string;
    if (!result[clientId]) result[clientId] = [];
    result[clientId].push({
      id: row.id as string,
      label: row.label as string,
      completed: (row.completed as boolean) ?? false,
      completedBy: (row.completed_by as string) ?? undefined,
      completedAt: (row.completed_at as string) ?? undefined,
      department: (row.department as OnboardingItem["department"]) ?? undefined,
    });
  }
  return result;
}

export async function insertOnboardingItems(clientId: string, items: Array<{ label: string; sortOrder: number; department?: string }>): Promise<void> {
  const rows = items.map((item) => ({
    client_id: clientId,
    label: item.label,
    sort_order: item.sortOrder,
    department: item.department,
  }));
  const { error } = await db.from("onboarding_items").insert(rows);
  if (error) console.error("[DB] insertOnboardingItems:", error);
}

export async function updateOnboardingItemDb(itemId: string, completed: boolean, actor: string): Promise<void> {
  const { error } = await db.from("onboarding_items").update({
    completed,
    completed_by: completed ? actor : null,
    completed_at: completed ? new Date().toISOString() : null,
  }).eq("id", itemId);
  // 24/10/2026 (auditoria 3.15): lança — antes só logava, a rota respondia ok e o checklist mostrava
  // marcado um item que o banco não gravou.
  if (error) { console.error("[DB] updateOnboardingItem:", error); throw error; }
}

// ═══════════════════════════════════════════════════════════
// MOOD ENTRIES
// ═══════════════════════════════════════════════════════════

export async function fetchMoodEntries(): Promise<Record<string, MoodEntry[]>> {
  const { data, error } = await db.from("mood_entries").select("*").order("created_at", { ascending: false });
  if (error) { console.error("[DB] fetchMoodEntries:", error); return {}; }
  const result: Record<string, MoodEntry[]> = {};
  for (const row of data ?? []) {
    const clientId = row.client_id as string;
    if (!result[clientId]) result[clientId] = [];
    result[clientId].push({
      id: row.id as string,
      mood: row.mood as MoodType,
      note: (row.note as string) ?? undefined,
      recordedBy: row.recorded_by as string,
      date: row.date as string,
    });
  }
  return result;
}

export async function insertMoodEntry(clientId: string, mood: MoodType, note: string, actor: string): Promise<void> {
  const { error } = await db.from("mood_entries").insert({
    client_id: clientId,
    mood,
    note: note || null,
    recorded_by: actor,
    date: new Date().toISOString().split("T")[0],
  });
  if (error) console.error("[DB] insertMoodEntry:", error);
}

// ═══════════════════════════════════════════════════════════
// CREATIVE ASSETS
// ═══════════════════════════════════════════════════════════

/** Coluna que não existe nesta base (as duas migrations antigas divergem). */
const semColuna = (e: { code?: string }) => e.code === "42703";
/** Nome onde a coluna é UUID: a base da migration antiga guarda o id da pessoa. */
const nomeNaoServe = (e: { code?: string }) => e.code === "22P02";

export async function fetchCreativeAssets(): Promise<Record<string, CreativeAsset[]>> {
  try { return await lerCreativeAssets(); } catch { return {}; }
}

/** Como `fetchCreativeAssets`, mas a falha LANÇA (25/11/2026, Onda 2, 2.6). */
export async function lerCreativeAssets(): Promise<Record<string, CreativeAsset[]>> {
  let { data, error } = await db.from("creative_assets").select("*").order("created_at", { ascending: false });
  if (error && semColuna(error)) ({ data, error } = await db.from("creative_assets").select("*").order("uploaded_at", { ascending: false }));
  if (error) { console.error("[DB] fetchCreativeAssets:", error); throw new Error(error.message); }
  const result: Record<string, CreativeAsset[]> = {};
  for (const row of data ?? []) {
    const clientId = row.client_id as string;
    if (!result[clientId]) result[clientId] = [];
    result[clientId].push({
      id: row.id as string,
      clientId,
      type: row.type as CreativeAsset["type"],
      url: row.url as string,
      label: (row.label as string) ?? undefined,
      uploadedBy: row.uploaded_by as string,
      uploadedAt: row.uploaded_at as string,
    });
  }
  return result;
}

/** Falha LANÇA (2.6): só ia para o log e a tela dizia "Referência salva." */
export async function insertCreativeAsset(asset: Omit<CreativeAsset, "id">): Promise<void> {
  const linha = { client_id: asset.clientId, type: asset.type, url: asset.url, label: asset.label, uploaded_at: asset.uploadedAt };
  let { error } = await db.from("creative_assets").insert({ ...linha, uploaded_by: asset.uploadedBy });
  if (error && nomeNaoServe(error)) ({ error } = await db.from("creative_assets").insert(linha));
  if (error) { console.error("[DB] insertCreativeAsset:", error); throw new Error(error.message); }
}

// ═══════════════════════════════════════════════════════════
// SOCIAL PROOFS
// ═══════════════════════════════════════════════════════════

export async function fetchSocialProofs(): Promise<Record<string, SocialProofEntry[]>> {
  const { data, error } = await db.from("social_proofs").select("*").order("created_at", { ascending: false });
  if (error) { console.error("[DB] fetchSocialProofs:", error); return {}; }
  const result: Record<string, SocialProofEntry[]> = {};
  for (const row of data ?? []) {
    const clientId = row.client_id as string;
    if (!result[clientId]) result[clientId] = [];
    result[clientId].push({
      id: row.id as string,
      clientId,
      metric1Label: row.metric1_label as string,
      metric1Value: row.metric1_value as string,
      metric2Label: row.metric2_label as string,
      metric2Value: row.metric2_value as string,
      metric3Label: row.metric3_label as string,
      metric3Value: row.metric3_value as string,
      period: row.period as string,
      createdBy: row.created_by as string,
      createdAt: row.created_at as string,
    });
  }
  return result;
}

export async function insertSocialProof(entry: Omit<SocialProofEntry, "id" | "createdAt">): Promise<void> {
  const { error } = await db.from("social_proofs").insert({
    client_id: entry.clientId,
    metric1_label: entry.metric1Label,
    metric1_value: entry.metric1Value,
    metric2_label: entry.metric2Label,
    metric2_value: entry.metric2Value,
    metric3_label: entry.metric3Label,
    metric3_value: entry.metric3Value,
    period: entry.period,
    created_by: entry.createdBy,
  });
  if (error) { console.error("[DB] insertSocialProof:", error); throw new Error(error.message); }
}

// ═══════════════════════════════════════════════════════════
// NOTICES
// ═══════════════════════════════════════════════════════════

export async function fetchNotices(): Promise<Notice[]> {
  const { data, error } = await db.from("notices").select("*").order("created_at", { ascending: false });
  if (error) { console.error("[DB] fetchNotices:", error); return []; }
  return (data ?? []).map((row: Record<string, unknown>) => ({
    id: row.id as string,
    title: row.title as string,
    body: row.body as string,
    createdBy: row.created_by as string,
    createdAt: (row.created_at as string) ?? "",
    urgent: (row.urgent as boolean) ?? false,
    scheduledAt: (row.scheduled_at as string) ?? undefined,
    category: (row.category as Notice["category"]) ?? "general",
  }));
}

export async function insertNotice(data: { title: string; body: string; urgent: boolean; createdBy: string; scheduledAt?: string; category?: string }): Promise<void> {
  const { error } = await db.from("notices").insert({
    title: data.title,
    body: data.body,
    created_by: data.createdBy,
    urgent: data.urgent,
    scheduled_at: data.scheduledAt,
    category: data.category ?? "general",
  });
  if (error) console.error("[DB] insertNotice:", error);
}

export async function deleteNoticeDb(id: string): Promise<void> {
  const { error } = await db.from("notices").delete().eq("id", id);
  if (error) console.error("[DB] deleteNotice:", error);
}

// ═══════════════════════════════════════════════════════════
// QUINZENNIAL REPORTS
// ═══════════════════════════════════════════════════════════

export async function fetchQuinzReports(): Promise<QuinzReport[]> {
  const { data, error } = await db.from("quinz_reports").select("*").order("created_at", { ascending: false });
  if (error) { console.error("[DB] fetchQuinzReports:", error); return []; }
  return (data ?? []).map((row: Record<string, unknown>) => ({
    id: row.id as string,
    clientId: row.client_id as string,
    clientName: row.client_name as string,
    period: row.period as string,
    createdBy: row.created_by as string,
    createdAt: (row.created_at as string) ?? "",
    communicationHealth: (row.communication_health as number) ?? 3,
    clientEngagement: (row.client_engagement as number) ?? 3,
    highlights: (row.highlights as string) ?? "",
    challenges: (row.challenges as string) ?? "",
    nextSteps: (row.next_steps as string) ?? "",
  }));
}

export async function insertQuinzReport(report: Omit<QuinzReport, "id" | "createdAt">): Promise<void> {
  const { error } = await db.from("quinz_reports").insert({
    client_id: report.clientId,
    client_name: report.clientName,
    period: report.period,
    created_by: report.createdBy,
    communication_health: report.communicationHealth,
    client_engagement: report.clientEngagement,
    highlights: report.highlights,
    challenges: report.challenges,
    next_steps: report.nextSteps,
  });
  if (error) console.error("[DB] insertQuinzReport:", error);
}

// ═══════════════════════════════════════════════════════════
// CLIENT ACCESS (Credentials Vault)
// ═══════════════════════════════════════════════════════════

/**
 * SENHA SAI DO BANCO CIFRADA e é aberta aqui, no servidor.
 *
 * O cofre do admin (`clients`) já guardava cifrado desde junho; este, que é o que o social e o
 * gestor enxergam, ficou pra trás — 46 de 47 linhas em texto puro. Quem tivesse um dump do banco
 * tinha a senha do Instagram e do Facebook de 46 clientes, prontas pra usar. A chave (VAULT_KEY)
 * mora no ambiente do servidor, nunca no banco: dump sem chave não abre nada.
 *
 * `decifrar` aceita valor antigo em texto puro sem quebrar — a migração é gradual e ninguém fica
 * sem acesso enquanto ela acontece.
 */
export async function fetchClientAccess(): Promise<Record<string, ClientAccess>> {
  try { return await lerClientAccess(); } catch { return {}; }
}

/** Como `fetchClientAccess`, mas a falha LANÇA: erro de leitura não é "nenhum acesso cadastrado" (2.5). */
export async function lerClientAccess(): Promise<Record<string, ClientAccess>> {
  const { data, error } = await db.from("client_access").select("*");
  if (error) { console.error("[DB] fetchClientAccess:", error.message); throw new Error(error.message); }
  // NÃO DECIFRA AQUI. Este arquivo é importado por página de cliente (app/clients/page.tsx), então
  // qualquer referência a node:crypto vai parar no pacote do navegador — o build quebra, e se
  // passasse seria pior: a chave do cofre indo pro lado de fora. Quem decifra é a rota de servidor
  // (app/api/data/operational), que é onde a chave existe e nunca sai.
  const decifrar = (v: unknown): string | undefined => ((v as string) || undefined);
  const result: Record<string, ClientAccess> = {};
  for (const row of data ?? []) {
    const clientId = row.client_id as string;
    result[clientId] = {
      clientId,
      instagramLogin: (row.instagram_login as string) ?? undefined,
      instagramPassword: decifrar(row.instagram_password),
      facebookLogin: (row.facebook_login as string) ?? undefined,
      facebookPassword: decifrar(row.facebook_password),
      tiktokLogin: (row.tiktok_login as string) ?? undefined,
      tiktokPassword: decifrar(row.tiktok_password),
      linkedinLogin: (row.linkedin_login as string) ?? undefined,
      linkedinPassword: decifrar(row.linkedin_password),
      youtubeLogin: (row.youtube_login as string) ?? undefined,
      youtubePassword: decifrar(row.youtube_password),
      mlabsLogin: (row.mlabs_login as string) ?? undefined,
      mlabsPassword: decifrar(row.mlabs_password),
      canvaLink: (row.canva_link as string) ?? undefined,
      driveLink: (row.drive_link as string) ?? undefined,
      otherNotes: (row.other_notes as string) ?? undefined,
      updatedBy: (row.updated_by as string) ?? undefined,
      updatedAt: (row.updated_at as string) ?? undefined,
    };
  }
  return result;
}

/** undefined = não mexe; null = apaga o campo. Falha LANÇA (2.5). */
export async function upsertClientAccess(clientId: string, access: { [K in keyof ClientAccess]?: ClientAccess[K] | null }, actor: string): Promise<void> {
  // NO NAVEGADOR, NÃO ESCREVE DIRETO. A chave é do servidor; gravar daqui produziria texto puro
  // de novo, desfazendo a cifra a cada edição. Vai pela rota, que cifra lá.
  if (typeof window !== "undefined") {
    const { authedFetch } = await import("@/lib/supabase/authed-fetch");
    const r = await authedFetch("/api/data/operational/mutations", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "upsertClientAccess", clientId, access, actor }),
    }).catch(() => null);
    if (!r?.ok) throw new Error("a rota não gravou os acessos");
    return;
  }

  // Quem chama do servidor já manda o valor CIFRADO (a rota de mutations cuida disso). Este
  // arquivo não importa cripto: ele é compartilhado com o navegador.
  const cifrar = (v: string | null | undefined) => v;
  const row: Record<string, unknown> = { client_id: clientId, updated_by: actor, updated_at: new Date().toISOString() };
  if (access.instagramLogin !== undefined) row.instagram_login = access.instagramLogin;
  if (access.instagramPassword !== undefined) row.instagram_password = cifrar(access.instagramPassword);
  if (access.facebookLogin !== undefined) row.facebook_login = access.facebookLogin;
  if (access.facebookPassword !== undefined) row.facebook_password = cifrar(access.facebookPassword);
  if (access.tiktokLogin !== undefined) row.tiktok_login = access.tiktokLogin;
  if (access.tiktokPassword !== undefined) row.tiktok_password = cifrar(access.tiktokPassword);
  if (access.linkedinLogin !== undefined) row.linkedin_login = access.linkedinLogin;
  if (access.linkedinPassword !== undefined) row.linkedin_password = cifrar(access.linkedinPassword);
  if (access.youtubeLogin !== undefined) row.youtube_login = access.youtubeLogin;
  if (access.youtubePassword !== undefined) row.youtube_password = cifrar(access.youtubePassword);
  if (access.mlabsLogin !== undefined) row.mlabs_login = access.mlabsLogin;
  if (access.mlabsPassword !== undefined) row.mlabs_password = cifrar(access.mlabsPassword);
  if (access.canvaLink !== undefined) row.canva_link = access.canvaLink;
  if (access.driveLink !== undefined) row.drive_link = access.driveLink;
  if (access.otherNotes !== undefined) row.other_notes = access.otherNotes;

  let { error } = await db.from("client_access").upsert(row, { onConflict: "client_id" });
  if (error && nomeNaoServe(error)) {
    const { updated_by: _nome, ...semAutor } = row;
    ({ error } = await db.from("client_access").upsert(semAutor, { onConflict: "client_id" }));
  }
  if (error) { console.error("[DB] upsertClientAccess:", error.message); throw new Error(error.message); }
}

// ═══════════════════════════════════════════════════════════
// CARD COMMENTS
// ═══════════════════════════════════════════════════════════

export async function insertCardComment(cardId: string, author: string, text: string, role?: string): Promise<void> {
  const { error } = await db.from("card_comments").insert({
    card_id: cardId, author, role: role ?? null, text,
  });
  // NÃO engolir o erro: o comentário sumia em silêncio (API retornava ok, front achava que salvou,
  // mas nada ia pro banco — designer nunca via). Propaga pra API devolver 500 e o front reverter/avisar.
  if (error) { console.error("[DB] insertCardComment falhou:", error.message, { cardId, author }); throw new Error(error.message); }
}

// ═══════════════════════════════════════════════════════════
// CRM COMERCIAL (SDR)
// ═══════════════════════════════════════════════════════════
function snakeToCrmLead(r: Record<string, unknown>): CrmLead {
  const num = (v: unknown) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
  const txt = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
  const temp = txt(r.temperatura);
  return {
    id: r.id as string,
    contatoNome: (r.contato_nome as string) ?? "",
    empresa: (r.empresa as string) ?? null,
    telefone: (r.telefone as string) ?? null,
    email: (r.email as string) ?? null,
    valorOrcamento: num(r.valor_orcamento),
    valorImplantacao: num(r.valor_implantacao),
    // Etapas do funil antigo (lead/orcamento/reuniao) viram as novas na leitura — lib/crm/etapas.ts.
    estagio: normalizarEtapa(r.estagio),
    probabilidade: num(r.probabilidade),
    origem: (r.origem as string) ?? null,
    responsavel: (r.responsavel as string) ?? null,
    reuniaoData: (r.reuniao_data as string) ?? null,
    propostaEnviadaEm: (r.proposta_enviada_em as string) ?? null,
    proximoContato: (r.proximo_contato as string) ?? null,
    retomarEm: txt(r.retomar_em),
    previsaoFechamento: txt(r.previsao_fechamento),
    fechadoEm: (r.fechado_em as string) ?? null,
    motivoPerda: (r.motivo_perda as string) ?? null,
    motivoPerdaCodigo: txt(r.motivo_perda_codigo),
    segmento: txt(r.segmento),
    cidade: txt(r.cidade),
    endereco: txt(r.endereco),
    instagram: txt(r.instagram),
    rotaLojaId: num(r.rota_loja_id),
    temperatura: temp === "quente" || temp === "morno" || temp === "frio" ? temp : null,
    etapaDesde: txt(r.etapa_desde),
    primeiroContatoEm: txt(r.primeiro_contato_em),
    externoId: txt(r.externo_id),
    observacoes: (r.observacoes as string) ?? null,
    createdAt: (r.created_at as string) ?? "",
    updatedAt: (r.updated_at as string) ?? "",
  };
}

// Campos editáveis → coluna do banco (camel→snake), pra insert/update sem repetição.
// As colunas da Leva 1 do comercial (out/2026) só existem depois da migration
// 20261017100000_comercial_leva1 — `CRM_COLUNAS_LEVA1` deixa a rota tirar elas e salvar o resto
// se a migration ainda não foi aplicada.
const CRM_FIELD_MAP: Record<string, string> = {
  contatoNome: "contato_nome", empresa: "empresa", telefone: "telefone", email: "email",
  valorOrcamento: "valor_orcamento", estagio: "estagio", origem: "origem", responsavel: "responsavel",
  reuniaoData: "reuniao_data", propostaEnviadaEm: "proposta_enviada_em", motivoPerda: "motivo_perda",
  observacoes: "observacoes", proximoContato: "proximo_contato", fechadoEm: "fechado_em",
  valorImplantacao: "valor_implantacao", probabilidade: "probabilidade", retomarEm: "retomar_em",
  previsaoFechamento: "previsao_fechamento", motivoPerdaCodigo: "motivo_perda_codigo",
  segmento: "segmento", cidade: "cidade", endereco: "endereco", instagram: "instagram",
  rotaLojaId: "rota_loja_id", temperatura: "temperatura", etapaDesde: "etapa_desde",
  primeiroContatoEm: "primeiro_contato_em", externoId: "externo_id", cadenciaInicio: "cadencia_inicio",
};
export const CRM_COLUNAS_LEVA1 = [
  "valor_implantacao", "probabilidade", "retomar_em", "previsao_fechamento", "motivo_perda_codigo",
  "segmento", "cidade", "endereco", "instagram", "rota_loja_id", "temperatura", "etapa_desde",
  "primeiro_contato_em", "externo_id",
];

export async function fetchCrmLeadById(id: string): Promise<CrmLead | null> {
  const { data, error } = await db.from("crm_leads").select("*").eq("id", id).maybeSingle();
  if (error || !data) return null;
  return snakeToCrmLead(data);
}

function crmToRow(patch: Record<string, unknown>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [k, col] of Object.entries(CRM_FIELD_MAP)) {
    if (k in patch) row[col] = patch[k] === "" ? null : patch[k];
  }
  return row;
}

// FALHA ≠ VAZIO (24/10/2026, auditoria 4.10/4.11): a leitura que falhava devolvia [] — o funil aparecia
// vazio, a importação achava que nenhum lead existia e criava o funil inteiro de novo, e o cron da rota
// duplicava as lojas. Agora LANÇA: quem chama mostra "não consegui ler o funil" (ou o cron falha).
export async function fetchCrmLeads(): Promise<CrmLead[]> {
  const { data, error } = await db.from("crm_leads").select("*").order("updated_at", { ascending: false });
  if (error) { console.error("[DB] fetchCrmLeads:", error.message); throw new Error(`Não consegui ler o funil do comercial (${error.message}).`); }
  return (data ?? []).map(snakeToCrmLead);
}

export async function insertCrmLead(patch: Record<string, unknown>): Promise<CrmLead> {
  const row = crmToRow(patch);
  if (!row.contato_nome) throw new Error("contato_nome obrigatório");
  const { data, error } = await db.from("crm_leads").insert(row).select("*").single();
  if (error) { console.error("[DB] insertCrmLead falhou:", error.message); throw new Error(error.message); }
  return snakeToCrmLead(data);
}

export async function updateCrmLead(id: string, patch: Record<string, unknown>): Promise<CrmLead> {
  const row = crmToRow(patch);
  row.updated_at = new Date().toISOString();
  const { data, error } = await db.from("crm_leads").update(row).eq("id", id).select("*").single();
  if (error) { console.error("[DB] updateCrmLead falhou:", error.message); throw new Error(error.message); }
  return snakeToCrmLead(data);
}

export async function deleteCrmLead(id: string): Promise<void> {
  const { error } = await db.from("crm_leads").delete().eq("id", id);
  if (error) { console.error("[DB] deleteCrmLead falhou:", error.message); throw new Error(error.message); }
}

// ── Atividades do lead (timeline do SDR) ──
function snakeToCrmActivity(r: Record<string, unknown>): CrmLeadActivity {
  return {
    id: r.id as string,
    leadId: r.lead_id as string,
    tipo: (r.tipo as CrmAtividadeTipo) ?? "nota",
    texto: (r.texto as string) ?? "",
    autor: (r.autor as string) ?? null,
    createdAt: (r.created_at as string) ?? "",
  };
}

/** Lança na falha (24/10/2026): histórico que não carregou não pode aparecer como "sem histórico ainda". */
export async function fetchLeadActivities(leadId: string): Promise<CrmLeadActivity[]> {
  const { data, error } = await db.from("crm_lead_activities")
    .select("*").eq("lead_id", leadId).order("created_at", { ascending: false });
  if (error) { console.error("[DB] fetchLeadActivities:", error.message); throw new Error(`Não consegui ler o histórico do lead (${error.message}).`); }
  return (data ?? []).map(snakeToCrmActivity);
}

export async function insertLeadActivity(a: { leadId: string; tipo: string; texto: string; autor?: string | null }): Promise<CrmLeadActivity> {
  const { data, error } = await db.from("crm_lead_activities")
    .insert({ lead_id: a.leadId, tipo: a.tipo, texto: a.texto, autor: a.autor ?? null })
    .select("*").single();
  if (error) { console.error("[DB] insertLeadActivity falhou:", error.message); throw new Error(error.message); }
  return snakeToCrmActivity(data);
}

// ── Meta mensal do comercial ──
function snakeToCrmMeta(r: Record<string, unknown>): CrmMeta {
  const num = (v: unknown) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
  return {
    mes: r.mes as string,
    metaValor: num(r.meta_valor),
    metaLeads: num(r.meta_leads),
    metaContatosSemana: num(r.meta_contatos_semana),
    metaPropostasMes: num(r.meta_propostas_mes),
    updatedAt: (r.updated_at as string) ?? "",
  };
}

/** null = meta não definida para o mês. Erro de leitura LANÇA (24/10/2026): virava "sem meta" e R$ 0 na tela. */
export async function fetchCrmMeta(mes: string): Promise<CrmMeta | null> {
  const { data, error } = await db.from("crm_metas").select("*").eq("mes", mes).maybeSingle();
  if (error) { console.error("[DB] fetchCrmMeta:", error.message); throw new Error(`Não consegui ler a meta do mês (${error.message}).`); }
  if (!data) return null;
  return snakeToCrmMeta(data);
}

export async function upsertCrmMeta(
  mes: string,
  campos: { metaValor?: number | null; metaLeads?: number | null; metaContatosSemana?: number | null; metaPropostasMes?: number | null },
): Promise<CrmMeta> {
  const row: Record<string, unknown> = { mes, updated_at: new Date().toISOString() };
  if (campos.metaValor !== undefined) row.meta_valor = campos.metaValor;
  if (campos.metaLeads !== undefined) row.meta_leads = campos.metaLeads;
  if (campos.metaContatosSemana !== undefined) row.meta_contatos_semana = campos.metaContatosSemana;
  if (campos.metaPropostasMes !== undefined) row.meta_propostas_mes = campos.metaPropostasMes;
  const { data, error } = await db.from("crm_metas").upsert(row, { onConflict: "mes" }).select("*").single();
  if (error) { console.error("[DB] upsertCrmMeta falhou:", error.message); throw new Error(error.message); }
  return snakeToCrmMeta(data);
}

// ═══════════════════════════════════════════════════════════
// TRAFFIC ROUTINE CHECKS
// ═══════════════════════════════════════════════════════════

export async function fetchTrafficRoutineChecks(): Promise<TrafficRoutineCheck[]> {
  const { data, error } = await db.from("traffic_routine_checks").select("*").order("completed_at", { ascending: false });
  if (error) { console.error("[DB] fetchTrafficRoutineChecks:", error); return []; }
  return (data ?? []).map((row: Record<string, unknown>) => ({
    id: row.id as string,
    clientId: row.client_id as string,
    clientName: row.client_name as string,
    date: row.date as string,
    type: row.type as TrafficRoutineCheck["type"],
    completedBy: row.completed_by as string,
    completedAt: (row.completed_at as string) ?? "",
    note: (row.note as string) ?? undefined,
  }));
}

export async function insertTrafficRoutineCheck(check: Omit<TrafficRoutineCheck, "id" | "completedAt">): Promise<void> {
  const { error } = await db.from("traffic_routine_checks").insert({
    client_id: check.clientId,
    client_name: check.clientName,
    date: check.date,
    type: check.type,
    completed_by: check.completedBy,
    note: check.note,
  });
  if (error) console.error("[DB] insertTrafficRoutineCheck:", error);
}

export interface ClientGroupMessageLogRow {
  clientId: string;
  dateKey: string;
  kind: "report" | "support";
  status: "sent" | "failed" | "skipped";
}

/** Log de envios da automação de mensagens nos grupos (date_key >= sinceDateKey). RLS: leitura autenticada. */
export async function fetchClientGroupMessageLog(sinceDateKey: string): Promise<ClientGroupMessageLogRow[]> {
  const { data, error } = await db
    .from("client_group_message_log")
    .select("client_id, date_key, kind, status")
    .gte("date_key", sinceDateKey);
  if (error) { console.error("[DB] fetchClientGroupMessageLog:", error); return []; }
  return (data ?? []).map((row: Record<string, unknown>) => ({
    clientId: row.client_id as string,
    dateKey: row.date_key as string,
    kind: row.kind as "report" | "support",
    status: row.status as "sent" | "failed" | "skipped",
  }));
}

// (Relatório social manual — social_reports — saiu na Leva 5a: 0 usos. A tabela fica.)

// ═══════════════════════════════════════════════════════════
// CONTENT APPROVALS
// ═══════════════════════════════════════════════════════════

export async function fetchContentApprovals(): Promise<ContentApproval[]> {
  // 25/10/2026 (onda 5): lança — a fila de aprovação vazia por falha parecia "nada para aprovar".
  const linhas = await paginas(db.from("content_approvals").select("*").order("created_at", { ascending: false }).order("id") as unknown as Consulta, "as aprovações dos cards");
  return linhas.map((row: Record<string, unknown>) => ({
    id: row.id as string,
    cardId: row.card_id as string,
    status: (row.status as ContentApproval["status"]) ?? "pending",
    reviewedBy: (row.reviewed_by as string) ?? undefined,
    reviewedAt: (row.reviewed_at as string) ?? undefined,
    reason: (row.reason as string) ?? undefined,
  }));
}

export async function upsertContentApproval(approval: Omit<ContentApproval, "id">): Promise<void> {
  const { error } = await db.from("content_approvals").insert({
    card_id: approval.cardId,
    status: approval.status,
    reviewed_by: approval.reviewedBy,
    reviewed_at: approval.reviewedAt,
    reason: approval.reason,
  });
  if (error) console.error("[DB] upsertContentApproval:", error);
}

// ═══════════════════════════════════════════════════════════
// CS — DO'S & DON'TS ESTRUTURADOS (cs_client_rules)
// ═══════════════════════════════════════════════════════════

function snakeToCsRule(row: Record<string, unknown>): CsClientRule {
  return {
    id: row.id as string,
    clientId: row.client_id as string,
    texto: row.texto as string,
    escopo: (row.escopo as CsClientRule["escopo"]) ?? "sempre",
    origem: (row.origem as CsClientRule["origem"]) ?? "manual",
    ativo: (row.ativo as boolean) ?? true,
    createdAt: row.created_at as string,
  };
}

/** Regras ativas do cliente (do's & don'ts). Resiliente: se a tabela não existe ainda, retorna []. */
export async function fetchClientCsRules(clientId: string): Promise<CsClientRule[]> {
  const { data, error } = await db
    .from("cs_client_rules")
    .select("*")
    .eq("client_id", clientId)
    .eq("ativo", true)
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`) // ignora regras expiradas (KB: validade)
    .order("created_at", { ascending: true });
  if (error) { console.error("[DB] fetchClientCsRules:", error.message); return []; }
  return (data ?? []).map(snakeToCsRule);
}

// ═══════════════════════════════════════════════════════════
// TEAM MEMBERS
// ═══════════════════════════════════════════════════════════

export async function fetchTeamMembers() {
  const { data, error } = await db.from("team_members").select("*").eq("is_active", true).order("name");
  if (error) { console.error("[DB] fetchTeamMembers:", error); return []; }
  return data ?? [];
}

export async function insertTeamMember(member: { name: string; email: string; role: string; initials: string }) {
  const { error } = await db.from("team_members").insert(member);
  if (error) console.error("[DB] insertTeamMember:", error);
}

// ═══════════════════════════════════════════════════════════
// SNAPSHOTS
// ═══════════════════════════════════════════════════════════

export async function insertSnapshot(snapshot: Record<string, unknown>): Promise<void> {
  const { error } = await db.from("snapshots").insert(snapshot);
  if (error) console.error("[DB] insertSnapshot:", error);
}

export async function fetchSnapshots() {
  const { data, error } = await db.from("snapshots").select("*").order("period", { ascending: false }).limit(24);
  if (error) { console.error("[DB] fetchSnapshots:", error); return []; }
  return data ?? [];
}

// ═══════════════════════════════════════════════════════════
// DB availability check
// ═══════════════════════════════════════════════════════════

export async function isDbAvailable(): Promise<boolean> {
  try {
    const { error } = await db.from("clients").select("id").limit(1);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Acha o card de um aviso a partir do título citado entre aspas no corpo.
 *
 * Existe porque a notificação precisa levar à ARTE, e o cardId nem sempre chega: aba antiga do
 * time roda o JS de antes do conserto e manda o aviso sem vínculo. Resolver no servidor tira essa
 * dependência — funciona com qualquer versão da tela.
 *
 * Tenta duas rotas porque o título citado varia: nos avisos do DESIGNER é o da demanda
 * ("Arte: TER 28"), nos do SOCIAL é o do card ("TER 28").
 *
 * Devolve null quando há mais de um candidato: abrir o card errado é pior que abrir o cadastro.
 */
export async function resolverCardPorTitulo(clientId: string, titulo: string): Promise<string | null> {
  const t = (titulo || "").trim();
  if (!t || !clientId) return null;
  try {
    const porCard = await db.from("content_cards").select("id")
      .eq("client_id", clientId).eq("title", t).is("archived_at", null).limit(2);
    if (porCard.data?.length === 1) return porCard.data[0].id as string;

    const dr = await db.from("design_requests").select("id, content_card_id")
      .eq("client_id", clientId).eq("title", t).limit(2);
    if (dr.data?.length !== 1) return null;
    const d = dr.data[0] as { id: string; content_card_id: string | null };
    if (d.content_card_id) return d.content_card_id;

    const porDr = await db.from("content_cards").select("id")
      .eq("design_request_id", d.id).is("archived_at", null).limit(2);
    return porDr.data?.length === 1 ? (porDr.data[0].id as string) : null;
  } catch {
    return null; // sem vínculo é pior que nada, mas quebrar o aviso é pior ainda
  }
}
