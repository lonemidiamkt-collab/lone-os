"use client";

// /processos — a biblioteca de COMO A LONE TRABALHA, guardada em GAVETAS por setor.
//
// Pedido do Roberto (18/12/2026): "um lugar onde a gente guarde os processos da empresa e cada setor
// tem acesso àquilo. É como se fossem gavetas: a pessoa clica na gaveta e tem o PDF todo bonitinho".
// Cada gaveta é um setor (lib/processos/gavetas.ts). A do próprio setor vem primeiro, pelo papel do
// login. Abrir a gaveta mostra os processos dela (com Ver PDF / Baixar), o "Baixar a gaveta inteira"
// e os PDFs prontos anexados. A gaveta aberta fica na URL (?gaveta=design): dá para mandar o link e o
// "voltar" do celular fecha a gaveta em vez de sair da tela.
//
// Diferença pra /sobre, que confunde à primeira vista: /sobre explica o SOFTWARE (o que cada tela
// faz); aqui está a OPERAÇÃO (como se faz o trabalho, quem faz, com que prazo e como se prova que
// ficou pronto).
//
// QUEM VÊ O QUÊ é decidido na rota (lib/processos/permissoes.ts): a gaveta Administrativo/Financeiro
// nem chega a quem não é gestão. A tela só desenha o que recebeu.
//
// DESIGN: idioma da casa (components/lone-ui). Card = rounded-[10px] border p-[14px] em
// bg-lone-bg-card; eyebrow em uppercase tracking-[1.5px]; classes lone-* do tailwind.config,
// nunca var(--lone-*) cru — a primeira versão desta tela inventou quatro tokens que não existem
// (--lone-bg-surface, --lone-border, --lone-text-muted, --lone-bg-base) e por isso saiu sem
// borda e sem hierarquia. Token que não existe não avisa: só resolve pra nada.
//
// COR TEM UM DONO SÓ: aqui ela significa "precisa de atenção" (rascunho, descontinuado, PDF sem
// texto). Processo no ar é o caso normal e fica sem selo nenhum — se tudo é destacado, nada é. O azul
// da marca marca só "Seu setor".

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import { chamar } from "@/lib/api/chamar";
import { abrirPdf } from "@/lib/processos/abrir-pdf";
import { PillBadge } from "@/components/lone-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  BookOpen, Search, Plus, Loader2, AlertCircle, ListChecks, ArrowLeft, Download, ExternalLink, Lock,
  Megaphone, Palette, TrendingUp, Headphones, Handshake, Landmark, type LucideIcon,
} from "lucide-react";
import NovoProcessoDialog from "@/components/processos/NovoProcessoDialog";
import AnexosDaGaveta from "@/components/processos/AnexosDaGaveta";

interface Processo {
  id: string; code: string; slug: string; title: string;
  area: string; doc_type: string; status: string;
  summary: string | null; tags: string[] | null; passos: number; updated_at: string | null;
}
interface GavetaResumo {
  chave: string; rotulo: string; curto: string; descricao: string;
  total: number; publicados: number; anexos: number; atualizadoEm: string | null;
  restrita: boolean; podeCriar: boolean; podeAnexar: boolean; precisaMigracao: boolean;
}
interface Dados {
  processos: Processo[];
  gavetas: GavetaResumo[];
  minhaGaveta: string | null;
  areasQuePodeCriar: string[];
  papel: string | null;
}

const ICONE: Record<string, LucideIcon> = {
  social: Megaphone, design: Palette, traffic: TrendingUp, cs: Headphones,
  comercial: Handshake, adm: Landmark, geral: BookOpen,
};

const ROTULO_TIPO: Record<string, string> = {
  sop: "Passo a passo", checklist: "Checklist", processo: "Processo",
  playbook: "Playbook", politica: "Política", template: "Modelo",
};

/** Só o que FOGE do normal ganha cor. Processo no ar não precisa de selo — é o esperado. */
const SELO: Record<string, { rotulo: string; tone: "warning" | "info" | "default" }> = {
  draft: { rotulo: "Rascunho", tone: "warning" },
  in_review: { rotulo: "Em revisão", tone: "info" },
  deprecated: { rotulo: "Descontinuado", tone: "default" },
  archived: { rotulo: "Arquivado", tone: "default" },
};

const dataCurta = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : null;

function gavetaDaUrl(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("gaveta");
}

/** Cartão de UM processo (na gaveta aberta e na busca), com Ver PDF / Baixar quando publicado. */
function CartaoProcesso({ p, onPdf, gerando }: {
  p: Processo; onPdf: (p: Processo, modo: "ver" | "baixar") => void; gerando: string | null;
}) {
  const selo = SELO[p.status];
  const publicado = p.status === "active";
  return (
    <div className="group relative flex flex-col gap-2 rounded-[10px] border border-lone-border bg-lone-bg-card p-[14px] transition-colors duration-150 hover:border-lone-border-strong">
      {/* Faixa de atenção só no que não está no ar. */}
      {selo && <span className="absolute inset-y-0 left-0 w-[3px] rounded-l-[10px] bg-lone-warning" aria-hidden />}
      <Link href={`/processos/${p.slug}`} className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-lone-eyebrow tracking-[1px] text-lone-text-tertiary">{p.code}</span>
          <span className="text-lone-text-disabled" aria-hidden>·</span>
          <span className="text-lone-eyebrow font-inter uppercase tracking-[1.5px] text-lone-text-tertiary">
            {ROTULO_TIPO[p.doc_type] ?? p.doc_type}
          </span>
          {selo && <PillBadge tone={selo.tone} className="ml-auto">{selo.rotulo}</PillBadge>}
        </div>
        <h3 className="text-lone-h2 font-inter text-lone-text-primary group-hover:text-lone-brand-soft transition-colors">
          {p.title}
        </h3>
        {p.summary && (
          <p className="text-lone-body font-inter text-lone-text-secondary line-clamp-2">{p.summary}</p>
        )}
      </Link>

      <div className="mt-auto pt-2 flex items-center gap-3 flex-wrap border-t border-lone-border">
        {/* Quanto custa ler: a pessoa decide antes de abrir. */}
        <span className="flex items-center gap-1.5 text-lone-caption font-inter text-lone-text-tertiary">
          <ListChecks className="w-3.5 h-3.5" aria-hidden />
          {p.passos} {p.passos === 1 ? "passo" : "passos"}
        </span>
        {publicado ? (
          <span className="ml-auto flex items-center gap-1">
            <button onClick={() => onPdf(p, "ver")} disabled={!!gerando}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-lone-caption font-inter font-medium text-lone-text-secondary hover:bg-lone-bg-elevated hover:text-lone-text-primary disabled:opacity-50">
              {gerando === `${p.slug}:ver` ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <ExternalLink className="w-3.5 h-3.5" aria-hidden />}
              Ver PDF
            </button>
            <button onClick={() => onPdf(p, "baixar")} disabled={!!gerando}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-lone-caption font-inter font-medium text-lone-text-secondary hover:bg-lone-bg-elevated hover:text-lone-text-primary disabled:opacity-50">
              {gerando === `${p.slug}:baixar` ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <Download className="w-3.5 h-3.5" aria-hidden />}
              Baixar
            </button>
          </span>
        ) : (
          <span className="ml-auto text-lone-caption font-inter text-lone-text-tertiary">PDF sai quando for publicado</span>
        )}
      </div>
    </div>
  );
}

export default function ProcessosPage() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [aberta, setAberta] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [erroPdf, setErroPdf] = useState<string | null>(null);
  const [gerando, setGerando] = useState<string | null>(null);
  const [novoAberto, setNovoAberto] = useState<{ area?: string } | null>(null);
  const [semeando, setSemeando] = useState(false);

  const carregar = useCallback(() => {
    setCarregando(true);
    authedFetch("/api/processos")
      .then(async (r) => {
        if (!r.ok) {
          const j = await r.json().catch(() => ({}));
          throw new Error(j?.error || `HTTP ${r.status}`);
        }
        return r.json();
      })
      .then((d: Dados) => { setDados(d); setErro(null); })
      // Erro vira mensagem, não lista vazia: "não tem processo" e "não consegui carregar" são
      // coisas diferentes e o time precisa saber qual das duas está vendo.
      .catch((e) => setErro(e instanceof Error ? e.message : "não consegui carregar"))
      .finally(() => setCarregando(false));
  }, []);
  useEffect(carregar, [carregar]);

  // A gaveta aberta mora na URL: o "voltar" fecha a gaveta, e o link abre direto nela.
  useEffect(() => {
    setAberta(gavetaDaUrl());
    const aoVoltar = () => setAberta(gavetaDaUrl());
    window.addEventListener("popstate", aoVoltar);
    return () => window.removeEventListener("popstate", aoVoltar);
  }, []);
  const abrirGaveta = (chave: string | null) => {
    const url = chave ? `/processos?gaveta=${encodeURIComponent(chave)}` : "/processos";
    window.history.pushState(null, "", url);
    setAberta(chave);
    setErroPdf(null);
    window.scrollTo({ top: 0 });
  };

  const papel = dados?.papel ?? null;
  const gestao = papel === "admin" || papel === "manager";
  const processos = useMemo(() => dados?.processos ?? [], [dados]);
  const gavetas = useMemo(() => dados?.gavetas ?? [], [dados]);
  // Gaveta da URL que o papel não recebeu (ADM para quem não é gestão, ou chave errada): não abre.
  const gavetaAberta = gavetas.find((g) => g.chave === aberta) ?? null;

  const semearIniciais = async () => {
    setSemeando(true);
    try {
      const r = await chamar("/api/processos/semear", {});
      if (!r.ok) { setErro(r.erro); return; }
      carregar();
    } finally { setSemeando(false); }
  };

  const pdfDoProcesso = async (p: Processo, modo: "ver" | "baixar") => {
    setErroPdf(null);
    setGerando(`${p.slug}:${modo}`);
    try {
      const e = await abrirPdf(`/api/processos/${p.slug}/pdf`, modo, `${p.code}.pdf`);
      if (e) setErroPdf(e);
    } finally { setGerando(null); }
  };

  const pdfDaGaveta = async (g: GavetaResumo) => {
    setErroPdf(null);
    setGerando(`gaveta:${g.chave}`);
    try {
      const e = await abrirPdf(`/api/processos/gaveta/${g.chave}/pdf`, "baixar", `gaveta-${g.chave}.pdf`);
      if (e) setErroPdf(e);
    } finally { setGerando(null); }
  };

  const resultadosBusca = useMemo(() => {
    const t = busca.trim().toLowerCase();
    if (!t) return [];
    return processos.filter((p) =>
      p.title.toLowerCase().includes(t)
      || p.code.toLowerCase().includes(t)
      || (p.summary ?? "").toLowerCase().includes(t)
      || (p.tags ?? []).some((g) => g.toLowerCase().includes(t)));
  }, [processos, busca]);

  const rotuloDe = (area: string) => gavetas.find((g) => g.chave === area)?.rotulo ?? area;

  const avisoPdf = erroPdf && (
    <div role="alert" className="flex items-start gap-3 rounded-[10px] border border-lone-danger-border bg-lone-danger-bg p-[14px] mb-5">
      <AlertCircle className="w-5 h-5 shrink-0 text-lone-danger mt-0.5" aria-hidden />
      <p className="text-lone-body font-inter text-lone-danger">{erroPdf}</p>
    </div>
  );

  // ── Gaveta aberta ──────────────────────────────────────────────────────────
  if (gavetaAberta) {
    const g = gavetaAberta;
    const Icone = ICONE[g.chave] ?? BookOpen;
    const lista = processos.filter((p) => p.area === g.chave);
    return (
      <div className="p-6 max-w-6xl mx-auto">
        <button onClick={() => abrirGaveta(null)}
          className="inline-flex items-center gap-1 text-lone-caption font-inter text-lone-text-secondary hover:text-lone-text-primary transition-colors mb-5">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden /> Gavetas
        </button>

        <header className="flex items-start justify-between gap-4 flex-wrap mb-6">
          <div className="flex items-start gap-3 min-w-0">
            <span className="w-11 h-11 rounded-[10px] bg-lone-brand-bg-soft text-lone-brand-soft flex items-center justify-center shrink-0">
              <Icone className="w-5 h-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <span className="flex items-center gap-1.5 text-lone-eyebrow font-inter font-medium uppercase tracking-[1.5px] text-lone-text-tertiary mb-1">
                Gaveta{g.restrita && <><span aria-hidden>·</span><Lock className="w-3 h-3" aria-hidden /> só gestão</>}
              </span>
              <h1 className="text-lone-hero font-brand text-lone-text-primary">{g.rotulo}</h1>
              <p className="text-lone-body font-inter text-lone-text-secondary mt-1">{g.descricao}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {g.podeCriar && (
              <Button variant="outline" onClick={() => setNovoAberto({ area: g.chave })} className="gap-2">
                <Plus className="w-4 h-4" aria-hidden /> Novo processo
              </Button>
            )}
            <Button onClick={() => pdfDaGaveta(g)} disabled={!!gerando || g.publicados === 0} className="gap-2"
              title={g.publicados === 0 ? "Nenhum processo publicado nesta gaveta ainda" : undefined}>
              {gerando === `gaveta:${g.chave}` ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Download className="w-4 h-4" aria-hidden />}
              Baixar a gaveta inteira
            </Button>
          </div>
        </header>

        {g.publicados === 0 && lista.length > 0 && (
          <p className="mb-5 text-lone-caption font-inter text-lone-text-tertiary">
            O PDF da gaveta reúne só processos publicados — esta ainda não tem nenhum.
          </p>
        )}
        {g.precisaMigracao && (
          <p className="mb-5 rounded-[10px] border border-lone-warning-border bg-lone-warning-bg px-[14px] py-2.5 text-lone-caption font-inter text-lone-warning">
            Esta gaveta é nova e o banco ainda não foi atualizado: dá para ver, mas criar processo ou anexar PDF aqui só depois da atualização.
          </p>
        )}
        {avisoPdf}

        <section className="mb-10">
          <h2 className="flex items-baseline gap-2 text-lone-eyebrow font-inter font-medium uppercase tracking-[1.5px] text-lone-text-tertiary mb-3">
            Processos <span className="text-lone-text-disabled normal-case tracking-normal">{lista.length}</span>
          </h2>
          {lista.length === 0 ? (
            <div className="rounded-[10px] border border-dashed border-lone-border px-6 py-10 text-center">
              <p className="text-lone-body font-inter text-lone-text-secondary mb-4">
                Nenhum processo escrito em {g.rotulo} ainda.
              </p>
              {g.podeCriar && !g.precisaMigracao ? (
                <Button onClick={() => setNovoAberto({ area: g.chave })} className="gap-2">
                  <Plus className="w-4 h-4" aria-hidden /> Escrever o primeiro
                </Button>
              ) : !g.podeCriar ? (
                <p className="text-lone-caption font-inter text-lone-text-tertiary">Peça à gestão ou a alguém do setor para escrever o primeiro.</p>
              ) : null}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {lista.map((p) => <CartaoProcesso key={p.id} p={p} onPdf={pdfDoProcesso} gerando={gerando} />)}
            </div>
          )}
        </section>

        <AnexosDaGaveta area={g.chave} rotulo={g.rotulo} />

        {novoAberto && (
          <NovoProcessoDialog areas={dados?.areasQuePodeCriar} areaInicial={novoAberto.area}
            onClose={() => setNovoAberto(null)} onCriado={() => { setNovoAberto(null); carregar(); }} />
        )}
      </div>
    );
  }

  // ── As gavetas ─────────────────────────────────────────────────────────────
  return (
    <div className="p-6 max-w-6xl mx-auto">
      <header className="mb-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <span className="flex items-center gap-1.5 text-lone-eyebrow font-inter font-medium uppercase tracking-[1.5px] text-lone-text-tertiary mb-2">
              <BookOpen className="w-3.5 h-3.5" aria-hidden /> Operação
            </span>
            <h1 className="text-lone-hero font-brand text-lone-text-primary">Processos</h1>
            <p className="text-lone-body font-inter text-lone-text-secondary mt-1.5 max-w-2xl">
              Uma gaveta por setor, com o jeito da Lone trabalhar: quem faz, em que ordem, com que prazo e
              como se prova que ficou pronto — em PDF para usar no dia a dia. Para entender o{" "}
              <em>sistema</em>, veja <Link href="/sobre" className="text-lone-brand-soft hover:underline">Sobre o Sistema</Link>.
            </p>
          </div>
          {!!dados?.areasQuePodeCriar.length && (
            <Button onClick={() => setNovoAberto({})} className="gap-2 shrink-0">
              <Plus className="w-4 h-4" aria-hidden /> Novo processo
            </Button>
          )}
        </div>
      </header>

      <div className="relative mb-7 max-w-xl">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-lone-text-tertiary pointer-events-none" aria-hidden />
        <Input value={busca} onChange={(e) => setBusca(e.target.value)}
          aria-label="Buscar processo em todas as gavetas"
          placeholder="Buscar em todas as gavetas por título, código ou assunto…" className="pl-9" />
      </div>

      {carregando && (
        <div className="flex items-center justify-center gap-2 py-16 text-lone-body font-inter text-lone-text-secondary">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> Carregando…
        </div>
      )}

      {erro && !carregando && (
        <div role="alert" className="flex items-start gap-3 rounded-[10px] border border-lone-danger-border bg-lone-danger-bg p-[14px]">
          <AlertCircle className="w-5 h-5 shrink-0 text-lone-danger mt-0.5" aria-hidden />
          <div className="min-w-0">
            <p className="text-lone-h2 font-inter text-lone-danger">Não consegui carregar os processos.</p>
            {/* Sem /80: opacidade sobre token sólido não gera classe no build desta config. */}
            <p className="text-lone-caption font-inter text-lone-danger mt-1">{erro}</p>
          </div>
        </div>
      )}

      {/* Link com ?gaveta= de uma gaveta que este login não vê: diz, em vez de mostrar a lista como se nada fosse. */}
      {!carregando && !erro && aberta && !gavetaAberta && (
        <p className="mb-5 rounded-[10px] border border-lone-warning-border bg-lone-warning-bg px-[14px] py-2.5 text-lone-caption font-inter text-lone-warning">
          Essa gaveta não existe ou não está liberada para o seu acesso. Estas são as gavetas que você vê.
        </p>
      )}

      {avisoPdf}

      {/* ── Busca: resultado em todas as gavetas ───────────────────────────── */}
      {!carregando && !erro && busca.trim() && (
        resultadosBusca.length === 0 ? (
          <p className="py-12 text-center text-lone-body font-inter text-lone-text-secondary">
            Nenhum processo bate com “{busca.trim()}”.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {resultadosBusca.map((p) => (
              <div key={p.id} className="flex flex-col gap-1.5">
                <span className="text-lone-eyebrow font-inter font-medium uppercase tracking-[1.5px] text-lone-text-tertiary">{rotuloDe(p.area)}</span>
                <CartaoProcesso p={p} onPdf={pdfDoProcesso} gerando={gerando} />
              </div>
            ))}
          </div>
        )
      )}

      {/* ── Gavetas ────────────────────────────────────────────────────────── */}
      {!carregando && !erro && !busca.trim() && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {gavetas.map((g) => {
              const Icone = ICONE[g.chave] ?? BookOpen;
              const minha = dados?.minhaGaveta === g.chave;
              const vazia = g.total === 0 && g.anexos === 0;
              const atualizado = dataCurta(g.atualizadoEm);
              return (
                <button key={g.chave} onClick={() => abrirGaveta(g.chave)}
                  className="group text-left flex flex-col gap-3 rounded-[10px] border border-lone-border bg-lone-bg-card p-5 min-h-[168px] transition-colors duration-150 hover:border-lone-border-strong hover:bg-lone-bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lone-brand">
                  <div className="flex items-start justify-between gap-2">
                    <span className="w-10 h-10 rounded-[10px] bg-lone-brand-bg-soft text-lone-brand-soft flex items-center justify-center shrink-0">
                      <Icone className="w-5 h-5" aria-hidden />
                    </span>
                    <span className="flex items-center gap-1.5">
                      {minha && <PillBadge tone="brand">Seu setor</PillBadge>}
                      {g.restrita && <PillBadge tone="default"><Lock className="w-3 h-3" aria-hidden /> Só gestão</PillBadge>}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-lone-h1 font-brand text-lone-text-primary group-hover:text-lone-brand-soft transition-colors">{g.rotulo}</h2>
                    <p className="text-lone-caption font-inter text-lone-text-tertiary mt-1 line-clamp-2">{g.descricao}</p>
                  </div>
                  <div className="mt-auto flex items-end justify-between gap-2 pt-1">
                    <span className="text-lone-body font-inter text-lone-text-primary tabular-nums">
                      <strong className="font-semibold">{g.total}</strong> {g.total === 1 ? "processo" : "processos"}
                      {g.anexos > 0 && <span className="text-lone-text-tertiary"> · {g.anexos} PDF{g.anexos === 1 ? "" : "s"}</span>}
                    </span>
                    <span className="text-lone-caption font-inter text-lone-text-tertiary text-right">
                      {vazia ? "vazia por enquanto" : atualizado ? `atualizado em ${atualizado}` : ""}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Vazio GUIADO: explica o que é a aba e oferece o caminho, em vez de deixar a tela muda. */}
          {processos.length === 0 && (
            <div className="mt-6 rounded-[10px] border border-dashed border-lone-border px-6 py-10 text-center">
              <h2 className="text-lone-h1 font-brand text-lone-text-primary mb-2">Nenhum processo guardado ainda</h2>
              <p className="text-lone-body font-inter text-lone-text-secondary max-w-md mx-auto mb-6">
                As gavetas guardam o jeito da Lone trabalhar, para que quem chega consiga executar sem
                depender de alguém explicar.
              </p>
              {gestao ? (
                <Button onClick={semearIniciais} disabled={semeando} className="gap-2">
                  {semeando ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Plus className="w-4 h-4" aria-hidden />}
                  Trazer os processos já escritos
                </Button>
              ) : (
                <p className="text-lone-caption font-inter text-lone-text-tertiary">Peça à gestão para publicar os primeiros.</p>
              )}
            </div>
          )}
        </>
      )}

      {novoAberto && (
        <NovoProcessoDialog areas={dados?.areasQuePodeCriar} areaInicial={novoAberto.area}
          onClose={() => setNovoAberto(null)} onCriado={() => { setNovoAberto(null); carregar(); }} />
      )}
    </div>
  );
}
