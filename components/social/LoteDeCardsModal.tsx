"use client";

// components/social/LoteDeCardsModal.tsx — vários cards de uma vez. Saiu de app/social/page.tsx (Onda 2) para poder ser testado.

import { useAvisarAoSair } from "@/lib/hooks/useAvisarAoSair";
import { toast } from "sonner";
import MateriaisResumo from "@/components/clients/MateriaisResumo";
import { useFecharComEsc } from "@/lib/hooks/useFecharComEsc";
import { podeDescartar } from "@/lib/ui/descarte";
import { socialDoCard } from "@/lib/conteudo/dono-social";
import { statusDaEtapa } from "@/lib/conteudo/etapas";
import { slotsSegQuaSex, proximoSlot, chaveDaLinha } from "@/components/kanban/lote";
import type { ContentCard, Client, Priority } from "@/lib/types";
import { todaySP } from "@/lib/utils";
import { X, Plus, Layers, Trash2 } from "lucide-react";
import { useState, useRef } from "react";
import { useRole } from "@/lib/context/RoleContext";
import { useContentStore } from "@/stores/useContentStore";

interface BatchRow {
  id: string;
  title: string;
  format: string;
  dueDate: string;
  dueTime: string;
}

export default function LoteDeCardsModal({ clients, onClose }: { clients: Client[]; onClose: () => void }) {
  const addContentCard = useContentStore((s) => s.addContentCard);
  const { currentUser } = useRole();

  // Cliente em branco: pré-escolher o primeiro da lista criava o lote no cliente errado.
  const [clientId, setClientId] = useState("");
  const [priority, setPriority] = useState<ContentCard["priority"]>("medium");
  const loteId = useRef(`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`).current;
  const [rows, setRows] = useState<BatchRow[]>(() =>
    // Postagem é seg/qua/sex — a próxima semana já vem nesses dias.
    slotsSegQuaSex(todaySP()).map((ds, i) => ({ id: `batch-${i}`, title: "", format: "Post", dueDate: ds, dueTime: "10:00" })),
  );
  const [criando, setCriando] = useState(false);

  const selectedClient = clients.find((c) => c.id === clientId);
  const filledRows = rows.filter((r) => r.title.trim());

  const fechar = () => {
    if (criando || !podeDescartar(filledRows.length > 0, filledRows.length === 1 ? "1 card preenchido" : `O lote de ${filledRows.length} cards preenchidos`)) return;
    onClose();
  };

  useFecharComEsc(fechar);
  useAvisarAoSair(filledRows.length > 0);

  const addRow = () => {
    const ds = proximoSlot(rows[rows.length - 1]?.dueDate ?? todaySP());
    setRows([...rows, { id: `batch-${Date.now()}`, title: "", format: "Post", dueDate: ds, dueTime: "10:00" }]);
  };

  const removeRow = (id: string) => {
    if (rows.length <= 1 || criando) return;
    setRows(rows.filter((r) => r.id !== id));
  };

  const updateRow = (id: string, field: keyof BatchRow, value: string) => {
    setRows(rows.map((r) => r.id === id ? { ...r, [field]: value } : r));
  };

  const handleSubmit = async () => {
    if (!clientId || !selectedClient || filledRows.length === 0 || criando) return;
    setCriando(true);
    const resultados = await Promise.allSettled(filledRows.map((row) =>
      addContentCard({
        title: row.title.trim(),
        clientId,
        clientName: selectedClient.name,
        socialMedia: socialDoCard(selectedClient, currentUser),
        status: statusDaEtapa("pauta"),
        priority,
        format: row.format,
        dueDate: row.dueDate,
        dueTime: row.dueTime,
      }, { chave: chaveDaLinha(loteId, row.id), criadoPor: currentUser }),
    ));
    setCriando(false);
    // "Já existia" também não criou: a linha fica (o store disse por quê).
    const motivo = resultados.map((r) => (r.status === "rejected" ? (r.reason instanceof Error ? r.reason.message : "erro") : r.value.jaExistia ? "já existe um igual" : null));
    const falhas = filledRows.filter((_, i) => motivo[i]);
    if (falhas.length === 0) {
      toast.success(`${filledRows.length} card(s) criado(s) para ${selectedClient.name}.`);
      onClose();
      return;
    }
    // Só as linhas que falharam ficam no modal; reenviar usa a mesma chave e não duplica.
    const idsFalhos = new Set(falhas.map((r) => r.id));
    setRows((rs) => rs.filter((r) => idsFalhos.has(r.id)));
    toast.error(`${falhas.length} de ${filledRows.length} card(s) não foram criados: ${filledRows.map((r, i) => (motivo[i] ? `"${r.title.trim()}" (${motivo[i]!.replace(/[.\s]+$/, "")})` : "")).filter(Boolean).join(", ")}. Ficaram no modal pra tentar de novo.`, { duration: 12_000 });
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center">
      <div className="absolute inset-0 bg-overlay backdrop-blur-sm" onClick={fechar} />
      <div className="relative w-full max-w-2xl mx-4 bg-card border border-border rounded-2xl shadow-lg animate-fade-in overflow-hidden max-h-[90vh] flex flex-col">
        <div className="h-px w-full bg-gradient-to-r from-transparent via-primary/20 to-transparent shrink-0" />

        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
                <Layers size={18} className="text-primary" />
                Criacao em Batch
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Crie varios cards de conteudo de uma vez
              </p>
            </div>
            <button onClick={fechar} className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted">
              <X size={16} />
            </button>
          </div>

          {/* Client + Priority */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Cliente</label>
              <select value={clientId} onChange={(e) => setClientId(e.target.value)}
                className={`w-full bg-background border rounded-xl px-3 py-2.5 text-xs text-foreground focus:border-primary/50 outline-none ${clientId ? "border-border" : "border-destructive/40"}`}>
                <option value="">Selecione um cliente...</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Prioridade (todos)</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value as ContentCard["priority"])}
                className="w-full bg-background border border-border rounded-xl px-3 py-2.5 text-xs text-foreground focus:border-primary/50 outline-none">
                <option value="low">Baixa</option>
                <option value="medium">Media</option>
                <option value="high">Alta</option>
                <option value="critical">Urgente</option>
              </select>
            </div>
          </div>

          {/* Materiais do cliente — mesmo bloco do pedido único */}
          {selectedClient && <MateriaisResumo clientId={selectedClient.id} clientName={selectedClient.name} />}

          {/* Rows */}
          <div className="space-y-2">
            <div className="grid grid-cols-[1fr_100px_120px_70px_32px] gap-2 text-[10px] text-muted-foreground uppercase tracking-wider px-1">
              <span>Título</span>
              <span>Formato</span>
              <span>Data</span>
              <span>Hora</span>
              <span />
            </div>
            {rows.map((row, i) => (
              <div key={row.id} className="grid grid-cols-[1fr_100px_120px_70px_32px] gap-2 items-center">
                <input
                  value={row.title}
                  onChange={(e) => updateRow(row.id, "title", e.target.value)}
                  placeholder={`Card ${i + 1}...`}
                  className="bg-background border border-border rounded-lg px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary/50 outline-none"
                />
                <select
                  value={row.format}
                  onChange={(e) => updateRow(row.id, "format", e.target.value)}
                  className="bg-background border border-border rounded-lg px-2 py-2 text-xs text-foreground focus:border-primary/50 outline-none"
                >
                  {["Post", "Reels", "Story", "Carrossel", "BTS"].map((f) => <option key={f}>{f}</option>)}
                </select>
                <input
                  type="date" value={row.dueDate}
                  onChange={(e) => updateRow(row.id, "dueDate", e.target.value)}
                  className="bg-background border border-border rounded-lg px-2 py-2 text-xs text-foreground focus:border-primary/50 outline-none"
                />
                <input
                  type="time" value={row.dueTime}
                  onChange={(e) => updateRow(row.id, "dueTime", e.target.value)}
                  className="bg-background border border-border rounded-lg px-2 py-2 text-xs text-foreground focus:border-primary/50 outline-none"
                />
                <button
                  onClick={() => removeRow(row.id)}
                  disabled={rows.length <= 1}
                  title={rows.length <= 1 ? "Mínimo de 1 linha" : "Remover linha"}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-all disabled:opacity-25 disabled:cursor-not-allowed disabled:hover:text-muted-foreground disabled:hover:bg-transparent">
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
            <button onClick={addRow}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs text-muted-foreground hover:text-foreground hover:bg-background transition-all w-full justify-center border border-dashed border-border">
              <Plus size={12} /> Adicionar linha
            </button>
          </div>

          {/* Summary */}
          <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-muted border border-border">
            <span className="text-xs text-muted-foreground">
              {filledRows.length} card(s) preenchido(s) de {rows.length} total
            </span>
            {selectedClient && (
              <span className="text-xs text-primary">→ {selectedClient.name}</span>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-border shrink-0">
          <button onClick={fechar} className="px-4 py-2 rounded-xl text-xs text-muted-foreground hover:text-foreground hover:bg-muted transition-all">
            Cancelar
          </button>
          <button onClick={handleSubmit} disabled={filledRows.length === 0 || !selectedClient || criando}
            className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/80 transition-all disabled:opacity-30">
            <Layers size={12} /> {criando ? "Criando…" : `Criar ${filledRows.length} Card(s)`}
          </button>
        </div>
      </div>
    </div>
  );
}
