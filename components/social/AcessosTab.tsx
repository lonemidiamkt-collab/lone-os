"use client";

// components/social/AcessosTab.tsx — acessos dos clientes (login e senha das redes). Saiu de app/social/page.tsx
// (Onda 2) para poder ser testado.

import { useAvisarAoSair } from "@/lib/hooks/useAvisarAoSair";
import { toast } from "sonner";
import { mudancasDeAcesso, type MudancasDeAcesso } from "@/lib/clients/mudancas-acesso";
import { podeDescartar } from "@/lib/ui/descarte";
import ErroDaCarga from "@/components/social/ErroDaCarga";
import EmptyState from "@/components/ui/EmptyState";
import type { Client } from "@/lib/types";
import { Instagram, BarChart2, Key, Eye, EyeOff, Save, Download, Palette, Lock, UsersRound, Music, FolderOpen, FileText } from "lucide-react";
import { useEffect, useState } from "react";
import Link from "next/link";
import { authedFetch } from "@/lib/supabase/authed-fetch";

// ── Access Tab (Client Credentials) ──────────────────────────────────────────

interface AccessTabProps {
  clients: Client[];
  clientAccess: Record<string, import("@/lib/types").ClientAccess>;
  /** Lança quando não gravou; devolve o aviso quando gravou só em parte. */
  onSave: (clientId: string, access: MudancasDeAcesso) => Promise<{ aviso: string | null }>;
  isAdmin: boolean;
  /** Há acesso digitado e não salvo (a página mantém a aba montada para não perder). */
  onSujo?: (sujo: boolean) => void;
  /** Os acessos não carregaram: sem o que está gravado não dá para dizer "nenhum" nem editar às cegas. */
  erroCarga?: string | null;
}

export default function AcessosTab({ clients, clientAccess, onSave, isAdmin, erroCarga = null, onSujo }: AccessTabProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showPasswords, setShowPasswords] = useState<Record<string, boolean>>({});
  const [formData, setFormData] = useState<Record<string, string>>({});
  // O que a pessoa viu ao abrir: só vai o que mudou. Mandar tudo regravava por cima de quem trocou uma
  // senha no meio — e, se os acessos não tivessem carregado, apagaria o cofre inteiro do cliente.
  const [abertura, setAbertura] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [logoBusy, setLogoBusy] = useState<string | null>(null);

  // Baixar a logo crua do cliente (server-side) — pro social usar na arte/postagem.
  const baixarLogo = async (client: { id: string; name: string; nomeFantasia?: string }) => {
    setLogoBusy(client.id);
    try {
      const res = await authedFetch(`/api/clients/${client.id}/logo`);
      if (!res.ok) { toast.error("Não consegui baixar a logo deste cliente. Tente de novo."); return; }
      const blob = await res.blob();
      const ext = (blob.type.split("/")[1] || "png").replace("jpeg", "jpg").replace("svg+xml", "svg");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `logo-${(client.nomeFantasia || client.name || "cliente").replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase()}.${ext}`;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch { toast.error("Não consegui baixar a logo deste cliente. Confira a conexão."); } finally { setLogoBusy(null); }
  };

  const FIELDS = [
    { key: "instagramLogin", label: "Instagram Login", icon: Instagram },
    { key: "instagramPassword", label: "Instagram Senha", icon: Lock, isPassword: true },
    { key: "facebookLogin", label: "Facebook Login", icon: UsersRound },
    { key: "facebookPassword", label: "Facebook Senha", icon: Lock, isPassword: true },
    { key: "tiktokLogin", label: "TikTok Login", icon: Music },
    { key: "tiktokPassword", label: "TikTok Senha", icon: Lock, isPassword: true },
    { key: "mlabsLogin", label: "mLabs Login", icon: BarChart2 },
    { key: "mlabsPassword", label: "mLabs Senha", icon: Lock, isPassword: true },
    { key: "canvaLink", label: "Canva Link", icon: Palette },
    { key: "driveLink", label: "Drive Link", icon: FolderOpen },
    { key: "otherNotes", label: "Observações", icon: FileText },
  ];

  const mudancas = mudancasDeAcesso(abertura, formData);
  const sujo = editingId !== null && Object.keys(mudancas).length > 0;

  useAvisarAoSair(sujo);
  useEffect(() => { onSujo?.(sujo); }, [sujo, onSujo]);

  const startEdit = (clientId: string) => {
    if (salvando || !podeDescartar(sujo, "O acesso que você está editando")) return;
    const access = clientAccess[clientId] ?? {};
    const data: Record<string, string> = {};
    FIELDS.forEach((f) => {
      data[f.key] = (access as unknown as Record<string, string | undefined>)[f.key] ?? "";
    });
    setFormData(data);
    setAbertura(data);
    setErro(null);
    setEditingId(clientId);
  };

  const cancelar = () => {
    if (salvando || !podeDescartar(sujo, "O acesso que você está editando")) return;
    setErro(null);
    setEditingId(null);
  };

  // "Salvo!" só depois do sim do servidor; falhou, o formulário fica como está (Onda 2, 2.5).
  const handleSave = async (clientId: string) => {
    if (salvando) return;
    if (!Object.keys(mudancas).length) { setEditingId(null); return; }
    setSalvando(true); setErro(null);
    try {
      const { aviso } = await onSave(clientId, mudancas);
      // Gravou só em parte: o formulário fica como está, para o "Salvar" mandar de novo o que faltou.
      if (aviso) { setErro(aviso); return; }
      setEditingId(null);
      setSaved(clientId);
      setTimeout(() => setSaved(null), 1500);
    } catch (e) {
      setErro(`Não salvei os acessos: ${e instanceof Error && e.message ? e.message : "erro desconhecido"} O que você digitou continua aqui.`);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="animate-fade-in space-y-4">
      <div className="flex items-center gap-2 mb-2">
        <Key size={15} className="text-primary" />
        <h3 className="font-semibold text-sm tracking-tight">Acessos dos Clientes</h3>
        <span className="text-xs text-muted-foreground ml-auto">Informações não financeiras · Editável pelo social media</span>
      </div>

      <ErroDaCarga oQue="os acessos dos clientes" motivo={erroCarga} />
      {clients.length === 0 && (
        <EmptyState icon={<Key size={20} />} title="Nenhum cliente ativo neste workspace" subtitle="Quando houver clientes ativos na sua carteira, os acessos aparecem aqui." />
      )}

      {clients.map((client) => {
        const access = clientAccess[client.id];
        const isEditing = editingId === client.id;
        const hasData = access && Object.values(access).some((v) => v && v !== client.id);

        return (
          <div key={client.id} className="card border border-border">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-sm font-semibold text-primary shrink-0">
                {client.name[0]}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-foreground text-sm">{client.name}</p>
                <p className="text-xs text-muted-foreground">{client.assignedSocial}</p>
              </div>
              {saved === client.id && (
                <span className="text-xs text-primary font-medium animate-fade-in">Salvo!</span>
              )}
              {client.docLogo && !isEditing && (
                <button
                  onClick={() => baixarLogo(client)}
                  disabled={logoBusy === client.id}
                  title="Baixar logo do cliente pra usar na arte"
                  className="btn-ghost text-xs flex items-center gap-1 disabled:opacity-40"
                >
                  <Download size={11} /> {logoBusy === client.id ? "..." : "Logo"}
                </button>
              )}
              {!isEditing ? (
                <button
                  onClick={() => startEdit(client.id)}
                  disabled={!!erroCarga && !access}
                  className="btn-ghost text-xs flex items-center gap-1 disabled:opacity-40"
                >
                  {hasData ? "Editar" : "Preencher"} Acessos
                </button>
              ) : (
                <div className="flex gap-2">
                  <button onClick={cancelar} disabled={salvando} className="btn-ghost text-xs">Cancelar</button>
                  <button onClick={() => void handleSave(client.id)} disabled={salvando} className="btn-primary text-xs flex items-center gap-1 disabled:opacity-50">
                    <Save size={11} /> {salvando ? "Salvando…" : "Salvar"}
                  </button>
                </div>
              )}
            </div>

            {isEditing && erro && <p role="alert" className="mb-3 text-xs text-destructive">{erro}</p>}
            {isEditing ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {FIELDS.map((field) => (
                  <div key={field.key}>
                    <label className="text-[10px] text-muted-foreground uppercase tracking-wider mb-1 flex items-center gap-1">
                      <field.icon size={11} /> {field.label}
                    </label>
                    <div className="relative">
                      <input
                        type={field.isPassword && !showPasswords[field.key] ? "password" : "text"}
                        value={formData[field.key] ?? ""}
                        aria-label={field.label}
                        disabled={salvando}
                        onChange={(e) => setFormData((p) => ({ ...p, [field.key]: e.target.value }))}
                        placeholder={field.isPassword ? "••••" : `${field.label}...`}
                        className="w-full bg-muted border border-border rounded-lg px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground outline-none focus:border-primary pr-8"
                      />
                      {field.isPassword && (
                        <button
                          type="button"
                          onClick={() => setShowPasswords((p) => ({ ...p, [field.key]: !p[field.key] }))}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        >
                          {showPasswords[field.key] ? <EyeOff size={12} /> : <Eye size={12} />}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : hasData ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {FIELDS.filter((f) => (access as unknown as Record<string, string | undefined>)[f.key]).map((field) => {
                  const val = (access as unknown as Record<string, string | undefined>)[field.key] ?? "";
                  return (
                    <div key={field.key} className="flex items-center gap-2 text-xs bg-muted/50 rounded-lg px-3 py-2 border border-border/50">
                      <field.icon size={12} className="shrink-0 text-muted-foreground" />
                      <span className="text-muted-foreground">{field.label}:</span>
                      <span className="text-foreground font-medium truncate">
                        {field.isPassword ? "••••••" : val}
                      </span>
                    </div>
                  );
                })}
                {access?.updatedBy && (
                  <p className="text-[10px] text-muted-foreground col-span-full mt-1">
                    Atualizado por {access.updatedBy} {access.updatedAt ? `· ${new Date(access.updatedAt).toLocaleDateString("pt-BR")}` : ""}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground text-center py-3 border border-dashed border-border rounded-lg">
                {erroCarga ? "Os acessos deste cliente não carregaram." : "Nenhum acesso cadastrado ainda. Clique em \"Preencher Acessos\" para adicionar."}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
