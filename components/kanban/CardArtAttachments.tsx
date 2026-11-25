"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { X, Plus, Upload, ImageIcon, ChevronLeft, ChevronRight, Download, Loader2, AlertCircle } from "lucide-react";
import type { CardAttachment } from "@/lib/types";
import { toast } from "sonner";
import { chamar } from "@/lib/api/chamar";
import { trilha } from "@/lib/obs/trilha";
import { useImagePaste } from "@/lib/hooks/useImagePaste";
import { usePrepararImagens } from "@/lib/hooks/usePrepararImagens";
import { ACEITA_ARTE } from "@/lib/upload/imagem";
import { MAX_ARTES_POR_CARD, frasesDeRecusa, resumoDoUploadParcial, separarArquivos } from "@/lib/upload/limites-arte";

// Limites e mensagens num lugar só (lib/upload/limites-arte.ts) — os mesmos do /api/upload-art.
// Mesmo teto do /api/upload-art (carrossel do Instagram).
export const MAX_ARTES = MAX_ARTES_POR_CARD;
const LEGACY_ID = "legacy";

interface CardArtAttachmentsProps {
  cardId: string;
  existingAttachments: CardAttachment[];
  legacyImageUrl?: string | null;
  onAttachmentsChange: (attachments: CardAttachment[]) => void;
  maxItems?: number;
  readOnly?: boolean;
  /**
   * O que ESTE uploader sobe: "entrega" (arte final do designer) ou "referencia" (material do social).
   * Sem isso o anexo nascia com tipo NULL e virava um terceiro caminho de entrega (18/09: mesmo card
   * com `entrega,null`), que a publicação recusa e o quadro não sabe ler.
   */
  tipo?: "entrega" | "referencia";
  /**
   * Frase do que está em andamento (convertendo, subindo); null = nada. Quem decide com base na lista de artes
   * (o "Entregar") espera: com a foto ainda convertendo, o clique reentregava a versão anterior.
   */
  onOcupado?: (frase: string | null) => void;
}

interface PendingUpload {
  tempId: string;
  name: string;
  error?: string;
}

function makeLegacyAttachment(cardId: string, url: string): CardAttachment {
  return { id: LEGACY_ID, card_id: cardId, url, path: "", position: 0, created_at: "" };
}

function buildVisibleArts(
  attachments: CardAttachment[],
  cardId: string,
  legacyImageUrl?: string | null,
): CardAttachment[] {
  if (attachments.length > 0) return attachments;
  if (legacyImageUrl) return [makeLegacyAttachment(cardId, legacyImageUrl)];
  return [];
}

// ── Lightbox ─────────────────────────────────────────────────────────────────

function Lightbox({
  arts,
  initialIndex,
  onClose,
}: {
  arts: CardAttachment[];
  initialIndex: number;
  onClose: () => void;
}) {
  const [idx, setIdx] = useState(initialIndex);
  const current = arts[idx];

  const prev = () => setIdx((i) => Math.max(0, i - 1));
  const next = () => setIdx((i) => Math.min(arts.length - 1, i + 1));

  const handleKey = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft") prev();
      if (e.key === "ArrowRight") next();
    },
    [onClose],
  );

  if (!current) return null;

  return (
    <div
      className="fixed inset-0 z-[200] bg-overlay-strong flex items-center justify-center"
      onClick={onClose}
      onKeyDown={handleKey}
      tabIndex={-1}
      autoFocus
    >
      {/* Prev */}
      {idx > 0 && (
        <button
          className="absolute left-4 top-1/2 -translate-y-1/2 p-2 rounded-full bg-[color-mix(in_srgb,var(--overlay-foreground)_10%,transparent)] hover:bg-[color-mix(in_srgb,var(--overlay-foreground)_20%,transparent)] text-overlay-foreground transition-colors"
          onClick={(e) => { e.stopPropagation(); prev(); }}
          aria-label="Arte anterior"
        >
          <ChevronLeft size={24} />
        </button>
      )}

      {/* Image */}
      <div className="max-w-[90vw] max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
        <img
          src={current.url}
          alt={`Arte ${idx + 1}`}
          className="max-w-full max-h-[85vh] object-contain rounded-lg shadow-2xl"
        />
        <div className="flex items-center justify-between mt-3">
          <span className="text-[color-mix(in_srgb,var(--overlay-foreground)_60%,transparent)] text-xs">
            {idx + 1} / {arts.length}
          </span>
          <a
            href={current.url}
            download
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-1.5 text-xs text-[color-mix(in_srgb,var(--overlay-foreground)_60%,transparent)] hover:text-overlay-foreground transition-colors"
          >
            <Download size={12} /> Baixar
          </a>
        </div>
      </div>

      {/* Next */}
      {idx < arts.length - 1 && (
        <button
          className="absolute right-4 top-1/2 -translate-y-1/2 p-2 rounded-full bg-[color-mix(in_srgb,var(--overlay-foreground)_10%,transparent)] hover:bg-[color-mix(in_srgb,var(--overlay-foreground)_20%,transparent)] text-overlay-foreground transition-colors"
          onClick={(e) => { e.stopPropagation(); next(); }}
          aria-label="Próxima arte"
        >
          <ChevronRight size={24} />
        </button>
      )}

      {/* Close */}
      <button
        className="absolute top-4 right-4 p-2 rounded-full bg-[color-mix(in_srgb,var(--overlay-foreground)_10%,transparent)] hover:bg-[color-mix(in_srgb,var(--overlay-foreground)_20%,transparent)] text-overlay-foreground transition-colors"
        onClick={onClose}
        aria-label="Fechar (ESC)"
      >
        <X size={18} />
      </button>
    </div>
  );
}

// ── Confirmation dialog ───────────────────────────────────────────────────────

function ConfirmRemoveDialog({
  onConfirm,
  onCancel,
}: {
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[150] bg-overlay flex items-center justify-center" onClick={onCancel}>
      <div
        className="bg-card border border-border rounded-xl p-5 max-w-xs w-full mx-4 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="text-sm text-foreground font-medium">Remover esta arte?</p>
        <p className="text-xs text-muted-foreground">
          Ela sai do card. Dá para desfazer logo em seguida, no aviso que aparece.
        </p>
        <div className="flex items-center gap-2 justify-end">
          <button
            onClick={onCancel}
            className="text-xs px-3 py-1.5 rounded-lg text-muted-foreground hover:text-foreground transition-colors"
          >
            Cancelar
          </button>
          <button
            onClick={onConfirm}
            className="text-xs px-3 py-1.5 rounded-lg bg-destructive/10 text-destructive border border-destructive/20 hover:bg-destructive/20 transition-colors"
          >
            Remover
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export default function CardArtAttachments({
  cardId,
  existingAttachments,
  legacyImageUrl,
  onAttachmentsChange,
  maxItems = MAX_ARTES,
  readOnly = false,
  tipo,
  onOcupado,
}: CardArtAttachmentsProps) {
  const [attachments, setAttachments] = useState<CardAttachment[]>(() =>
    buildVisibleArts(existingAttachments, cardId, legacyImageUrl),
  );
  const [pending, setPending] = useState<PendingUpload[]>([]);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // REFERÊNCIA x ENTREGA. Sem essa marca, a publicação automática manda pro Instagram do cliente
  // a referência que o social anexou pro designer. Fica clicável na própria arte porque quem sabe
  // qual é qual é quem está olhando o card — e há 782 anexos antigos sem classificação.
  const [marcando, setMarcando] = useState<string | null>(null);
  // A lista de AGORA (não a do clique): um upload pode terminar enquanto a marcação está no ar.
  const atuaisRef = useRef(attachments);
  atuaisRef.current = attachments;
  const marcarTipo = async (att: CardAttachment, tipo: "referencia" | "entrega") => {
    setMarcando(att.id);
    const r = await chamar(`/api/cards/${cardId}/attachments/${att.id}`, { tipo }, { method: "PATCH" });
    // Avisa o pai também (21/10/2026): o "Entregar arte" decide o que entrega pelo tipo — marcar
    // "entrega" aqui e o modal seguir com a lista velha deixava a arte de fora sem explicação.
    if (r.ok) updateAttachments(atuaisRef.current.map((a) => (a.id === att.id ? { ...a, tipo } : a)));
    else setGlobalError(`Não consegui marcar o tipo da arte: ${r.erro}`);
    setMarcando(null);
  };

  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isDraggingRef = useRef(false);
  const [isDragging, setIsDragging] = useState(false);

  // ── helpers ────────────────────────────────────────────────────────────────

  // null = não consegui recarregar (a lista velha na tela esconderia a arte que acabou de subir).
  const reloadAttachments = useCallback(async (): Promise<CardAttachment[] | null> => {
    const r = await chamar<{ attachments?: CardAttachment[] }>(`/api/cards/${cardId}/attachments`);
    if (!r.ok) return null;
    return r.data?.attachments ?? [];
  }, [cardId]);

  const updateAttachments = useCallback(
    (next: CardAttachment[]) => {
      setAttachments(next);
      onAttachmentsChange(next);
    },
    [onAttachmentsChange],
  );

  // ── upload ─────────────────────────────────────────────────────────────────
  //
  // 24/10/2026 (auditoria de erro recuperável, 2.7): o erro piscava e sumia (o `finally` tirava o
  // quadradinho de erro na mesma hora), e quando 2 de 5 artes subiam a lista não recarregava — a
  // tela escondia as 2, a pessoa mandava as 5 de novo e o card ficava com arte repetida. Agora:
  // arquivo fora do limite é recusado na hora com o motivo, a lista SEMPRE recarrega depois do
  // envio (inclusive na falha) e o erro fica na tela até a pessoa fechar, dizendo o que subiu e o
  // que falta mandar.

  const { preparar, convertendo } = usePrepararImagens();
  // Um envio por vez, na ordem em que a pessoa escolheu: dois em paralelo trocavam a ordem do carrossel.
  const filaDeEnvio = useRef<Promise<unknown>>(Promise.resolve());
  const [enviosNaFila, setEnviosNaFila] = useState(0);
  const montado = useRef(true);
  useEffect(() => { montado.current = true; return () => { montado.current = false; }; }, []);
  // Fechou antes de terminar: o motivo não pode ficar num componente que não está mais na tela.
  const dizerErro = useCallback((frase: string) => {
    if (montado.current) setGlobalError(frase);
    else toast.error(frase, { duration: 15_000 });
  }, []);
  const ocupado = convertendo ?? (enviosNaFila > 0 ? "Subindo as artes…" : null);
  const avisarOcupado = useRef(onOcupado);
  avisarOcupado.current = onOcupado;
  useEffect(() => { avisarOcupado.current?.(ocupado); }, [ocupado]);

  const enviarAgora = useCallback(
    async (files: File[]) => {
      if (montado.current) setGlobalError(null);

      // HEIC do iPhone vira JPEG aqui, antes da regra de tamanho.
      const { prontos, recusados: naoConvertidos } = await preparar(files);

      // Conta só attachments reais (ignora a capa legada). A lista de AGORA: o envio anterior pode ter acabado de mudá-la.
      const attachments = atuaisRef.current;
      const realCount = attachments.filter((a) => a.id !== LEGACY_ID).length;
      // Teto menor que o do servidor (prop maxItems) conta como se o card já tivesse a diferença.
      const { aceitos, recusados } = separarArquivos(prontos, realCount + Math.max(0, MAX_ARTES_POR_CARD - maxItems));
      const recusa = frasesDeRecusa([...naoConvertidos, ...recusados]);
      if (!aceitos.length) {
        dizerErro(recusa ?? "Nenhum arquivo para enviar.");
        return;
      }

      const tempIds = aceitos.map((_, i) => `pending_${Date.now()}_${i}`);
      setPending((prev) => [
        ...prev,
        ...aceitos.map((f, i) => ({ tempId: tempIds[i], name: f.name })),
      ]);

      try {
        const formData = new FormData();
        formData.append("cardId", cardId);
        if (tipo) formData.append("tipo", tipo);
        for (const f of aceitos) formData.append("file", f);

        // `chamar` trata os dois modos de falha que faltavam: rede caída (authedFetch rejeitava e a
        // exceção subia sem ninguém tratar) e corpo em HTML num 502 de deploy.
        const res = await chamar("/api/upload-art", formData);
        trilha("upload:resultado", { card: cardId, arquivos: aceitos.length, ok: res.ok, status: res.status, erro: res.ok ? null : res.erro });

        // Recarrega SEMPRE: na falha no meio, as que subiram já estão no card e precisam aparecer.
        const fresh = await reloadAttachments();
        if (fresh) updateAttachments(fresh);

        if (!res.ok) {
          // A capa legada vira anexo no 1º upload (migração do servidor) — não conta como arte nova.
          const capaMigrada = attachments.some((a) => a.id === LEGACY_ID) ? 1 : 0;
          const subiram = fresh ? Math.max(0, fresh.filter((a) => a.id !== LEGACY_ID).length - realCount - capaMigrada) : 0;
          const resumo = fresh
            ? resumoDoUploadParcial({ nomes: aceitos.map((f) => f.name), subiram, erro: res.erro ?? "erro no upload" })
            : `O envio falhou (${res.erro ?? "erro no upload"}) e não consegui atualizar a lista — feche e abra o card para ver o que subiu antes de mandar de novo.`;
          dizerErro([resumo, recusa].filter(Boolean).join(" "));
          return;
        }
        if (!fresh) dizerErro(["A arte subiu, mas não consegui atualizar a lista. Feche e abra o card pra ver.", recusa].filter(Boolean).join(" "));
        else if (recusa) dizerErro(`${aceitos.length === 1 ? "1 arte subiu" : `${aceitos.length} artes subiram`}. ${recusa}`);
      } finally {
        setPending((prev) => prev.filter((p) => !tempIds.includes(p.tempId)));
      }
    },
    [cardId, maxItems, reloadAttachments, updateAttachments, tipo, preparar, dizerErro],
  );
  const envioAtual = useRef(enviarAgora);
  envioAtual.current = enviarAgora;
  const handleUpload = useCallback((files: File[]): Promise<void> => {
    setEnviosNaFila((n) => n + 1);
    const vez = filaDeEnvio.current
      .then(() => envioAtual.current(files))
      .catch((e) => dizerErro(`O envio falhou: ${e instanceof Error ? e.message : "erro"}. Mande de novo.`))
      .finally(() => setEnviosNaFila((n) => n - 1));
    filaDeEnvio.current = vez;
    return vez;
  }, [dizerErro]);

  // ── paste ──────────────────────────────────────────────────────────────────

  useImagePaste({
    enabled: isFocused && !readOnly,
    onPaste: handleUpload,
    containerRef,
  });

  // ── remove ─────────────────────────────────────────────────────────────────

  const confirmRemove = useCallback(
    async (attachmentId: string) => {
      setConfirmRemoveId(null);

      if (attachmentId === LEGACY_ID) {
        // Card legado sem attachment real — apenas limpa visualmente (não chama API)
        updateAttachments([]);
        return;
      }

      const r = await chamar(`/api/cards/${cardId}/attachments/${attachmentId}`, undefined, { method: "DELETE" });
      if (!r.ok) {
        setGlobalError(`Não consegui remover a arte: ${r.erro}`);
        return;
      }

      updateAttachments(atuaisRef.current.filter((a) => a.id !== attachmentId));
      // Lixeira (4.12): o arquivo fica guardado. O card pode já estar fechado quando a pessoa clica em Desfazer.
      toast.success("Arte removida do card.", { duration: 10_000, action: { label: "Desfazer", onClick: () => { void (async () => {
        const d = await chamar(`/api/cards/${cardId}/attachments/${attachmentId}`, { restaurar: true }, { method: "PATCH" });
        if (!d.ok) { toast.error(`Não devolvi a arte: ${d.erro}`); return; }
        const fresh = await reloadAttachments();
        if (fresh) updateAttachments(fresh);
        toast.success(fresh ? "A arte voltou ao card." : "A arte voltou ao card. Feche e abra o card para ver.");
      })(); } } });
    },
    [cardId, updateAttachments, reloadAttachments],
  );

  // ── drag-and-drop ──────────────────────────────────────────────────────────

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!isDraggingRef.current) {
      isDraggingRef.current = true;
      setIsDragging(true);
    }
  };
  const handleDragLeave = (e: React.DragEvent) => {
    if (!containerRef.current?.contains(e.relatedTarget as Node)) {
      isDraggingRef.current = false;
      setIsDragging(false);
    }
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    isDraggingRef.current = false;
    setIsDragging(false);
    if (readOnly) return;
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) handleUpload(files);
  };

  // ── file picker ────────────────────────────────────────────────────────────

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length > 0) handleUpload(files);
    e.target.value = "";
  };

  // ── render ─────────────────────────────────────────────────────────────────

  const slots = attachments.length + pending.length;
  const showAddSlot = slots < maxItems && !readOnly && !convertendo;

  return (
    <>
      <div
        ref={containerRef}
        tabIndex={0}
        aria-label="Artes do card"
        className={`outline-none rounded-xl transition-colors ${
          isDragging
            ? "ring-2 ring-primary/60 bg-primary/5"
            : isFocused
            ? "ring-1 ring-border"
            : ""
        }`}
        onFocus={() => setIsFocused(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setIsFocused(false);
          }
        }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={ACEITA_ARTE}
          multiple
          className="hidden"
          onChange={handleFileChange}
        />

        {/* Grid — 2 colunas: artes em formato maior (antes eram 5 col, ficava minúsculo).
            max-h + overflow-y-auto: com MUITAS artes o grid não estoura o quadro (empurrava
            pra fora ao subir vários) — passa a rolar dentro de uma área limitada. */}
        <div className="grid grid-cols-2 gap-2 max-h-[62vh] overflow-y-auto pr-0.5">
          {/* Existing attachments */}
          {attachments.map((art, idx) => (
            <div
              key={art.id}
              className="relative aspect-square rounded-lg overflow-hidden bg-muted border border-border group cursor-pointer"
              onClick={() => setLightboxIdx(idx)}
              aria-label={`Arte ${idx + 1}, clique pra ampliar`}
            >
              <img
                src={art.url}
                alt={`Arte ${idx + 1}`}
                className="w-full h-full object-cover"
              />
              {/* Etiqueta: o que esta arte É. Sem classificação aparece em vermelho, porque é o
                  estado que impede a publicação — e o conserto é clicar em "entrega". */}
              {art.id !== LEGACY_ID && !readOnly && (
                <div
                  className="absolute top-1 left-1 flex gap-0.5 z-10"
                  onClick={(e) => e.stopPropagation()}
                >
                  {(["referencia", "entrega"] as const).map((t) => {
                    const ativo = art.tipo === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        disabled={marcando === art.id}
                        onClick={() => marcarTipo(art, t)}
                        title={t === "referencia"
                          ? "Referência que o social passou pro designer — NÃO vai pro Instagram"
                          : "Arte final do designer — é esta que a publicação usa"}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wide transition-all disabled:opacity-40 ${
                          ativo
                            ? t === "entrega"
                              ? "bg-lone-success text-background"
                              : "bg-lone-warning text-background"
                            : "bg-overlay text-[color-mix(in_srgb,var(--overlay-foreground)_70%,transparent)] hover:bg-overlay-strong"
                        }`}
                      >
                        {t === "referencia" ? "ref" : "entrega"}
                      </button>
                    );
                  })}
                  {!art.tipo && (
                    <span
                      className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-destructive text-destructive-foreground"
                      title="Sem classificação — a publicação automática recusa até você marcar"
                    >
                      ?
                    </span>
                  )}
                </div>
              )}
              {/* Ações no hover: baixar + (ampliar via clique no card) */}
              <a
                href={art.url}
                download={`arte-${idx + 1}`}
                target="_blank"
                rel="noopener noreferrer"
                className={`absolute top-1 ${readOnly ? "right-1" : "right-7"} p-1 rounded-full bg-overlay text-overlay-foreground opacity-0 group-hover:opacity-100 transition-opacity hover:bg-primary`}
                onClick={(e) => e.stopPropagation()}
                aria-label="Baixar arte"
                title="Baixar / abrir em tamanho grande"
              >
                <Download size={11} />
              </a>
              {/* Remove button */}
              {!readOnly && (
                <button
                  className="absolute top-1 right-1 p-1 rounded-full bg-overlay text-overlay-foreground opacity-0 group-hover:opacity-100 transition-opacity hover:bg-destructive/80"
                  onClick={(e) => { e.stopPropagation(); setConfirmRemoveId(art.id); }}
                  aria-label="Remover arte"
                >
                  <X size={11} />
                </button>
              )}
              {/* Dica de ampliar (canto inferior direito) */}
              <span className="absolute bottom-1 right-1 text-[8px] bg-overlay text-overlay-foreground rounded px-1 py-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                ampliar
              </span>
              {/* Position badge */}
              {art.id !== LEGACY_ID && (
                <span className="absolute bottom-1 left-1 text-[9px] bg-overlay text-overlay-foreground rounded px-1 py-0.5">
                  {art.position + 1}
                </span>
              )}
              {art.id === LEGACY_ID && (
                <span className="absolute bottom-1 left-1 text-[9px] bg-primary text-primary-foreground rounded px-1 py-0.5">
                  capa
                </span>
              )}
            </div>
          ))}

          {/* Pending uploads */}
          {pending.map((p) => (
            <div
              key={p.tempId}
              className="relative aspect-square rounded-lg overflow-hidden bg-muted border border-border flex flex-col items-center justify-center gap-1"
            >
              {p.error ? (
                <>
                  <AlertCircle size={14} className="text-destructive" />
                  <span className="text-[9px] text-destructive text-center px-1 leading-tight">{p.error}</span>
                </>
              ) : (
                <>
                  <Loader2 size={14} className="text-primary animate-spin" />
                  <span className="text-[9px] text-muted-foreground">enviando...</span>
                </>
              )}
            </div>
          ))}

          {/* Foto do iPhone virando JPEG */}
          {convertendo && (
            <div role="status" className="aspect-square rounded-lg bg-muted border border-border flex flex-col items-center justify-center gap-1">
              <Loader2 size={14} className="text-primary animate-spin" aria-hidden="true" />
              <span className="text-[10px] text-muted-foreground text-center px-1">{convertendo}</span>
            </div>
          )}

          {/* Add slot */}
          {showAddSlot && (
            <button
              className="aspect-square rounded-lg border-2 border-dashed border-border flex flex-col items-center justify-center gap-1.5 text-muted-foreground hover:border-primary/40 hover:text-foreground hover:bg-muted/50 transition-all"
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => e.key === "Enter" && fileInputRef.current?.click()}
              aria-label="Adicionar arte"
            >
              <Plus size={16} />
              <span className="text-[9px] text-center leading-tight">Adicionar arte</span>
            </button>
          )}
        </div>

        {/* Hint */}
        {!readOnly && (
          <div className="mt-2 flex items-center gap-1.5 text-[10px] text-muted-foreground">
            <Upload size={10} />
            {isFocused
              ? "Cole com Ctrl+V · Arraste · ou clique em +"
              : "Foque aqui e cole com Ctrl+V (Cmd+V)"}
          </div>
        )}
        {attachments.length > 0 && (
          <p className="mt-1 text-[10px] text-muted-foreground">Clique na arte pra ver em <b>tamanho grande</b> · passe o mouse pra <b>baixar</b>.</p>
        )}

        {/* Erro: fica até a pessoa fechar (antes sumia em segundos, antes de dar tempo de ler). */}
        {globalError && (
          <div role="alert" className="mt-2 flex items-start gap-1.5 text-[11px] leading-snug text-destructive bg-lone-danger-bg border border-lone-danger-border rounded-md px-2 py-1.5">
            <AlertCircle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>{globalError}</span>
            <button
              type="button"
              className="ml-auto shrink-0 p-0.5 text-destructive hover:text-foreground"
              onClick={() => setGlobalError(null)}
              aria-label="Fechar o aviso"
            >
              <X size={11} />
            </button>
          </div>
        )}

        {/* Empty state */}
        {attachments.length === 0 && pending.length === 0 && !readOnly && (
          <div className="mt-2 flex flex-col items-center gap-2 py-4 border border-dashed border-border rounded-lg text-muted-foreground">
            <ImageIcon size={24} />
            <p className="text-xs text-center">Nenhuma arte ainda</p>
            <p className="text-[10px] text-center text-muted-foreground/60">
              Arraste, cole (Ctrl+V) ou clique em +
            </p>
          </div>
        )}
      </div>

      {/* Lightbox */}
      {lightboxIdx !== null && (
        <Lightbox
          arts={attachments}
          initialIndex={lightboxIdx}
          onClose={() => setLightboxIdx(null)}
        />
      )}

      {/* Confirm remove */}
      {confirmRemoveId !== null && (
        <ConfirmRemoveDialog
          onConfirm={() => confirmRemove(confirmRemoveId)}
          onCancel={() => setConfirmRemoveId(null)}
        />
      )}
    </>
  );
}
