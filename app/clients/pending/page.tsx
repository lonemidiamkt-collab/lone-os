"use client";

import { useState, useEffect, useCallback } from "react";
import Header from "@/components/Header";
import { listaDocs, adicionarDoc } from "@/lib/onboarding/docs";
import { useRole } from "@/lib/context/RoleContext";
import { useNotificationsStore } from "@/stores/useNotificationsStore";
import { supabase } from "@/lib/supabase/client";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import { chamar } from "@/lib/api/chamar";
import ImagemGuardada from "@/components/shared/ImagemGuardada";
import { urlEhHeic } from "@/lib/upload/imagem";
import { prepararOuOriginal } from "@/lib/upload/preparar-imagens";
import { textoRejeitarCadastro } from "@/lib/clients/rejeitar-cadastro";
import { avisoDoEmail, type ResultadoBoasVindas } from "@/lib/email/boas-vindas-resultado";
import { toast } from "sonner";
import type { Client } from "@/lib/types";
import {
  Check, X, Loader2, Clock, Send, ArrowLeft, FileText, Download,
  Eye, User, Building2, Shield, ExternalLink, Users as UsersIcon,
  Upload, AlertTriangle, Rocket, TrendingUp, Smartphone, Palette,
  Facebook, Instagram, Search,
} from "lucide-react";
import Link from "next/link";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTeamMembers } from "@/lib/hooks/useTeamMembers";

const INDUSTRIES = [
  "Tecnologia", "Saude", "Imobiliario", "Fitness", "Gastronomia",
  "Educacao", "E-commerce", "Moda", "Beleza", "Juridico",
  "Financeiro", "Construcao", "Varejo", "Servicos", "Outro",
];

interface Submission {
  id: string;
  client_id: string;
  token: string;
  status: string;
  contact_name: string | null;
  contact_cpf: string | null;
  contact_whatsapp: string | null;
  meta_login: string | null;
  meta_password: string | null;
  meta_status: string | null;
  instagram_login: string | null;
  instagram_password: string | null;
  instagram_status: string | null;
  google_login: string | null;
  google_password: string | null;
  google_status: string | null;
  doc_contrato_social: string | null;
  doc_identidade: string | null;
  notes: string | null;
  submitted_at: string | null;
  // Dados empresariais preenchidos pelo CLIENTE (o select é '*', mas o tipo não os listava —
  // por isso a revisão os ignorava e mostrava o rascunho/placeholder). ESTA é a fonte de verdade.
  nome_fantasia: string | null;
  razao_social: string | null;
  cnpj: string | null;
  nicho: string | null;
  contact_email: string | null;
  endereco_rua: string | null;
  endereco_bairro: string | null;
  endereco_cidade: string | null;
  endereco_estado: string | null;
  endereco_cep: string | null;
}

// Monta o endereço completo a partir das partes preenchidas pelo cliente.
function composeEndereco(sub?: Submission | null): string {
  if (!sub) return "";
  const linha1 = [sub.endereco_rua, sub.endereco_bairro].filter(Boolean).join(", ");
  const linha2 = [sub.endereco_cidade, sub.endereco_estado].filter(Boolean).join(" - ");
  const cep = sub.endereco_cep ? `CEP ${sub.endereco_cep}` : "";
  return [linha1, linha2, cep].filter(Boolean).join(" · ");
}

// Progresso de preenchimento do cliente — quanto ele já respondeu e o que falta.
interface ProgressInfo { pct: number; filled: number; total: number; missing: string[]; started: boolean; submitted: boolean; }
function computeProgress(sub?: Submission | null): ProgressInfo {
  const has = (v: string | null | undefined) => !!(v && v.trim());
  const accessOk = (login: string | null, status: string | null) => has(login) || (!!status && status !== "fill_now");
  const items: { label: string; ok: boolean }[] = sub ? [
    { label: "Nome fantasia", ok: has(sub.nome_fantasia) },
    { label: "Razão social", ok: has(sub.razao_social) },
    { label: "CNPJ", ok: has(sub.cnpj) },
    { label: "Segmento", ok: has(sub.nicho) },
    { label: "Endereço", ok: has(sub.endereco_rua) || has(sub.endereco_cidade) },
    { label: "Contato", ok: has(sub.contact_name) },
    { label: "WhatsApp", ok: has(sub.contact_whatsapp) },
    { label: "E-mail", ok: has(sub.contact_email) },
    { label: "Acesso Meta", ok: accessOk(sub.meta_login, sub.meta_status) },
    { label: "Acesso Instagram", ok: accessOk(sub.instagram_login, sub.instagram_status) },
    { label: "Acesso Google", ok: accessOk(sub.google_login, sub.google_status) },
    { label: "Contrato social", ok: has(sub.doc_contrato_social) },
    { label: "Documento (RG/CNH)", ok: has(sub.doc_identidade) },
  ] : [];
  const total = items.length || 1;
  const filled = items.filter((i) => i.ok).length;
  return {
    pct: Math.round((filled / total) * 100), filled, total,
    missing: items.filter((i) => !i.ok).map((i) => i.label),
    started: filled > 0,
    submitted: sub?.status === "submitted" || !!sub?.submitted_at,
  };
}

// ─── Helpers ──────────────────────────────────────────────
function getDisplayName(draft: Client, sub?: Submission | null): string {
  return sub?.nome_fantasia || draft.nomeFantasia || draft.razaoSocial || draft.name || sub?.contact_name || "Sem nome";
}

function getContactDisplay(draft: Client, sub?: Submission | null): string {
  return sub?.contact_name || draft.contactName || "";
}

// ─── Main Page ────────────────────────────────────────────
export default function PendingClientsPage() {
  const { role } = useRole();
  const pushNotification = useNotificationsStore((s) => s.push);
  const team = useTeamMembers();
  const isAdmin = role === "admin" || role === "manager";

  const [drafts, setDrafts] = useState<Client[]>([]);
  const [submissions, setSubmissions] = useState<Record<string, Submission>>({});
  const [selected, setSelected] = useState<Client | null>(null);
  const [loading, setLoading] = useState(true);
  // Erro de carga ≠ "nenhum cadastro pendente": sem isto um 500 mostrava o check verde de "tudo revisado".
  const [loadError, setLoadError] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [reviewChecks, setReviewChecks] = useState({ docs: false, access: false, data: false });
  // LISTAS: cartão CNPJ tem várias páginas e RG tem frente e verso (Roberto, 24/08).
  const [resolvedContrato, setResolvedContrato] = useState<string[]>([]);
  const [resolvedIdentidade, setResolvedIdentidade] = useState<string[]>([]);
  const [uploadingDoc, setUploadingDoc] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Editable form
  const [editForm, setEditForm] = useState({
    nomeFantasia: "", razaoSocial: "", cnpj: "", industry: "Outro",
    contactName: "", cpfCnpj: "", phone: "", emailCorporativo: "", endereco: "",
    serviceType: "lone_growth", assignedTraffic: "", assignedSocial: "", assignedDesigner: "",
  });
  const setEdit = (k: string, v: string) => setEditForm((p) => ({ ...p, [k]: v }));

  // ─── Load data ────────────────────────────────
  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    // Rascunhos COMPLETOS (com PII/docs) via rota gated — a lista magra não traz esses campos.
    const r = await chamar<{ drafts?: Client[] }>("/api/clients/drafts");
    if (!r.ok) {
      setLoadError(r.erro ?? "Não consegui carregar os cadastros pendentes.");
      setLoading(false);
      return;
    }
    const d = r.data?.drafts ?? [];
    setDrafts(d);

    const subMap: Record<string, Submission> = {};
    if (d.length > 0) {
      // SEGURANÇA: não traz as senhas (meta/instagram/google_password) — a aprovação só exibe os
      // LOGINS + status; as senhas já foram espelhadas (cifradas) em clients no submit e não são
      // usadas aqui. (RLS já limita a leitura a is_admin(); isto tira o peso morto sensível do wire.)
      const SUB_COLS =
        "id, client_id, token, status, submitted_at, created_at, contact_name, contact_cpf, contact_email, " +
        "contact_whatsapp, nome_fantasia, razao_social, cnpj, nicho, endereco_rua, endereco_bairro, endereco_cidade, " +
        "endereco_estado, endereco_cep, doc_contrato_social, doc_identidade, doc_logo, notes, meta_login, meta_status, " +
        "instagram_login, instagram_status, google_login, google_status";
      const { data, error } = await supabase
        .from("client_onboarding_submissions")
        .select(SUB_COLS)
        .in("client_id", d.map((x) => x.id))
        .order("created_at", { ascending: false });

      // Sem as respostas, a revisão mostraria o rascunho como se fosse o que o cliente preencheu.
      if (error) {
        setLoadError(`Não consegui ler as respostas do formulário: ${error.message}`);
        setLoading(false);
        return;
      }
      for (const row of (data ?? []) as unknown as Submission[]) {
        const cid = row.client_id as string;
        if (!subMap[cid]) subMap[cid] = row as Submission;
      }
    }
    setSubmissions(subMap);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (isAdmin) loadData();
  }, [isAdmin, loadData]);

  // Pré-seleciona o cadastro vindo do botão "Revisar" (?client=<id>) da lista de Clientes.
  // Lê a URL direto (evita o requisito de Suspense do useSearchParams no build).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const pre = new URLSearchParams(window.location.search).get("client");
    if (!pre || loading || selected) return;
    const d = drafts.find((x) => x.id === pre);
    if (d) selectDraft(d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, drafts]);

  // Resolve legal:// (private bucket) paths to signed URLs when a client is selected
  useEffect(() => {
    setResolvedContrato([]);
    setResolvedIdentidade([]);
    if (!selected) return;
    const sub = submissions[selected.id];
    const rawContrato = sub?.doc_contrato_social || selected.docContratoSocial || null;
    const rawIdentidade = sub?.doc_identidade || selected.docIdentidade || null;

    async function resolve(url: string | null): Promise<string | null> {
      if (!url) return null;
      // Assina refs do cofre: legal:// (atual) e URLs públicas legadas (onboarding-docs,
      // hoje privado). Demais (ex.: brand-assets/logo) seguem direto.
      const needsSign = url.startsWith("legal://") || url.includes("/storage/v1/object/");
      if (!needsSign) return url;
      try {
        const res = await authedFetch("/api/storage/signed-url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: url }),
        });
        if (!res.ok) return null;
        const data = await res.json();
        return (data.url as string) ?? null;
      } catch { return null; }
    }

    const resolverTodos = async (bruto: string | null) =>
      (await Promise.all(listaDocs(bruto).map(resolve))).filter((x): x is string => !!x);

    Promise.all([resolverTodos(rawContrato), resolverTodos(rawIdentidade)]).then(([c, i]) => {
      setResolvedContrato(c);
      setResolvedIdentidade(i);
    });
  }, [selected?.id, submissions]);

  // ─── Select draft ─────────────────────────────
  const selectDraft = (draft: Client) => {
    setSelected(draft);
    const sub = submissions[draft.id];
    // PRIORIDADE: o que o CLIENTE respondeu (sub) vem primeiro; o rascunho (draft) é só fallback.
    // Antes era o contrário e a revisão mostrava placeholder ("Tecnologia", CNPJ do rascunho, etc.).
    setEditForm({
      nomeFantasia: sub?.nome_fantasia || draft.nomeFantasia || draft.name || "",
      razaoSocial: sub?.razao_social || draft.razaoSocial || "",
      cnpj: sub?.cnpj || draft.cnpj || draft.cpfCnpj || sub?.contact_cpf || "",
      industry: sub?.nicho || draft.industry || "Outro",
      contactName: sub?.contact_name || draft.contactName || "",
      cpfCnpj: sub?.contact_cpf || draft.cpfCnpj || "",
      phone: sub?.contact_whatsapp || draft.phone || "",
      emailCorporativo: sub?.contact_email || draft.emailCorporativo || draft.email || "",
      endereco: composeEndereco(sub) || draft.endereco || "",
      serviceType: draft.serviceType || "lone_growth",
      assignedTraffic: draft.assignedTraffic || team.forField("assignedTraffic")[0]?.name || "",
      assignedSocial: draft.assignedSocial || team.forField("assignedSocial")[0]?.name || "",
      assignedDesigner: draft.assignedDesigner || team.forField("assignedDesigner")[0]?.name || "",
    });
  };

  const needsTraffic = editForm.serviceType === "lone_growth" || editForm.serviceType === "assessoria_trafego";
  const needsSocial = editForm.serviceType === "lone_growth" || editForm.serviceType === "assessoria_social";
  // Social sem designer não produz arte (mesma regra do EditClientModal).
  const needsDesigner = editForm.serviceType === "lone_growth" || editForm.serviceType === "assessoria_design"
    || editForm.serviceType === "assessoria_social";

  // ─── Upload doc on behalf of client (received via WhatsApp) ──────────────
  const handleAdminDocUpload = async (file: File, docType: "contrato_social" | "identidade") => {
    if (!selected) return;
    setUploadError(null);
    setUploadingDoc(docType);
    try {
      const fd = new FormData();
      fd.append("file", await prepararOuOriginal(file)); // HEIC do iPhone vira JPEG; se não der, sobe como veio
      fd.append("clientId", selected.id);
      fd.append("docType", docType);
      const res = await authedFetch("/api/onboarding/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) { setUploadError(data.error || "Erro no upload."); return; }
      const newUrl: string = data.url;
      const field = docType === "contrato_social" ? "doc_contrato_social" : "doc_identidade";
      // ACUMULA. Substituir apagava a página anterior do cartão CNPJ sem avisar — o mesmo problema
      // que o cliente tinha no formulário de cadastro.
      const anterior = (submissions[selected.id] as Submission | undefined)?.[field] as string | undefined;
      const valorFinal = adicionarDoc(anterior, newUrl);
      const { error: subErr } = await supabase.from("client_onboarding_submissions").update({ [field]: valorFinal }).eq("client_id", selected.id);
      if (subErr) { setUploadError(`Arquivo subiu, mas não ficou salvo no cadastro: ${subErr.message}`); return; }
      setSubmissions((prev) => {
        const existing = prev[selected.id] ?? {} as Submission;
        return { ...prev, [selected.id]: { ...existing, [field]: valorFinal } };
      });
      const anexar = (url: string) => {
        if (docType === "contrato_social") setResolvedContrato((prev) => [...prev, url]);
        else setResolvedIdentidade((prev) => [...prev, url]);
      };
      if (newUrl.startsWith("legal://")) {
        const res2 = await authedFetch("/api/storage/signed-url", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: newUrl }),
        });
        if (res2.ok) {
          const d = await res2.json();
          if (d.url) anexar(d.url as string);
        }
      } else {
        anexar(newUrl);
      }
    } catch {
      setUploadError("Falha na conexão. Tente novamente.");
    } finally {
      setUploadingDoc(null);
    }
  };

  // ─── Approve ──────────────────────────────────
  const handleApprove = async () => {
    if (!selected) return;
    setApproving(true);
    const clientName = editForm.nomeFantasia || editForm.razaoSocial || "Cliente";

    // Update client fields + clear draft_status
    const { error: updErr } = await supabase.from("clients").update({
      name: clientName,
      nome_fantasia: editForm.nomeFantasia || null,
      razao_social: editForm.razaoSocial || null,
      cnpj: editForm.cnpj || null,
      industry: editForm.industry,
      contact_name: editForm.contactName || null,
      cpf_cnpj: editForm.cpfCnpj || null,
      phone: editForm.phone || null,
      email_corporativo: editForm.emailCorporativo || null,
      endereco: editForm.endereco || null,
      service_type: editForm.serviceType,
      assigned_traffic: needsTraffic ? editForm.assignedTraffic : "",
      assigned_social: needsSocial ? editForm.assignedSocial : "",
      assigned_designer: needsDesigner ? editForm.assignedDesigner : "",
      draft_status: null, // This makes the client visible in the main list
    }).eq("id", selected.id);

    // ANTES: não checava o erro → dizia "aprovado", sumia dos Pendentes, mas o cliente NUNCA entrava
    // na carteira (perda silenciosa). Agora só confirma/remove se realmente salvou.
    if (updErr) {
      pushNotification("system", "Erro ao aprovar", `Não deu pra ativar ${clientName}: ${updErr.message}. Tente de novo.`, selected.id);
      setApproving(false);
      return;
    }

    // Dispara o SETUP (checklist de onboarding + notifica o time escalado + e-mail de boas-vindas).
    // Antes a aprovação por esta tela pulava tudo isso (só o botão rápido da lista provisionava) —
    // cliente entrava com onboarding vazio e ninguém era avisado. 'provision' não mexe nos campos
    // que acabamos de salvar (diferente do 'approve', que re-sincroniza a submissão por cima).
    const prov = await chamar<{ email?: ResultadoBoasVindas; cofre?: { ok: boolean; erro: string | null } }>(
      "/api/onboarding", { action: "provision", clientId: selected.id });
    if (prov.ok) {
      // O que NÃO saiu aparece como falha (24/10/2026): antes o e-mail de boas-vindas levava 401 calado
      // e esta tela dizia "aprovado" como se ele tivesse ido; a senha não chegava ao cofre do social.
      const avisos = [
        avisoDoEmail(prov.data?.email),
        prov.data?.cofre && !prov.data.cofre.ok ? `a senha do cadastro não chegou ao cofre do social (${prov.data.cofre.erro ?? "erro"}) — confira o cofre na ficha` : null,
      ].filter((x): x is string => !!x);
      const emailFoi = prov.data?.email?.enviado ? " E-mail de boas-vindas enviado." : "";
      pushNotification("system", "Cliente aprovado",
        `${clientName} foi ativado. Equipe pode iniciar o setup.${emailFoi}${avisos.length ? ` Atenção: ${avisos.join("; ")}.` : ""}`, selected.id);
      if (avisos.length) toast.warning(`${clientName} aprovado, mas ${avisos.join("; ")}.`);
      else toast.success(`${clientName} aprovado.${emailFoi}`);
    } else {
      // O cliente já está ativo (draft_status saiu), mas sem checklist/aviso/e-mail — dizer isso.
      pushNotification("system", "Aprovado sem setup", `${clientName} entrou na carteira, mas o setup falhou: ${prov.erro}. Refaça pelo onboarding do cliente.`, selected.id);
      toast.error(`${clientName} entrou na carteira, mas o setup falhou: ${prov.erro}`);
    }

    // Remove from local list without reload
    setDrafts((prev) => prev.filter((d) => d.id !== selected.id));
    setSelected(null);
    setApproving(false);
  };

  // ─── Reject ───────────────────────────────────
  // 24/10/2026 (auditoria 3.14): a confirmação diz QUAL cadastro vai ser apagado.
  const handleReject = async () => {
    if (!selected) return;
    const sub = submissions[selected.id];
    const nome = getDisplayName(selected, sub);
    if (!confirm(textoRejeitarCadastro(nome, getContactDisplay(selected, sub)))) return;
    const r = await chamar("/api/onboarding", { action: "reject", clientId: selected.id });
    if (!r.ok) { toast.error(`Não consegui rejeitar ${nome}: ${r.erro}`); return; }
    setDrafts((prev) => prev.filter((d) => d.id !== selected.id));
    setSelected(null);
    toast.success(`Cadastro de ${nome} rejeitado e apagado.`);
  };

  if (!isAdmin) return <div className="p-6 text-muted-foreground">Acesso restrito a administradores.</div>;

  const sub = selected ? submissions[selected.id] : null;
  const docContrato = resolvedContrato;
  const docIdentidade = resolvedIdentidade;

  return (
    <div className="flex flex-col flex-1 overflow-auto">
      <Header title="Cadastros Pendentes" subtitle="Revise, edite e aprove clientes do onboarding externo" />

      <div className="flex flex-1 overflow-hidden">
        {/* ═══ LEFT: List ═══ */}
        <div className="w-80 border-r border-border overflow-auto p-4 space-y-2 shrink-0">
          <Link href="/clients" className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground mb-3 transition-colors">
            <ArrowLeft size={12} /> Voltar para Clientes
          </Link>

          {loading && (
            <div className="flex items-center justify-center py-10">
              <Loader2 size={20} className="text-primary animate-spin" />
            </div>
          )}

          {!loading && loadError && (
            <div className="rounded-lg border border-lone-danger-border bg-lone-danger-bg p-3 space-y-2">
              <p className="text-xs text-lone-danger flex items-start gap-1.5"><AlertTriangle size={12} className="mt-0.5 shrink-0" /> {loadError}</p>
              <button onClick={loadData} className="btn-ghost text-xs border border-border">Tentar de novo</button>
            </div>
          )}

          {!loading && !loadError && drafts.length === 0 && (
            <div className="text-center py-10 space-y-2">
              <Check size={28} className="text-lone-success mx-auto" />
              <p className="text-sm text-muted-foreground">Nenhum cadastro pendente</p>
              <p className="text-[10px] text-muted-foreground">Todos os cadastros foram revisados</p>
            </div>
          )}

          {drafts.map((draft) => {
            const dSub = submissions[draft.id];
            const name = getDisplayName(draft, dSub);
            const contact = getContactDisplay(draft, dSub);
            const isSelected = selected?.id === draft.id;
            const submittedAt = dSub?.submitted_at ? new Date(dSub.submitted_at) : null;
            const hoursAgo = submittedAt ? Math.floor((Date.now() - submittedAt.getTime()) / 3600000) : null;
            const slaWarning = hoursAgo !== null && hoursAgo > 48;

            return (
              <button
                key={draft.id}
                onClick={() => { selectDraft(draft); setReviewChecks({ docs: false, access: false, data: false }); }}
                className={`w-full text-left p-3 rounded-lg border transition-all cursor-pointer ${
                  isSelected
                    ? "border-primary/50 bg-primary/[0.05]"
                    : slaWarning
                    ? "border-destructive/30 hover:border-destructive/50 bg-destructive/[0.02]"
                    : "border-border hover:border-primary/30 hover:bg-muted/30"
                }`}
              >
                <p className="text-sm font-medium text-foreground truncate">{name}</p>
                {contact && <p className="text-[10px] text-muted-foreground mt-0.5 truncate">Contato: {contact}</p>}
                <div className="flex items-center gap-2 mt-1.5">
                  <span className="text-[10px] text-muted-foreground">{dSub?.nicho || draft.industry}</span>
                  {draft.draftStatus === "pending_invite" && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-lone-warning-bg text-lone-warning border border-lone-warning-border flex items-center gap-1">
                      <Send size={8} /> Aguardando
                    </span>
                  )}
                  {draft.draftStatus === "awaiting_approval" && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20 flex items-center gap-1">
                      <Check size={8} /> Recebido
                    </span>
                  )}
                  {hoursAgo !== null && (
                    <span className={`text-[10px] px-1.5 py-0.5 rounded flex items-center gap-1 ${
                      slaWarning ? "bg-destructive/10 text-destructive border border-destructive/20" : "text-muted-foreground"
                    }`}>
                      <Clock size={8} /> {hoursAgo < 24 ? `${hoursAgo}h` : `${Math.floor(hoursAgo / 24)}d`}
                    </span>
                  )}
                </div>
                {/* Progresso de preenchimento do cliente */}
                {(() => {
                  const prog = computeProgress(dSub);
                  if (!prog.started && !prog.submitted) {
                    return <p className="mt-2 text-[10px] text-muted-foreground">○ Ainda não começou o preenchimento</p>;
                  }
                  const done = prog.pct === 100;
                  return (
                    <div className="mt-2">
                      <div className="flex items-center justify-between mb-1">
                        <span className={`text-[10px] font-semibold ${done ? "text-lone-success" : "text-foreground"}`}>
                          {prog.submitted ? "✓ Enviado" : "Preenchendo"} · {prog.pct}%
                        </span>
                        {prog.missing.length > 0 && <span className="text-[9px] text-muted-foreground">faltam {prog.missing.length}</span>}
                      </div>
                      <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                        <div className="h-full rounded-full transition-all" style={{ width: `${prog.pct}%`, background: done ? "var(--lone-success)" : "var(--primary)" }} />
                      </div>
                    </div>
                  );
                })()}
              </button>
            );
          })}
        </div>

        {/* ═══ RIGHT: Detail / Edit ═══ */}
        <div className="flex-1 overflow-auto p-6">
          {!selected ? (
            <div className="flex flex-col items-center justify-center h-full text-center space-y-3">
              <FileText size={32} className="text-muted-foreground" />
              <p className="text-muted-foreground text-sm">Selecione um cadastro para revisar</p>
              <p className="text-[10px] text-muted-foreground">Clique em um item da lista ao lado</p>
            </div>
          ) : (
            <div className="max-w-2xl mx-auto space-y-6 animate-fade-in">
              {/* Header + Actions */}
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold text-foreground">{getDisplayName(selected, sub)}</h2>
                  {getContactDisplay(selected, sub) && (
                    <p className="text-xs text-muted-foreground mt-0.5">Responsável: {getContactDisplay(selected, sub)}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={handleReject} className="btn-ghost text-xs text-muted-foreground hover:text-destructive flex items-center gap-1 border border-border hover:border-destructive/30">
                    <X size={12} /> Rejeitar
                  </button>
                  <button onClick={handleApprove} disabled={approving}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-lone-success-bg text-lone-success text-sm font-medium hover:bg-lone-success-bg transition-colors border border-lone-success-border">
                    {approving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                    Confirmar e Ativar Cliente
                  </button>
                </div>
              </div>

              {/* ═══ PROGRESSO DO PREENCHIMENTO ═══ */}
              {(() => {
                const prog = computeProgress(sub);
                const done = prog.pct === 100;
                return (
                  <div className={`rounded-xl border p-4 ${done ? "border-lone-success-border bg-lone-success-bg" : "border-border bg-card"}`}>
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-xs font-semibold text-foreground">
                        {!prog.started && !prog.submitted ? "○ Cliente ainda não começou" : prog.submitted ? "✓ Cadastro enviado pelo cliente" : "Cliente preenchendo…"}
                      </p>
                      <span className={`text-base font-bold tabular-nums ${done ? "text-lone-success" : "text-primary"}`}>{prog.pct}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-muted overflow-hidden">
                      <div className="h-full rounded-full transition-all" style={{ width: `${prog.pct}%`, background: done ? "var(--lone-success)" : "var(--primary)" }} />
                    </div>
                    {prog.missing.length > 0 ? (
                      <div className="mt-3">
                        <p className="text-[10px] text-muted-foreground uppercase tracking-wider mb-1.5">Ainda falta ({prog.missing.length})</p>
                        <div className="flex flex-wrap gap-1.5">
                          {prog.missing.map((m) => (
                            <span key={m} className="text-[10px] px-2 py-0.5 rounded-full bg-lone-warning-bg text-lone-warning border border-lone-warning-border">{m}</span>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <p className="mt-2 text-[11px] text-lone-success">Tudo preenchido — pronto pra revisar e ativar o cliente.</p>
                    )}
                  </div>
                );
              })()}

              {/* ═══ DOCUMENTOS ═══ */}
              <div className="rounded-xl border border-border bg-card p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider flex items-center gap-1.5">
                    <FileText size={10} className="text-primary" /> Documentos
                  </p>
                  <span className="text-[10px] text-muted-foreground">Envie arquivos recebidos via WhatsApp</span>
                </div>
                {uploadError && (
                  <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-lg px-3 py-2">
                    <AlertTriangle size={11} /> {uploadError}
                    <button onClick={() => setUploadError(null)} className="ml-auto text-destructive/50 hover:text-destructive" aria-label="Fechar"><X size={12} /></button>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  {([
                    { label: "Contrato Social", docType: "contrato_social" as const, resolved: docContrato },
                    { label: "Documento c/ Foto (RG/CNH)", docType: "identidade" as const, resolved: docIdentidade },
                  ]).map(({ label, docType, resolved }) => (
                    <div key={docType} className={`p-3 rounded-lg border bg-card space-y-2 ${resolved.length ? "border-border" : "border-lone-warning-border"}`}>
                      <div className="flex items-center justify-between">
                        <p className="text-xs text-muted-foreground font-medium">
                          {label}
                          {resolved.length > 1 && (
                            <span className="ml-1.5 text-[10px] text-muted-foreground/70">({resolved.length} arquivos)</span>
                          )}
                        </p>
                        {resolved.length
                          ? <Check size={12} className="text-lone-success" />
                          : <span className="text-[10px] text-lone-warning flex items-center gap-1"><AlertTriangle size={9} /> Pendente</span>
                        }
                      </div>
                      {/* Cada arquivo com sua miniatura e seus botões — antes só o primeiro aparecia
                          e as outras páginas do CNPJ ficavam invisíveis pra quem revisa. */}
                      {resolved.map((url, idx) => (
                        <div key={idx} className="space-y-1.5">
                          {(url.match(/\.(jpg|jpeg|png|webp)(\?|$)/i) || urlEhHeic(url)) && (
                            <div className="relative w-full h-24 rounded-lg overflow-hidden bg-card border border-border">
                              <ImagemGuardada src={url} alt={`${label} ${idx + 1}`} className="w-full h-full object-cover" />
                            </div>
                          )}
                          <div className="flex gap-1.5 items-center">
                            {resolved.length > 1 && (
                              <span className="text-[10px] text-muted-foreground/60 w-4 shrink-0">{idx + 1}.</span>
                            )}
                            <button onClick={() => setLightbox(url)}
                              className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-lg border border-border text-[11px] text-muted-foreground hover:text-foreground hover:border-primary/30 transition-all">
                              <Eye size={10} /> Visualizar
                            </button>
                            <a href={url} download target="_blank" rel="noopener noreferrer"
                              className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-lg border border-border text-[11px] text-muted-foreground hover:text-foreground hover:border-primary/30 transition-all">
                              <Download size={10} /> Baixar
                            </a>
                          </div>
                        </div>
                      ))}
                      {/* Upload recebido via WhatsApp */}
                      <label className={`flex items-center justify-center gap-1.5 py-2 rounded-lg border border-dashed text-[11px] transition-all cursor-pointer ${
                        resolved.length
                          ? "border-border text-muted-foreground hover:border-border hover:text-muted-foreground"
                          : "border-lone-warning-border text-lone-warning hover:border-primary/40 hover:text-foreground bg-lone-warning-bg"
                      }`}>
                        {uploadingDoc === docType ? <Loader2 size={11} className="animate-spin" /> : <Upload size={11} />}
                        {uploadingDoc === docType ? "Enviando..." : resolved.length ? "Adicionar outro" : "Enviar do WhatsApp"}
                        <input type="file" accept="image/*,.pdf,.heic,.heif" multiple className="hidden"
                          onChange={async (e) => {
                            for (const f of Array.from(e.target.files ?? [])) await handleAdminDocUpload(f, docType);
                            e.target.value = "";
                          }} />
                      </label>
                    </div>
                  ))}
                </div>
              </div>

              {/* ═══ DADOS PESSOAIS (editavel) ═══ */}
              <div className="rounded-xl border border-border bg-card p-4 space-y-4">
                <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider flex items-center gap-1.5">
                  <User size={10} className="text-primary" /> Dados Pessoais (PF)
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5"><Label>Nome Completo</Label><Input value={editForm.contactName} onChange={(e) => setEdit("contactName", e.target.value)} /></div>
                  <div className="space-y-1.5"><Label>CPF</Label><Input value={editForm.cpfCnpj} onChange={(e) => setEdit("cpfCnpj", e.target.value)} /></div>
                  <div className="space-y-1.5"><Label>WhatsApp</Label><Input value={editForm.phone} onChange={(e) => setEdit("phone", e.target.value)} /></div>
                  <div className="space-y-1.5"><Label>E-mail</Label><Input value={editForm.emailCorporativo} onChange={(e) => setEdit("emailCorporativo", e.target.value)} /></div>
                </div>
              </div>

              {/* ═══ DADOS EMPRESARIAIS (editavel) ═══ */}
              <div className="rounded-xl border border-border bg-card p-4 space-y-4">
                <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider flex items-center gap-1.5">
                  <Building2 size={10} className="text-primary" /> Dados Empresariais (PJ)
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5"><Label>Nome Fantasia</Label><Input value={editForm.nomeFantasia} onChange={(e) => setEdit("nomeFantasia", e.target.value)} /></div>
                  <div className="space-y-1.5"><Label>Razão Social</Label><Input value={editForm.razaoSocial} onChange={(e) => setEdit("razaoSocial", e.target.value)} /></div>
                  <div className="space-y-1.5"><Label>CNPJ</Label><Input value={editForm.cnpj} onChange={(e) => setEdit("cnpj", e.target.value)} /></div>
                  <div className="space-y-1.5">
                    <Label>Segmento</Label>
                    <Select value={editForm.industry} onValueChange={(v) => setEdit("industry", v)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{(editForm.industry && !INDUSTRIES.includes(editForm.industry) ? [editForm.industry, ...INDUSTRIES] : INDUSTRIES).map((i) => <SelectItem key={i} value={i}>{i}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5 col-span-2"><Label>Endereço</Label><Input value={editForm.endereco} onChange={(e) => setEdit("endereco", e.target.value)} /></div>
                </div>
              </div>

              {/* ═══ SERVICO & EQUIPE (editavel) ═══ */}
              <div className="rounded-xl border border-border bg-card p-4 space-y-4">
                <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider flex items-center gap-1.5">
                  <Shield size={10} className="text-primary" /> Serviço & Equipe
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    { value: "lone_growth", label: "Lone Growth", icon: Rocket },
                    { value: "assessoria_trafego", label: "Assessoria Tráfego", icon: TrendingUp },
                    { value: "assessoria_social", label: "Assessoria Social", icon: Smartphone },
                    { value: "assessoria_design", label: "Assessoria Design", icon: Palette },
                  ]).map((opt) => (
                    <button key={opt.value} type="button" onClick={() => setEdit("serviceType", opt.value)}
                      className={`flex items-center gap-2 p-2.5 rounded-lg border text-left transition-all text-xs ${
                        editForm.serviceType === opt.value ? "border-primary/50 bg-primary/[0.06] text-foreground" : "border-border text-muted-foreground hover:border-border"
                      }`}>
                      <opt.icon size={13} className="shrink-0" /> {opt.label}
                    </button>
                  ))}
                </div>
                <div className="space-y-3 pt-2">
                  {needsTraffic && (
                    <div className="space-y-1.5">
                      <Label className="flex items-center gap-1"><UsersIcon size={10} /> Gestor de Tráfego</Label>
                      <Select value={editForm.assignedTraffic} onValueChange={(v) => setEdit("assignedTraffic", v)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{team.forField("assignedTraffic").map((m) => <SelectItem key={m.id} value={m.name}>{m.name}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                  )}
                  {needsSocial && (
                    <div className="space-y-1.5">
                      <Label className="flex items-center gap-1"><UsersIcon size={10} /> Social Media</Label>
                      <Select value={editForm.assignedSocial} onValueChange={(v) => setEdit("assignedSocial", v)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{team.forField("assignedSocial").map((m) => <SelectItem key={m.id} value={m.name}>{m.name}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                  )}
                  {needsDesigner && (
                    <div className="space-y-1.5">
                      <Label className="flex items-center gap-1"><UsersIcon size={10} /> Designer</Label>
                      <Select value={editForm.assignedDesigner} onValueChange={(v) => setEdit("assignedDesigner", v)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{team.forField("assignedDesigner").map((m) => <SelectItem key={m.id} value={m.name}>{m.name}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
              </div>

              {/* ═══ ACESSOS (read-only from submission) ═══ */}
              {sub && (
                <div className="rounded-xl border border-border bg-card p-4 space-y-3">
                  <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider flex items-center gap-1.5">
                    <Shield size={10} className="text-primary" /> Acessos Informados pelo Cliente
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {[
                      { label: "Meta Ads", login: sub.meta_login, status: sub.meta_status, icon: Facebook },
                      { label: "Instagram", login: sub.instagram_login, status: sub.instagram_status, icon: Instagram },
                      { label: "Google", login: sub.google_login, status: sub.google_status, icon: Search },
                    ].map((acc) => (
                      <div key={acc.label} className="p-3 rounded-lg bg-card border border-border space-y-1">
                        <p className="text-xs text-muted-foreground font-medium flex items-center gap-1"><acc.icon size={12} className="shrink-0" /> {acc.label}</p>
                        {acc.login ? (
                          <p className="text-xs text-muted-foreground truncate">{acc.login}</p>
                        ) : (
                          <p className="text-[10px] text-lone-warning">
                            {acc.status === "waiting_client" ? "Cliente não tem acesso" :
                             acc.status === "partner_invite" ? "Via convite Partner" :
                             "Não informado"}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Observacoes */}
              {sub?.notes && (
                <div className="rounded-xl border border-border bg-card p-4">
                  <p className="text-xs text-muted-foreground font-medium mb-2">Observações do Cliente</p>
                  <p className="text-sm text-muted-foreground whitespace-pre-wrap">{sub.notes}</p>
                </div>
              )}

              {/* Review Checklist */}
              <div className="rounded-xl border border-border bg-card p-4 space-y-3">
                <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Checklist de Revisão</p>
                {([
                  { key: "data" as const, label: "Dados pessoais e empresariais conferidos" },
                  { key: "access" as const, label: "Acessos das plataformas verificados" },
                  { key: "docs" as const, label: "Documentos analisados e validados" },
                ]).map(({ key, label }) => (
                  <label key={key} className="flex items-center gap-3 cursor-pointer group">
                    <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all ${
                      reviewChecks[key] ? "bg-primary border-primary" : "border-border group-hover:border-border"
                    }`} onClick={() => setReviewChecks((p) => ({ ...p, [key]: !p[key] }))}>
                      {reviewChecks[key] && <Check size={12} className="text-foreground" />}
                    </div>
                    <span className={`text-xs ${reviewChecks[key] ? "text-muted-foreground" : "text-muted-foreground"}`}>{label}</span>
                  </label>
                ))}
              </div>

              {/* Bottom action bar */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-border">
                <button onClick={handleReject} className="text-xs text-muted-foreground hover:text-destructive transition-colors px-3 py-2">
                  Rejeitar
                </button>
                <button onClick={handleApprove} disabled={approving || !reviewChecks.data || !reviewChecks.access || !reviewChecks.docs}
                  className="flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-primary hover:bg-primary/80 text-primary-foreground text-sm font-medium transition-colors disabled:opacity-50">
                  {approving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                  Confirmar e Ativar Cliente
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ═══ LIGHTBOX ═══ */}
      {lightbox && (
        <div className="fixed inset-0 z-50 bg-overlay-strong flex items-center justify-center p-4" onClick={() => setLightbox(null)}>
          <div className="max-w-4xl max-h-[90vh] overflow-auto rounded-xl border border-border bg-card p-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3 px-1">
              <p className="text-xs text-muted-foreground">Documento</p>
              <div className="flex items-center gap-3">
                <a href={lightbox} download target="_blank" rel="noopener noreferrer"
                  className="text-xs text-primary hover:text-foreground transition-colors flex items-center gap-1">
                  <Download size={10} /> Baixar
                </a>
                <a href={lightbox} target="_blank" rel="noopener noreferrer"
                  className="text-xs text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1">
                  <ExternalLink size={10} /> Nova aba
                </a>
                <button onClick={() => setLightbox(null)} className="text-muted-foreground hover:text-foreground transition-colors">
                  <X size={16} />
                </button>
              </div>
            </div>
            {lightbox.match(/\.pdf(\?|$)/i) ? (
              <iframe src={lightbox} className="w-full h-[80vh] rounded-lg border border-border" />
            ) : (
              <ImagemGuardada src={lightbox} alt="Documento" className="max-w-full max-h-[80vh] rounded-lg mx-auto" abrirSozinha />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

