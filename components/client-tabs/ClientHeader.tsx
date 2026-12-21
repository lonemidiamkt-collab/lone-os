"use client";

// Cabeçalho da ficha do cliente: à esquerda identidade + status (nome, nicho, status,
// health); à direita as ações. Ações primárias ficam visíveis; secundárias e destrutivas
// (link de onboarding, portal, excluir) ficam no menu "⋯".

import Link from "next/link";
import {
  ArrowLeft, Pencil, MoreHorizontal, ExternalLink, Loader2, Check, Globe, Trash2, Link2,
} from "lucide-react";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import ClientNPS from "@/components/sector/ClientNPS";
import { getAttentionColor, getAttentionLabel, getStatusColor, getStatusLabel } from "@/lib/utils";
import type { Client, ClientStatus } from "@/lib/types";
import { formatDisplayDate } from "./formatDate";

const PORTAL_DOMAIN = process.env.NEXT_PUBLIC_PORTAL_DOMAIN ?? "https://resultados.lonemidia.com";

const SERVICE_LABELS: Record<string, string> = {
  assessoria_trafego: "Assessoria de Tráfego",
  assessoria_social: "Assessoria de Social",
  assessoria_design: "Assessoria de Design",
};

interface Props {
  client: Client;
  companyName: string;
  health: number;
  isAdmin: boolean;
  currentUser: string;
  statusOptions: { value: ClientStatus; label: string }[];
  onStatusChange: (s: ClientStatus) => void;
  onEdit: () => void;
  onDelete: () => void;
  onboardingLink: string | null;
  generatingLink: boolean;
  onGenerateOnboardingLink: () => void;
  onOpenPortalTab: () => void;
}

export default function ClientHeader({
  client, companyName, health, isAdmin, currentUser, statusOptions, onStatusChange, onEdit, onDelete,
  onboardingLink, generatingLink, onGenerateOnboardingLink, onOpenPortalTab,
}: Props) {
  const initial = companyName.charAt(0).toUpperCase();
  const healthTone = health >= 70 ? "text-lone-success" : health >= 45 ? "text-lone-warning" : "text-lone-danger";
  const healthBar = health >= 70 ? "bg-lone-success" : health >= 45 ? "bg-lone-warning" : "bg-lone-danger";
  const healthLabel = health >= 70 ? "Saudável" : health >= 45 ? "Atenção necessária" : "Risco de churn";
  const portalUrl = client.publicReportToken && !client.publicReportTokenRevokedAt
    ? `${PORTAL_DOMAIN}/portal/${client.publicReportToken}` : null;
  const serviceLabel = client.serviceType && client.serviceType !== "lone_growth" ? SERVICE_LABELS[client.serviceType] : null;

  const meta = [
    client.industry,
    client.joinDate && `Cliente desde ${formatDisplayDate(client.joinDate)}`,
    client.contactName && `Contato: ${client.contactName}${client.contactRole ? ` (${client.contactRole})` : ""}`,
  ].filter(Boolean).join(" · ");

  return (
    <div className="border-b border-border bg-surface px-4 sm:px-6 py-4 sm:py-5">
      {/* No mobile o botão de menu (fixo no canto) ocupa a esquerda: desloca o "voltar" */}
      <Link href="/clients" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors mb-3 ml-12 lg:ml-0 h-8 lg:h-auto">
        <ArrowLeft size={13} /> Clientes
      </Link>

      <div className="flex flex-col lg:flex-row lg:items-start gap-4">
        {/* Identidade + status */}
        <div className="flex items-start gap-3 sm:gap-4 flex-1 min-w-0">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-brand/15 border border-brand/20 flex items-center justify-center shrink-0">
            <span className="text-lg sm:text-xl font-bold text-brand">{initial}</span>
          </div>
          <div className="flex-1 min-w-0 space-y-2">
            <div>
              <h1 className="text-lg font-bold text-foreground leading-tight break-words">{companyName}</h1>
              {meta && <p className="text-xs text-muted-foreground mt-1">{meta}</p>}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`badge border ${getStatusColor(client.status)}`}>{getStatusLabel(client.status)}</span>
              <span
                className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs"
                title={`Health score: ${health} de 100 — ${healthLabel}`}
              >
                <span className="text-muted-foreground">Health</span>
                <span className={`font-semibold tabular-nums ${healthTone}`}>{health}</span>
                <span className="h-1.5 w-10 rounded-full bg-muted overflow-hidden">
                  <span className={`block h-full rounded-full ${healthBar}`} style={{ width: `${Math.max(health, 3)}%` }} />
                </span>
                <span className={`hidden sm:inline ${healthTone}`}>{healthLabel}</span>
              </span>
              <span className={`badge border ${getAttentionColor(client.attentionLevel)}`}>
                Atenção: {getAttentionLabel(client.attentionLevel)}
              </span>
              {serviceLabel && (
                <span className="badge border text-xs text-muted-foreground bg-muted border-border">{serviceLabel}</span>
              )}
              {client.tags.map((tag) => (
                <span key={tag} className={`badge border text-xs ${tag === "Premium" ? "tag-premium" : tag === "Risco de Churn" ? "tag-risk" : "tag-matcon"}`}>
                  {tag}
                </span>
              ))}
              <ClientNPS clientId={client.id} currentUser={currentUser} />
            </div>
          </div>
        </div>

        {/* Ações */}
        {isAdmin && (
          <div className="flex items-center gap-2 shrink-0 lg:pt-1">
            <label className="sr-only" htmlFor="client-status">Status do cliente</label>
            <select
              id="client-status"
              value={client.status}
              onChange={(e) => onStatusChange(e.target.value as ClientStatus)}
              className="bg-card border border-border text-xs text-foreground/90 rounded-lg px-2.5 py-2 outline-none focus:border-brand flex-1 lg:flex-none min-w-0"
              title="Alterar status"
            >
              {statusOptions.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            <button
              onClick={onEdit}
              className="btn-ghost text-xs flex items-center gap-1.5 border border-border hover:border-brand/30 hover:text-brand py-2"
            >
              <Pencil size={13} />
              Editar
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  className="w-9 h-9 rounded-lg border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                  aria-label="Mais ações"
                  title="Mais ações"
                >
                  <MoreHorizontal size={16} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Links do cliente</DropdownMenuLabel>
                <DropdownMenuItem
                  disabled={generatingLink}
                  onSelect={(e) => { e.preventDefault(); onGenerateOnboardingLink(); }}
                >
                  {generatingLink ? <Loader2 className="animate-spin" /> : onboardingLink ? <Check className="text-lone-success" /> : <ExternalLink />}
                  <span className="flex-1">{onboardingLink ? "Link de onboarding copiado" : "Gerar link de onboarding"}</span>
                </DropdownMenuItem>
                {portalUrl ? (
                  <DropdownMenuItem asChild>
                    <a href={portalUrl} target="_blank" rel="noopener noreferrer">
                      <Globe />
                      <span className="flex-1">Abrir portal do cliente</span>
                      <ExternalLink className="opacity-60" />
                    </a>
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem onSelect={onOpenPortalTab}>
                  <Link2 />
                  <span className="flex-1">{portalUrl ? "Gerenciar portal" : "Configurar portal"}</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={onDelete} className="text-lone-danger focus:text-lone-danger focus:bg-lone-danger/10">
                  <Trash2 />
                  Excluir cliente
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
    </div>
  );
}
