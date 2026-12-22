"use client";

// A FICHA DE LEGENDA do cliente na tela — a mesma que a IA usa para escrever (lib/cs/ficha-legenda.ts):
// voz, como a conta costuma abrir, estrutura, fecho com contato, pendências, regras de conteúdo e legendas de exemplo.
// `compacto` (no card): só leitura, recolhível. Na ficha do cliente: edição para a gestão e quem atende o cliente.

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Loader, Pencil } from "lucide-react";
import { toast } from "sonner";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import type { FichaLegenda } from "@/lib/cs/ficha-legenda";

interface Modelo { id: string; tipo: "produto" | "institucional" | "publicada"; texto: string; origem: string; aprovado: boolean; publicado_em: string | null; formato: string | null; curtidas: number | null }
interface Dados { ficha: FichaLegenda | null; regras: { texto: string; escopo: string }[]; modelos: Modelo[] }

const TIPO: Record<Modelo["tipo"], string> = { produto: "Modelo de produto", institucional: "Modelo institucional", publicada: "Publicada pela conta" };
const campo = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";

export default function FichaDeLegenda({ clientId, compacto = false, podeEditar = false }: { clientId: string; compacto?: boolean; podeEditar?: boolean }) {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState(!compacto);
  const [editando, setEditando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [rascunho, setRascunho] = useState({ voz: "", abre: "", estrutura: "", fecho: "", pendencias: "" });

  const ler = useCallback(async () => {
    setErro(null);
    try {
      const r = await authedFetch(`/api/clients/${clientId}/ficha-legenda`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErro(j.error ?? "Não consegui ler a ficha."); return; }
      setDados(j as Dados);
    } catch { setErro("Sem conexão para ler a ficha."); }
  }, [clientId]);
  useEffect(() => { void ler(); }, [ler]);

  function comecarEdicao() {
    const f = dados?.ficha;
    setRascunho({
      voz: f?.voz ?? "", abre: f?.abre ?? "", estrutura: (f?.estrutura ?? []).join("\n"),
      fecho: f?.contato ?? "", pendencias: (f?.pendencias ?? []).join("\n"),
    });
    setEditando(true);
  }

  async function salvar() {
    setSalvando(true);
    const linhas = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
    try {
      const r = await authedFetch(`/api/clients/${clientId}/ficha-legenda`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ficha_legenda: { voz: rascunho.voz.trim() || null, abre: rascunho.abre.trim() || null, estrutura: linhas(rascunho.estrutura), fecho: rascunho.fecho.trim() || null },
          pendencias: linhas(rascunho.pendencias),
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { toast.error(j.error ?? "Não consegui salvar a ficha."); return; }
      toast.success(`Ficha salva (versão ${j.version} do briefing). A IA já usa esta.`);
      setEditando(false);
      await ler();
    } catch { toast.error("Sem conexão. A ficha não foi salva."); } finally { setSalvando(false); }
  }

  async function mudarModelo(m: Modelo, campos: { aprovado?: boolean; ativo?: boolean }) {
    try {
      const r = await authedFetch(`/api/clients/${clientId}/ficha-legenda`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ modeloId: m.id, ...campos }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { toast.error(j.error ?? "Não consegui mudar o exemplo."); return; }
      await ler();
    } catch { toast.error("Sem conexão. Nada mudou."); }
  }

  if (erro) return <p className="text-xs text-destructive" role="alert">{erro} <button type="button" onClick={() => void ler()} className="underline">Tentar de novo</button></p>;
  if (!dados) return <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Loader size={12} className="animate-spin" aria-hidden /> Lendo a ficha…</p>;

  const f = dados.ficha;
  const aprovados = dados.modelos.filter((m) => m.aprovado);

  const cabecalho = (
    <div className="flex items-center justify-between gap-2">
      <button type="button" onClick={() => setAberto((v) => !v)} className="flex items-center gap-1.5 text-sm font-medium text-foreground" aria-expanded={aberto}>
        {compacto && (aberto ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />)}
        {compacto ? "Ficha do cliente (o que a IA usa)" : "Ficha de legenda"}
        {f && <span className="text-[10px] font-normal text-muted-foreground">{f.origem === "cadastro" ? "do cadastro" : "ficha antiga do sistema"}</span>}
      </button>
      {podeEditar && !editando && !compacto && (
        <button type="button" onClick={comecarEdicao} className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-md border border-border hover:border-primary/40">
          <Pencil size={12} aria-hidden /> Editar
        </button>
      )}
    </div>
  );

  if (!aberto) return <div className="rounded-lg border border-border bg-card p-3">{cabecalho}</div>;

  if (editando) {
    const area = (rotulo: string, chave: keyof typeof rascunho, dica: string, linhas = 2) => (
      <label className="block space-y-1">
        <span className="text-xs font-medium text-foreground">{rotulo}</span>
        <textarea value={rascunho[chave]} onChange={(e) => setRascunho((r) => ({ ...r, [chave]: e.target.value }))} rows={linhas} className={campo} />
        <span className="block text-[11px] text-muted-foreground">{dica}</span>
      </label>
    );
    return (
      <div className="rounded-lg border border-border bg-card p-4 space-y-3">
        {cabecalho}
        {area("Voz", "voz", "Como a marca fala, em uma ou duas frases.")}
        {area("Como a conta costuma abrir", "abre", "É o hábito, não ordem: a IA varia se as regras pedirem.")}
        {area("Estrutura", "estrutura", "Uma parte por linha, na ordem (ex.: Produto e preço · Para que serve · Contato).", 4)}
        {area("Fecho (contato)", "fecho", "Endereço e telefone exatos com que toda legenda fecha. É o telefone que a conferência usa.")}
        {area("A confirmar com o cliente", "pendencias", "Uma por linha. A IA nunca usa como fato.", 3)}
        <div className="flex gap-2">
          <button type="button" onClick={() => void salvar()} disabled={salvando} className="h-9 px-4 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50">{salvando ? "Salvando…" : "Salvar ficha"}</button>
          <button type="button" onClick={() => setEditando(false)} disabled={salvando} className="h-9 px-3 rounded-lg text-sm text-muted-foreground hover:text-foreground">Cancelar</button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border bg-card p-4 space-y-3 text-sm">
      {cabecalho}
      {!f ? <p className="text-xs text-muted-foreground">Este cliente ainda não tem ficha de legenda. {podeEditar && !compacto && "Use Editar para criar."}</p> : (
        <dl className="space-y-2">
          {f.voz && <div><dt className="text-[11px] text-muted-foreground">Voz</dt><dd className="text-foreground">{f.voz}</dd></div>}
          {f.abre && <div><dt className="text-[11px] text-muted-foreground">Como a conta costuma abrir</dt><dd className="text-foreground">{f.abre}</dd></div>}
          {!!f.estrutura?.length && <div><dt className="text-[11px] text-muted-foreground">Estrutura</dt><dd className="text-foreground">{f.estrutura.map((p, i) => `${i + 1}. ${p}`).join(" · ")}</dd></div>}
          <div><dt className="text-[11px] text-muted-foreground">Fecho (contato)</dt><dd className={f.contato ? "text-foreground" : "text-lone-warning"}>{f.contato ?? "Sem contato cadastrado — a legenda vai fechar sem telefone."}</dd></div>
          {!!f.palavrasProibidas?.length && <div><dt className="text-[11px] text-muted-foreground">Nunca escrever</dt><dd className="text-foreground">{f.palavrasProibidas.join(", ")}</dd></div>}
        </dl>
      )}
      {!!f?.pendencias?.length && (
        <div className="rounded-md bg-lone-warning-bg border border-lone-warning-border p-2 text-xs text-foreground">
          <strong>A confirmar com o cliente:</strong> {f.pendencias.join(" · ")}
        </div>
      )}
      {!!dados.regras.length && (
        <div>
          <p className="text-[11px] text-muted-foreground mb-1">Regras de conteúdo ({dados.regras.length})</p>
          <ul className="space-y-0.5 max-h-40 overflow-y-auto">
            {dados.regras.slice(0, compacto ? 8 : 40).map((r) => <li key={r.texto} className="text-xs text-foreground">• {r.texto}</li>)}
          </ul>
        </div>
      )}
      <div>
        <p className="text-[11px] text-muted-foreground mb-1">Legendas de exemplo {aprovados.length ? `(${aprovados.length} aprovada${aprovados.length > 1 ? "s" : ""} — a IA imita o jeito)` : "(nenhuma aprovada ainda)"}</p>
        <div className="space-y-2">
          {(compacto ? aprovados.slice(0, 2) : dados.modelos).map((m) => (
            <div key={m.id} className={"rounded-md border p-2 " + (m.aprovado ? "border-primary/40" : "border-border opacity-80")}>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground mb-1">
                <span>{TIPO[m.tipo]}</span>
                {m.publicado_em && <span>· {m.publicado_em.split("-").reverse().join("/")}</span>}
                {m.curtidas != null && <span>· {m.curtidas} curtidas</span>}
                <span className={m.aprovado ? "text-lone-success" : ""}>· {m.aprovado ? "aprovada" : "não usada pela IA"}</span>
              </div>
              <p className="text-xs whitespace-pre-wrap text-foreground">{m.texto}</p>
              {podeEditar && !compacto && (
                <div className="flex gap-2 mt-1.5">
                  <button type="button" onClick={() => void mudarModelo(m, { aprovado: !m.aprovado })} className="text-[11px] px-2 py-0.5 rounded border border-border hover:border-primary/40">{m.aprovado ? "Não usar como exemplo" : "Aprovar como exemplo"}</button>
                  <button type="button" onClick={() => void mudarModelo(m, { ativo: false })} className="text-[11px] px-2 py-0.5 rounded text-muted-foreground hover:text-destructive">Tirar</button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
