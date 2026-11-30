export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getServerUser } from "@/lib/supabase/auth-server";
import { papelDoUsuario } from "@/lib/api/require-role";
import { PAPEIS_DO_CARD } from "@/lib/api/papel-do-card";
import { ERRO_HEIC_CRU, formatoPelosBytes } from "@/lib/upload/imagem";

const BUCKET = "arts";
const MAX_CARD_SIZE = 10 * 1024 * 1024; // 10MB para card attachments
const MAX_MISC_SIZE = 25 * 1024 * 1024; // 25MB para uploads avulsos
const MAX_CARD_ATTACHMENTS = 20; // até 20 artes por card (limite do carrossel do Instagram). Era 10.

const CARD_MIMES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"]);
const MISC_MIMES = new Set([...CARD_MIMES, "application/pdf", "video/mp4", "video/webm"]);

const EXT_MAP: Record<string, string> = {
  "image/png":     "png",
  "image/jpeg":    "jpg",
  "image/jpg":     "jpg",
  "image/webp":    "webp",
  "image/gif":     "gif",
  "application/pdf": "pdf",
  "video/mp4":     "mp4",
  "video/webm":    "webm",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Converte URL interna do Docker (supabase-kong-1) para URL pública acessível pelo browser. */
function resolvePublicUrl(path: string): string {
  const { data: pub } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(path);
  let url = pub.publicUrl;
  const internalBase = process.env.SUPABASE_INTERNAL_URL ?? "";
  const publicBase   = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  if (internalBase && publicBase && url.startsWith(internalBase)) {
    url = publicBase + url.slice(internalBase.length);
  }
  return url;
}

/** Extrai o path relativo dentro do bucket a partir de uma URL pública. */
function extractStoragePath(imageUrl: string): string {
  const marker = `/storage/v1/object/public/${BUCKET}/`;
  try {
    const { pathname } = new URL(imageUrl);
    const idx = pathname.indexOf(marker);
    if (idx !== -1) return pathname.slice(idx + marker.length);
  } catch { /* URL inválida, tenta no string cru */ }
  const idx = imageUrl.indexOf(marker);
  return idx !== -1 ? imageUrl.slice(idx + marker.length) : imageUrl;
}

/**
 * POST /api/upload-art
 *
 * Dois modos de operação:
 *
 * CARD MODE (cardId é UUID válido):
 *   - Aceita 1–20 arquivos via FormData (campo "file", repetível)
 *   - Tipos aceitos: PNG, JPEG, WebP, GIF — pelos bytes. HEIC é convertido na tela; cru leva 415
 *   - Limite: 10MB por arquivo, 20 attachments por card no total
 *   - Migração silenciosa: se o card tem image_url e 0 card_attachments,
 *     chama RPC migrate_image_url_to_attachment antes de inserir os novos arquivos
 *   - Retorna: { attachments: CardAttachment[] }
 *
 * MISC MODE (cardId ausente, "misc" ou não-UUID):
 *   - Comportamento original: aceita 1 arquivo, tipos amplos (incluindo PDF/vídeo)
 *   - Limite: 25MB
 *   - NÃO insere em card_attachments
 *   - Retorna: { url, path, size, type }
 *
 * Auth: qualquer usuário autenticado (admin, manager, staff). Sem auth → 401.
 */
// Teto do content-length: 5 arquivos × 10MB + 1MB de overhead multipart.
// Primeira camada de defesa — rejeita bodies absurdos antes de gastar parse.
const CARD_BODY_HARD_LIMIT = MAX_CARD_ATTACHMENTS * MAX_CARD_SIZE + 1024 * 1024;

export async function POST(req: NextRequest) {
  const user = await getServerUser(req);
  if (!user) {
    return NextResponse.json({ error: "Sessão inválida ou ausente" }, { status: 401 });
  }

  // Camada 1: content-length como teto generoso (cobre overhead multipart).
  const contentLength = parseInt(req.headers.get("content-length") ?? "0");
  if (contentLength > CARD_BODY_HARD_LIMIT) {
    return NextResponse.json(
      { error: `Upload excede o tamanho máximo permitido (${MAX_CARD_ATTACHMENTS} artes × ${MAX_CARD_SIZE / 1024 / 1024}MB)` },
      { status: 413 },
    );
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch (err) {
    // Se o body ainda estourar o parser do Next.js (ex: arquivo entre 51MB e content-length válido),
    // tenta distinguir erro de tamanho pelo message para retornar 413 em vez de 400 genérico.
    const msg = err instanceof Error ? err.message.toLowerCase() : "";
    if (msg.includes("size") || msg.includes("limit") || msg.includes("large") || msg.includes("maxbody")) {
      return NextResponse.json({ error: "Upload excede o tamanho máximo permitido" }, { status: 413 });
    }
    return NextResponse.json({ error: "Form data inválido" }, { status: 400 });
  }

  const rawCardId = (formData.get("cardId") as string | null)?.trim() ?? "misc";
  const isCardMode = UUID_RE.test(rawCardId);
  const cardId = rawCardId.replace(/[^a-zA-Z0-9_-]/g, "");
  // REFERÊNCIA x ENTREGA. Sem isso as duas coisas ficam iguais no banco, e a publicação automática
  // manda pro Instagram do cliente a referência que o social anexou achando que é a arte final.
  // Quem não declara fica NULL (legado/indefinido) — e a publicação recusa NULL de propósito.
  const tipoBruto = formData.get("tipo");
  const tipo = tipoBruto === "referencia" || tipoBruto === "entrega" ? tipoBruto : null;

  const files = formData.getAll("file").filter((f): f is File => f instanceof File);
  if (files.length === 0) {
    return NextResponse.json({ error: "Arquivo ausente" }, { status: 400 });
  }

  if (isCardMode) {
    // Um UUID pode ser um content_card OU uma demanda (design_request). Demandas sobem
    // como upload avulso (o modal de briefing faz o vínculo e usa a URL retornada);
    // content_cards seguem o fluxo de anexos. Evita o falso "Card não encontrado".
    const papel = await papelDoUsuario(user);
    if (!papel || !PAPEIS_DO_CARD.includes(papel)) return NextResponse.json({ error: "Seu perfil não anexa arte em card." }, { status: 403 });
    const { data: contentCard } = await supabaseAdmin
      .from("content_cards").select("id").eq("id", cardId).maybeSingle();
    if (contentCard) return handleCardUpload(cardId, files, tipo);
    const { data: designReq } = await supabaseAdmin
      .from("design_requests").select("id").eq("id", cardId).maybeSingle();
    if (designReq) return handleMiscUpload(cardId, files[0]);
    return NextResponse.json({ error: "Card não encontrado" }, { status: 404 });
  }
  return handleMiscUpload(cardId, files[0]);
}

/**
 * A capa que virou anexo era a arte ENTREGUE (entrega por link). Sem o vínculo com a versão, o card ficava "entregue" e
 * sem arte: sumia do zip, do portal e do envio ao cliente (revisão da Onda 4). Se não der para ligar, a capa volta como
 * era. Devolve o erro (null = ok).
 */
async function ligarCapaAEntrega(cardId: string, imageUrl: string): Promise<string | null> {
  const { data: entrega, error: eLer } = await supabaseAdmin.from("creative_deliveries").select("id")
    .eq("card_id", cardId).eq("status", "entregue").order("version", { ascending: false }).limit(1).maybeSingle();
  let erro = eLer?.message ?? null;
  if (!erro && !entrega) return null; // card de antes do registro de versões
  if (!erro) {
    const { data, error } = await supabaseAdmin.from("card_attachments").update({ tipo: "entrega", delivery_id: entrega!.id as string })
      .eq("card_id", cardId).eq("url", imageUrl).is("delivery_id", null).select("id");
    erro = error?.message ?? (data?.length ? null : "a arte não estava mais no card");
  }
  if (!erro) return null;
  console.error("[upload-art] capa não ligada à entrega:", erro, cardId);
  // A capa volta ANTES de o anexo sair: no pior caso fica nos dois lugares, nunca em nenhum.
  const { error: eCapa } = await supabaseAdmin.from("content_cards").update({ image_url: imageUrl }).eq("id", cardId);
  if (!eCapa) {
    const { error: eSai } = await supabaseAdmin.from("card_attachments").delete().eq("card_id", cardId).eq("url", imageUrl).is("delivery_id", null);
    if (!eSai) return `Não consegui guardar a arte que já estava entregue (${erro}). Nada mudou — tente de novo.`;
  }
  return `Não consegui guardar a arte que já estava entregue (${erro}). Confira as artes do card antes de continuar.`;
}

// ── CARD MODE ─────────────────────────────────────────────────────────────────

async function handleCardUpload(cardId: string, files: File[], tipo: "referencia" | "entrega" | null): Promise<NextResponse> {
  if (files.length > MAX_CARD_ATTACHMENTS) {
    return NextResponse.json({
      error: `Máximo ${MAX_CARD_ATTACHMENTS} arquivos por upload`,
    }, { status: 400 });
  }

  // Valida todos os arquivos antes de qualquer I/O
  const buffers: Buffer[] = [];
  const tipos: string[] = [];
  for (const file of files) {
    if (file.size === 0) {
      return NextResponse.json({ error: "Arquivo vazio" }, { status: 400 });
    }
    if (file.size > MAX_CARD_SIZE) {
      return NextResponse.json({
        error: `Arquivo muito grande (${(file.size / 1024 / 1024).toFixed(1)}MB). Máximo: 10MB`,
      }, { status: 413 });
    }

    // Quem manda são os BYTES: o Windows às vezes manda o tipo vazio, e a extensão pode mentir.
    const buf = Buffer.from(await file.arrayBuffer());
    const detected = formatoPelosBytes(buf);
    if (detected === "image/heic") return NextResponse.json({ error: `"${file.name}": ${ERRO_HEIC_CRU}` }, { status: 415 });
    if (!detected || !CARD_MIMES.has(detected)) {
      return NextResponse.json({
        error: `"${file.name}" não é PNG, JPEG, WebP, GIF ou HEIC. Exporte num desses formatos.`,
      }, { status: 415 });
    }
    buffers.push(buf);
    tipos.push(detected);
  }

  // Estado atual do card: count de attachments existentes + image_url legado
  const [{ data: cardData, error: eCard }, { count: existingCount, error: eConta }] = await Promise.all([
    supabaseAdmin.from("content_cards").select("image_url, designer_delivered_at").eq("id", cardId).maybeSingle(),
    supabaseAdmin.from("card_attachments").select("id", { count: "exact", head: true }).eq("card_id", cardId),
  ]);
  // Não li ≠ "não tem anexo": a migração silenciosa duplicaria a capa.
  if (eCard || eConta) return NextResponse.json({ error: `Não consegui ler o card (${(eCard ?? eConta)!.message}). Nada foi anexado.` }, { status: 500 });

  if (!cardData) {
    return NextResponse.json({ error: "Card não encontrado" }, { status: 404 });
  }

  const hasImageUrl  = Boolean(cardData.image_url);
  const currentCount = existingCount ?? 0;
  // Se há image_url e 0 attachments, a migração silenciosa criará 1 attachment (position 0)
  const effectiveCount = currentCount + (hasImageUrl && currentCount === 0 ? 1 : 0);

  if (effectiveCount + files.length > MAX_CARD_ATTACHMENTS) {
    return NextResponse.json({
      error: `Limite de ${MAX_CARD_ATTACHMENTS} artes por card atingido (existentes: ${effectiveCount}, tentando adicionar: ${files.length})`,
    }, { status: 400 });
  }

  // Migração silenciosa via RPC (INSERT + UPDATE atômicos no banco)
  // Pré-condição verificada aqui: hasImageUrl && currentCount === 0
  if (hasImageUrl && currentCount === 0) {
    const imageUrl     = cardData.image_url as string;
    const migrationPath = extractStoragePath(imageUrl);

    const { error: rpcErr } = await supabaseAdmin.rpc("migrate_image_url_to_attachment", {
      p_card_id: cardId,
      p_url:     imageUrl,
      p_path:    migrationPath,
    });
    if (rpcErr) {
      console.error("[upload-art] silent migration failed:", rpcErr);
      return NextResponse.json({ error: `Falha na migração silenciosa: ${rpcErr.message}` }, { status: 500 });
    }
    const naoLigou = cardData.designer_delivered_at ? await ligarCapaAEntrega(cardId, imageUrl) : null;
    if (naoLigou) return NextResponse.json({ error: naoLigou }, { status: 500 });
  }

  // Depois da última. O banco só aceita posição 0–19, e cada troca empurra: um carrossel de 10 trocado duas vezes passava
  // do limite e o upload falhava. Sem espaço, as que estão no card são renumeradas na mesma ordem.
  const { data: noCard, error: eNoCard } = await supabaseAdmin.from("card_attachments")
    .select("id, position").eq("card_id", cardId).order("position", { ascending: true });
  if (eNoCard) return NextResponse.json({ error: `Não consegui ler as artes do card (${eNoCard.message}). Nada foi anexado.` }, { status: 500 });
  const existentes = noCard ?? [];
  let startPosition = existentes.length ? (existentes[existentes.length - 1].position as number) + 1 : 0;
  if (startPosition + files.length > MAX_CARD_ATTACHMENTS) {
    for (const [i, a] of existentes.entries()) {
      if (a.position === i) continue;
      const { error } = await supabaseAdmin.from("card_attachments").update({ position: i }).eq("id", a.id as string);
      if (error) return NextResponse.json({ error: `Não consegui reordenar as artes do card (${error.message}). Nada foi anexado.` }, { status: 500 });
    }
    startPosition = existentes.length;
  }
  const ts = Date.now();
  const createdAttachments: unknown[] = [];

  for (let i = 0; i < files.length; i++) {
    const buf  = buffers[i];
    const mime = tipos[i];
    const ext  = EXT_MAP[mime] ?? "bin";
    const path = `${cardId}/${ts}_${i}.${ext}`;
    const position = startPosition + i;

    const { error: uploadErr } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(path, buf, { contentType: mime, upsert: true });

    if (uploadErr) {
      console.error("[upload-art] storage error:", uploadErr);
      return NextResponse.json({ error: `Falha no upload: ${uploadErr.message}` }, { status: 500 });
    }

    const url = resolvePublicUrl(path);

    const { data: attachment, error: dbErr } = await supabaseAdmin
      .from("card_attachments")
      .insert({ card_id: cardId, url, path, position, tipo })
      .select()
      .single();

    if (dbErr) {
      // Ação compensatória: remove arquivo do Storage para evitar órfão
      await supabaseAdmin.storage.from(BUCKET).remove([path]);
      console.error("[upload-art] db insert failed, storage rolled back:", dbErr);
      return NextResponse.json({ error: `Falha ao salvar attachment: ${dbErr.message}` }, { status: 500 });
    }

    createdAttachments.push(attachment);
  }

  return NextResponse.json({ attachments: createdAttachments });
}

// ── MISC MODE (comportamento original) ────────────────────────────────────────

async function handleMiscUpload(cardId: string, file: File): Promise<NextResponse> {
  if (file.size === 0) {
    return NextResponse.json({ error: "Arquivo vazio" }, { status: 400 });
  }
  if (file.size > MAX_MISC_SIZE) {
    return NextResponse.json({
      error: `Arquivo muito grande (${(file.size / 1024 / 1024).toFixed(1)}MB). Máximo: 25MB`,
    }, { status: 413 });
  }
  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const detectado = formatoPelosBytes(buffer);
    if (detectado === "image/heic") return NextResponse.json({ error: `"${file.name}": ${ERRO_HEIC_CRU}` }, { status: 415 });
    // Tipo vazio (Windows): vale o que os bytes dizem.
    const mime = file.type || detectado || "";
    if (!MISC_MIMES.has(mime)) {
      return NextResponse.json({
        error: `"${file.name}" não é um formato aceito. Aceitos: PNG, JPEG, WebP, GIF, HEIC, PDF, MP4, WebM`,
      }, { status: 415 });
    }

    const ext  = EXT_MAP[mime] ?? "bin";
    const path = `${cardId}/${Date.now()}.${ext}`;
    const { error: uploadErr } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(path, buffer, { contentType: mime, upsert: true });

    if (uploadErr) {
      console.error("[upload-art] storage error:", uploadErr);
      return NextResponse.json({ error: `Falha no upload: ${uploadErr.message}` }, { status: 500 });
    }

    const url = resolvePublicUrl(path);
    return NextResponse.json({ url, path, size: file.size, type: mime });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro desconhecido";
    console.error("[upload-art] unhandled:", err);
    return NextResponse.json({ error: `Erro no upload: ${msg}` }, { status: 500 });
  }
}
