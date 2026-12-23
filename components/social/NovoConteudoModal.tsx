"use client";

// components/social/NovoConteudoModal.tsx — "Novo conteúdo": o card e as referências do designer num envio só.
// Saiu de app/social/page.tsx (Onda 2) para poder ser testado. Integração de 30/11/2026: as duas mudanças que a
// produção fez no modal ainda dentro da página vieram para cá — "Mandar para o designer agora" (lib/conteudo/novo-card.ts)
// e o aviso de dia do título diferente da data (lib/conteudo/data-do-titulo.ts).

import { useAvisarAoSair } from "@/lib/hooks/useAvisarAoSair";
import { toast } from "sonner";
import { trilha } from "@/lib/obs/trilha";
import MateriaisResumo from "@/components/clients/MateriaisResumo";
import { MarkdownEditor } from "@/components/Markdown";
import { chaveDoEnvio, novoFormulario } from "@/lib/conteudo/chave-envio";
import { mesmoTexto } from "@/lib/conteudo/edicao-card";
import { podeDescartar } from "@/lib/ui/descarte";
import { papelPode } from "@/lib/conteudo/producao";
import { avisoDoCardNaPauta, planoDoNovoCard, textoMandarAoDesigner } from "@/lib/conteudo/novo-card";
import { conflitoDataDoTitulo } from "@/lib/conteudo/data-do-titulo";
import { useProducao } from "@/components/conteudo/useProducao";
import { todaySP } from "@/lib/utils";
import type { ContentCard, Client, Priority } from "@/lib/types";
import { Instagram, ImageIcon } from "lucide-react";
import { useState, useMemo, useRef, useEffect } from "react";
import { imagensDoPaste, imagensDoDrop } from "@/lib/upload/imagens-coladas";
import { frasesDeRecusa, resumoDasReferencias, separarArquivos } from "@/lib/upload/limites-arte";
import { chamar } from "@/lib/api/chamar";
import { usePrepararImagens } from "@/lib/hooks/usePrepararImagens";
import CampoReferencias from "@/components/social/CampoReferencias";
import { useRole } from "@/lib/context/RoleContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import AprendizadoDoCliente from "@/components/conteudo/AprendizadoDoCliente";
import { Button } from "@/components/ui/button";
import { useClientsStore } from "@/stores/useClientsStore";
import { clientesDoQuadro, socialDoCard } from "@/lib/conteudo/dono-social";
import { useContentStore } from "@/stores/useContentStore";

interface NewContentCardModalProps {
  defaultDate?: string;
  defaultClient?: Client;
  /** O quadro aberto em /social (de quem, ou "Todos"). Sem ele, o próprio. */
  quadro?: string;
  onClose: () => void;
}

export default function NovoConteudoModal({ defaultDate, defaultClient, quadro, onClose }: NewContentCardModalProps) {
  const clients = useClientsStore((s) => s.clients);
  const addContentCard = useContentStore((s) => s.addContentCard);
  const { currentUser, role } = useRole();

  // Social media só vê seus clientes (carteira). Admin/manager/designer veem todos.
  // Mesma lógica do workspace selector da página /social.
  const visibleClients = useMemo(() => {
    if (role === "social") {
      // Social no contrato E na carteira. Só o nome gravado não basta: cliente que virou só-tráfego
      // continuava no quadro do social antigo (30/09).
      // Cobrindo o colega (quadro dele aberto): os clientes dele (3.1).
      return clientesDoQuadro(clients, quadro ?? currentUser);
    }
    return clients;
  }, [clients, role, currentUser, quadro]);

  const [title, setTitle] = useState("");
  const [clientId, setClientId] = useState(defaultClient?.id ?? "");
  const [format, setFormat] = useState("Post");
  const [priority, setPriority] = useState<ContentCard["priority"]>("medium");
  const [dueDate, setDueDate] = useState(defaultDate ?? "");
  const [dueTime, setDueTime] = useState("");
  const [briefing, setBriefing] = useState("");
  // MANDAR AO DESIGNER NA CRIAÇÃO (chamado de 30/11/2026): o card nascia só na Pauta e o designer não
  // via; o segundo passo (arrastar) era esquecido. Marcado por padrão — ver lib/conteudo/novo-card.ts.
  const [mandarAoDesigner, setMandarAoDesigner] = useState(true);
  const podePedirArte = papelPode(role, "pedir_arte");
  const { acao } = useProducao();

  const selectedClient = visibleClients.find((c) => c.id === clientId);
  // O título diz um dia e a data outro (30/11/2026): o modal abre com a data de hoje, e "SEX 13" no
  // título com a data intocada criava o card — e o pedido de arte — para hoje. Avisa no campo.
  const conflitoData = conflitoDataDoTitulo(title, dueDate, todaySP());
  // Exige o cliente RESOLVIDO, não só o id preenchido: clientName é desnormalizado (aparece no
  // card e na busca do board), e id sem cliente na lista gravaria a demanda com o nome em branco.
  const canSubmit = title.trim() && clientId && selectedClient && dueDate && dueTime && priority;
  // O QUE FALTA, ONDE A PESSOA ESTÁ OLHANDO. O modal é longo: quem rola até o fim vê o botão
  // apagado e, logo acima, o aviso amarelo do Drive — e lê o aviso como se fosse o erro
  // ("erro para pedir arte", 14/09). O motivo real (sem horário) ficava lá em cima, fora da tela.
  const faltando = [
    !title.trim() && "título",
    !(clientId && selectedClient) && "cliente",
    !dueDate && "data de postagem",
    !dueTime && "horário",
  ].filter(Boolean) as string[];

  // REFERÊNCIA JÁ NA CRIAÇÃO (pedido do social, 03/08). Antes só dava pra anexar DEPOIS: criava a
  // demanda, reabria, e só então subia a imagem — três passos pra uma coisa só, e no meio disso o
  // designer já podia ter puxado o card sem a referência.
  // Sobe DEPOIS de criar porque o upload precisa do id do card; se o upload falhar, a demanda
  // continua criada (perder o card por causa de um anexo seria pior) e a pessoa é avisada.
  //
  // 24/10/2026 (auditoria de erro recuperável, 2.15): o limite não era dito (o print de 14 MB só
  // falhava DEPOIS de criar), e clicar em "Criar" de novo criava OUTRO card e subia todas as
  // referências de novo. Agora o arquivo é conferido ao ser escolhido, com o limite escrito; o card
  // criado fica guardado e a nova tentativa manda só as referências que falharam.
  const [refs, setRefs] = useState<File[]>([]);
  const [arrastando, setArrastando] = useState(false);
  const [subindoRef, setSubindoRef] = useState(false);
  const [erroRef, setErroRef] = useState<string | null>(null);
  /** O card que esta janela já criou — "Criar" de novo não cria outro. */
  const [cardCriado, setCardCriado] = useState<{ id: string; titulo: string; card: ContentCard; pedirArte: boolean } | null>(null);

  /** Confere cada arquivo na hora em que é escolhido/colado/arrastado: o que passa do limite fica de fora com o motivo. */
  const { preparar, convertendo } = usePrepararImagens();
  const refsAtuais = useRef<File[]>([]);
  useEffect(() => { refsAtuais.current = refs; }, [refs]); // a conversão é assíncrona: conta o que há AGORA
  const adicionarRefs = async (novos: File[]) => {
    setErroRef(null);
    const { prontos, recusados: naoConvertidos } = await preparar(novos); // HEIC do iPhone vira JPEG aqui
    const { aceitos, recusados } = separarArquivos(prontos, refsAtuais.current.length);
    if (aceitos.length) { refsAtuais.current = [...refsAtuais.current, ...aceitos]; setRefs((r) => [...r, ...aceitos]); }
    setErroRef(frasesDeRecusa([...naoConvertidos, ...recusados]));
  };

  // Ctrl+V em qualquer ponto do modal. Só age quando veio imagem — colar texto no briefing segue
  // funcionando normal.
  const aoColar = (e: React.ClipboardEvent) => {
    const imgs = imagensDoPaste(e);
    if (!imgs.length) return;
    e.preventDefault();
    void adicionarRefs(imgs);
  };

  /** Sobe as referências, uma por vez. Devolve as que NÃO subiram (com o motivo). */
  const anexarReferencias = async (cardId: string, arquivos: File[]): Promise<{ arquivo: File; erro: string }[]> => {
    setSubindoRef(true); setErroRef(null);
    const falhas: { arquivo: File; erro: string }[] = [];
    for (const f of arquivos) {
      const fd = new FormData();
      fd.append("file", f);
      fd.append("cardId", cardId);
      // O que o social anexa AQUI é referência pro designer, não arte pronta. Sem esta marca, a
      // publicação automática mandaria o print de referência pro Instagram do cliente.
      fd.append("tipo", "referencia");
      const r = await chamar("/api/upload-art", fd);
      if (!r.ok) falhas.push({ arquivo: f, erro: r.erro ?? "erro no upload" });
    }
    setSubindoRef(false);
    return falhas;
  };

  /** Depois do upload: o que falhou fica na lista (é o que o "Reenviar" manda) e a frase diz o que houve. */
  const tratarFalhasDasRefs = (cardId: string, titulo: string, total: number, falhas: { arquivo: File; erro: string }[]): boolean => {
    trilha("novo-conteudo:refs", { id: cardId, total, falhas: falhas.length });
    if (!falhas.length) return true;
    setRefs(falhas.map((f) => f.arquivo));
    setErroRef(resumoDasReferencias({ titulo, total, falhas: falhas.map((f) => ({ nome: f.arquivo.name, erro: f.erro })) }));
    return false;
  };

  const fecharLimpo = () => {
    formulario.current = novoFormulario();
    semResposta.current = false;
    setTitle("");
    setRefs([]);
    setCardCriado(null);
    setClientId(defaultClient?.id ?? "");
    setFormat("Post");
    setPriority("medium");
    setDueDate(defaultDate ?? "");
    setDueTime("");
    setBriefing("");
    setMandarAoDesigner(true);
    onClose();
  };

  /**
   * Depois de criado (e das referências): abre o pedido de arte, se marcado, e diz onde o card ficou.
   * O pedido vem DEPOIS das referências para o designer não puxar o card sem a imagem.
   * `acao` já mostra "foi pro designer (X)" com Desfazer, ou o erro do servidor.
   */
  const concluir = async (card: ContentCard, pedirArte: boolean) => {
    if (pedirArte && podePedirArte) {
      const foi = await acao(card, { tipo: "pedir_arte" });
      if (!foi) {
        const a = avisoDoCardNaPauta({ titulo: card.title, motivo: "falhou" });
        toast.warning(a.texto, { duration: 12_000 });
        trilha("novo-conteudo:pedido-falhou", { id: card.id });
      }
    } else {
      toast.info(avisoDoCardNaPauta({ titulo: card.title, motivo: "escolha" }).texto, { duration: 8_000 });
    }
    fecharLimpo();
  };

  /** Um por janela aberta: repetir o envio não cria outro card (2.3). */
  const formulario = useRef(novoFormulario());
  const semResposta = useRef(false);
  const [criando, setCriando] = useState(false);
  const handleSubmit = async () => {
    trilha("novo-conteudo:submit", { canSubmit: !!canSubmit, subindoRef, criando, clientId: clientId || null, faltando, jaCriado: !!cardCriado });
    if (subindoRef || criando || convertendo) return;
    if (cardCriado) {
      // O card já existe: reenvia só as referências que faltaram (ou conclui sem elas).
      setCriando(true);
      try {
        if (!refs.length) { await concluir(cardCriado.card, cardCriado.pedirArte); return; }
        const total = refs.length;
        const falhas = await anexarReferencias(cardCriado.id, refs);
        if (tratarFalhasDasRefs(cardCriado.id, cardCriado.titulo, total, falhas)) {
          toast.success(`Referências anexadas em "${cardCriado.titulo}".`);
          await concluir(cardCriado.card, cardCriado.pedirArte);
        }
      } finally { setCriando(false); }
      return;
    }
    if (!canSubmit) return;
    setCriando(true);
    try { await criarDeVerdade(); } finally { setCriando(false); }
  };
  const criarDeVerdade = async () => {
    // COM REFERÊNCIA, O MODAL ESPERA. Fechando na hora, o upload virava órfão: se falhasse,
    // ninguém via o aviso e a demanda ia pro designer sem a imagem — que é justamente o problema
    // que este campo veio resolver. Sem referência, fecha na hora como antes.
    const titulo = title.trim();
    const plano = planoDoNovoCard({ mandarAoDesigner: mandarAoDesigner && podePedirArte });
    const criado = await addContentCard({
      title: titulo,
      clientId,
      clientName: selectedClient?.name ?? "",
      socialMedia: socialDoCard(selectedClient, currentUser),
      status: plano.status,
      priority,
      format,
      dueDate,
      dueTime,
      briefing: briefing.trim() || undefined,
    } as Omit<ContentCard, "id">, { criadoPor: currentUser, chave: chaveDoEnvio(formulario.current) }).catch((err: unknown) => {
      semResposta.current = true;
      // Antes: .catch(() => null) e o modal fechava como se tivesse criado — a pessoa só descobria
      // quando o card não aparecia no quadro.
      toast.error(`Não consegui criar o card${err instanceof Error && err.message ? ` (${err.message})` : ""}. O que você escreveu continua aqui; tentar de novo não duplica.`);
      return null;
    });
    if (criado === null) return; // modal fica aberto com tudo preenchido
    // Já existia: se a tentativa anterior ficou sem resposta e o briefing é o mesmo, é este card (as referências seguem
    // nele); senão é de outra pessoa, o store avisou e nada se perde.
    if (criado.jaExistia && !(semResposta.current && mesmoTexto(criado.briefing, briefing))) return;
    trilha("novo-conteudo:criado", { id: criado?.id, refs: refs.length, pedirArte: plano.pedirArte });
    if (criado?.id && refs.length) {
      setCardCriado({ id: criado.id, titulo, card: criado, pedirArte: plano.pedirArte });
      const total = refs.length;
      const falhas = await anexarReferencias(criado.id, refs);
      // Falhou algum anexo: mantém o modal aberto com o aviso — a demanda já existe, mas a pessoa
      // precisa saber que a referência não foi junto (e o próximo clique não cria outro card).
      // O pedido de arte espera: sai no "Reenviar" ou no "Fechar sem elas".
      if (!tratarFalhasDasRefs(criado.id, titulo, total, falhas)) return;
    }
    await concluir(criado, plano.pedirArte);
  };

  /** "Fechar sem elas": o card já existe; segue sem as referências que falharam (e pede a arte, se marcado). */
  const fecharSemAsReferencias = async () => {
    if (!cardCriado || criando) return;
    setCriando(true);
    try { await concluir(cardCriado.card, cardCriado.pedirArte); } finally { setCriando(false); }
  };

  /** Esc, clique fora e Cancelar: no meio do envio não fecha; com algo digitado ou colado, pergunta (2.8). */
  const escreveu = cardCriado
    ? refs.length > 0
    : !!(title.trim() || briefing.trim() || refs.length || dueTime || convertendo)
      || clientId !== (defaultClient?.id ?? "") || dueDate !== (defaultDate ?? "");
  useAvisarAoSair(escreveu);
  const fechar = () => {
    if (criando || subindoRef) return;
    if (!podeDescartar(escreveu, cardCriado ? "A referência que falta enviar" : "Este conteúdo")) return;
    // Card já criado: fechar é o mesmo "Fechar sem elas" — o pedido de arte marcado não se perde.
    if (cardCriado) void fecharSemAsReferencias(); else onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) fechar(); }}>
      <DialogContent
        onPaste={aoColar}
        onDragOver={(e) => { e.preventDefault(); setArrastando(true); }}
        onDragLeave={() => setArrastando(false)}
        onDrop={(e) => { e.preventDefault(); setArrastando(false); const i = imagensDoDrop(e); if (i.length) void adicionarRefs(i); }}
        className={`max-w-md max-h-[90vh] flex flex-col p-0 gap-0 overflow-hidden ${arrastando ? "ring-2 ring-primary" : ""}`}
      >
        <DialogHeader className="px-6 pt-6 pb-4 shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <ImageIcon size={16} className="text-primary" />
            Novo Conteúdo
          </DialogTitle>
          {defaultDate && (
            <p className="text-xs text-muted-foreground">Data: {defaultDate}</p>
          )}
        </DialogHeader>

        {/* TRÊS BLOCOS, NÃO DEZ CAMPOS IGUAIS. Antes tudo tinha o mesmo peso: o cliente (que
            decide a carteira e o briefing fixo) parecia tão secundário quanto o formato. Agora a
            pessoa lê "o quê / quando / como fazer" e sabe onde está. */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 space-y-5 py-2">
          {/* Card já criado (2.15): os campos travam — mudar aqui não mudaria o card que já existe. */}
          {cardCriado && (
            <p role="status" className="rounded-lg border border-lone-info-border bg-lone-info-bg px-3 py-2 text-xs text-foreground">
              A demanda <b>{cardCriado.titulo}</b> já está no quadro. Para mudar título, data ou briefing, abra o card. Aqui falta só a referência.
            </p>
          )}
          <fieldset disabled={!!cardCriado} className="space-y-5 min-w-0 border-0 p-0 m-0 disabled:opacity-60">
          {/* Title */}
          <div>
            <Label className="mb-1.5 block">Título do Conteúdo *</Label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex: Post de segunda — dicas de verão"
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              autoFocus
            />
          </div>

          {/* Client */}
          <div>
            <Label className="mb-1.5 block">Cliente *</Label>
            <select
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <option value="">Selecione um cliente...</option>
              {visibleClients.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            {role === "social" && visibleClients.length === 0 && (
              <p className="text-[10px] text-lone-warning mt-1">Você ainda não tem clientes na sua carteira. Fale com a gerência.</p>
            )}
          </div>

          <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider pt-1">Quando vai ao ar</p>

          {/* Format + Priority row */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mb-1.5 block">Formato</Label>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {["Post", "Reels", "Story", "Carrossel", "BTS", "Destaque"].map((f) => (
                  <option key={f} value={f}>{f}</option>
                ))}
              </select>
            </div>
            <div>
              <Label className="mb-1.5 block">Urgência *</Label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as ContentCard["priority"])}
                className={`flex h-9 w-full rounded-md border px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
                  priority === "critical" ? "border-destructive/50 bg-destructive/5" : priority === "high" ? "border-lone-warning-border bg-primary/5" : "border-input bg-background"
                }`}
              >
                <option value="low">Baixa</option>
                <option value="medium">Média</option>
                <option value="high">Alta</option>
                <option value="critical">Urgente</option>
              </select>
            </div>
          </div>

          {/* Due date + time row */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="mb-1.5 block">Data de Postagem *</Label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className={`flex h-9 w-full rounded-md border bg-transparent px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
                  !dueDate ? "border-destructive/30" : "border-input"
                }`}
              />
            </div>
            <div>
              <Label className="mb-1.5 block">Horário *</Label>
              <input
                type="time"
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                className={`flex h-9 w-full rounded-md border bg-transparent px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
                  !dueTime ? "border-destructive/30" : "border-input"
                }`}
              />
            </div>
          </div>

          {(!dueDate || !dueTime) && (
            <p className="text-[10px] text-destructive -mt-3.5">
              Sem data e horário o card não é criado: é o prazo que o designer usa.
            </p>
          )}

          {conflitoData && (
            <div role="status" className="-mt-2 flex flex-wrap items-center gap-2 rounded-md border border-lone-warning-border bg-lone-warning-bg px-3 py-2 text-xs text-foreground">
              <span className="flex-1 min-w-[12rem]">{conflitoData.frase}</span>
              {conflitoData.sugestao && (
                <button
                  type="button"
                  onClick={() => setDueDate(conflitoData.sugestao!)}
                  className="h-7 px-2.5 rounded-md border border-lone-warning-border text-xs font-medium text-lone-warning hover:bg-lone-warning-bg transition-colors"
                >
                  {conflitoData.botao}
                </button>
              )}
            </div>
          )}

          {podePedirArte && (
            <label className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 px-3 py-2.5 cursor-pointer">
              <input type="checkbox" checked={mandarAoDesigner} onChange={(e) => setMandarAoDesigner(e.target.checked)}
                disabled={!!cardCriado} className="w-4 h-4 accent-primary mt-0.5 shrink-0" />
              <span className="min-w-0">
                <span className="block text-sm text-foreground">{textoMandarAoDesigner(selectedClient?.assignedDesigner).rotulo}</span>
                <span className="block text-[11px] text-muted-foreground">
                  {mandarAoDesigner
                    ? (selectedClient ? textoMandarAoDesigner(selectedClient.assignedDesigner).dica : "Escolha o cliente para ver de quem é a fila.")
                    : "Desmarcado: o card fica na Pauta e o designer não vê até você pedir a arte."}
                </span>
              </span>
            </label>
          )}

          <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider pt-1">Como fazer</p>

          {/* O que mais volta para ajuste neste cliente — na hora de escrever o pedido (registro da entrega, 23/12/2026). */}
          {selectedClient && <AprendizadoDoCliente clientId={selectedClient.id} nomeCliente={selectedClient.name} />}

          {/* Briefing — Markdown editor (Trello-like) */}
          <div>
            <Label className="mb-1.5 block">Briefing / Descrição</Label>
            <MarkdownEditor
              value={briefing}
              onChange={setBriefing}
              placeholder={"Use markdown — **negrito**, *itálico*, listas, links\n\nDetalhes do conteúdo: produto, benefícios, CTA, tom de voz..."}
              minHeight={120}
            />
            <p className="text-[10px] text-muted-foreground mt-1">Markdown puro. Designer vê formatado.</p>
          </div>
          </fieldset>

          {/* Referência JÁ aqui — antes só dava pra anexar reabrindo a demanda depois de criada. */}
          <CampoReferencias
            arquivos={refs}
            onChange={(f) => { setRefs(f); setErroRef(null); }}
            onAdicionar={(f) => void adicionarRefs(f)}
            erro={erroRef}
            ocupado={subindoRef}
            convertendo={convertendo}
          />

          {/* Materiais do cliente (logo, versões, Drive/Figma) — no lugar do aviso "sem pasta Drive" que
              aparecia para todo cliente (drive_link vazio em 52/52) e mandava a pessoa para Clientes → Editar. */}
          {selectedClient && <MateriaisResumo clientId={selectedClient.id} clientName={selectedClient.name} />}

          {/* Client fixed briefing preview */}
          {selectedClient?.fixedBriefing && (
            <div className="bg-primary/5 border border-primary/20 rounded-lg p-3">
              <p className="text-[10px] text-primary uppercase tracking-wider font-medium mb-1">Briefing Fixo — {selectedClient.name}</p>
              <p className="text-xs text-muted-foreground leading-relaxed">{selectedClient.fixedBriefing}</p>
            </div>
          )}
        </div>

        <DialogFooter className="px-6 py-4 shrink-0 border-t border-border sm:justify-between">
          <p className="text-[11px] self-center text-muted-foreground" aria-live="polite">
            {!cardCriado && faltando.length > 0 && <span className="text-destructive">Falta preencher: {faltando.join(", ")}.</span>}
            {(cardCriado || faltando.length === 0) && subindoRef && "Subindo a referência…"}
            {cardCriado && !subindoRef && <span>Card criado{cardCriado.pedirArte ? " (vai ao designer ao concluir)" : " na Pauta"} — {refs.length ? `${refs.length === 1 ? "falta 1 referência" : `faltam ${refs.length} referências`}.` : "pode concluir."}</span>}
          </p>
          <div className="flex gap-2">
            {/* Com o card já criado, fechar não desfaz nada: ele fica no quadro, sem as referências que faltaram. */}
            <Button variant="ghost" disabled={criando || subindoRef} onClick={cardCriado ? () => { void fecharSemAsReferencias(); } : fechar}>{cardCriado ? "Fechar sem elas" : "Cancelar"}</Button>
            <Button onClick={handleSubmit} disabled={cardCriado ? subindoRef || criando || !!convertendo : !canSubmit || subindoRef || criando || !!convertendo}>
              {cardCriado
                ? (subindoRef || criando ? "Enviando…" : refs.length ? `Reenviar ${refs.length === 1 ? "a referência" : `${refs.length} referências`}` : "Concluir")
                : criando ? "Criando…" : "Criar Conteúdo"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
