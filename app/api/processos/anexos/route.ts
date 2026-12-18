// app/api/processos/anexos/route.ts — PDF pronto (manual, apostila) numa gaveta de processos.
//
// GET   ?area=social                       → anexos da gaveta, cada um com link assinado (1h) para ver e baixar
// POST  multipart: file, area, titulo?      → anexa (só PDF, até 20 MB); extrai o texto para o Loninho
//       + substituir=<id>                   → TROCAR: o arquivo novo entra no lugar, o antigo sai do storage
// PATCH { id, acao: "remover" }             → tira da gaveta (soft delete — a tela oferece "Desfazer")
//       { id, acao: "restaurar" }           → desfaz a remoção
//       { id, acao: "renomear", titulo }    → corrige o título
//
// Quem anexa/troca/remove: gestão ou o setor da gaveta (lib/processos/permissoes.ts, ação "anexar").
// Quem vê: quem vê a gaveta (ADM só gestão). Tudo conferido AQUI, não só na tela.
// Sem a migration 20261218130000_processos_gavetas.sql, responde dizendo isso (a tela não cai).

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireRole, type Papel } from "@/lib/api/require-role";
import { supabaseAdmin } from "@/lib/supabase/server";
import { pode, podeVerGaveta } from "@/lib/processos/permissoes";
import { ehArea, rotuloDaArea } from "@/lib/processos/gavetas";
import {
  BUCKET_PROCESSOS, MAX_BYTES_ANEXO, COLS_ANEXO, temTabelaAnexos, listarAnexos, linkDoAnexo,
  parecePdf, extrairTexto,
} from "@/lib/processos/anexos";

const TODOS: Papel[] = ["admin", "manager", "traffic", "social", "designer", "comercial"];

const semMigracao = () => NextResponse.json({
  error: "Anexar PDF ainda não está disponível: falta aplicar a migration das gavetas no banco.",
  semMigracao: true,
}, { status: 503 });

const mb = (b: number) => `${(b / 1048576).toFixed(1).replace(".", ",")} MB`;

export async function GET(req: NextRequest) {
  const gate = await requireRole(req, TODOS);
  if (gate instanceof NextResponse) return gate;
  const area = req.nextUrl.searchParams.get("area") ?? "";
  if (!ehArea(area) || !podeVerGaveta(gate.papel, area)) {
    return NextResponse.json({ error: "Gaveta não encontrada." }, { status: 404 });
  }
  if (!(await temTabelaAnexos())) {
    return NextResponse.json({ disponivel: false, anexos: [], podeAnexar: false, aviso: "Falta aplicar a migration das gavetas para anexar PDF." });
  }

  try {
    const podeAnexar = pode(gate.papel, "anexar", area);
    const lista = await listarAnexos([area]);
    if (!lista.length) return NextResponse.json({ disponivel: true, anexos: [], podeAnexar });
    // O caminho no storage não sai da rota: a tela recebe só o link assinado.
    const { data: caminhos, error } = await supabaseAdmin.from("process_attachments")
      .select("id, storage_path").in("id", lista.map((a) => a.id));
    if (error) throw new Error(error.message);
    const porId = new Map((caminhos ?? []).map((c) => [c.id as string, c.storage_path as string]));
    const anexos = await Promise.all(lista.map(async (a) => {
      const caminho = porId.get(a.id);
      const [url, urlBaixar] = caminho
        ? await Promise.all([linkDoAnexo(caminho), linkDoAnexo(caminho, a.file_name)])
        : [null, null];
      // Sem link é falha que aparece: a tela mostra "não consegui gerar o link", não um botão morto.
      return { ...a, url, urlBaixar };
    }));
    return NextResponse.json({ disponivel: true, anexos, podeAnexar });
  } catch (e) {
    return NextResponse.json({ error: `Não consegui ler os anexos: ${e instanceof Error ? e.message : "erro"}` }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireRole(req, TODOS);
  if (gate instanceof NextResponse) return gate;
  if (!(await temTabelaAnexos())) return semMigracao();

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const area = String(form?.get("area") ?? "");
  const substituir = String(form?.get("substituir") ?? "").trim() || null;
  const tituloInformado = String(form?.get("titulo") ?? "").trim().slice(0, 140);

  if (!ehArea(area)) return NextResponse.json({ error: "Gaveta inválida." }, { status: 400 });
  if (!pode(gate.papel, "anexar", area)) {
    return NextResponse.json({ error: `Seu papel não anexa PDF na gaveta ${rotuloDaArea(area)}. Peça à gestão ou a alguém do setor.` }, { status: 403 });
  }
  if (!(file instanceof File)) return NextResponse.json({ error: "Escolha um arquivo PDF para anexar." }, { status: 400 });
  if (file.size > MAX_BYTES_ANEXO) {
    return NextResponse.json({ error: `Arquivo com ${mb(file.size)} — o limite é ${mb(MAX_BYTES_ANEXO)}. Exporte o PDF em qualidade menor e tente de novo.` }, { status: 413 });
  }
  const buf = Buffer.from(await file.arrayBuffer());
  if (!parecePdf(buf)) {
    return NextResponse.json({ error: `"${file.name}" não é um PDF. Aqui só entra PDF — exporte o documento como PDF e envie de novo.` }, { status: 415 });
  }

  // Trocar: o anexo antigo tem de existir, estar ativo e ser da mesma gaveta.
  let antigo: { id: string; storage_path: string; title: string } | null = null;
  if (substituir) {
    const { data, error } = await supabaseAdmin.from("process_attachments")
      .select("id, storage_path, title, area").eq("id", substituir).is("deleted_at", null).maybeSingle();
    if (error) return NextResponse.json({ error: `Não consegui ler o anexo a trocar: ${error.message}` }, { status: 500 });
    if (!data || data.area !== area) return NextResponse.json({ error: "O anexo que você quer trocar não está mais nesta gaveta. Recarregue a página." }, { status: 404 });
    antigo = { id: data.id as string, storage_path: data.storage_path as string, title: data.title as string };
  }

  const caminho = `${area}/${randomUUID()}.pdf`;
  const up = await supabaseAdmin.storage.from(BUCKET_PROCESSOS)
    .upload(caminho, buf, { contentType: "application/pdf", upsert: false });
  if (up.error) {
    return NextResponse.json({ error: `Não consegui guardar o arquivo: ${up.error.message}` }, { status: 500 });
  }

  const { texto, paginas } = await extrairTexto(buf);
  const autor = gate.user.email || "desconhecido";
  const nomeArquivo = (file.name || "documento.pdf").slice(0, 200);
  const titulo = tituloInformado || (antigo ? antigo.title : nomeArquivo.replace(/\.pdf$/i, ""));
  const campos = {
    title: titulo, file_name: nomeArquivo, storage_path: caminho, mime_type: "application/pdf",
    size_bytes: file.size, pages: paginas, extracted_text: texto, has_text: texto.length > 0,
    updated_at: new Date().toISOString(),
  };

  const gravado = antigo
    ? await supabaseAdmin.from("process_attachments").update(campos).eq("id", antigo.id).select(COLS_ANEXO).maybeSingle()
    : await supabaseAdmin.from("process_attachments").insert({ ...campos, area, uploaded_by: autor }).select(COLS_ANEXO).maybeSingle();
  if (gravado.error || !gravado.data) {
    // Não deixa arquivo órfão no storage quando a linha não entrou.
    await supabaseAdmin.storage.from(BUCKET_PROCESSOS).remove([caminho]).then(() => {}, () => {});
    return NextResponse.json({ error: `Não consegui registrar o anexo: ${gravado.error?.message ?? "sem resposta do banco"}` }, { status: 500 });
  }
  // Trocou: o arquivo antigo sai do storage só depois que o novo está registrado.
  if (antigo) await supabaseAdmin.storage.from(BUCKET_PROCESSOS).remove([antigo.storage_path]).then(() => {}, () => {});

  await supabaseAdmin.from("audit_log").insert({
    table_name: "process_attachments", operation: antigo ? "replaced" : "created", record_id: gravado.data.id,
    user_role: gate.papel, user_name: autor, new_data: { area, title: titulo, file_name: nomeArquivo, has_text: campos.has_text },
  }).then(() => {}, () => {});

  return NextResponse.json({
    ok: true, anexo: gravado.data,
    // Diz o que foi entendido (ponto 6): páginas e se o Loninho vai conseguir ler.
    aviso: campos.has_text ? null : "PDF guardado, mas ele não tem texto (parece imagem escaneada): serve para o time abrir, sem texto para o Loninho.",
  });
}

export async function PATCH(req: NextRequest) {
  const gate = await requireRole(req, TODOS);
  if (gate instanceof NextResponse) return gate;
  if (!(await temTabelaAnexos())) return semMigracao();

  const body = (await req.json().catch(() => ({}))) as { id?: string; acao?: string; titulo?: string };
  if (!body.id || !["remover", "restaurar", "renomear"].includes(body.acao ?? "")) {
    return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
  }
  const { data: anexo, error } = await supabaseAdmin.from("process_attachments")
    .select("id, area, title, deleted_at").eq("id", body.id).maybeSingle();
  if (error) return NextResponse.json({ error: `Não consegui ler o anexo: ${error.message}` }, { status: 500 });
  if (!anexo || !ehArea(anexo.area) || !podeVerGaveta(gate.papel, anexo.area)) {
    return NextResponse.json({ error: "Anexo não encontrado." }, { status: 404 });
  }
  if (!pode(gate.papel, "anexar", anexo.area)) {
    return NextResponse.json({ error: `Seu papel não mexe nos anexos da gaveta ${rotuloDaArea(anexo.area)}.` }, { status: 403 });
  }

  const autor = gate.user.email || "desconhecido";
  let patch: Record<string, unknown>;
  if (body.acao === "remover") patch = { deleted_at: new Date().toISOString(), deleted_by: autor };
  else if (body.acao === "restaurar") patch = { deleted_at: null, deleted_by: null };
  else {
    const t = (body.titulo ?? "").trim().slice(0, 140);
    if (!t) return NextResponse.json({ error: "Escreva um título para o anexo." }, { status: 422 });
    patch = { title: t, updated_at: new Date().toISOString() };
  }
  const { error: eUp } = await supabaseAdmin.from("process_attachments").update(patch).eq("id", anexo.id);
  if (eUp) return NextResponse.json({ error: `Não consegui ${body.acao}: ${eUp.message}` }, { status: 500 });

  await supabaseAdmin.from("audit_log").insert({
    table_name: "process_attachments", operation: body.acao, record_id: anexo.id,
    user_role: gate.papel, user_name: autor, new_data: { area: anexo.area, title: anexo.title },
  }).then(() => {}, () => {});
  return NextResponse.json({ ok: true });
}
