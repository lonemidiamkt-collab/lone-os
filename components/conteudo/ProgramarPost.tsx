"use client";

// components/conteudo/ProgramarPost.tsx — Programador no card (22/12/2026).
//
// O social escolhe dia, hora e destinos, vê a prévia do que vai sair e confirma. Depois: reprogramar, cancelar ou
// reconfirmar (quando a arte ou a legenda mudou). Publicar não tem desfazer, então nada sai sem a prévia confirmada,
// e o que o servidor recusar aparece aqui com a frase dele.

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, CheckCircle2, ExternalLink, Loader, RotateCcw, Send, X } from "lucide-react";
import { toast } from "sonner";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import { horaSaoPauloParaISO, isoParaSaoPaulo, type Destino, type EstadoPublicacao } from "@/lib/conteudo/programador";

interface PublicacaoTela {
  id: string;
  destino: Destino;
  estado: EstadoPublicacao;
  publicarEm: string;
  quando: { data: string; hora: string };
  origem: string;
  erro: string | null;
  motivoSegurado: string | null;
  permalink: string | null;
  programadoPor: string;
}

interface PostTela {
  cliente: string;
  clientApprovedAt: string | null;
  legenda: string;
  artes: { url: string }[];
  contas: Partial<Record<Destino, string | null>>;
  sugestao: string | null;
  avisos: string[];
}

interface Leitura {
  ligado: boolean;
  semTabela: boolean;
  publicacoes: PublicacaoTela[];
  post: PostTela | null;
  postErro: string | null;
}

const ROTULO: Record<EstadoPublicacao, string> = {
  sugerido: "Sugerido — confira e confirme",
  programado: "Programado",
  precisa_reconfirmar: "Precisa reconfirmar: a arte ou a legenda mudou",
  segurado: "Segurado",
  preparando: "Preparando na Meta",
  publicando: "Publicando",
  duvida: "Conferindo se saiu",
  no_ar: "No ar",
  falhou: "Falhou",
  cancelado: "Cancelado",
};

const TOM: Partial<Record<EstadoPublicacao, string>> = {
  precisa_reconfirmar: "text-lone-warning",
  segurado: "text-lone-warning",
  sugerido: "text-lone-info",
  falhou: "text-destructive",
  no_ar: "text-lone-success",
};

const NOME: Record<Destino, string> = { instagram: "Instagram", facebook: "Facebook" };
const botao =
  "inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium border border-border bg-card text-foreground hover:border-primary/40 transition-colors disabled:opacity-40 disabled:pointer-events-none";
const botaoForte =
  "inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium bg-primary text-primary-foreground hover:opacity-90 transition-opacity disabled:opacity-40 disabled:pointer-events-none";
const campo = "h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground";

const ddmm = (d: string) => d.split("-").reverse().slice(0, 2).join("/");
const novaOperacao = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

async function chamar(corpo: Record<string, unknown>): Promise<{ ok: boolean; dados: Record<string, unknown> }> {
  try {
    const r = await authedFetch("/api/conteudo/publicacoes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
    });
    const dados = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    if (!r.ok) return { ok: false, dados: { error: (dados.error as string) || `O servidor recusou (erro ${r.status}). Nada mudou.` } };
    return { ok: true, dados };
  } catch {
    return { ok: false, dados: { error: "Sem conexão. Nada mudou; tente de novo." } };
  }
}

export default function ProgramarPost({ cardId, legendaNaoSalva }: { cardId: string; legendaNaoSalva: boolean }) {
  const [leitura, setLeitura] = useState<Leitura | null>(null);
  const [erroLeitura, setErroLeitura] = useState<string | null>(null);
  const [oculto, setOculto] = useState(false);
  const [carregando, setCarregando] = useState(true);

  const ler = useCallback(async () => {
    setCarregando(true);
    try {
      const r = await authedFetch(`/api/conteudo/publicacoes?cardId=${encodeURIComponent(cardId)}`);
      if (r.status === 403) { setOculto(true); return; }
      const d = (await r.json().catch(() => null)) as (Leitura & { error?: string }) | null;
      if (!r.ok || !d) { setErroLeitura(d?.error || `Não consegui ler a programação deste card (erro ${r.status}).`); return; }
      setErroLeitura(null);
      setLeitura(d);
    } catch {
      setErroLeitura("Sem conexão para ler a programação deste card.");
    } finally {
      setCarregando(false);
    }
  }, [cardId]);

  useEffect(() => { void ler(); }, [ler]);

  if (oculto || leitura?.semTabela) return null;

  const vivas = (leitura?.publicacoes ?? []).filter((p) => p.estado !== "cancelado");

  return (
    <div className="mt-3 rounded-lg border border-border bg-card p-3 space-y-3">
      <div className="flex items-center gap-2">
        <CalendarClock size={14} className="text-primary" aria-hidden="true" />
        <p className="text-sm font-medium text-foreground">Programar pelo Lone OS</p>
        {leitura && !leitura.ligado && <span className="text-[10px] uppercase tracking-wide text-muted-foreground">teste da gestão</span>}
      </div>

      {carregando && !leitura && <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Loader size={12} className="animate-spin" /> Lendo…</p>}
      {erroLeitura && (
        <p className="text-xs text-destructive">
          {erroLeitura} <button type="button" className="underline" onClick={() => void ler()}>Tentar de novo</button>
        </p>
      )}

      {leitura && vivas.length > 0 && <Programadas cardId={cardId} lista={vivas} aoMudar={ler} />}
      {leitura && vivas.length === 0 && leitura.post && (
        <NovaProgramacao cardId={cardId} post={leitura.post} legendaNaoSalva={legendaNaoSalva} aoMudar={ler} />
      )}
      {leitura && vivas.length === 0 && !leitura.post && leitura.postErro && <p className="text-xs text-destructive">{leitura.postErro}</p>}
    </div>
  );
}

function NovaProgramacao({ cardId, post, legendaNaoSalva, aoMudar }: { cardId: string; post: PostTela; legendaNaoSalva: boolean; aoMudar: () => void }) {
  const sugestao = post.sugestao ? isoParaSaoPaulo(post.sugestao) : null;
  const [data, setData] = useState(sugestao?.data ?? "");
  const [hora, setHora] = useState(sugestao?.hora ?? "");
  const disponiveis = (Object.keys(NOME) as Destino[]).filter((d) => !!post.contas[d]);
  const [destinos, setDestinos] = useState<Destino[]>(disponiveis);
  const [motivo, setMotivo] = useState("");
  const [operacao, setOperacao] = useState(novaOperacao);
  const [previa, setPrevia] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const iso = useMemo(() => (data && hora ? horaSaoPauloParaISO(data, hora) : null), [data, hora]);
  const semAprovacao = !post.clientApprovedAt;

  // Qualquer mudança depois da prévia exige ver a prévia de novo.
  useEffect(() => { setPrevia(false); }, [data, hora, destinos, motivo]);

  const pedir = async (confirmar: boolean) => {
    if (!iso) { setErro("Escolha o dia e a hora."); return; }
    setOcupado(true);
    setErro(null);
    const r = await chamar({
      acao: "programar", cardId, operationId: operacao, publicarEm: iso, destinos, confirmar,
      motivoSemAprovacao: semAprovacao ? motivo : undefined,
    });
    setOcupado(false);
    if (!r.ok) { setErro(r.dados.error as string); return; }
    if (!confirmar) { setPrevia(true); return; }
    const aviso = r.dados.aviso as string | null;
    toast.success(`Programado para ${ddmm(data)} às ${hora}.`);
    if (aviso) toast.warning(aviso);
    setOperacao(novaOperacao());
    aoMudar();
  };

  if (!disponiveis.length) {
    return <p className="text-xs text-lone-warning">O cliente não tem Instagram nem Página do Facebook ligados no cadastro. Ligue em Integrações do cliente para programar por aqui.</p>;
  }

  return (
    <div className="space-y-2">
      {legendaNaoSalva && <p className="text-xs text-lone-warning">A legenda mudou e não foi salva. Salve antes de programar: o post leva a versão salva.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs text-muted-foreground">Dia <input type="date" className={campo} value={data} onChange={(e) => setData(e.target.value)} /></label>
        <label className="text-xs text-muted-foreground">Hora <input type="time" className={campo} value={hora} onChange={(e) => setHora(e.target.value)} /></label>
        {(Object.keys(NOME) as Destino[]).map((d) => (
          <label key={d} className={`text-xs flex items-center gap-1 ${post.contas[d] ? "text-foreground" : "text-muted-foreground line-through"}`}
            title={post.contas[d] ? undefined : `${NOME[d]} não ligado no cadastro do cliente`}>
            <input type="checkbox" disabled={!post.contas[d]} checked={destinos.includes(d)}
              onChange={(e) => setDestinos((atual) => (e.target.checked ? [...atual, d] : atual.filter((x) => x !== d)))} />
            {NOME[d]}
          </label>
        ))}
      </div>
      {!sugestao && <p className="text-[11px] text-muted-foreground">O card não tem data e hora de postagem: escolha aqui.</p>}
      {semAprovacao && (
        <label className="block text-xs text-muted-foreground">
          O cliente ainda não aprovou pelo sistema. Só a gestão programa assim — escreva como ele aprovou:
          <input className={`${campo} w-full mt-1`} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: aprovou por áudio no grupo às 15h" />
        </label>
      )}

      {previa && iso && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-2 text-xs space-y-1">
          <p className="font-medium text-foreground">
            {post.cliente}: sai {ddmm(data)} às {hora} no {destinos.map((d) => NOME[d]).join(" e ")}, com {post.artes.length} arte{post.artes.length > 1 ? "s" : ""}.
          </p>
          <p className="text-muted-foreground line-clamp-2">{post.legenda || "(sem legenda)"}</p>
          {post.avisos.map((a) => <p key={a} className="text-lone-warning">{a}</p>)}
          <p className="text-muted-foreground">Ao confirmar, a arte é convertida e guardada como está agora. Se a arte ou a legenda mudar depois, o post para e pede reconfirmação.</p>
        </div>
      )}

      {erro && <p className="text-xs text-destructive">{erro}</p>}
      <div className="flex flex-wrap gap-2">
        {!previa ? (
          <button type="button" className={botao} disabled={ocupado || !iso || !destinos.length || legendaNaoSalva} onClick={() => void pedir(false)}>
            {ocupado ? <Loader size={13} className="animate-spin" /> : <CalendarClock size={13} />} Ver prévia
          </button>
        ) : (
          <>
            <button type="button" className={botaoForte} disabled={ocupado || legendaNaoSalva} onClick={() => void pedir(true)}>
              {ocupado ? <Loader size={13} className="animate-spin" /> : <CheckCircle2 size={13} />} {ocupado ? "Convertendo a arte…" : "Confirmar programação"}
            </button>
            <button type="button" className={botao} disabled={ocupado} onClick={() => setPrevia(false)}>Voltar</button>
          </>
        )}
      </div>
    </div>
  );
}

function Programadas({ cardId, lista, aoMudar }: { cardId: string; lista: PublicacaoTela[]; aoMudar: () => void }) {
  const [editando, setEditando] = useState(false);
  const [data, setData] = useState(lista[0].quando.data);
  const [hora, setHora] = useState(lista[0].quando.hora);
  const [confirmandoCancelar, setConfirmandoCancelar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // O destino que já saiu não trava o outro: com o Instagram no ar e o Facebook falhado, dá para mexer no Facebook.
  const pendentes = lista.filter((p) => p.estado !== "no_ar" && p.estado !== "cancelado");
  const mexivel = pendentes.length > 0 && pendentes.every((p) => ["sugerido", "programado", "precisa_reconfirmar", "segurado", "preparando", "falhou"].includes(p.estado));
  const reconfirmavel = pendentes.some((p) => p.estado === "precisa_reconfirmar" || p.estado === "sugerido");
  const soSugerido = pendentes.length > 0 && pendentes.every((p) => p.estado === "sugerido");
  const saiAgora = pendentes.length > 0 && pendentes.every((p) => p.estado === "segurado" || p.estado === "falhou");
  const [confirmandoAgora, setConfirmandoAgora] = useState(false);

  const agir = async (corpo: Record<string, unknown>, sucesso: string) => {
    setOcupado(true);
    setErro(null);
    const r = await chamar({ ...corpo, cardId, operationId: novaOperacao() });
    setOcupado(false);
    if (!r.ok) { setErro(r.dados.error as string); return; }
    toast.success(sucesso);
    if (typeof r.dados.aviso === "string") toast.warning(r.dados.aviso);
    setEditando(false);
    setConfirmandoCancelar(false);
    setConfirmandoAgora(false);
    aoMudar();
  };

  return (
    <div className="space-y-2">
      <ul className="space-y-1">
        {lista.map((p) => (
          <li key={p.id} className="text-xs flex flex-wrap items-center gap-x-2">
            <span className="font-medium text-foreground">{NOME[p.destino]}</span>
            <span className={TOM[p.estado] ?? "text-foreground"}>{ROTULO[p.estado]}</span>
            <span className="text-muted-foreground">{ddmm(p.quando.data)} às {p.quando.hora}</span>
            {p.permalink && (
              <a href={p.permalink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-primary underline">
                ver post <ExternalLink size={10} />
              </a>
            )}
            {p.erro && <span className="basis-full text-destructive">{p.erro}</span>}
            {p.motivoSegurado && <span className="basis-full text-lone-warning">{p.motivoSegurado}</span>}
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-muted-foreground">Programado por {lista[0].programadoPor}{lista[0].origem === "pre_programado" ? " (sugerido quando o cliente aprovou)" : ""}.</p>

      {editando && (
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" className={campo} value={data} onChange={(e) => setData(e.target.value)} />
          <input type="time" className={campo} value={hora} onChange={(e) => setHora(e.target.value)} />
          <button type="button" className={botaoForte} disabled={ocupado || !horaSaoPauloParaISO(data, hora)}
            onClick={() => void agir({ acao: "reprogramar", publicarEm: horaSaoPauloParaISO(data, hora) }, `Reprogramado para ${ddmm(data)} às ${hora}.`)}>
            Salvar novo horário
          </button>
          <button type="button" className={botao} disabled={ocupado} onClick={() => setEditando(false)}>Voltar</button>
        </div>
      )}

      {confirmandoCancelar && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-foreground">Cancelar a publicação deste card? Dá para programar de novo depois.</span>
          <button type="button" className={botaoForte} disabled={ocupado} onClick={() => void agir({ acao: "cancelar" }, "Programação cancelada. Nada vai sair.")}>Sim, cancelar</button>
          <button type="button" className={botao} disabled={ocupado} onClick={() => setConfirmandoCancelar(false)}>Não</button>
        </div>
      )}

      {confirmandoAgora && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-foreground">Publicar em 2 minutos com a arte e a legenda programadas? Depois de sair, só apagando pelo aplicativo.</span>
          <button type="button" className={botaoForte} disabled={ocupado} onClick={() => void agir({ acao: "publicar_agora" }, "Vai sair em 2 minutos. Acompanhe aqui.")}>Sim, publicar</button>
          <button type="button" className={botao} disabled={ocupado} onClick={() => setConfirmandoAgora(false)}>Não</button>
        </div>
      )}

      {erro && <p className="text-xs text-destructive">{erro}</p>}
      {!editando && !confirmandoCancelar && !confirmandoAgora && mexivel && (
        <div className="flex flex-wrap gap-2">
          {saiAgora && (
            <button type="button" className={botaoForte} disabled={ocupado} onClick={() => setConfirmandoAgora(true)}>
              <Send size={13} /> Publicar agora
            </button>
          )}
          {reconfirmavel && (
            <button type="button" className={botaoForte} disabled={ocupado} onClick={() => void agir({ acao: "reconfirmar" }, soSugerido ? "Programação confirmada. Sai na hora marcada." : "Confirmado com a arte e a legenda de agora.")}>
              {ocupado ? <Loader size={13} className="animate-spin" /> : soSugerido ? <CheckCircle2 size={13} /> : <RotateCcw size={13} />} {soSugerido ? "Confirmar programação" : "Confirmar com o card de agora"}
            </button>
          )}
          <button type="button" className={botao} disabled={ocupado} onClick={() => setEditando(true)}><CalendarClock size={13} /> Reprogramar</button>
          <button type="button" className={botao} disabled={ocupado} onClick={() => setConfirmandoCancelar(true)}><X size={13} /> Cancelar</button>
        </div>
      )}
      {!mexivel && pendentes.length > 0 && <p className="text-[11px] text-muted-foreground">O post já foi enviado à Meta. Para tirar do ar depois de publicado, apague pelo aplicativo do Instagram ou do Facebook.</p>}
    </div>
  );
}
