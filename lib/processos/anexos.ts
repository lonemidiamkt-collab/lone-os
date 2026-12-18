// lib/processos/anexos.ts — PDF pronto (manual, apostila) guardado numa gaveta de processos.
//
// Arquivo no bucket PRIVADO `processos` (caminho <area>/<uuid>.pdf); linha em process_attachments com
// o texto extraído no upload, para o Loninho e os agentes (./contexto.ts). Link para abrir é assinado
// e vence em 1 hora (o jeito de app/api/clients/[id]/uploads), com a base pública (paraUrlPublica).
//
// TOLERA A MIGRATION NÃO APLICADA: temTabelaAnexos() pergunta antes, no jeito de lib/google/colunas.ts.
// Sem a tabela, a gaveta mostra os processos normalmente e o bloco de anexos diz que falta a migration
// — a tela não cai.

import { supabaseAdmin } from "@/lib/supabase/server";
import { paraUrlPublica } from "@/lib/supabase/url-publica";

export const BUCKET_PROCESSOS = "processos";
/** Manual e apostila cabem nisso; acima disso é quase sempre PDF escaneado em alta resolução. */
export const MAX_BYTES_ANEXO = 20 * 1024 * 1024;
const MAX_PAGINAS_LEITURA = 120;
/** Texto guardado por anexo. O contexto dos agentes corta bem antes; isto é o teto do banco. */
export const MAX_TEXTO_ANEXO = 60_000;
const VALIDADE_LINK_S = 3600;

export interface Anexo {
  id: string;
  area: string;
  title: string;
  file_name: string;
  size_bytes: number | null;
  pages: number | null;
  has_text: boolean;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string;
}

export const COLS_ANEXO = "id, area, title, file_name, size_bytes, pages, has_text, uploaded_by, created_at, updated_at";

let sabido: { tem: boolean; em: number } | null = null;

/** A tabela process_attachments já existe neste banco? Sim fica guardado; não é perguntado de novo em 5 min. */
export async function temTabelaAnexos(): Promise<boolean> {
  if (sabido && (sabido.tem || Date.now() - sabido.em < 5 * 60_000)) return sabido.tem;
  try {
    const { error } = await supabaseAdmin.from("process_attachments").select("id").limit(1);
    if (error) {
      // Só "não existe" conta como não ter; falha de rede não grava (próxima pergunta tenta de novo).
      const naoExiste = /does not exist|could not find|schema cache|42P01|PGRST205/i.test(`${error.code ?? ""} ${error.message}`);
      if (naoExiste) sabido = { tem: false, em: Date.now() };
      return false;
    }
    sabido = { tem: true, em: Date.now() };
    return true;
  } catch {
    return false;
  }
}

/** Só para teste. */
export function esquecerTabelaAnexos(): void { sabido = null; }

/** Os anexos ativos destas gavetas (mais novos primeiro). Lança em falha de banco. */
export async function listarAnexos(areas: string[]): Promise<Anexo[]> {
  if (!areas.length) return [];
  const { data, error } = await supabaseAdmin.from("process_attachments").select(COLS_ANEXO)
    .in("area", areas).is("deleted_at", null).order("created_at", { ascending: false }).limit(200);
  if (error) throw new Error(`process_attachments: ${error.message}`);
  return (data ?? []) as Anexo[];
}

/** Link assinado de 1h; `baixar` força o download com o nome original. null = não consegui. */
export async function linkDoAnexo(storagePath: string, baixar?: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.storage.from(BUCKET_PROCESSOS)
    .createSignedUrl(storagePath, VALIDADE_LINK_S, baixar ? { download: baixar } : undefined);
  if (error || !data?.signedUrl) return null;
  return paraUrlPublica(data.signedUrl);
}

/** O PDF parece PDF? Confere a assinatura do arquivo, não só a extensão (o cartão CNPJ do incidente era .png). */
export function parecePdf(buf: Uint8Array): boolean {
  return buf.length > 4 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46; // %PDF
}

/**
 * Extrai o texto do PDF com a pdf-parse que o projeto já usa (app/api/cs/ler-pdf). Nunca lança:
 * PDF de imagem ou corrompido devolve texto vazio — o arquivo fica guardado e a tela avisa
 * "sem texto para o Loninho".
 */
export async function extrairTexto(buf: Buffer): Promise<{ texto: string; paginas: number | null }> {
  try {
    // Módulo interno, não o index.js: o index tem um modo de depuração que tenta ler um PDF de teste
    // inexistente quando empacotado (explicado em app/api/cs/ler-pdf/route.ts).
    const pdfParse = (await import("pdf-parse/lib/pdf-parse.js")).default as (b: Buffer, o?: Record<string, unknown>) => Promise<{ text: string; numpages: number }>;
    const r = await pdfParse(buf, { max: MAX_PAGINAS_LEITURA });
    const texto = (r.text || "")
      .replace(/\r/g, "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, MAX_TEXTO_ANEXO);
    return { texto, paginas: Number.isFinite(r.numpages) ? r.numpages : null };
  } catch (e) {
    console.error("[processos] não extraí texto do PDF anexado:", e instanceof Error ? e.message : e);
    return { texto: "", paginas: null };
  }
}
