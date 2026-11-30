"use client";

// components/conteudo/EntregarArteModal.tsx — "Entregar arte". Saiu da tela do Designer (Leva 5b)
// para servir ao quadro de produção inteiro: o designer entrega pelo card, de qualquer vista.
//
// A entrega é UMA operação no servidor (/api/ops/entregar-arte → entregar_arte + a transição
// "entregue"): anexos viram entrega, a versão é registrada, o pedido de arte fecha e o card vai pra
// "Revisão interna". O estado final vem do servidor; o store só reflete.
//
// O QUE ENTRA NA ENTREGA (21/10/2026, auditoria 2.1): antes iam os ids de TODOS os anexos — o print
// de referência do social e a versão anterior viravam "entrega" e podiam ir ao grupo do cliente.
// Agora a regra é a do Modo foco (lib/conteudo/entrega-anexos.ts): vai só a versão nova; a anterior
// sai do card (o arquivo fica para comparar); referência e anexo sem classificação ficam de fora.

import { useEffect, useRef, useState } from "react";
import { CheckCircle, ExternalLink, FileText, FolderOpen, Clock, Upload, User } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import SignedImage from "@/components/shared/SignedImage";
import CardArtAttachments from "@/components/kanban/CardArtAttachments";
import { markdownPlainText } from "@/components/Markdown";
import { useClientsStore } from "@/stores/useClientsStore";
import { useContentStore, marcarMutacao } from "@/stores/useContentStore";
import { useNotificationsStore } from "@/stores/useNotificationsStore";
import { chamar } from "@/lib/api/chamar";
import { trilha } from "@/lib/obs/trilha";
import { entregarArte, novoOperationId } from "@/lib/ops/entregar-arte";
import { faltaParaEntregar, planejarEntrega, resumoDaEntrega } from "@/lib/conteudo/entrega-anexos";
import { TEXTO_DO_LIMITE } from "@/lib/upload/limites-arte";
import { aplicarEntregaNoStore, depoisDaEntrega, dizerQueda } from "@/components/conteudo/entrega";
import { infoEtapa, statusNaEtapa } from "@/lib/conteudo/etapas";
import { avisoAntesDeTrocar } from "@/lib/conteudo/producao";
import type { CardAttachment, ContentCard } from "@/lib/types";

export default function EntregarArteModal({ card, onClose }: { card: ContentCard; onClose: () => void }) {
  const clients = useClientsStore((s) => s.clients);
  const updateContentCard = useContentStore((s) => s.updateContentCard);
  const pushNotification = useNotificationsStore((s) => s.push);
  const [artLink, setArtLink] = useState(card.imageUrl && card.imageUrl.includes("drive.google.com") ? card.imageUrl : "");
  const [attachments, setAttachments] = useState<CardAttachment[] | null>(null); // null = carregando
  const [erroAnexos, setErroAnexos] = useState<string | null>(null);
  const [tentativaAnexos, setTentativaAnexos] = useState(0);
  const [initialRefs, setInitialRefs] = useState<CardAttachment[]>([]); // referências do social (tipo "referencia")
  // Versão nova chegando com uma anterior no card: a anterior sai (padrão do Modo foco).
  const [substituir, setSubstituir] = useState(true);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  // Um id por clique em "Entregar": repetição (rede caiu, clique duplo) reaproveita o mesmo id → mesma entrega.
  /** Vale para aquelas artes: mudou o que vai, é outra entrega. */
  const operacao = useRef<{ id: string; artes: string } | null>(null);
  const [error, setError] = useState("");
  // Foto convertendo ou arte subindo: entregar agora levaria a versão ANTERIOR (ou o carrossel pela metade).
  const [ocupado, setOcupado] = useState<string | null>(null);

  const clientDriveLink = clients.find((c) => c.id === card.clientId)?.driveLink;
  const isImageUrl = (url: string) => /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url);

  useEffect(() => {
    let alive = true;
    setErroAnexos(null);
    chamar<{ attachments?: CardAttachment[] }>(`/api/cards/${card.id}/attachments`).then((r) => {
      if (!alive) return;
      // Falha NÃO é "sem arte": mostrar a grade vazia fazia o designer reenviar o que já estava lá.
      if (!r.ok) { setErroAnexos(r.erro); return; }
      const list = r.data?.attachments ?? [];
      setAttachments(list);
      // Só o que É referência. Anexo sem classificação não é "do social" por palpite: aparece na grade
      // com o "?" para o designer marcar.
      setInitialRefs((prev) => (prev.length ? prev : list.filter((a) => a.id !== "legacy" && a.tipo === "referencia")));
    });
    return () => { alive = false; };
  }, [card.id, tentativaAnexos]);

  // A capa do card no quadro acompanha o que o designer anexa — só troca para uma ENTREGA.
  const handleAttachmentsChange = (next: CardAttachment[]) => {
    setAttachments(next);
    const real = next.filter((a) => a.id !== "legacy");
    const cover = real.find((a) => a.tipo === "entrega")?.url;
    marcarMutacao();
    useContentStore.setState((s) => ({
      contentCards: s.contentCards.map((c) =>
        c.id === card.id ? { ...c, cardAttachments: real, imageUrl: next.length === 0 ? undefined : (cover ?? c.imageUrl) } : c,
      ),
    }));
    if (next.length === 0 && card.imageUrl) {
      updateContentCard(card.id, { imageUrl: "" }).catch(() => {}); // o store já avisa a falha
    }
  };

  const plano = planejarEntrega((attachments ?? []).filter((a) => a.id !== "legacy"), { substituirAnterior: substituir });

  const fechar = () => {
    if (saving) return;
    if (ocupado && !window.confirm("Ainda há arte sendo convertida ou subindo. Fechar agora não entrega o card. Fechar mesmo assim?")) return;
    onClose();
  };

  const handleDeliver = async () => {
    setError("");
    if (ocupado) { setError("Espere a arte terminar de subir para entregar."); return; }
    const link = artLink.trim();
    trilha("entregar:clique", { card: card.id, artes: plano.entregar.length, refs: plano.referencias, anteriores: plano.anteriores, link: !!link, dr: card.designRequestId ?? null });
    const falta = faltaParaEntregar(plano, link);
    if (falta) { setError(falta); return; }
    // O link só vai quando não há anexo a entregar (como antes) — e agora isso inclui o card que só
    // tem a referência do social: antes a referência ia como entrega e o link colado era ignorado.
    const usaLink = plano.entregar.length === 0 && !!link;
    if (usaLink) {
      try {
        const url = new URL(link);
        if (!url.protocol.startsWith("http")) { setError("Link inválido — tem que começar com https://"); return; }
      } catch {
        setError("Link inválido — confira o endereço."); return;
      }
    }

    setSaving(true);
    try {
      const artes = [...plano.entregar, usaLink ? link : ""].join(",");
      if (operacao.current?.artes !== artes) operacao.current = { id: novoOperationId(), artes };
      const r = await entregarArte({
        cardId: card.id, designRequestId: card.designRequestId ?? null,
        attachmentIds: plano.entregar, urlsExternas: usaLink ? [link] : [],
        operationId: operacao.current.id,
      });
      // Esta operação já tinha sido feita e deixou de valer: o próximo clique é uma entrega nova.
      if (r.recusa?.refazer) operacao.current = null;
      if (!r.ok || !r.data?.card) throw new Error(r.erro ?? r.data?.error ?? "não entregou");
      const estado = r.data;
      operacao.current = null;
      aplicarEntregaNoStore(card, estado);
      trilha("entregar:ok", { card: card.id, artes: estado.delivery.urls.length });
      // A versão anterior sai do card, como no Modo foco (o arquivo fica para a comparação de versões).
      // Falha aqui não desfaz a entrega — mas é dita: senão as duas versões iriam ao cliente.
      const aRemover = plano.remover;
      if (aRemover.length) {
        const removidos: string[] = [];
        const falhas: string[] = [];
        for (const id of aRemover) {
          const r = await chamar(`/api/cards/${card.id}/attachments/${id}`, undefined, { method: "DELETE" });
          if (r.ok) removidos.push(id); else falhas.push(r.erro ?? "erro");
        }
        if (removidos.length) {
          marcarMutacao();
          useContentStore.setState((s) => ({
            contentCards: s.contentCards.map((c) => c.id === card.id
              ? { ...c, imageUrl: estado.delivery.urls[0] ?? c.imageUrl, cardAttachments: (c.cardAttachments ?? []).filter((x) => !removidos.includes(x.id)) }
              : c),
          }));
        }
        if (falhas.length) {
          toast.warning(`Arte entregue, mas ${falhas.length} arte${falhas.length > 1 ? "s" : ""} da versão anterior não saiu do card (${falhas[0]}). Remova na grade de artes.`);
        }
      }
      pushNotification("content", "Arte entregue pelo Designer", `"${card.title}" (${card.clientName}) — arte pronta para conferir.`, card.clientId, card.id);
      // Revisão automática por IA contra o briefing (preço, texto, regras) e o som. Best-effort.
      depoisDaEntrega(card);
      toast.success(statusNaEtapa(estado.card.status, "revisao") && !statusNaEtapa(card.status, "revisao")
        ? `Arte entregue — "${card.title}" foi pra ${infoEtapa("revisao").rotulo}.`
        : `Arte entregue em "${card.title}".`);
      dizerQueda(estado);
      setSaved(true);
      setTimeout(() => { setSaved(false); onClose(); }, 700);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "erro desconhecido";
      trilha("entregar:erro", { card: card.id, msg });
      setError(`Não foi possível entregar: ${msg}`);
      setSaving(false);
    }
  };

  const falta = faltaParaEntregar(plano, artLink);
  const vaiCair = avisoAntesDeTrocar(card);
  const podeEntregar = !falta;
  const resumo = attachments ? resumoDaEntrega(plano, artLink) : [];

  // Dialog do Radix: abre por cima do card aberto (camadas empilhadas) sem perder foco nem clique.
  return (
    <Dialog open onOpenChange={(aberto) => { if (!aberto) fechar(); }}>
      <DialogContent className="max-w-md max-h-[90vh] p-0 gap-0 flex flex-col overflow-hidden">
        <div className="p-5 pr-12 border-b border-border">
          <DialogTitle className="text-lone-h2 text-foreground flex items-center gap-2">
            <Upload size={15} className="text-primary" aria-hidden="true" /> Entregar arte
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground mt-1 truncate">{card.title} · {card.clientName}</DialogDescription>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {clientDriveLink && (
            <a href={clientDriveLink} target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-primary/5 border border-primary/20 hover:border-primary/40 transition-colors">
              <FolderOpen size={14} className="text-primary" />
              <span className="flex-1 text-xs text-foreground font-medium">Pasta do cliente no Drive</span>
              <ExternalLink size={12} className="text-primary" />
            </a>
          )}

          <div className="space-y-1.5">
            <p className="text-lone-eyebrow uppercase text-muted-foreground">Artes ({TEXTO_DO_LIMITE})</p>
            {erroAnexos ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
                <span>Não consegui carregar as artes do card: {erroAnexos}</span>
                <button type="button" onClick={() => setTentativaAnexos((n) => n + 1)} className="shrink-0 underline">Tentar de novo</button>
              </div>
            ) : attachments === null ? (
              <div className="flex items-center justify-center py-6 text-muted-foreground"><Upload size={16} className="animate-pulse" /></div>
            ) : (
              <CardArtAttachments
                cardId={card.id}
                existingAttachments={attachments.filter((a) => a.id !== "legacy")}
                legacyImageUrl={card.imageUrl}
                onAttachmentsChange={handleAttachmentsChange}
                tipo="entrega"
                onOcupado={setOcupado}
              />
            )}
            {plano.novas > 0 && plano.anteriores > 0 && (
              <label className="flex items-start gap-2 pt-1 text-xs text-muted-foreground cursor-pointer">
                <input type="checkbox" checked={substituir} onChange={(e) => setSubstituir(e.target.checked)} className="mt-0.5 w-4 h-4 accent-primary" />
                <span>Substituir a versão anterior no card ({plano.anteriores} arte{plano.anteriores > 1 ? "s" : ""}) — ela continua guardada para a comparação</span>
              </label>
            )}
          </div>

          <div className="flex items-center gap-2">
            <div className="flex-1 h-px bg-border" />
            <span className="text-lone-eyebrow uppercase text-muted-foreground">ou</span>
            <div className="flex-1 h-px bg-border" />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="link-arte" className="text-lone-eyebrow uppercase text-muted-foreground">Link da arte (Google Drive)</label>
            <input
              id="link-arte"
              value={artLink}
              onChange={(e) => { setArtLink(e.target.value); setError(""); }}
              placeholder="https://drive.google.com/file/d/..."
              className="w-full bg-background border border-input rounded-lg px-3 h-9 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary/50 outline-none"
            />
            {error && <p className="text-[11px] text-destructive">{error}</p>}
          </div>

          {artLink && artLink.includes("http") && (
            isImageUrl(artLink) ? (
              <div className="rounded-lg overflow-hidden border border-border bg-muted">
                <SignedImage src={artLink} alt="Prévia da arte" className="w-full max-h-48 object-contain" />
              </div>
            ) : (
              <a href={artLink} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-xs text-primary hover:underline">
                <ExternalLink size={11} /> Conferir o arquivo antes de entregar
              </a>
            )
          )}

          <div className="rounded-lg border border-border bg-muted/40 p-3 space-y-1.5 text-xs">
            <div className="flex items-center gap-2"><User size={11} className="text-muted-foreground" /><span className="text-muted-foreground">Social:</span><span className="text-foreground">{card.socialMedia || "—"}</span></div>
            <div className="flex items-center gap-2"><FileText size={11} className="text-muted-foreground" /><span className="text-muted-foreground">Formato:</span><span className="text-foreground">{card.format || "—"}</span></div>
            {card.dueDate && (
              <div className="flex items-center gap-2"><Clock size={11} className="text-muted-foreground" /><span className="text-muted-foreground">Data de postagem:</span><span className="text-foreground font-medium">{card.dueDate.slice(0, 10).split("-").reverse().join("/")}</span></div>
            )}
            {card.alteracaoMotivo && (
              <p className="pt-1.5 border-t border-border text-destructive leading-relaxed whitespace-pre-wrap">Alteração pedida: {card.alteracaoMotivo}</p>
            )}
            {card.briefing && (
              <p className="pt-1.5 border-t border-border text-muted-foreground leading-relaxed line-clamp-3">{markdownPlainText(card.briefing)}</p>
            )}
            {initialRefs.length > 0 && (
              <div className="pt-1.5 border-t border-border space-y-1.5">
                <p className="text-lone-eyebrow uppercase text-muted-foreground">Referência do social ({initialRefs.length})</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {initialRefs.map((ref, i) => (
                    <a key={ref.id} href={ref.url} target="_blank" rel="noopener noreferrer" title="Abrir referência"
                      className="block rounded-md overflow-hidden border border-border hover:border-primary/40 transition-colors">
                      <SignedImage src={ref.url} alt={`Referência ${i + 1}`} className="w-full h-16 object-cover bg-muted" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="p-5 border-t border-border space-y-3">
          {/* O que vai antes do clique (21/10/2026): a entrega decide o que o cliente vai receber. */}
          {podeEntregar && !ocupado && resumo.length > 0 && (
            <ul className="space-y-0.5 text-[11px] text-muted-foreground" aria-label="O que vai nesta entrega">
              {resumo.map((linha) => <li key={linha}>{linha}</li>)}
            </ul>
          )}
          {/* Botão desabilitado diz o que falta (só depois de carregar as artes, para não assustar à toa). */}
          {vaiCair && <p className="rounded-md border border-lone-warning-border bg-lone-warning-bg px-2 py-1.5 text-[11px] leading-snug text-lone-warning">{vaiCair}</p>}
          {ocupado && <p role="status" className="text-[11px] text-muted-foreground">{ocupado} O botão libera quando terminar.</p>}
          {attachments && falta && !ocupado && <p className="text-[11px] text-lone-warning">{falta}</p>}
          <div className="flex gap-2">
            <button onClick={fechar} className="flex-1 h-9 rounded-lg text-sm text-muted-foreground hover:text-foreground hover:bg-accent transition-colors">Cancelar</button>
            <button
              type="button"
              onClick={handleDeliver}
              disabled={saved || saving || !podeEntregar || !!ocupado}
              className="flex-1 flex items-center justify-center gap-2 h-9 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-40"
            >
              {saved ? <><CheckCircle size={14} /> Entregue</> : saving ? <><Upload size={14} className="animate-pulse" /> Entregando…</> : <><Upload size={14} /> Entregar arte</>}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
