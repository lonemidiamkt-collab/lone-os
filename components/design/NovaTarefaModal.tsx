"use client";

// components/design/NovaTarefaModal.tsx — tarefa que o próprio designer abre. Saiu de app/design/page.tsx (Onda 2)
// para poder ser testado.

import { chaveDoEnvio, novoFormulario } from "@/lib/conteudo/chave-envio";
import { useAvisarAoSair } from "@/lib/hooks/useAvisarAoSair";
import { MarkdownEditor } from "@/components/Markdown";
import { trilha } from "@/lib/obs/trilha";
import { chamar } from "@/lib/api/chamar";
import { Loader, X, Plus, Calendar } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { imagensDoPaste, imagensDoDrop } from "@/lib/upload/imagens-coladas";
import { frasesDeRecusa, separarArquivos } from "@/lib/upload/limites-arte";
import { useFecharComEsc } from "@/lib/hooks/useFecharComEsc";
import { podeDescartar } from "@/lib/ui/descarte";
import { usePrepararImagens } from "@/lib/hooks/usePrepararImagens";
import CampoReferencias from "@/components/social/CampoReferencias";
import type { Client, DesignRequest } from "@/lib/types";

// ── Modal Nova Tarefa (designer cria pra si mesmo) ──────────────────

export default function NovaTarefaModal({
  clients,
  preselectedClient,
  requestedBy,
  addDesignRequest,
  pushNotification,
  onClose,
}: {
  clients: Client[];
  preselectedClient: Client | null;
  requestedBy: string;
  addDesignRequest: (req: Omit<DesignRequest, "id">, opcoes?: { chave?: string }) => Promise<DesignRequest & { jaExistia?: true }>;
  pushNotification: (type: "sla" | "status" | "content" | "checkin" | "system", title: string, body: string, clientId?: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const [clientId, setClientId] = useState(preselectedClient?.id ?? "");
  const [title, setTitle] = useState("");
  const [briefing, setBriefing] = useState("");
  const [format, setFormat] = useState("Post");
  const [priority, setPriority] = useState<"low" | "medium" | "high" | "critical">("medium");
  const [deadline, setDeadline] = useState("");
  // REFERÊNCIA JÁ NA CRIAÇÃO (pedido da gestão). Antes: criava a demanda, reabria e só então
  // anexava — e nesse meio-tempo o designer já podia ter puxado a tarefa sem a referência.
  // A referência da DEMANDA mora em design_requests.attachments (é o que o designer vê), por isso
  // sobe com o id da demanda, não o do card.
  const [refs, setRefs] = useState<File[]>([]);
  const [erroRef, setErroRef] = useState<string | null>(null);
  const [arrastando, setArrastando] = useState(false);

  // Mesmo campo e mesma regra do "Novo conteúdo": HEIC vira JPEG, o limite é conferido ao escolher, e
  // escolher de novo SOMA (antes apagava o que tinha sido colado).
  const { preparar, convertendo } = usePrepararImagens();
  const refsAtuais = useRef<File[]>([]);
  useEffect(() => { refsAtuais.current = refs; }, [refs]);
  const adicionarRefs = async (novos: File[]) => {
    setErroRef(null);
    const { prontos, recusados: naoConvertidos } = await preparar(novos);
    const { aceitos, recusados } = separarArquivos(prontos, refsAtuais.current.length);
    if (aceitos.length) { refsAtuais.current = [...refsAtuais.current, ...aceitos]; setRefs((r) => [...r, ...aceitos]); }
    setErroRef(frasesDeRecusa([...naoConvertidos, ...recusados]));
  };

  // COLAR VALE EM TODO O MODAL, não só no campo. A pessoa copia a arte e dá Ctrl+V sem pensar
  // onde o cursor está — exigir foco num input seria uma regra invisível.
  // Só intercepta quando o que veio É imagem: senão quebraria colar texto no briefing.
  const aoColar = (e: React.ClipboardEvent) => {
    const imgs = imagensDoPaste(e);
    if (!imgs.length) return;
    e.preventDefault();
    void adicionarRefs(imgs);
  };
  // Ler `erroRef` logo após o await devolveria o valor ANTIGO — state não muda no meio da função.
  const erroRefRef = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);

  const client = clients.find((c) => c.id === clientId);
  // DATA OBRIGATÓRIA (gestão, 03/08). Sem ela a demanda não entra em nenhum controle: o
  // Fechamento do dia se guia pela data escolhida, e card sem data é trabalho que ninguém cobra
  // e ninguém vê faltar. Era o único formulário que ainda deixava passar.
  const canSubmit = !!clientId && title.trim().length > 0 && !!deadline;

  // RETRY SEM DUPLICAR: se a demanda já foi criada e só a referência falhou, o segundo clique
  // retoma daqui — antes ele criava outra demanda igual.
  const criadaRef = useRef<DesignRequest | null>(null);
  const semResposta = useRef(false);
  const formulario = useRef(novoFormulario());
  /** Já criada: os campos travam (mudar aqui não mudaria a tarefa) e só as referências seguem. */
  const [criou, setCriou] = useState(false);
  const enviadasRef = useRef(new Map<File, string>());

  const handleSubmit = async () => {
    if (!canSubmit || !client || saving || convertendo) return;
    setSaving(true); setErroRef(null); erroRefRef.current = null;
    trilha("nova-demanda:submit", { clientId: client.id, refs: refs.length, retomada: !!criadaRef.current });
    let criada = criadaRef.current;
    if (!criada) {
      try {
        const nova = await addDesignRequest({
          title: title.trim(),
          clientId: client.id,
          clientName: client.nomeFantasia || client.name,
          requestedBy,
          priority,
          status: "queued",
          format,
          briefing: briefing.trim(),
          deadline: deadline || undefined,
        }, { chave: chaveDoEnvio(formulario.current) });
        // Já existia: se a tentativa anterior ficou sem resposta, é esta mesma (as referências seguem nela); senão o store avisou.
        if (nova.jaExistia && !semResposta.current) { setSaving(false); return; }
        criada = nova;
        criadaRef.current = criada; setCriou(true);
      } catch (err) {
        const m = err instanceof Error ? err.message : "erro";
        semResposta.current = true;
        trilha("nova-demanda:erro", { msg: m });
        setErroRef(`Não consegui criar a demanda (${m}). O que você escreveu continua aqui; tentar de novo não duplica.`);
        setSaving(false);
        return;
      }
    }

    // Sobe as referências DEPOIS de criar (o upload precisa do id). Leva 5b: a tarefa nasce com card,
    // e a referência vai pro CARD (card_attachments, tipo referência) — é onde o "Entregar arte"
    // mostra a referência. Sem card (servidor antigo), cai no pedido como antes. Se falhar, a tarefa
    // continua criada — perdê-la por causa de um anexo seria pior — e o aviso aparece.
    if (criada?.id && refs.length) {
      const alvo = criada.contentCardId ?? criada.id;
      for (const f of refs) {
        if (enviadasRef.current.has(f)) continue;
        const fd = new FormData();
        // Referência do pedido, não entrega — mesma regra do board social.
        fd.append("file", f); fd.append("cardId", alvo); fd.append("tipo", "referencia");
        const r = await chamar<{ url?: string; attachments?: { url: string }[] }>("/api/upload-art", fd);
        const url = r.data?.url ?? r.data?.attachments?.[r.data.attachments.length - 1]?.url;
        if (r.ok && url) enviadasRef.current.set(f, url);
        else {
          const m = `Tarefa criada, mas a referência "${f.name}" não subiu (${r.erro ?? "sem url"}). Clique de novo para tentar só ela.`;
          erroRefRef.current = m; setErroRef(m);
        }
      }
      const urls = refs.map((f) => enviadasRef.current.get(f)).filter((u): u is string => !!u);
      if (urls.length && !erroRefRef.current && !criada.contentCardId) {
        const r = await chamar("/api/design-requests/update", { id: criada.id, attachments: [...(criada.attachments ?? []), ...urls] });
        if (!r.ok) {
          const m = `A demanda foi criada, mas as referências não vincularam (${r.erro}). Clique de novo para tentar.`;
          erroRefRef.current = m; setErroRef(m);
        }
      }
      // Falhou algo: segura o modal aberto pra pessoa ver o aviso.
      if (erroRefRef.current) { setSaving(false); return; }
    }

    // Toast de confirmacao visivel na aba de notificacoes (sino)
    pushNotification(
      "content",
      "Tarefa auto-iniciada criada",
      `"${title.trim()}" — ${client.nomeFantasia || client.name}. O card já está em "Com o designer" no quadro de produção.`,
      client.id,
    );
    setTimeout(() => {
      setSaving(false);
      onClose();
    }, 400);
  };

  const semEnviar = () => (criadaRef.current ? refs.some((f) => !enviadasRef.current.has(f)) : !!(title.trim() || briefing.trim() || refs.length || convertendo));
  useAvisarAoSair(semEnviar());
  /** Clique fora, Esc, X e Cancelar (2.8): no meio do envio não fecha; com algo digitado ou colado, pergunta. */
  const fechar = () => {
    if (saving) return;
    if (podeDescartar(semEnviar(), criadaRef.current ? "A referência que falta enviar" : "Esta tarefa")) onClose();
  };
  useFecharComEsc(fechar);

  return (
    <div className="fixed inset-0 z-50 bg-overlay backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in" onClick={fechar}>
      <div
        onPaste={aoColar}
        onDragOver={(e) => { e.preventDefault(); setArrastando(true); }}
        onDragLeave={() => setArrastando(false)}
        onDrop={(e) => { e.preventDefault(); setArrastando(false); const i = imagensDoDrop(e); if (i.length) void adicionarRefs(i); }}
        className="w-full max-w-lg bg-card border border-border rounded-2xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-primary/15 flex items-center justify-center">
              <Plus size={14} className="text-primary" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-foreground">Nova Tarefa</h2>
              <p className="text-[10px] text-muted-foreground">Tarefa auto-iniciada pelo designer</p>
            </div>
          </div>
          <button onClick={fechar} className="w-8 h-8 rounded-lg hover:bg-muted flex items-center justify-center text-muted-foreground transition-colors">
            <X size={16} />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <fieldset disabled={criou || saving} className="space-y-4 min-w-0 disabled:opacity-70">
          {/* Cliente */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">Cliente *</label>
            <select
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className="w-full bg-muted border border-border rounded-lg px-3 py-2 text-sm text-foreground outline-none focus:border-primary/50"
            >
              <option value="">Selecione um cliente...</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>{c.nomeFantasia || c.name}</option>
              ))}
            </select>
          </div>

          {/* Título */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">Título *</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex: Rebranding de capa Instagram"
              className={`w-full bg-muted border rounded-lg px-3 py-2 text-sm text-foreground outline-none focus:border-primary/50 ${
                deadline ? "border-border" : "border-destructive/40"
              }`}
            />
            {!deadline && (
              <p className="text-[10px] text-destructive mt-1">
                Sem data a demanda não entra no Fechamento do dia — ninguém vê que ela está faltando.
              </p>
            )}
          </div>

          {/* Formato + Prioridade */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">Formato</label>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value)}
                className="w-full bg-muted border border-border rounded-lg px-3 py-2 text-sm text-foreground outline-none focus:border-primary/50"
              >
                <option>Post</option>
                <option>Story</option>
                <option>Reels</option>
                <option>Carrossel</option>
                <option>Banner</option>
                <option>Outro</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">Prioridade</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as typeof priority)}
                className="w-full bg-muted border border-border rounded-lg px-3 py-2 text-sm text-foreground outline-none focus:border-primary/50"
              >
                <option value="low">Baixa</option>
                <option value="medium">Média</option>
                <option value="high">Alta</option>
                <option value="critical">Crítica</option>
              </select>
            </div>
          </div>

          {/* Prazo */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider flex items-center gap-1">
              <Calendar size={10} /> Data de entrega <span className="text-destructive">*</span>
            </label>
            <input
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className={`w-full bg-muted border rounded-lg px-3 py-2 text-sm text-foreground outline-none focus:border-primary/50 ${
                deadline ? "border-border" : "border-destructive/40"
              }`}
            />
            {!deadline && (
              <p className="text-[10px] text-destructive mt-1">
                Sem data a demanda não entra no Fechamento do dia — ninguém vê que ela está faltando.
              </p>
            )}
          </div>

          {/* Briefing — Markdown */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">Descrição / Briefing</label>
            <MarkdownEditor
              value={briefing}
              onChange={setBriefing}
              placeholder="O que precisa ser feito (markdown — **negrito**, listas, links, referências)..."
              minHeight={120}
              className="bg-muted"
            />
          </div>

          </fieldset>
          {criou && <p role="status" className="text-xs text-muted-foreground">A tarefa já foi criada. Para mudar o texto ou a data, abra o card no quadro.</p>}

          {/* Referência JÁ aqui — antes só dava pra anexar reabrindo a demanda depois de criada. */}
          <CampoReferencias
            arquivos={refs}
            onChange={(f) => { setRefs(f); setErroRef(null); }}
            onAdicionar={(f) => void adicionarRefs(f)}
            erro={erroRef}
            ocupado={saving}
            convertendo={convertendo}
          />
        </div>

        <div className="px-6 py-4 border-t border-border flex items-center justify-end gap-2">
          <button onClick={fechar} className="btn-ghost text-sm">Cancelar</button>
          <button
            onClick={handleSubmit}
            disabled={!canSubmit || saving || !!convertendo}
            className="flex items-center gap-2 px-5 py-2 rounded-lg bg-primary hover:bg-primary text-primary-foreground text-sm font-medium transition-colors disabled:opacity-50"
          >
            {saving ? <Loader size={13} className="animate-spin" /> : <Plus size={13} />}
            {saving ? "Criando..." : criadaRef.current ? "Tentar anexar de novo" : "Criar Tarefa"}
          </button>
        </div>
      </div>
    </div>
  );
}
