"use client";

// components/processos/AnexosDaGaveta.tsx — os PDFs prontos (manual, apostila) guardados numa gaveta.
//
// Regra de erro recuperável (docs/ERRO_RECUPERAVEL.md): cada PDF aparece como ele é (ícone, nome,
// tamanho, páginas) com Trocar e Remover sempre à vista para quem pode; Remover tem "Desfazer" por
// alguns segundos; o limite (só PDF, até 20 MB) é dito ANTES de escolher o arquivo; e falha aparece
// como falha — inclusive "sem texto para o Loninho" quando o PDF é imagem escaneada.
//
// Quem anexa é a rota que decide (lib/processos/permissoes.ts, ação "anexar"); aqui só não se oferece
// o botão que a rota vai negar.

import { useCallback, useEffect, useRef, useState } from "react";
import { authedFetch } from "@/lib/supabase/authed-fetch";
import { chamar } from "@/lib/api/chamar";
import { PillBadge } from "@/components/lone-ui";
import { Button } from "@/components/ui/button";
import { FileText, Upload, Loader2, AlertCircle, ExternalLink, Download, RefreshCw, Trash2, Undo2 } from "lucide-react";

interface Anexo {
  id: string; title: string; file_name: string; size_bytes: number | null; pages: number | null;
  has_text: boolean; uploaded_by: string | null; updated_at: string;
  url: string | null; urlBaixar: string | null;
}

const LIMITE_MB = 20;
const tamanho = (b: number | null) => (b == null ? "" : b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1).replace(".", ",")} MB`);

export default function AnexosDaGaveta({ area, rotulo }: { area: string; rotulo: string }) {
  const [anexos, setAnexos] = useState<Anexo[]>([]);
  const [disponivel, setDisponivel] = useState(true);
  const [podeAnexar, setPodeAnexar] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState<string | null>(null); // "novo" | id do anexo em troca
  const [removido, setRemovido] = useState<Anexo | null>(null);
  const inputNovo = useRef<HTMLInputElement>(null);
  const inputTroca = useRef<HTMLInputElement>(null);
  const trocando = useRef<string | null>(null);
  const timerDesfazer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const r = await authedFetch(`/api/processos/anexos?area=${encodeURIComponent(area)}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error || `erro ${r.status}`);
      setAnexos(j.anexos ?? []);
      setDisponivel(j.disponivel !== false);
      setPodeAnexar(!!j.podeAnexar);
      setErro(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "não consegui carregar os anexos");
    } finally { setCarregando(false); }
  }, [area]);
  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => () => { if (timerDesfazer.current) clearTimeout(timerDesfazer.current); }, []);

  const enviar = async (file: File, substituir: string | null) => {
    setErro(null); setAviso(null);
    // Validação no lugar onde o erro nasce, antes de subir 20 MB à toa.
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
      setErro(`"${file.name}" não é PDF. Aqui só entra PDF — exporte o documento como PDF.`); return;
    }
    if (file.size > LIMITE_MB * 1048576) {
      setErro(`Arquivo com ${tamanho(file.size)} — o limite é ${LIMITE_MB} MB. Exporte em qualidade menor.`); return;
    }
    const fd = new FormData();
    fd.append("file", file); fd.append("area", area);
    if (substituir) fd.append("substituir", substituir);
    setEnviando(substituir ?? "novo");
    try {
      const r = await chamar<{ aviso?: string | null }>("/api/processos/anexos", fd);
      if (!r.ok) { setErro(r.erro); return; }
      if (r.data?.aviso) setAviso(r.data.aviso);
      await carregar();
    } finally { setEnviando(null); }
  };

  const remover = async (a: Anexo) => {
    setErro(null);
    const r = await chamar("/api/processos/anexos", { id: a.id, acao: "remover" }, { method: "PATCH" });
    if (!r.ok) { setErro(r.erro); return; }
    setAnexos((l) => l.filter((x) => x.id !== a.id));
    setRemovido(a);
    if (timerDesfazer.current) clearTimeout(timerDesfazer.current);
    timerDesfazer.current = setTimeout(() => setRemovido(null), 10_000);
  };

  const desfazer = async () => {
    if (!removido) return;
    const a = removido;
    setRemovido(null);
    const r = await chamar("/api/processos/anexos", { id: a.id, acao: "restaurar" }, { method: "PATCH" });
    if (!r.ok) { setErro(`Não consegui desfazer: ${r.erro}`); return; }
    await carregar();
  };

  return (
    <section aria-labelledby={`anexos-${area}`}>
      <div className="flex items-end justify-between gap-3 mb-3">
        <div>
          <h2 id={`anexos-${area}`} className="text-lone-eyebrow font-inter font-medium uppercase tracking-[1.5px] text-lone-text-tertiary">
            PDFs anexados
          </h2>
          <p className="text-lone-caption font-inter text-lone-text-tertiary mt-1">
            Manual ou apostila que já existe em PDF. Só PDF, até {LIMITE_MB} MB.
          </p>
        </div>
        {disponivel && podeAnexar && (
          <>
            <input ref={inputNovo} type="file" accept="application/pdf,.pdf" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) enviar(f, null); }} />
            <Button variant="outline" size="sm" className="gap-2 shrink-0" disabled={!!enviando}
              onClick={() => inputNovo.current?.click()}>
              {enviando === "novo" ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Upload className="w-4 h-4" aria-hidden />}
              Anexar PDF
            </Button>
          </>
        )}
      </div>

      {/* Uma entrada de arquivo para a troca, reaproveitada por todos os itens. */}
      <input ref={inputTroca} type="file" accept="application/pdf,.pdf" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f && trocando.current) enviar(f, trocando.current); }} />

      {erro && (
        <div role="alert" className="flex items-start gap-2 rounded-[10px] border border-lone-danger-border bg-lone-danger-bg px-[14px] py-2.5 mb-3">
          <AlertCircle className="w-4 h-4 shrink-0 text-lone-danger mt-0.5" aria-hidden />
          <p className="text-lone-caption font-inter text-lone-danger">{erro}</p>
        </div>
      )}
      {aviso && (
        <p role="status" className="rounded-[10px] border border-lone-warning-border bg-lone-warning-bg px-[14px] py-2.5 mb-3 text-lone-caption font-inter text-lone-warning">
          {aviso}
        </p>
      )}
      {removido && (
        <div role="status" className="flex items-center justify-between gap-3 rounded-[10px] border border-lone-border bg-lone-bg-elevated px-[14px] py-2.5 mb-3">
          <p className="text-lone-caption font-inter text-lone-text-secondary">“{removido.title}” saiu da gaveta.</p>
          <button onClick={desfazer} className="inline-flex items-center gap-1 text-lone-caption font-inter font-medium text-lone-brand-soft hover:underline">
            <Undo2 className="w-3.5 h-3.5" aria-hidden /> Desfazer
          </button>
        </div>
      )}

      {carregando ? (
        <div className="flex items-center gap-2 py-6 text-lone-caption font-inter text-lone-text-secondary">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> Carregando anexos…
        </div>
      ) : !disponivel ? (
        <p className="rounded-[10px] border border-dashed border-lone-border px-[14px] py-4 text-lone-caption font-inter text-lone-text-tertiary">
          Anexar PDF ainda não está liberado neste painel (falta aplicar a atualização do banco). Os processos da gaveta funcionam normalmente.
        </p>
      ) : anexos.length === 0 && !erro ? (
        <p className="rounded-[10px] border border-dashed border-lone-border px-[14px] py-4 text-lone-caption font-inter text-lone-text-tertiary">
          Nenhum PDF anexado em {rotulo}.{podeAnexar ? " Use “Anexar PDF” para guardar um manual ou apostila do setor." : ""}
        </p>
      ) : (
        <ul className="grid gap-2">
          {anexos.map((a) => {
            const ocupado = enviando === a.id;
            return (
              <li key={a.id} className="flex flex-wrap items-center gap-3 rounded-[10px] border border-lone-border bg-lone-bg-card p-[14px]">
                <FileText className="w-5 h-5 shrink-0 text-lone-text-tertiary" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-lone-h2 font-inter text-lone-text-primary truncate">{a.title}</p>
                  <p className="text-lone-caption font-inter text-lone-text-tertiary truncate">
                    {a.file_name}{a.size_bytes != null && ` · ${tamanho(a.size_bytes)}`}{a.pages != null && ` · ${a.pages} ${a.pages === 1 ? "página" : "páginas"}`}
                  </p>
                </div>
                {!a.has_text && <PillBadge tone="warning">sem texto para o Loninho</PillBadge>}
                <div className="flex items-center gap-1 flex-wrap">
                  {a.url ? (
                    <a href={a.url} target="_blank" rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-lone-caption font-inter font-medium text-lone-text-secondary hover:bg-lone-bg-elevated hover:text-lone-text-primary">
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden /> Ver
                    </a>
                  ) : (
                    <span className="text-lone-caption font-inter text-lone-danger">não consegui gerar o link</span>
                  )}
                  {a.urlBaixar && (
                    <a href={a.urlBaixar}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-lone-caption font-inter font-medium text-lone-text-secondary hover:bg-lone-bg-elevated hover:text-lone-text-primary">
                      <Download className="w-3.5 h-3.5" aria-hidden /> Baixar
                    </a>
                  )}
                  {podeAnexar && (
                    <>
                      <button disabled={!!enviando} onClick={() => { trocando.current = a.id; inputTroca.current?.click(); }}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-lone-caption font-inter font-medium text-lone-text-secondary hover:bg-lone-bg-elevated hover:text-lone-text-primary disabled:opacity-50">
                        {ocupado ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <RefreshCw className="w-3.5 h-3.5" aria-hidden />} Trocar
                      </button>
                      <button disabled={!!enviando} onClick={() => remover(a)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-lone-caption font-inter font-medium text-lone-danger hover:bg-lone-danger-bg disabled:opacity-50">
                        <Trash2 className="w-3.5 h-3.5" aria-hidden /> Remover
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
