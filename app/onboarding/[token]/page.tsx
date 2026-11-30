"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { SEP_DOCS, listaDocs } from "@/lib/onboarding/docs";
import { useParams } from "next/navigation";
import {
  User, FileText, Shield, Upload, Camera, Check, Loader2,
  Eye, EyeOff, AlertTriangle, Building2, ChevronRight, MapPin, RefreshCw,
  Facebook, Instagram, Search, X, type LucideIcon,
} from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { chamar } from "@/lib/api/chamar";
import { prepararOuOriginal } from "@/lib/upload/preparar-imagens";
import { ROTULO_NICHO } from "@/lib/cs/nicho";
import { FAIXAS_FATURAMENTO, rotuloFaixa, capitalizar, type EmpresaReceita } from "@/lib/empresa/receita";
import { faltandoNaEtapa, destinoPermitido, limiteDoDocumento, MB, ORDEM_ETAPAS } from "@/lib/onboarding/etapas";
import { lerAcessos, faltaNoAcesso, type FaltaNoAcesso, type StatusAcesso, type SenhasRecebidas } from "@/lib/onboarding/acessos";
import { enviarComNovaTentativa, motivoDoArquivoQueNaoSubiu, valeTentarDeNovo } from "@/lib/onboarding/upload";
import { falhaDeAbertura, fraseDoErroDoEnvio, esperaDoRascunho, deveSalvarAoSair, type FalhaDeAbertura } from "@/lib/onboarding/pagina";
import { separarNumeroDaRua } from "@/lib/empresa/endereco";

// ─── Types ──────────────────────────────────────────────────
interface SubmissionData {
  id: string;
  client_id: string;
  token: string;
  status: string;
  clients?: { name: string; industry: string; service_type: string };
  [coluna: string]: unknown;
}

type Step = "dados" | "documentos" | "acessos" | "review";
type AccessStatus = StatusAcesso;

const STEPS: { key: Step; label: string; icon: typeof User }[] = [
  { key: "dados", label: "Identificação", icon: User },
  { key: "documentos", label: "Documentos", icon: FileText },
  { key: "acessos", label: "Acessos", icon: Shield },
  { key: "review", label: "Revisão", icon: Check },
];

// ─── Validators ────────────────────────────────────────────
function validateCnpj(v: string): boolean {
  const d = v.replace(/\D/g, "");
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const calc = (s: string, w: number[]) => {
    const sum = s.split("").reduce((a, c, i) => a + Number(c) * w[i], 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  return calc(d.slice(0, 12), w1) === Number(d[12]) && calc(d.slice(0, 13), w2) === Number(d[13]);
}

function validatePhone(v: string): boolean {
  return v.replace(/\D/g, "").length >= 10;
}

function validateEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

// ─── Masks ──────────────────────────────────────────────────
function maskCpf(v: string): string {
  const d = v.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function maskCnpj(v: string): string {
  const d = v.replace(/\D/g, "").slice(0, 14);
  if (d.length <= 2) return d;
  if (d.length <= 5) return `${d.slice(0, 2)}.${d.slice(2)}`;
  if (d.length <= 8) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5)}`;
  if (d.length <= 12) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8)}`;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function maskCep(v: string): string {
  const d = v.replace(/\D/g, "").slice(0, 8);
  if (d.length <= 5) return d;
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

function maskPhone(v: string): string {
  const d = v.replace(/\D/g, "").slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

// ─── Components ─────────────────────────────────────────────
function InputField({ label, value, onChange, placeholder, required, type = "text", mask, error: fieldError }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; required?: boolean; type?: string;
  mask?: (v: string) => string; error?: string;
}) {
  return (
    <div className="space-y-1.5">
      <label className="text-xs font-medium text-muted-foreground">
        {label} {required && <span className="text-lone-danger">*</span>}
      </label>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(mask ? mask(e.target.value) : e.target.value)}
        placeholder={placeholder}
        className={`w-full bg-background border rounded-lg px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition-colors ${
          fieldError ? "border-destructive/60 focus:border-destructive" : "border-border focus:border-primary/50"
        }`}
      />
      {fieldError && <p className="text-[10px] text-lone-danger">{fieldError}</p>}
    </div>
  );
}

function FileUpload({ label, docType, clientId, token, onUploaded, uploaded, previewRound, required, missing, onToast, multiplo, onRemover }: {
  label: string; docType: string; clientId: string; token: string; onUploaded: (url: string) => void; uploaded?: string;
  previewRound?: boolean; required?: boolean; missing?: boolean; onToast?: (msg: string) => void;
  /** Cartão CNPJ e RG costumam ter mais de uma página/lado (Roberto, 24/08). */
  multiplo?: boolean;
  /** Tira o arquivo do rascunho e da ficha. true = deu certo. */
  onRemover?: (url: string) => Promise<boolean>;
}) {
  const [uploading, setUploading] = useState(false);
  const [removendo, setRemovendo] = useState<string | null>(null);
  const [error, setError] = useState("");
  // Nome original de cada arquivo enviado nesta visita: o cliente reconhece "cartao_cnpj.pdf", não "logo-1792….pdf".
  const [nomes, setNomes] = useState<Record<string, string>>({});
  // O que não subiu, com o motivo (24/10/2026, item 1.5): antes o 2º e o 3º arquivo da seleção levavam
  // 429 e só sobrava uma frase solta. Agora a página tenta de novo sozinha e lista o que não foi.
  const [naoSubiram, setNaoSubiram] = useState<{ arquivo: File; motivo: string; podeTentar: boolean }[]>([]);
  const [aguardando, setAguardando] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Uploads em sequência liam o `uploaded` da closure ANTIGA e um sobrescrevia o outro.
  const uploadedRef = useRef(uploaded);
  useEffect(() => { uploadedRef.current = uploaded; }, [uploaded]);

  /** Um POST do arquivo. Nunca lança: status 0 = a requisição nem saiu. */
  const postar = async (file: File): Promise<{ status: number; url?: string; erro?: string; retryAfterS?: number | null }> => {
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("clientId", clientId);
      fd.append("docType", docType);
      fd.append("token", token); // portal público: autoriza o upload sem login (validado contra o clientId no server)
      const res = await fetch("/api/onboarding/upload", { method: "POST", body: fd });
      const txt = await res.text().catch(() => "");
      let data: { url?: string; error?: string } | null = null;
      try { data = txt ? JSON.parse(txt) : null; } catch { data = null; }
      if (!res.ok) return { status: res.status, erro: data?.error, retryAfterS: Number(res.headers.get("Retry-After")) || null };
      if (!data?.url) return { status: 500, erro: "O servidor não confirmou o arquivo." };
      return { status: res.status, url: data.url };
    } catch {
      return { status: 0 };
    }
  };

  /** Envia um arquivo (com nova tentativa sozinha). Devolve o motivo se não subiu; null = subiu. */
  const handleFile = async (escolhido: File): Promise<{ motivo: string; podeTentar: boolean } | null> => {
    // Foto do iPhone (HEIC) vira JPEG no aparelho; se não der, sobe como veio — o cliente não fica travado.
    const file = await prepararOuOriginal(escolhido);
    const limite = limiteDoDocumento(docType);
    if (file.size > limite) {
      return { podeTentar: false, motivo: `arquivo com ${(file.size / MB).toFixed(1).replace(".", ",")} MB — o limite é ${limite / MB} MB.` +
        (docType === "contrato_social" ? " Se o PDF for grande, mande o cartão CNPJ ou uma foto de cada página." : "") };
    }
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"];
    if (!allowed.includes(file.type) && !file.name.match(/\.(jpg|jpeg|png|webp|heic|heif|pdf)$/i)) {
      return { podeTentar: false, motivo: "formato não suportado. Use JPG, PNG ou PDF." };
    }
    const r = await enviarComNovaTentativa(() => postar(file), {
      aoEsperar: (_n, ms) => setAguardando(`Muitos arquivos de uma vez — tentando “${file.name}” de novo em ${Math.round(ms / 1000)} s…`),
    });
    setAguardando(null);
    if (!r.url) return { podeTentar: valeTentarDeNovo(r.status), motivo: motivoDoArquivoQueNaoSubiu(r.status, r.erro) };
    const url = r.url;
    setNomes((n) => ({ ...n, [url]: file.name }));
    // Acumula em vez de substituir: o cartão CNPJ costuma ter 2-3 páginas, e antes a segunda
    // apagava a primeira sem aviso — o cliente achava que tinha mandado e só uma chegava.
    // Campo de um arquivo só (logo): o novo SUBSTITUI — é o "Trocar arquivo".
    const jaTem = listaDocs(uploadedRef.current);
    const novo = multiplo ? [...jaTem, url].join(SEP_DOCS) : url;
    uploadedRef.current = novo; // o próximo da fila já enxerga este, sem esperar o re-render
    onUploaded(novo);
    onToast?.(`${label} salvo com sucesso${multiplo && jaTem.length ? ` (${jaTem.length + 1} arquivos)` : ""}`);
    return null;
  };

  /** Manda uma seleção em série (cada um precisa enxergar o anterior) e guarda o que não subiu. */
  const enviarVarios = async (arquivos: File[]) => {
    if (!arquivos.length) return;
    setError("");
    setUploading(true);
    const falhas: { arquivo: File; motivo: string; podeTentar: boolean }[] = [];
    try {
      for (const f of arquivos) {
        const falha = await handleFile(f);
        if (falha) falhas.push({ arquivo: f, ...falha });
      }
    } finally {
      setUploading(false);
      setAguardando(null);
    }
    const tentados = new Set(arquivos);
    setNaoSubiram((antes) => [...antes.filter((x) => !tentados.has(x.arquivo)), ...falhas]);
  };

  const remover = async (url: string) => {
    if (!onRemover) return;
    setError("");
    setRemovendo(url);
    const ok = await onRemover(url);
    setRemovendo(null);
    if (!ok) setError("Não deu para remover agora. Tente de novo.");
  };

  const enviados = listaDocs(uploaded);
  const ehImagem = (u: string) => !u.startsWith("legal://") && /\.(png|jpe?g|webp|gif)(\?|$)/i.test(u);
  const ehPdf = (u: string) => /\.pdf(\?|$)/i.test(u);
  const nomeDe = (u: string, i: number) =>
    nomes[u] ?? (u.startsWith("legal://") ? `Arquivo ${enviados.length > 1 ? i + 1 : ""} salvo com segurança`.replace("  ", " ")
      : ehPdf(u) ? `Arquivo PDF ${enviados.length > 1 ? i + 1 : ""}`.trim() : `Imagem ${enviados.length > 1 ? i + 1 : ""}`.trim());
  // O caso que motivou isto: o cartão CNPJ (PDF) enviado no campo do logo, mostrado como imagem quebrada.
  const pdfNoLogo = docType === "logo" && enviados.some(ehPdf);

  const borderClass = enviados.length
    ? "border-lone-success-border bg-lone-success-bg"
    : missing
      ? "border-lone-danger-border bg-lone-danger-bg"
      : "border-border bg-card";

  const abrirCamera = () => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = "image/*"; input.capture = "environment";
    input.onchange = (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void enviarVarios([f]); };
    input.click();
  };

  return (
    <div className={`rounded-xl border p-4 space-y-3 transition-all ${borderClass}`}>
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-foreground">
          {label} {required && <span className="text-lone-danger">*</span>}
        </p>
        {enviados.length > 0 && <Check size={16} className="text-lone-success" />}
      </div>
      {missing && !enviados.length && (
        <p className="text-[10px] text-lone-danger -mt-1">Este arquivo é essencial para a geração do seu contrato.</p>
      )}

      {enviados.length > 0 && (
        <ul className="space-y-2">
          {enviados.map((u, i) => (
            <li key={u} className="flex items-center gap-3 rounded-lg border border-border bg-background p-2">
              {ehImagem(u) ? (
                <img src={u} alt="" className={`w-11 h-11 object-cover shrink-0 ${previewRound ? "rounded-full" : "rounded-md"} border border-border`} />
              ) : (
                <div className="w-11 h-11 rounded-md bg-muted flex items-center justify-center shrink-0">
                  <FileText size={18} className="text-muted-foreground" aria-hidden="true" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-xs text-foreground truncate">{nomeDe(u, i)}</p>
                <p className="text-[10px] text-lone-success">Enviado</p>
              </div>
              {!u.startsWith("legal://") && (
                <a href={u} target="_blank" rel="noopener noreferrer" className="text-[11px] text-primary px-2 py-1">Ver</a>
              )}
              {onRemover && (
                <button type="button" onClick={() => remover(u)} disabled={removendo !== null || uploading}
                  aria-label={`Remover ${nomeDe(u, i)}`}
                  className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-lone-danger px-2 py-1 rounded-md transition-colors disabled:opacity-50">
                  {removendo === u ? <Loader2 size={12} className="animate-spin" /> : <X size={12} />} Remover
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {pdfNoLogo && (
        <p className="text-[11px] text-lone-warning">
          Você enviou um PDF neste campo. Se não for o logo (por exemplo, o cartão CNPJ), use “Trocar arquivo” ou “Remover”.
        </p>
      )}

      <div className="flex gap-2">
        <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading || removendo !== null}
          className="flex-1 flex items-center justify-center gap-2 py-3 rounded-lg border border-dashed border-border bg-background hover:border-primary/30 text-muted-foreground hover:text-foreground transition-all text-xs disabled:opacity-60">
          {uploading ? <Loader2 size={14} className="animate-spin" /> : enviados.length && !multiplo ? <RefreshCw size={14} /> : <Upload size={14} />}
          {uploading ? "Enviando…" : !enviados.length ? (multiplo ? "Selecionar Arquivos" : "Selecionar Arquivo")
            : multiplo ? "Adicionar outro arquivo" : "Trocar arquivo"}
        </button>
        <button type="button" disabled={uploading || removendo !== null} onClick={abrirCamera}
          className="flex items-center justify-center gap-2 px-4 py-3 rounded-lg border border-dashed border-border bg-background hover:border-primary/30 text-muted-foreground hover:text-foreground transition-all text-xs disabled:opacity-60">
          <Camera size={14} /> Foto
        </button>
      </div>
      <input ref={fileRef} type="file" accept="image/*,.pdf,.heic,.heif" multiple={multiplo} className="hidden" onChange={async (e) => {
        const fs = Array.from(e.target.files ?? []);
        e.target.value = ""; // permite reenviar o mesmo arquivo depois de remover
        // Em série, não em paralelo: cada upload precisa enxergar o que o anterior já salvou.
        await enviarVarios(fs);
      }} />
      {aguardando && <p role="status" className="text-[11px] text-muted-foreground flex items-center gap-1.5"><Loader2 size={11} className="animate-spin" /> {aguardando}</p>}
      {error && <p role="alert" className="text-xs text-lone-danger">{error}</p>}
      {naoSubiram.length > 0 && (
        <div role="alert" className="rounded-lg border border-lone-danger-border bg-lone-danger-bg p-2.5 space-y-1.5">
          <p className="text-xs font-medium text-foreground">
            {naoSubiram.length === 1 ? "Este arquivo não subiu:" : `Estes ${naoSubiram.length} arquivos não subiram:`}
          </p>
          <ul className="space-y-1">
            {naoSubiram.map((x, i) => (
              <li key={`${x.arquivo.name}-${i}`} className="flex items-center gap-2 text-[11px]">
                <span className="min-w-0 flex-1 text-foreground"><span className="font-medium break-all">{x.arquivo.name}</span> — {x.motivo}</span>
                {x.podeTentar && (
                  <button type="button" disabled={uploading} onClick={() => void enviarVarios([x.arquivo])}
                    className="shrink-0 text-primary hover:underline underline-offset-2 disabled:opacity-50">Tentar de novo</button>
                )}
                <button type="button" onClick={() => setNaoSubiram((l) => l.filter((y) => y !== x))}
                  aria-label={`Dispensar ${x.arquivo.name}`} className="shrink-0 text-muted-foreground hover:text-foreground">
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
          {naoSubiram.filter((x) => x.podeTentar).length > 1 && (
            <button type="button" disabled={uploading} onClick={() => void enviarVarios(naoSubiram.filter((x) => x.podeTentar).map((x) => x.arquivo))}
              className="text-[11px] font-medium text-primary hover:underline underline-offset-2 disabled:opacity-50">Tentar todos de novo</button>
          )}
        </div>
      )}
      <p className="text-[10px] text-muted-foreground/70">
        JPG, PNG ou PDF — máximo {limiteDoDocumento(docType) / MB} MB{multiplo ? " por arquivo. Pode enviar mais de um (frente e verso, várias páginas)." : ""}
      </p>
    </div>
  );
}

function AccessField({ platform, icon: Icone, login, password, status, senhaRecebida, falta, onLogin, onPassword, onStatus }: {
  platform: string; icon: LucideIcon; login: string; password: string; status: AccessStatus;
  /** A senha já está guardada no servidor (ela nunca volta para a página). */
  senhaRecebida?: boolean;
  /** Metade do par que falta, para mostrar no campo (só depois de tentar avançar). Item 1.6, 24/10/2026. */
  falta?: FaltaNoAcesso;
  onLogin: (v: string) => void; onPassword: (v: string) => void; onStatus: (v: AccessStatus) => void;
}) {
  const [showPw, setShowPw] = useState(false);
  // 21/10/2026: depois de recarregar, o campo de senha vazio parecia "não mandei" e o cliente
  // redigitava (ou desistia). Mostra que a senha chegou; "Trocar senha" abre o campo e "Cancelar"
  // fecha enquanto nada foi digitado.
  const [trocandoSenha, setTrocandoSenha] = useState(false);
  const mostrarRecebida = !!senhaRecebida && !trocandoSenha && !password;
  return (
    <div className={`rounded-xl border p-4 space-y-3 transition-all ${
      falta ? "border-lone-danger-border bg-lone-danger-bg" :
      status === "waiting_client" ? "border-lone-warning-border bg-lone-warning-bg" :
      status === "partner_invite" ? "border-primary/20 bg-primary/[0.03]" :
      "border-border bg-card"
    }`}>
      <p className="text-sm font-medium text-foreground flex items-center gap-2"><Icone size={15} className="text-muted-foreground shrink-0" aria-hidden="true" /> {platform}</p>
      <div className="flex gap-1.5">
        {([
          { v: "fill_now" as const, label: "Preencher" },
          { v: "waiting_client" as const, label: "Não tenho" },
          { v: "partner_invite" as const, label: "Convite Partner" },
        ]).map((opt) => (
          <button key={opt.v} type="button" onClick={() => onStatus(opt.v)}
            className={`flex-1 text-xs py-2 rounded-lg border transition-all ${
              status === opt.v ? "border-primary/50 bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground"
            }`}>{opt.label}</button>
        ))}
      </div>
      {status === "fill_now" && (
        <div className="space-y-2">
          <input type="text" value={login} onChange={(e) => onLogin(e.target.value)} placeholder="Login / Email"
            className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none focus:border-primary/50" />
          {mostrarRecebida ? (
            <div role="status" className="flex items-center justify-between gap-2 rounded-lg border border-lone-success-border bg-lone-success-bg px-3 py-2">
              <span className="flex items-center gap-1.5 text-xs text-lone-success"><Check size={12} aria-hidden="true" /> Senha já recebida</span>
              <button type="button" onClick={() => setTrocandoSenha(true)}
                className="text-[11px] text-primary hover:underline underline-offset-2 px-2 py-1">Trocar senha</button>
            </div>
          ) : (
            <>
              <div className="relative">
                <input type={showPw ? "text" : "password"} value={password} onChange={(e) => onPassword(e.target.value)}
                  placeholder={senhaRecebida ? "Nova senha" : "Senha"} autoFocus={trocandoSenha}
                  className="w-full bg-background border border-border rounded-lg px-3 py-2 pr-10 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none focus:border-primary/50" />
                <button type="button" onClick={() => setShowPw(!showPw)} aria-label={showPw ? "Esconder senha" : "Mostrar senha"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground/70 hover:text-muted-foreground">
                  {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
              {senhaRecebida && (password ? (
                <p className="text-[10px] text-muted-foreground/80">A nova senha substitui a que você já tinha enviado.</p>
              ) : (
                <button type="button" onClick={() => setTrocandoSenha(false)}
                  className="text-[11px] text-muted-foreground hover:text-foreground px-1">Cancelar</button>
              ))}
            </>
          )}
          {falta && (
            <p role="alert" className="text-[11px] text-lone-danger">
              {falta === "senha" ? "Falta a senha." : "Falta o login."} Preencha {falta === "senha" ? "a senha" : "o login"} ou escolha “Não tenho”.
            </p>
          )}
        </div>
      )}
      {status === "waiting_client" && (
        <div className="flex items-center gap-2 text-xs text-lone-warning"><AlertTriangle size={12} /><span>Será marcado como pendência</span></div>
      )}
      {status === "partner_invite" && (
        <p className="text-xs text-primary">Nós adicionaremos como parceiro via Business Manager.</p>
      )}
    </div>
  );
}

// ─── Main Page ──────────────────────────────────────────────
export default function ExternalOnboardingPage() {
  const params = useParams();
  const token = params.token as string;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [submission, setSubmission] = useState<SubmissionData | null>(null);
  const [step, setStep] = useState<Step>("dados");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [autoSaving, setAutoSaving] = useState(false);
  const [erroRascunho, setErroRascunho] = useState(false);
  // Abrir o link: 404 é link inválido; o resto é "não consegui abrir agora" + tentar de novo (item 1.9).
  const [falhaAbrir, setFalhaAbrir] = useState<FalhaDeAbertura | null>(null);
  const [tentativaAbrir, setTentativaAbrir] = useState(0);
  // Erro do "Finalizar", mostrado JUNTO do botão (item 1.10).
  const [erroEnvio, setErroEnvio] = useState("");
  const [cnpjError, setCnpjError] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [emailError, setEmailError] = useState("");
  const [showValidation, setShowValidation] = useState(false);
  const [uploadToast, setUploadToast] = useState<string>("");
  const [submittedData, setSubmittedData] = useState<Record<string, string> | null>(null);

  // Form state
  const [contactName, setContactName] = useState("");
  const [contactCpf, setContactCpf] = useState("");
  const [contactWhatsapp, setContactWhatsapp] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [nomeFantasia, setNomeFantasia] = useState("");
  const [razaoSocial, setRazaoSocial] = useState("");
  // Os três que o cliente sabe e nunca foram perguntados. Sem eles, a ficha nasce incompleta e
  // alguém do time vai atrás por WhatsApp depois — trabalho que o formulário existe para evitar.
  const [companyPhone, setCompanyPhone] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [instagramUser, setInstagramUser] = useState("");
  const [cnpj, setCnpj] = useState("");
  const [nicho, setNicho] = useState("");
  const [enderecoRua, setEnderecoRua] = useState("");
  // Número e complemento (23/10/2026): o CEP preenche a rua, mas o número nunca era pedido — quase todo cliente ficava sem.
  const [enderecoNumero, setEnderecoNumero] = useState("");
  const [enderecoComplemento, setEnderecoComplemento] = useState("");
  const [enderecoBairro, setEnderecoBairro] = useState("");
  const [enderecoCidade, setEnderecoCidade] = useState("");
  const [enderecoEstado, setEnderecoEstado] = useState("");
  const [enderecoCep, setEnderecoCep] = useState("");
  const [docContrato, setDocContrato] = useState("");
  const [docIdentidade, setDocIdentidade] = useState("");
  const [docLogo, setDocLogo] = useState("");
  const [metaLogin, setMetaLogin] = useState("");
  const [metaPassword, setMetaPassword] = useState("");
  const [metaStatus, setMetaStatus] = useState<AccessStatus>("fill_now");
  const [instaLogin, setInstaLogin] = useState("");
  const [instaPassword, setInstaPassword] = useState("");
  const [instaStatus, setInstaStatus] = useState<AccessStatus>("fill_now");
  const [googleLogin, setGoogleLogin] = useState("");
  const [googlePassword, setGooglePassword] = useState("");
  const [googleStatus, setGoogleStatus] = useState<AccessStatus>("fill_now");
  // Senhas que o servidor já tem (o GET diz só sim/não — a senha nunca volta para a página).
  const [senhaRecebida, setSenhaRecebida] = useState<SenhasRecebidas>({ meta: false, instagram: false, google: false });
  const [notes, setNotes] = useState("");
  const [faturamentoFaixa, setFaturamentoFaixa] = useState("");
  // Ligado quando o cliente tenta avançar com obrigatório faltando nesta etapa (lib/onboarding/etapas.ts).
  const [avisoEtapa, setAvisoEtapa] = useState(false);
  // Consulta do CNPJ na Receita (BrasilAPI, pelo servidor — app/api/onboarding/cnpj).
  const [consulta, setConsulta] = useState<{ estado: "buscando" | "ok" | "erro"; msg: string; cnae?: string; ativa?: boolean } | null>(null);
  const ultimoCnpjConsultado = useRef("");
  // O que a consulta escreveu: se o cliente trocar o CNPJ, isso pode ser substituído; o que ELE digitou, não.
  const preenchidoPelaReceita = useRef<Record<string, string>>({});

  // ─── Required fields (integrity gate) ─────────────────────
  // These MUST be filled to enable submit. Missing any → contract + automation break.
  const REQUIRED_ERROR = "Este campo é essencial para a geração do seu contrato e ativação da conta.";

  const faltaMeta = faltaNoAcesso({ status: metaStatus, login: metaLogin, senha: metaPassword, senhaRecebida: senhaRecebida.meta });
  const faltaInsta = faltaNoAcesso({ status: instaStatus, login: instaLogin, senha: instaPassword, senhaRecebida: senhaRecebida.instagram });
  const faltaGoogle = faltaNoAcesso({ status: googleStatus, login: googleLogin, senha: googlePassword, senhaRecebida: senhaRecebida.google });

  const missingRequired: Record<string, boolean> = {
    nomeFantasia: !nomeFantasia.trim(),
    cnpj: !cnpj.trim() || !validateCnpj(cnpj),
    contactName: !contactName.trim(),
    contactEmail: !contactEmail.trim() || !validateEmail(contactEmail),
    contactWhatsapp: !contactWhatsapp.trim() || !validatePhone(contactWhatsapp),
    enderecoCep: !enderecoCep.trim() || enderecoCep.replace(/\D/g, "").length !== 8,
    enderecoRua: !enderecoRua.trim(),
    enderecoNumero: !enderecoNumero.trim(),
    enderecoBairro: !enderecoBairro.trim(),
    enderecoCidade: !enderecoCidade.trim(),
    faturamentoFaixa: !faturamentoFaixa,
    docLogo: !docLogo,
    docContrato: !docContrato,
    // Login e senha em par (item 1.6, 24/10/2026): login sem senha não passa mais como "Preenchido".
    senhaMeta: faltaMeta === "senha", loginMeta: faltaMeta === "login",
    senhaInstagram: faltaInsta === "senha", loginInstagram: faltaInsta === "login",
    senhaGoogle: faltaGoogle === "senha", loginGoogle: faltaGoogle === "login",
  };
  const isFormComplete = Object.values(missingRequired).every((v) => !v);

  // ─── Field-based progress (not step-based) ────────────────
  const filledCount = [
    nomeFantasia, contactName, contactEmail, contactWhatsapp, // required identification
    razaoSocial, cnpj, contactCpf, // business
    enderecoRua, enderecoCep, enderecoCidade, // address
    docContrato, docIdentidade, docLogo, // docs
    metaStatus !== "fill_now" || (metaLogin && !faltaMeta) ? "x" : "", // meta (só o par completo conta)
    instaStatus !== "fill_now" || (instaLogin && !faltaInsta) ? "x" : "", // insta
    googleStatus !== "fill_now" || (googleLogin && !faltaGoogle) ? "x" : "", // google
  ].filter(Boolean).length;
  const totalFields = 16;
  const fieldProgress = Math.round((filledCount / totalFields) * 100);

  // ─── Auto-save draft (debounced) ──────────────────────────
  const rascunho = {
    contactName, contactCpf, contactWhatsapp, contactEmail, contactPhone,
    nomeFantasia, razaoSocial, cnpj, nicho, faturamentoFaixa, companyPhone, instagramUser,
    enderecoRua, enderecoNumero, enderecoComplemento, enderecoBairro, enderecoCidade, enderecoEstado, enderecoCep,
    metaLogin, metaPassword, metaStatus,
    instagramLogin: instaLogin, instagramPassword: instaPassword, instagramStatus: instaStatus,
    googleLogin, googlePassword, googleStatus,
    docContratoSocial: docContrato, docIdentidade, docLogo, notes,
  };
  const rascunhoJson = JSON.stringify(rascunho);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // O que já está no servidor. Nulo até carregar: a primeira passada só memoriza (antes, abrir o link
  // já disparava um auto-save que regravava tudo — inclusive as senhas em branco).
  const ultimoSalvo = useRef<string | null>(null);

  // acessosRestaurados: esta página trouxe os logins do servidor — login vazio aqui é o cliente
  // apagando, não a página recarregada (o servidor só apaga com isso; lib/onboarding/acessos.ts).
  const corpoDoRascunho = (json: string) => ({ action: "auto_save", token, acessosRestaurados: true, ...JSON.parse(json) });
  // Falhas seguidas do salvamento: a próxima tentativa sai sozinha, com espera crescente (item 1.14,
  // 24/10/2026 — antes só tentava de novo quando a pessoa digitava).
  const falhasRascunho = useRef(0);
  const [tentativaRascunho, setTentativaRascunho] = useState(0);
  const rascunhoAtual = useRef(rascunhoJson);
  useEffect(() => { rascunhoAtual.current = rascunhoJson; }, [rascunhoJson]);

  useEffect(() => {
    if (!submission) return;
    if (ultimoSalvo.current === null) { ultimoSalvo.current = rascunhoJson; return; }
    if (rascunhoJson === ultimoSalvo.current) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(async () => {
      setAutoSaving(true);
      const enviado = rascunhoJson;
      const r = await chamar("/api/onboarding", corpoDoRascunho(enviado));
      setAutoSaving(false);
      if (r.ok) {
        ultimoSalvo.current = enviado; falhasRascunho.current = 0; setErroRascunho(false);
      } else {
        falhasRascunho.current += 1; setErroRascunho(true);
        setTentativaRascunho((n) => n + 1); // reagenda sozinho, sem esperar a pessoa digitar
      }
    }, esperaDoRascunho(falhasRascunho.current));
    return () => { if (saveTimerRef.current) clearTimeout(saveTimerRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rascunhoJson, submission, token, tentativaRascunho]);

  // Fechar a aba (ou trocar de app no celular) dentro dos 3 s do salvamento perdia o que foi digitado.
  // Ao sair, manda o que falta com keepalive — o navegador entrega mesmo com a página fechando.
  useEffect(() => {
    if (!submission || submitted) return;
    const salvarAoSair = () => {
      const atual = rascunhoAtual.current;
      if (!deveSalvarAoSair(atual, ultimoSalvo.current)) return;
      try {
        void fetch("/api/onboarding", {
          method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
          body: JSON.stringify(corpoDoRascunho(atual)),
        }).then((res) => { if (res.ok) { ultimoSalvo.current = atual; falhasRascunho.current = 0; } }, () => {});
      } catch { /* corpo grande demais para keepalive: o salvamento normal continua tentando */ }
    };
    const aoEsconder = () => { if (document.visibilityState === "hidden") salvarAoSair(); };
    window.addEventListener("pagehide", salvarAoSair);
    document.addEventListener("visibilitychange", aoEsconder);
    return () => {
      window.removeEventListener("pagehide", salvarAoSair);
      document.removeEventListener("visibilitychange", aoEsconder);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submission, submitted, token]);

  // Auto-dismiss upload toast after 3s
  useEffect(() => {
    if (!uploadToast) return;
    const t = setTimeout(() => setUploadToast(""), 3000);
    return () => clearTimeout(t);
  }, [uploadToast]);

  // Preenche o formulário com o que o servidor já tem (rascunho ou envio anterior).
  const restaurar = (d: Record<string, unknown>) => {
    const txt = (k: string) => (typeof d[k] === "string" ? (d[k] as string) : "");
    const campos: [string, (v: string) => void][] = [
      ["contact_name", setContactName], ["contact_cpf", setContactCpf], ["contact_whatsapp", setContactWhatsapp],
      ["contact_email", setContactEmail], ["contact_phone", setContactPhone],
      ["nome_fantasia", setNomeFantasia], ["razao_social", setRazaoSocial], ["cnpj", setCnpj], ["nicho", setNicho],
      ["company_phone", setCompanyPhone], ["instagram_user", setInstagramUser],
      ["endereco_rua", setEnderecoRua], ["endereco_numero", setEnderecoNumero], ["endereco_complemento", setEnderecoComplemento], ["endereco_bairro", setEnderecoBairro], ["endereco_cidade", setEnderecoCidade],
      ["endereco_estado", setEnderecoEstado], ["endereco_cep", setEnderecoCep],
      ["doc_contrato_social", setDocContrato], ["doc_identidade", setDocIdentidade], ["doc_logo", setDocLogo],
      ["notes", setNotes], ["faturamento_faixa", setFaturamentoFaixa],
    ];
    for (const [k, set] of campos) if (txt(k)) set(txt(k));
    // Acessos: login, "Não tenho"/"Convite" e se a senha já chegou. Sem isto, recarregar zerava a
    // etapa e o salvamento seguinte gravava nulo por cima (auditoria 21/10/2026, 1.1).
    const acessos = lerAcessos(d);
    if (acessos.meta.login) setMetaLogin(acessos.meta.login);
    if (acessos.instagram.login) setInstaLogin(acessos.instagram.login);
    if (acessos.google.login) setGoogleLogin(acessos.google.login);
    if (acessos.meta.status) setMetaStatus(acessos.meta.status);
    if (acessos.instagram.status) setInstaStatus(acessos.instagram.status);
    if (acessos.google.status) setGoogleStatus(acessos.google.status);
    setSenhaRecebida({ meta: acessos.meta.senhaRecebida, instagram: acessos.instagram.senhaRecebida, google: acessos.google.senhaRecebida });
    // Rascunho de antes do campo Número (ou da busca que grudava o número na rua): "Rua X, 123" vai para os dois campos.
    const separado = !txt("endereco_numero") ? separarNumeroDaRua(txt("endereco_rua")) : null;
    if (separado) {
      setEnderecoRua(separado.rua);
      setEnderecoNumero(separado.numero);
    }
    // Já consultado antes: mostra de novo o que a Receita disse, sem gastar outra consulta.
    if (txt("receita_consultada_em") && txt("cnpj")) {
      ultimoCnpjConsultado.current = txt("cnpj").replace(/\D/g, "");
      setConsulta({ estado: "ok", msg: "Dados conferidos na Receita Federal.", cnae: txt("cnae_descricao") || undefined,
        ativa: !txt("situacao_cadastral") || txt("situacao_cadastral") === "ATIVA" });
    }
  };

  // Load submission
  useEffect(() => {
    setLoading(true);
    setFalhaAbrir(null);
    setError("");
    chamar<Record<string, unknown> & { error?: string; submission?: SubmissionData }>(`/api/onboarding?token=${encodeURIComponent(token)}`)
      .then((r) => {
        const data = r.data;
        if (!r.ok || !data) {
          // 404 = link que não existe; rede, deploy e erro de banco = "não consegui abrir agora" (item 1.9).
          const falha = falhaDeAbertura(r.status);
          setFalhaAbrir(falha);
          setError(falha === "invalido" ? "Este link de cadastro não existe ou expirou. Peça um novo à equipe da Lone Mídia."
            : r.status === 0 ? "Sem conexão com a internet agora." : "O sistema não respondeu agora.");
        } else if (data.error === "already_submitted") {
          setSubmitted(true);
          if (data.submission) {
            // Guarda o envio: "Preciso corrigir algo" reabre o formulário com os dados e os documentos.
            setSubmission(data.submission);
            restaurar(data.submission);
            setSubmittedData({
              contactName: (data.submission.contact_name as string) || "",
              nomeFantasia: (data.submission.nome_fantasia as string) || "",
              cnpj: (data.submission.cnpj as string) || "",
            });
          }
        } else if (data.error) {
          setError(data.error);
        } else {
          setSubmission(data as unknown as SubmissionData);
          restaurar(data);
        }
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, tentativaAbrir]);

  const currentStep = STEPS.findIndex((s) => s.key === step);
  // O Próximo confere a etapa atual: obrigatório faltando aqui não passa (antes só trocava de etapa e
  // o cliente descobria a falta no fim). As abas do topo seguem a mesma regra — voltar é livre.
  const irPara = (pedida: Step) => {
    const destino = destinoPermitido(step, pedida, missingRequired);
    if (destino !== pedida) {
      setShowValidation(true);
      setAvisoEtapa(true);
      setStep(destino);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setAvisoEtapa(false);
    setStep(pedida);
  };
  const goNext = () => {
    if (faltandoNaEtapa(step, missingRequired).length) {
      setShowValidation(true);
      setAvisoEtapa(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const idx = STEPS.findIndex((s) => s.key === step);
    if (idx < STEPS.length - 1) irPara(STEPS[idx + 1].key);
  };
  const goPrev = () => { const idx = STEPS.findIndex((s) => s.key === step); if (idx > 0) { setAvisoEtapa(false); setStep(STEPS[idx - 1].key); } };
  const faltaNestaEtapa = faltandoNaEtapa(step, missingRequired);

  // Remove um arquivo enviado por engano — do rascunho e da ficha (action remover_doc).
  const removerDoc = (campo: "doc_logo" | "doc_contrato_social" | "doc_identidade", set: (v: string) => void) =>
    async (url: string) => {
      const r = await chamar<{ valor: string | null }>("/api/onboarding", { action: "remover_doc", token, campo, url });
      if (!r.ok) return false;
      set(r.data?.valor ?? "");
      return true;
    };

  // CEP pela BrasilAPI (v2, que já junta várias fontes); se ela falhar, a ViaCEP de sempre.
  const buscarCep = async (digits: string): Promise<{ rua?: string; bairro?: string; cidade?: string; uf?: string } | null> => {
    try {
      const r = await fetch(`https://brasilapi.com.br/api/cep/v2/${digits}`, { signal: AbortSignal.timeout(6000) });
      if (r.ok) {
        const d = await r.json();
        return { rua: d.street ?? undefined, bairro: d.neighborhood ?? undefined, cidade: d.city ?? undefined, uf: d.state ?? undefined };
      }
    } catch {}
    try {
      const r = await fetch(`https://viacep.com.br/ws/${digits}/json/`, { signal: AbortSignal.timeout(6000) });
      const d = await r.json();
      if (!d.erro) return { rua: d.logradouro, bairro: d.bairro, cidade: d.localidade, uf: d.uf };
    } catch {}
    return null;
  };

  const handleCepChange = async (value: string) => {
    const masked = maskCep(value);
    setEnderecoCep(masked);
    const digits = value.replace(/\D/g, "");
    if (digits.length === 8) {
      const data = await buscarCep(digits);
      if (data) {
        // Só completa o que está vazio: antes apagava a rua (com número) que o cliente já tinha digitado.
        const seVazio = (novo?: string) => (atual: string) => (atual.trim() ? atual : novo || "");
        setEnderecoRua(seVazio(data.rua));
        setEnderecoBairro(seVazio(data.bairro));
        setEnderecoCidade(seVazio(data.cidade));
        setEnderecoEstado(seVazio(data.uf));
      }
    }
  };

  // CNPJ → Receita. Preenche o que está vazio (ou o que a consulta anterior preencheu, se o cliente
  // trocou de CNPJ); o que o cliente digitou fica. O nicho vem como SUGESTÃO pelas atividades (CNAE).
  const consultarCnpj = async (digits: string) => {
    if (digits === ultimoCnpjConsultado.current) return;
    ultimoCnpjConsultado.current = digits;
    setConsulta({ estado: "buscando", msg: "Buscando os dados da empresa na Receita Federal…" });
    const r = await chamar<{ ok: boolean; empresa: EmpresaReceita }>(
      `/api/onboarding/cnpj?token=${encodeURIComponent(token)}&cnpj=${digits}`,
    );
    if (!r.ok || !r.data?.empresa) {
      ultimoCnpjConsultado.current = "";
      setConsulta({ estado: "erro", msg: r.erro || "Não deu para consultar agora. Preencha os dados à mão." });
      return;
    }
    const e = r.data.empresa;
    const antes = preenchidoPelaReceita.current;
    const agora: Record<string, string> = {};
    const preencher = (chave: string, novo: string | null | undefined, set: (f: (atual: string) => string) => void) => {
      if (!novo) return;
      agora[chave] = novo;
      set((atual) => (!atual.trim() || atual === antes[chave] ? novo : atual));
    };
    preencher("nomeFantasia", capitalizar(e.nomeFantasia) ?? capitalizar(e.razaoSocial), setNomeFantasia);
    preencher("razaoSocial", e.razaoSocial, setRazaoSocial);
    preencher("companyPhone", e.telefone, setCompanyPhone);
    preencher("enderecoCep", e.endereco.cep, setEnderecoCep);
    preencher("enderecoRua", e.endereco.rua, setEnderecoRua);
    preencher("enderecoNumero", e.endereco.numero, setEnderecoNumero);
    preencher("enderecoComplemento", e.endereco.complemento, setEnderecoComplemento);
    preencher("enderecoBairro", e.endereco.bairro, setEnderecoBairro);
    preencher("enderecoCidade", e.endereco.cidade, setEnderecoCidade);
    preencher("enderecoEstado", e.endereco.uf, setEnderecoEstado);
    preencher("nicho", e.nichoRotulo, setNicho);
    preenchidoPelaReceita.current = agora;
    setConsulta({
      estado: "ok",
      msg: `Encontramos ${e.razaoSocial ?? "a empresa"} e preenchemos os dados abaixo. Confira e corrija o que precisar.`,
      cnae: e.cnaeDescricao ?? undefined,
      ativa: e.ativa,
    });
  };

  // CNPJ validation
  const handleCnpjChange = (v: string) => {
    const masked = maskCnpj(v);
    setCnpj(masked);
    const digits = v.replace(/\D/g, "");
    if (digits.length === 14) {
      const ok = validateCnpj(v);
      setCnpjError(ok ? "" : "CNPJ inválido");
      if (ok) void consultarCnpj(digits);
    } else {
      setCnpjError("");
    }
  };

  // WhatsApp validation
  const handlePhoneChange = (v: string) => {
    const masked = maskPhone(v);
    setContactWhatsapp(masked);
    const digits = v.replace(/\D/g, "");
    if (digits.length >= 10) {
      setPhoneError(validatePhone(v) ? "" : "Número incompleto");
    } else {
      setPhoneError("");
    }
  };

  // Email validation
  const handleEmailChange = (v: string) => {
    setContactEmail(v);
    if (v.length > 3 && !validateEmail(v)) {
      setEmailError("E-mail com formato inválido");
    } else {
      setEmailError("");
    }
  };

  // O servidor tira o cliente do token — o corpo não carrega clientId.
  const buildPayload = () => ({
    action: "submit", token, acessosRestaurados: true,
    nomeFantasia: nomeFantasia.trim(), razaoSocial: razaoSocial.trim(), cnpj: cnpj.trim(),
    nicho: nicho.trim(), faturamentoFaixa,
    companyPhone: companyPhone.trim(), instagramUser: instagramUser.trim().replace(/^@+/, ""),
    contactName: contactName.trim(), contactCpf: contactCpf.trim(), contactWhatsapp: contactWhatsapp.trim(),
    contactPhone: contactPhone.trim(),
    contactEmail: contactEmail.trim().toLowerCase(),
    enderecoRua: enderecoRua.trim(), enderecoNumero: enderecoNumero.trim(), enderecoComplemento: enderecoComplemento.trim(), enderecoBairro: enderecoBairro.trim(),
    enderecoCidade: enderecoCidade.trim(), enderecoEstado: enderecoEstado.trim(), enderecoCep: enderecoCep.trim(),
    metaLogin, metaPassword, metaStatus,
    instagramLogin: instaLogin, instagramPassword: instaPassword, instagramStatus: instaStatus,
    googleLogin, googlePassword, googleStatus,
    docContratoSocial: docContrato, docIdentidade, docLogo, notes,
  });

  const handleSubmit = async () => {
    setShowValidation(true);
    if (!isFormComplete) {
      // Vai para a primeira etapa com falta e diz ali o que falta (lib/onboarding/etapas.ts).
      const etapa = ORDEM_ETAPAS.find((e) => faltandoNaEtapa(e, missingRequired).length);
      if (etapa) { setStep(etapa); setAvisoEtapa(true); window.scrollTo({ top: 0, behavior: "smooth" }); }
      else setErroEnvio("Ainda falta preencher um campo obrigatório. Confira as etapas acima.");
      return;
    }

    // Sem cópia local: o backup em localStorage guardava as senhas em texto puro no aparelho.
    setSubmitting(true);
    setErroEnvio("");
    const r = await chamar("/api/onboarding", buildPayload());
    setSubmitting(false);
    if (!r.ok) {
      // Frase humana junto do botão; o detalhe técnico fica no log do servidor (item 1.10).
      if (r.status >= 500 || r.status === 0) console.error("[cadastro] envio falhou:", r.status, r.erro);
      setErroEnvio(fraseDoErroDoEnvio(r.status, r.erro));
      return;
    }
    setSubmittedData({ contactName: contactName.trim(), nomeFantasia: nomeFantasia.trim(), cnpj: cnpj.trim() });
    setSubmitted(true);
  };

  const clientName = submission?.clients?.name ?? "Cliente";

  // ─── States ─────────────────────────────────────────────
  if (loading) return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <Loader2 size={24} className="text-primary animate-spin" />
    </div>
  );

  if (submitted) return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      <div className="max-w-md w-full text-center space-y-6 animate-fade-in">
        <div className="w-20 h-20 rounded-full bg-lone-success-bg flex items-center justify-center mx-auto">
          <Check size={40} className="text-lone-success" />
        </div>
        <h1 className="text-2xl font-bold text-foreground">Tudo certo!</h1>
        <p className="text-muted-foreground">
          Seus dados foram recebidos com sucesso. A equipe da <span className="text-foreground font-medium">Lone Mídia</span> vai analisar e entrar em contato pelo WhatsApp.
        </p>
        {submittedData && (
          <div className="bg-card border border-border rounded-xl p-4 text-left space-y-2">
            <p className="text-xs text-muted-foreground font-medium">Dados recebidos:</p>
            {submittedData.nomeFantasia && <p className="text-xs text-foreground">Empresa: <span className="text-foreground">{submittedData.nomeFantasia}</span></p>}
            {submittedData.contactName && <p className="text-xs text-foreground">Responsável: <span className="text-foreground">{submittedData.contactName}</span></p>}
            {submittedData.cnpj && <p className="text-xs text-foreground">CNPJ: <span className="text-foreground">{submittedData.cnpj}</span></p>}
          </div>
        )}
        <div className="bg-card border border-border rounded-xl p-4 text-left">
          <p className="text-xs text-muted-foreground mb-1">Próximos passos:</p>
          <ul className="text-xs text-muted-foreground space-y-1">
            <li>1. Análise dos documentos pela equipe</li>
            <li>2. Configuração das plataformas</li>
            <li>3. Kickoff e início das operações</li>
          </ul>
        </div>
        <button onClick={() => { setSubmitted(false); setError(""); setStep("dados"); }}
          className="text-xs text-muted-foreground hover:text-primary transition-colors flex items-center gap-1.5 mx-auto">
          <RefreshCw size={12} /> Preciso corrigir algo
        </button>
      </div>
    </div>
  );

  if (error && !submission) return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      <div className="max-w-md w-full text-center space-y-4">
        <AlertTriangle size={40} className="text-lone-warning mx-auto" />
        {falhaAbrir === "indisponivel" ? (
          <>
            <h1 className="text-xl font-bold text-foreground">Não consegui abrir agora</h1>
            <p className="text-muted-foreground text-sm">
              {error} Isso costuma passar em instantes, e o que você já preencheu continua guardado.
            </p>
            <button type="button" onClick={() => setTentativaAbrir((n) => n + 1)}
              className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg bg-primary hover:bg-primary/80 text-primary-foreground text-sm font-medium transition-colors">
              <RefreshCw size={14} /> Tentar de novo
            </button>
          </>
        ) : (
          <>
            <h1 className="text-xl font-bold text-foreground">Link inválido</h1>
            <p className="text-muted-foreground text-sm">{error}</p>
          </>
        )}
      </div>
    </div>
  );

  // ─── Main Form ──────────────────────────────────────────
  return (
    <div className="min-h-screen bg-background">
      {/* Upload success toast (ephemeral) */}
      {uploadToast && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-3 rounded-xl bg-lone-success-bg border border-lone-success-border text-lone-success text-xs font-medium shadow-lg animate-fade-in">
          <Check size={14} /> {uploadToast}
        </div>
      )}
      {/* Header */}
      <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm border-b border-border">
        <div className="max-w-lg mx-auto px-6 py-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              {/* Só imagem vira foto do topo: um PDF aqui (logo vetorial ou o cartão CNPJ por engano) aparecia quebrado. */}
              {docLogo && /\.(png|jpe?g|webp|gif)(\?|$)/i.test(docLogo) ? (
                <img src={docLogo} alt="Logo do cliente" className="w-7 h-7 rounded-lg object-contain border border-border" />
              ) : (
                <Logo className="w-7 h-7" />
              )}
              <span className="font-semibold text-foreground text-sm">{nomeFantasia || "Lone Mídia"}</span>
            </div>
            <div className="flex items-center gap-2">
              {autoSaving && <span className="text-[10px] text-muted-foreground/70 flex items-center gap-1"><Loader2 size={10} className="animate-spin" /> Salvando…</span>}
              {!autoSaving && erroRascunho && <span className="text-[10px] text-lone-warning" role="status">Rascunho não salvo — tentando de novo sozinho</span>}
              <span className="text-[10px] text-primary font-medium">{fieldProgress}%</span>
            </div>
          </div>
          {/* Progress bar — field-based */}
          <div className="h-1.5 bg-muted rounded-full overflow-hidden">
            <div className="h-full bg-primary rounded-full transition-all duration-700 ease-out" style={{ width: `${fieldProgress}%` }} />
          </div>
          <div className="flex justify-between mt-2">
            {STEPS.map((s, i) => (
              <button key={s.key} onClick={() => irPara(s.key)}
                className={`text-[10px] transition-colors ${i <= currentStep ? "text-primary" : "text-muted-foreground/70"}`}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-lg mx-auto px-6 py-6 space-y-6">
        <div>
          <h1 className="text-lg font-bold text-foreground">Onboarding — {clientName}</h1>
          <p className="text-xs text-muted-foreground mt-1">Preencha os dados para iniciarmos seu projeto</p>
        </div>

        {error && (
          <div className="bg-lone-danger-bg border border-lone-danger-border rounded-lg px-4 py-2.5 text-xs text-lone-danger">{error}</div>
        )}

        {/* ═══ STEP 1: DADOS ═══ */}
        {step === "dados" && (
          <div className="space-y-4 animate-fade-in">
            <div className="rounded-xl border border-border bg-card p-4 space-y-4">
              <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider flex items-center gap-1.5">
                <Building2 size={10} className="text-primary" /> Dados da Empresa
              </p>
              <InputField label="CNPJ" value={cnpj} onChange={handleCnpjChange} placeholder="00.000.000/0000-00" required
                error={cnpjError || (showValidation && missingRequired.cnpj ? REQUIRED_ERROR : undefined)} />
              {!consulta && (
                <p className="text-[10px] text-muted-foreground/80 -mt-2">
                  Comece pelo CNPJ: a gente busca na Receita Federal e preenche nome, endereço e ramo para você.
                </p>
              )}
              {consulta && (
                <div role="status" className={`-mt-1 rounded-lg border px-3 py-2 text-[11px] leading-relaxed flex gap-2 ${
                  consulta.estado === "erro" ? "border-lone-warning-border bg-lone-warning-bg text-foreground"
                    : consulta.estado === "ok" ? "border-lone-success-border bg-lone-success-bg text-foreground"
                    : "border-border bg-background text-muted-foreground"}`}>
                  {consulta.estado === "buscando" ? <Loader2 size={12} className="animate-spin shrink-0 mt-0.5" />
                    : consulta.estado === "ok" ? <Check size={12} className="text-lone-success shrink-0 mt-0.5" />
                    : <AlertTriangle size={12} className="text-lone-warning shrink-0 mt-0.5" />}
                  <div className="space-y-0.5">
                    <p>{consulta.msg}</p>
                    {consulta.estado === "ok" && consulta.ativa === false && (
                      <p className="text-lone-warning">A Receita mostra este CNPJ como não ativo. Se estiver certo, siga em frente; a equipe confere com você.</p>
                    )}
                  </div>
                </div>
              )}
              <InputField label="Nome Fantasia" value={nomeFantasia} onChange={setNomeFantasia} placeholder="Ex: Loja do João" required
                error={showValidation && missingRequired.nomeFantasia ? REQUIRED_ERROR : undefined} />
              <InputField label="Razão Social" value={razaoSocial} onChange={setRazaoSocial} placeholder="Ex: João da Silva LTDA" />
              <InputField label="Telefone da Empresa" value={companyPhone} onChange={setCompanyPhone}
                          placeholder="(22) 2222-2222" />
              <InputField label="Instagram da Empresa" value={instagramUser} onChange={setInstagramUser}
                          placeholder="@sualoja" />
              <div className="space-y-2">
                <InputField label="Ramo de Atividade / Nicho" value={nicho} onChange={setNicho}
                  placeholder="Ex: materiais de construção, ótica, restaurante..." />
                <div className="flex flex-wrap gap-1.5">
                  {Object.values(ROTULO_NICHO).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setNicho(opt)}
                      className={`text-[10px] px-2.5 py-1 rounded-full border transition-all ${
                        nicho === opt
                          ? "bg-primary/15 text-primary border-primary/30"
                          : "bg-background text-muted-foreground border-border hover:border-primary/20 hover:text-foreground"
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-muted-foreground/70">
                  {consulta?.estado === "ok" && consulta.cnae
                    ? `Sugerimos pela atividade registrada na Receita (${consulta.cnae}). Se não for isso, escolha outro ou escreva o seu.`
                    : "Clique numa sugestão ou digite o seu. Usado para planejar o conteúdo e personalizar o contrato."}
                </p>
              </div>
              <div className="space-y-2">
                <p className="text-xs font-medium text-foreground">
                  Faturamento médio por mês <span className="text-lone-danger">*</span>
                </p>
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Faturamento médio por mês">
                  {FAIXAS_FATURAMENTO.map((f) => (
                    <button
                      key={f.chave}
                      type="button"
                      role="radio"
                      aria-checked={faturamentoFaixa === f.chave}
                      onClick={() => setFaturamentoFaixa(f.chave)}
                      className={`text-[11px] px-3 py-1.5 rounded-full border transition-all ${
                        faturamentoFaixa === f.chave
                          ? "bg-primary/15 text-primary border-primary/30"
                          : "bg-background text-muted-foreground border-border hover:border-primary/20 hover:text-foreground"
                      }`}
                    >
                      {f.rotulo}
                    </button>
                  ))}
                </div>
                <p className={`text-[10px] ${showValidation && missingRequired.faturamentoFaixa ? "text-lone-danger" : "text-muted-foreground/70"}`}>
                  {showValidation && missingRequired.faturamentoFaixa
                    ? "Escolha uma faixa (ou \"Prefiro não informar\")."
                    : "Fica só com a equipe da Lone: ajuda a planejar a estratégia e o investimento em anúncios. Não aparece no contrato."}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 space-y-4">
              <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider flex items-center gap-1.5">
                <User size={10} className="text-primary" /> Responsável
              </p>
              <InputField label="Nome Completo" value={contactName} onChange={setContactName} placeholder="Ex: João da Silva" required
                error={showValidation && missingRequired.contactName ? REQUIRED_ERROR : undefined} />
              <InputField label="E-mail" type="email" value={contactEmail} onChange={handleEmailChange} placeholder="voce@empresa.com" required
                error={emailError || (showValidation && missingRequired.contactEmail ? REQUIRED_ERROR : undefined)} />
              <InputField label="CPF do Responsável" value={contactCpf} onChange={setContactCpf} placeholder="000.000.000-00" mask={maskCpf} />
              <InputField label="Telefone do Responsável" value={contactPhone} onChange={setContactPhone}
                          placeholder="(22) 99999-9999 — se for diferente do WhatsApp" />
              <InputField label="WhatsApp de Contato" value={contactWhatsapp} onChange={handlePhoneChange} placeholder="(11) 99999-9999" required
                error={phoneError || (showValidation && missingRequired.contactWhatsapp ? REQUIRED_ERROR : undefined)} />
            </div>

            <div className="rounded-xl border border-border bg-card p-4 space-y-4">
              <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider flex items-center gap-1.5">
                <MapPin size={10} className="text-primary" /> Endereço
              </p>
              <div className="grid grid-cols-2 gap-3">
                <InputField label="CEP" value={enderecoCep} onChange={handleCepChange} placeholder="00000-000" required
                  error={showValidation && missingRequired.enderecoCep ? REQUIRED_ERROR : undefined} />
                <InputField label="Bairro" value={enderecoBairro} onChange={setEnderecoBairro} placeholder="Ex: Centro" required
                  error={showValidation && missingRequired.enderecoBairro ? REQUIRED_ERROR : undefined} />
              </div>
              <InputField label="Rua / Logradouro" value={enderecoRua} onChange={setEnderecoRua} placeholder="Ex: Rua das Flores" required
                error={showValidation && missingRequired.enderecoRua ? REQUIRED_ERROR : undefined} />
              <div className="grid grid-cols-2 gap-3">
                <InputField label="Número" value={enderecoNumero} onChange={setEnderecoNumero} placeholder="Ex: 123 (ou S/N)" required
                  error={showValidation && missingRequired.enderecoNumero ? REQUIRED_ERROR : undefined} />
                <InputField label="Complemento" value={enderecoComplemento} onChange={setEnderecoComplemento} placeholder="Ex: Loja 2, sala 101" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <InputField label="Cidade" value={enderecoCidade} onChange={setEnderecoCidade} placeholder="Ex: São Paulo" required
                  error={showValidation && missingRequired.enderecoCidade ? REQUIRED_ERROR : undefined} />
                <InputField label="Estado (UF)" value={enderecoEstado} onChange={setEnderecoEstado} placeholder="Ex: SP" />
              </div>
            </div>
          </div>
        )}

        {/* ═══ STEP 2: DOCUMENTOS ═══ */}
        {step === "documentos" && submission && (
          <div className="space-y-4 animate-fade-in">
            <p className="text-xs text-muted-foreground">Envie os documentos abaixo. Você pode selecionar um arquivo ou tirar uma foto.</p>
            <FileUpload label="Logo da Empresa" docType="logo" clientId={submission.client_id} token={token} onUploaded={setDocLogo} uploaded={docLogo} previewRound
              onRemover={removerDoc("doc_logo", setDocLogo)}
              required missing={showValidation && missingRequired.docLogo} onToast={setUploadToast} />
            <FileUpload label="Contrato Social / Cartão CNPJ (PDF ou Foto)" docType="contrato_social" clientId={submission.client_id} token={token} onUploaded={setDocContrato} uploaded={docContrato}
              onRemover={removerDoc("doc_contrato_social", setDocContrato)}
              required missing={showValidation && missingRequired.docContrato} onToast={setUploadToast} multiplo />
            <p className="text-[11px] text-muted-foreground -mt-2 px-1">
              Não tem o contrato social à mão, ou o arquivo é grande demais? O cartão CNPJ também serve — é um PDF leve que sai na hora no{" "}
              <a href="https://solucoes.receita.fazenda.gov.br/Servicos/cnpjreva/Cnpjreva_Solicitacao.asp" target="_blank" rel="noopener noreferrer"
                className="text-primary underline underline-offset-2">site da Receita Federal</a>.
            </p>
            <FileUpload label="Documento com Foto (RG ou CNH)" docType="identidade" clientId={submission.client_id} token={token} onUploaded={setDocIdentidade} uploaded={docIdentidade}
              onRemover={removerDoc("doc_identidade", setDocIdentidade)}
              onToast={setUploadToast} multiplo />
          </div>
        )}

        {/* ═══ STEP 3: ACESSOS ═══ */}
        {step === "acessos" && (
          <div className="space-y-4 animate-fade-in">
            <p className="text-xs text-muted-foreground">Informe os acessos das plataformas. Se não tiver agora, selecione &quot;Não tenho&quot;.</p>
            <AccessField platform="Facebook / Meta Ads" icon={Facebook} login={metaLogin} password={metaPassword} status={metaStatus}
              senhaRecebida={senhaRecebida.meta} falta={showValidation ? faltaMeta : null}
              onLogin={setMetaLogin} onPassword={setMetaPassword} onStatus={setMetaStatus} />
            <AccessField platform="Instagram" icon={Instagram} login={instaLogin} password={instaPassword} status={instaStatus}
              senhaRecebida={senhaRecebida.instagram} falta={showValidation ? faltaInsta : null}
              onLogin={setInstaLogin} onPassword={setInstaPassword} onStatus={setInstaStatus} />
            <AccessField platform="Google Ads / Gmail" icon={Search} login={googleLogin} password={googlePassword} status={googleStatus}
              senhaRecebida={senhaRecebida.google} falta={showValidation ? faltaGoogle : null}
              onLogin={setGoogleLogin} onPassword={setGooglePassword} onStatus={setGoogleStatus} />
          </div>
        )}

        {/* ═══ STEP 4: REVIEW ═══ */}
        {step === "review" && (
          <div className="space-y-4 animate-fade-in">
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">Resumo</p>
              <div className="space-y-2 text-sm">
                {nomeFantasia && <div className="flex justify-between"><span className="text-muted-foreground">Nome Fantasia</span><span className="text-foreground">{nomeFantasia}</span></div>}
                {razaoSocial && <div className="flex justify-between"><span className="text-muted-foreground">Razão Social</span><span className="text-foreground">{razaoSocial}</span></div>}
                {cnpj && <div className="flex justify-between"><span className="text-muted-foreground">CNPJ</span><span className={`${cnpjError ? "text-lone-danger" : "text-foreground"}`}>{cnpj} {cnpjError && "(inválido)"}</span></div>}
                {nicho && <div className="flex justify-between"><span className="text-muted-foreground">Ramo / Nicho</span><span className="text-foreground">{nicho}</span></div>}
                {faturamentoFaixa && <div className="flex justify-between"><span className="text-muted-foreground">Faturamento mensal</span><span className="text-foreground">{rotuloFaixa(faturamentoFaixa)}</span></div>}
                <div className="flex justify-between"><span className="text-muted-foreground">Responsável</span><span className="text-foreground">{contactName || "—"}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">WhatsApp</span><span className="text-foreground">{contactWhatsapp || "—"}</span></div>
                {(enderecoRua || enderecoCidade) && (
                  <div className="flex justify-between"><span className="text-muted-foreground">Endereço</span>
                    <span className="text-foreground text-right max-w-[60%]">{[enderecoRua, enderecoBairro, enderecoCidade, enderecoEstado, enderecoCep].filter(Boolean).join(", ")}</span>
                  </div>
                )}
                <div className="border-t border-border my-2" />
                {[
                  { label: "Logo", ok: !!docLogo },
                  { label: "Contrato Social", ok: !!docContrato },
                  { label: "Documento c/ Foto", ok: !!docIdentidade },
                ].map(({ label, ok }) => (
                  <div key={label} className="flex justify-between"><span className="text-muted-foreground">{label}</span>
                    <span className={ok ? "text-lone-success" : "text-lone-warning"}>{ok ? "Enviado" : "Pendente"}</span></div>
                ))}
                <div className="border-t border-border my-2" />
                {/* Login sem senha não é "Preenchido" (item 1.6, 24/10/2026): a Revisão diz o que falta. */}
                {[
                  { label: "Meta Ads", status: metaStatus, login: metaLogin, falta: faltaMeta },
                  { label: "Instagram", status: instaStatus, login: instaLogin, falta: faltaInsta },
                  { label: "Google", status: googleStatus, login: googleLogin, falta: faltaGoogle },
                ].map(({ label, status, login, falta }) => (
                  <div key={label} className="flex justify-between"><span className="text-muted-foreground">{label}</span>
                    <span className={falta ? "text-lone-danger" : status === "fill_now" && login ? "text-lone-success" : "text-lone-warning"}>
                      {status === "fill_now"
                        ? (falta === "senha" ? "Falta a senha" : falta === "login" ? "Falta o login" : login ? "Preenchido" : "Não informado")
                        : status === "waiting_client" ? "Não tenho (pendente)" : "Convite Partner"}
                    </span></div>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Observações (opcional)</label>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3}
                placeholder="Alguma informação adicional..."
                className="w-full bg-background border border-border rounded-lg px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none focus:border-primary/50 transition-colors resize-none" />
            </div>
          </div>
        )}

        {avisoEtapa && faltaNestaEtapa.length > 0 && (
          <div role="alert" className="rounded-lg border border-lone-danger-border bg-lone-danger-bg px-3 py-2 text-xs text-foreground flex gap-2">
            <AlertTriangle size={13} className="text-lone-danger shrink-0 mt-0.5" />
            <p>Para continuar, falta preencher: <strong>{faltaNestaEtapa.join(", ")}</strong>.</p>
          </div>
        )}

        {/* Navigation */}
        <div className="flex items-center justify-between pt-4 border-t border-border">
          {currentStep > 0 ? (
            <button onClick={goPrev} className="text-xs text-muted-foreground hover:text-foreground transition-colors px-4 py-2">Voltar</button>
          ) : <div />}
          {step === "review" ? (
            <div className="flex flex-col items-end gap-2">
              {erroEnvio && (
                <div role="alert" className="w-full max-w-sm rounded-lg border border-lone-danger-border bg-lone-danger-bg px-3 py-2 text-xs text-foreground flex gap-2 text-left">
                  <AlertTriangle size={13} className="text-lone-danger shrink-0 mt-0.5" />
                  <p>{erroEnvio}</p>
                </div>
              )}
              {!isFormComplete && (
                <p className="text-[10px] text-lone-warning">
                  {Object.values(missingRequired).filter(Boolean).length} campo(s) obrigatório(s) pendente(s)
                </p>
              )}
              <button onClick={handleSubmit} disabled={submitting || !isFormComplete}
                className="flex items-center gap-2 px-6 py-2.5 min-h-[44px] rounded-lg bg-primary hover:bg-primary/80 text-primary-foreground text-sm font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                title={!isFormComplete ? "Preencha todos os campos obrigatórios para finalizar" : ""}>
                {submitting ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                {submitting ? "Enviando…" : erroEnvio ? "Tentar enviar de novo" : "Finalizar Onboarding"}
              </button>
            </div>
          ) : (
            <button onClick={goNext}
              className="flex items-center gap-1.5 px-5 py-2.5 min-h-[44px] rounded-lg bg-primary hover:bg-primary/80 text-primary-foreground text-sm font-medium transition-colors">
              Próximo <ChevronRight size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
