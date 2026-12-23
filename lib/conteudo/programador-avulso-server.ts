// lib/conteudo/programador-avulso-server.ts — a aba Programar (23/12/2026): post avulso, vídeo e a fila inteira.
//
// Pedido do Roberto: "às vezes ele pega um post que estava solto, que não estava ali e programa… às vezes ele quer
// programar um vídeo". O post avulso não nasce de card: o social envia a mídia aqui, escreve a legenda e programa.
//
// Regras:
// - A mídia sobe para o bucket arts em publicacoes/avulso/<cliente>/… e fica congelada (como a foto do card).
//   Imagem vira JPEG do feed na hora do envio; vídeo é conferido pelos bytes (MP4/MOV, tamanho, duração).
// - Programar confere de novo tudo no servidor: a mídia precisa estar na pasta do cliente, o vídeo é relido.
// - Opcionalmente o avulso aponta para um card (o Reels de um card de vídeo): a trava "uma viva por card × destino"
//   do banco continua valendo, e o card vai para No ar quando sai.
// - Ações da fila (reprogramar, publicar agora, cancelar) valem para avulso e para card, por grupo (o clique que
//   criou os destinos). Reconfirmar continua no card (precisa da arte do card).
// Nada aqui publica: quem publica é a rodada da fila.

import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/server";
import { ERRO_HEIC_CRU, formatoPelosBytes } from "@/lib/upload/imagem";
import { conferirCarrossel, paraJpegDoFeed } from "@/lib/meta/jpeg";
import { lerVideo, MIME_DO_FORMATO } from "@/lib/meta/video";
import {
  AGORA_MESMO_MIN,
  OPERACAO_RE,
  type Falha,
  type Publicacao,
} from "./programador-server";
import {
  avisoDoFormatoDoVideo,
  conferirHorario,
  conferirVideo,
  DESTINOS,
  FRASE_HORARIO,
  grupoDaOperacao,
  isoParaSaoPaulo,
  LIMITE_IMAGEM_MB,
  podeMexerPelaTela,
  podeProgramarAvulso,
  type ArteDaFoto,
  type Destino,
  type EstadoPublicacao,
  type FotoDoPost,
  type VideoDaFoto,
} from "./programador";
import { hashDaFoto } from "./programador-hash";

const BUCKET = "arts";
const SEM_TABELA = new Set(["42P01", "PGRST205"]);
const SEM_COLUNA = new Set(["42703", "PGRST204"]);
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AVISO_MIGRATION = "A aba Programar ainda não foi instalada no banco (falta a atualização do post avulso). Avise a gestão.";

export const pastaDoCliente = (clientId: string) => `publicacoes/avulso/${clientId}/`;

function urlPublica(path: string): string {
  const { data } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(path);
  const interno = process.env.SUPABASE_INTERNAL_URL ?? "";
  const publico = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  return interno && publico && data.publicUrl.startsWith(interno) ? publico + data.publicUrl.slice(interno.length) : data.publicUrl;
}

// ─── Clientes ──────────────────────────────────────────────────────────────

export interface ClienteParaProgramar {
  id: string;
  nome: string;
  instagram: boolean;
  facebook: boolean;
}

export async function clientesParaProgramar(): Promise<{ ok: true; lista: ClienteParaProgramar[] } | Falha> {
  const { data, error } = await supabaseAdmin
    .from("clients")
    .select("id, name, nome_fantasia, ig_business_account_id, fb_page_id, active")
    .neq("active", false)
    .order("name");
  if (error) return { ok: false, status: 500, erro: `Não consegui ler os clientes (${error.message}).` };
  return {
    ok: true,
    lista: (data ?? []).map((c) => ({
      id: c.id as string,
      nome: ((c.nome_fantasia as string) || (c.name as string)) ?? "Cliente",
      instagram: !!c.ig_business_account_id,
      facebook: !!c.fb_page_id,
    })),
  };
}

// ─── Mídia ─────────────────────────────────────────────────────────────────

export type MidiaGuardada =
  | { tipo: "imagem"; path: string; url: string; largura: number; altura: number; nome: string }
  | { tipo: "video"; path: string; url: string; duracaoSeg: number; largura: number | null; altura: number | null; nome: string; aviso: string | null };

/** Confere pelos bytes e guarda na pasta do cliente. Nada é ligado a post ainda: isso acontece ao programar. */
export async function guardarMidia(p: { clientId: string; nome: string; bytes: Buffer }): Promise<{ ok: true; midia: MidiaGuardada } | Falha> {
  if (!UUID_RE.test(p.clientId)) return { ok: false, status: 400, erro: "Escolha o cliente antes de enviar a mídia." };
  if (!p.bytes.length) return { ok: false, status: 400, erro: `"${p.nome}" está vazio. Envie de novo.` };
  const nome = p.nome.slice(0, 120);

  const video = lerVideo(p.bytes);
  if (video) {
    const recusa = conferirVideo({ bytes: p.bytes.length, formato: video.formato, duracaoSeg: video.duracaoSeg });
    if (recusa) return { ok: false, status: 422, erro: `"${nome}": ${recusa}` };
    const path = `${pastaDoCliente(p.clientId)}${randomUUID()}.${video.formato}`;
    const { error } = await supabaseAdmin.storage.from(BUCKET).upload(path, p.bytes, { contentType: MIME_DO_FORMATO[video.formato], upsert: false });
    if (error) {
      const mov = video.formato === "mov" && /mime|type/i.test(error.message);
      return {
        ok: false,
        status: 502,
        erro: mov
          ? `"${nome}" é MOV e o armazenamento ainda não aceita MOV. Exporte em MP4 e envie de novo.`
          : `Não consegui guardar o vídeo (${error.message}). Nada foi programado; tente de novo.`,
      };
    }
    return {
      ok: true,
      midia: { tipo: "video", path, url: urlPublica(path), duracaoSeg: video.duracaoSeg!, largura: video.largura, altura: video.altura, nome, aviso: avisoDoFormatoDoVideo(video.largura, video.altura) },
    };
  }

  const formato = formatoPelosBytes(p.bytes);
  if (formato === "image/heic") return { ok: false, status: 415, erro: `"${nome}": ${ERRO_HEIC_CRU}` };
  if (!formato || !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(formato)) {
    return { ok: false, status: 415, erro: `"${nome}" não é imagem (PNG, JPEG, WebP) nem vídeo (MP4, MOV).` };
  }
  if (p.bytes.length > LIMITE_IMAGEM_MB * 1024 * 1024) {
    return { ok: false, status: 413, erro: `"${nome}" tem ${(p.bytes.length / 1024 / 1024).toFixed(1)} MB; o limite de imagem é ${LIMITE_IMAGEM_MB} MB.` };
  }
  const j = await paraJpegDoFeed(p.bytes);
  if (!j.ok) return { ok: false, status: 422, erro: `"${nome}": ${j.erro}` };
  const path = `${pastaDoCliente(p.clientId)}${randomUUID()}.jpg`;
  const { error } = await supabaseAdmin.storage.from(BUCKET).upload(path, j.jpeg, { contentType: "image/jpeg", upsert: false });
  if (error) return { ok: false, status: 502, erro: `Não consegui guardar a imagem (${error.message}). Nada foi programado; tente de novo.` };
  return { ok: true, midia: { tipo: "imagem", path, url: urlPublica(path), largura: j.largura, altura: j.altura, nome } };
}

async function baixar(path: string): Promise<Buffer | null> {
  const { data } = await supabaseAdmin.storage.from(BUCKET).download(path);
  return data ? Buffer.from(await data.arrayBuffer()) : null;
}

/** Relê a mídia que vai no post: só da pasta do cliente, e o vídeo é conferido de novo pelos bytes. */
async function lerMidiaDoPost(clientId: string, imagens: string[], video: string | null): Promise<{ ok: true; artes: ArteDaFoto[]; video: VideoDaFoto | null } | Falha> {
  const pasta = pastaDoCliente(clientId);
  const fora = [...imagens, ...(video ? [video] : [])].find((x) => !x.startsWith(pasta) || x.includes(".."));
  if (fora) return { ok: false, status: 400, erro: "Uma das mídias não é deste cliente. Envie a mídia de novo." };

  if (video) {
    const b = await baixar(video);
    if (!b) return { ok: false, status: 404, erro: "Não achei o vídeo enviado. Envie de novo." };
    const info = lerVideo(b);
    const recusa = conferirVideo({ bytes: b.length, formato: info?.formato ?? null, duracaoSeg: info?.duracaoSeg ?? null });
    if (recusa) return { ok: false, status: 422, erro: recusa };
    return { ok: true, artes: [], video: { path: video, url: urlPublica(video), duracaoSeg: info!.duracaoSeg, largura: info!.largura, altura: info!.altura } };
  }

  const sharp = (await import("sharp")).default;
  const artes: ArteDaFoto[] = [];
  for (let i = 0; i < imagens.length; i++) {
    const b = await baixar(imagens[i]);
    if (!b) return { ok: false, status: 404, erro: `Não achei a imagem ${i + 1}. Envie de novo.` };
    const meta = await sharp(b).metadata().catch(() => null);
    if (!meta?.width || !meta.height) return { ok: false, status: 422, erro: `Não consegui ler a imagem ${i + 1}. Envie de novo.` };
    artes.push({ anexoId: imagens[i], url: urlPublica(imagens[i]), largura: meta.width, altura: meta.height });
  }
  const carrossel = conferirCarrossel(artes.map((a) => ({ largura: a.largura ?? 0, altura: a.altura ?? 0 })));
  if (carrossel) return { ok: false, status: 422, erro: carrossel[0].toUpperCase() + carrossel.slice(1) };
  return { ok: true, artes, video: null };
}

// ─── Programar avulso ──────────────────────────────────────────────────────

export interface PedidoAvulso {
  clientId: string;
  /** Opcional: o card deste post (ex.: o Reels de um card de vídeo). */
  cardId?: string | null;
  destinos: Destino[];
  publicarEm: string;
  legenda: string;
  /** Caminhos no bucket, na ordem do carrossel. */
  imagens: string[];
  video: string | null;
  operationId: string;
  quem: string;
  papel: string | null;
  agora?: number;
}

export interface PreviaAvulso {
  cliente: string;
  destinos: Destino[];
  quando: { data: string; hora: string };
  midia: "imagem" | "carrossel" | "video";
  qtdImagens: number;
  legenda: string;
  card: { id: string; titulo: string } | null;
}

export type ResultadoAvulso =
  | { ok: true; previa: true; resumo: PreviaAvulso }
  | { ok: true; previa: false; publicacoes: Publicacao[]; repetido: boolean }
  | Falha;

async function registrar(acao: string, operationId: string, quem: string, cardId: string | null, antes: unknown, depois: unknown) {
  const { error } = await supabaseAdmin.from("ops_log").insert({
    operation_id: operationId,
    action: `publicacao:${acao}`,
    actor: quem,
    card_id: cardId,
    before: antes ?? null,
    after: depois ?? null,
  });
  if (error && error.code !== "23505") console.error(`[programador] ops_log ${acao}:`, error.message);
}

export async function programarAvulso(p: PedidoAvulso, confirmar: boolean): Promise<ResultadoAvulso> {
  if (!OPERACAO_RE.test(p.operationId)) return { ok: false, status: 400, erro: "Pedido sem identificação válida. Recarregue a página." };
  if (!UUID_RE.test(p.clientId)) return { ok: false, status: 400, erro: "Escolha o cliente." };
  if (p.cardId && !UUID_RE.test(p.cardId)) return { ok: false, status: 400, erro: "Card inválido." };

  const ja = await supabaseAdmin.from("publicacoes").select("*").in("operation_id", DESTINOS.map((d) => `${p.operationId}:${d}`));
  if (ja.error && SEM_TABELA.has(ja.error.code ?? "")) return { ok: false, status: 503, erro: "O Programador ainda não foi instalado no banco. Avise a gestão." };
  if (ja.data?.length) return { ok: true, previa: false, publicacoes: ja.data as Publicacao[], repetido: true };

  const { data: cli, error: eCli } = await supabaseAdmin
    .from("clients")
    .select("name, nome_fantasia, ig_business_account_id, fb_page_id, active")
    .eq("id", p.clientId)
    .maybeSingle();
  if (eCli) return { ok: false, status: 500, erro: `Não consegui ler o cliente (${eCli.message}). Nada foi programado.` };
  if (!cli) return { ok: false, status: 404, erro: "Cliente não encontrado." };
  const contas: Partial<Record<Destino, string | null>> = {
    instagram: (cli.ig_business_account_id as string | null) ?? null,
    facebook: (cli.fb_page_id as string | null) ?? null,
  };
  const destinos = [...new Set(p.destinos)].filter((d) => (DESTINOS as readonly string[]).includes(d));
  const legenda = p.legenda.trim();

  const pode = podeProgramarAvulso({
    papel: p.papel,
    clienteAtivo: cli.active !== false,
    qtdImagens: p.imagens.length,
    temVideo: !!p.video,
    legenda,
    destinos,
    contas,
  });
  if (!pode.ok) return { ok: false, status: 422, erro: pode.motivo };
  const horario = conferirHorario(p.publicarEm, p.agora ?? Date.now());
  if (horario) return { ok: false, status: 422, erro: FRASE_HORARIO[horario] };

  let card: { id: string; titulo: string } | null = null;
  if (p.cardId) {
    const { data: k, error: eK } = await supabaseAdmin.from("content_cards").select("id, title, client_id, archived_at").eq("id", p.cardId).maybeSingle();
    if (eK) return { ok: false, status: 500, erro: `Não consegui ler o card (${eK.message}). Nada foi programado.` };
    if (!k) return { ok: false, status: 404, erro: "O card escolhido não existe mais. Tire o card ou escolha outro." };
    if (k.client_id !== p.clientId) return { ok: false, status: 422, erro: "O card escolhido é de outro cliente." };
    if (k.archived_at) return { ok: false, status: 422, erro: "O card escolhido está arquivado." };
    card = { id: k.id as string, titulo: (k.title as string) || "Card sem título" };
  }

  const midia = await lerMidiaDoPost(p.clientId, p.imagens, p.video);
  if (!midia.ok) return midia;

  if (!confirmar) {
    return {
      ok: true,
      previa: true,
      resumo: {
        cliente: ((cli.nome_fantasia as string) || (cli.name as string)) ?? "",
        destinos,
        quando: isoParaSaoPaulo(new Date(p.publicarEm).toISOString()),
        midia: midia.video ? "video" : midia.artes.length > 1 ? "carrossel" : "imagem",
        qtdImagens: midia.artes.length,
        legenda,
        card,
      },
    };
  }

  const foto: FotoDoPost = { legenda, artes: midia.artes, deliveryId: null, video: midia.video };
  const linhas = destinos.map((d) => ({
    card_id: card?.id ?? null,
    client_id: p.clientId,
    destino: d,
    conta_id: contas[d] as string,
    publicar_em: new Date(p.publicarEm).toISOString(),
    estado: "programado" as const,
    origem: "avulso",
    midia: midia.video ? "video" : "imagem",
    foto,
    foto_hash: hashDaFoto(foto, d, contas[d] as string),
    operation_id: `${p.operationId}:${d}`,
    programado_por: p.quem,
  }));
  const { data: gravadas, error } = await supabaseAdmin.from("publicacoes").insert(linhas).select("*");
  if (error) {
    if (error.code === "23505") {
      return { ok: false, status: 409, erro: "Este card já tem publicação nesse destino. Cancele a que existe na lista ou programe sem ligar ao card." };
    }
    if (error.code === "23502" || error.code === "23514" || SEM_COLUNA.has(error.code ?? "")) return { ok: false, status: 503, erro: AVISO_MIGRATION };
    return { ok: false, status: 500, erro: `Não consegui programar (${error.message}). Nada foi programado.` };
  }
  await registrar("programar_avulso", p.operationId, p.quem, card?.id ?? null, null, {
    cliente: p.clientId,
    destinos,
    publicar_em: linhas[0].publicar_em,
    midia: linhas[0].midia,
    imagens: midia.artes.length,
  });
  return { ok: true, previa: false, publicacoes: (gravadas ?? []) as Publicacao[], repetido: false };
}

// ─── A fila inteira ────────────────────────────────────────────────────────

export interface DestinoNaFila {
  id: string;
  destino: Destino;
  estado: EstadoPublicacao;
  erro: string | null;
  motivo: string | null;
  permalink: string | null;
}

export interface ItemDaFila {
  grupo: string;
  ids: string[];
  clientId: string;
  cliente: string;
  cardId: string | null;
  titulo: string | null;
  origem: string;
  midia: "imagem" | "carrossel" | "video";
  publicarEm: string;
  quando: { data: string; hora: string };
  legenda: string;
  thumb: string | null;
  video: string | null;
  programadoPor: string;
  destinos: DestinoNaFila[];
}

const COLUNAS_FILA = "id, card_id, client_id, destino, estado, origem, publicar_em, foto, operation_id, erro, motivo_segurado, permalink, programado_por";

/** Tudo de `de` em diante (até `ate`), mais o que espera alguém, de qualquer data. Cancelado fica de fora. */
export async function lerFila(p: { de: string; ate: string }): Promise<{ ok: true; itens: ItemDaFila[]; semTabela: boolean } | Falha> {
  const [janela, pendentes] = await Promise.all([
    supabaseAdmin.from("publicacoes").select(COLUNAS_FILA).gte("publicar_em", p.de).lte("publicar_em", p.ate).neq("estado", "cancelado").order("publicar_em").limit(500),
    supabaseAdmin.from("publicacoes").select(COLUNAS_FILA).in("estado", ["segurado", "falhou", "precisa_reconfirmar", "duvida", "sugerido"]).lt("publicar_em", p.de).limit(200),
  ]);
  if (SEM_TABELA.has(janela.error?.code ?? "")) return { ok: true, itens: [], semTabela: true };
  const erro = janela.error ?? pendentes.error;
  if (erro) return { ok: false, status: 500, erro: `Não consegui ler a fila do Programador (${erro.message}).` };

  const linhas = [...(pendentes.data ?? []), ...(janela.data ?? [])];
  const clientes = [...new Set(linhas.map((l) => l.client_id as string))];
  const cards = [...new Set(linhas.map((l) => l.card_id as string | null).filter((x): x is string => !!x))];
  const [cs, ks] = await Promise.all([
    clientes.length ? supabaseAdmin.from("clients").select("id, name, nome_fantasia").in("id", clientes) : Promise.resolve({ data: [], error: null }),
    cards.length ? supabaseAdmin.from("content_cards").select("id, title").in("id", cards) : Promise.resolve({ data: [], error: null }),
  ]);
  if (cs.error || ks.error) return { ok: false, status: 500, erro: `Não consegui ler clientes e cards (${(cs.error ?? ks.error)!.message}).` };
  const nome = new Map((cs.data ?? []).map((c) => [c.id as string, ((c.nome_fantasia as string) || (c.name as string)) ?? "Cliente"]));
  const titulo = new Map((ks.data ?? []).map((k) => [k.id as string, (k.title as string) || "Card sem título"]));

  const porGrupo = new Map<string, ItemDaFila>();
  for (const l of linhas) {
    const grupo = grupoDaOperacao(l.operation_id as string);
    const foto = (l.foto ?? {}) as Partial<FotoDoPost>;
    const destino: DestinoNaFila = {
      id: l.id as string,
      destino: l.destino as Destino,
      estado: l.estado as EstadoPublicacao,
      erro: (l.erro as string | null) ?? null,
      motivo: (l.motivo_segurado as string | null) ?? null,
      permalink: (l.permalink as string | null) ?? null,
    };
    const ja = porGrupo.get(grupo);
    if (ja) {
      if (!ja.ids.includes(destino.id)) { ja.ids.push(destino.id); ja.destinos.push(destino); }
      continue;
    }
    const cardId = (l.card_id as string | null) ?? null;
    porGrupo.set(grupo, {
      grupo,
      ids: [destino.id],
      clientId: l.client_id as string,
      cliente: nome.get(l.client_id as string) ?? "Cliente",
      cardId,
      titulo: cardId ? titulo.get(cardId) ?? "Card" : null,
      origem: l.origem as string,
      midia: foto.video ? "video" : (foto.artes?.length ?? 0) > 1 ? "carrossel" : "imagem",
      publicarEm: l.publicar_em as string,
      quando: isoParaSaoPaulo(l.publicar_em as string),
      legenda: foto.legenda ?? "",
      thumb: foto.artes?.[0]?.url ?? null,
      video: foto.video?.url ?? null,
      programadoPor: l.programado_por as string,
      destinos: [destino],
    });
  }
  const itens = [...porGrupo.values()].sort((a, b) => a.publicarEm.localeCompare(b.publicarEm));
  return { ok: true, itens, semTabela: false };
}

// ─── Ações por grupo ───────────────────────────────────────────────────────

async function lerGrupo(ids: string[]): Promise<{ ok: true; lista: Publicacao[] } | Falha> {
  const limpos = [...new Set(ids)].filter((x) => UUID_RE.test(x));
  if (!limpos.length || limpos.length > 2) return { ok: false, status: 400, erro: "Publicação inválida. Recarregue a página." };
  const { data, error } = await supabaseAdmin.from("publicacoes").select("*").in("id", limpos);
  if (error) return { ok: false, status: 500, erro: `Não consegui ler a publicação (${error.message}).` };
  const lista = (data ?? []) as Publicacao[];
  if (lista.length !== limpos.length) return { ok: false, status: 404, erro: "A publicação não existe mais. Recarregue a página." };
  const grupos = new Set(lista.map((x) => grupoDaOperacao(x.operation_id)));
  if (grupos.size > 1) return { ok: false, status: 400, erro: "Publicações de posts diferentes. Recarregue a página." };
  const vivas = lista.filter((x) => x.estado !== "cancelado" && x.estado !== "no_ar");
  if (!vivas.length) return { ok: false, status: 409, erro: "Este post já saiu ou foi cancelado." };
  if (vivas.some((x) => !podeMexerPelaTela(x.estado))) {
    return { ok: false, status: 409, erro: "O post já foi enviado à Meta e está sendo conferido. Espere um minuto: não dá para mudar agora sem risco de sair em dobro." };
  }
  return { ok: true, lista: vivas };
}

export async function reprogramarGrupo(p: { ids: string[]; publicarEm: string; quem: string; operationId: string; agoraMesmo?: boolean; agora?: number }) {
  const agora = p.agora ?? Date.now();
  if (!p.agoraMesmo) {
    const h = conferirHorario(p.publicarEm, agora);
    if (h) return { ok: false as const, status: 422, erro: FRASE_HORARIO[h] };
  }
  const g = await lerGrupo(p.ids);
  if (!g.ok) return g;
  if (p.agoraMesmo && g.lista.some((x) => x.estado !== "segurado" && x.estado !== "falhou")) {
    return { ok: false as const, status: 409, erro: "Publicar agora só vale para post segurado ou que falhou. Para os outros, escolha um novo horário." };
  }
  if (g.lista.some((x) => x.estado === "precisa_reconfirmar" || x.estado === "sugerido")) {
    return { ok: false as const, status: 409, erro: "Este post precisa ser confirmado no card antes. Abra o card e confirme." };
  }
  const novo = p.agoraMesmo ? new Date(agora + AGORA_MESMO_MIN * 60_000).toISOString() : new Date(p.publicarEm).toISOString();
  for (const x of g.lista) {
    const volta = ["preparando", "falhou", "segurado"].includes(x.estado);
    const { error } = await supabaseAdmin
      .from("publicacoes")
      .update({
        publicar_em: novo,
        ...(volta ? { estado: "programado", container_id: null, container_em: null, tentativas: 0, proxima_tentativa_em: null, erro: null, erro_codigo: null, motivo_segurado: null } : {}),
        atualizado_em: new Date().toISOString(),
      })
      .eq("id", x.id)
      .eq("estado", x.estado);
    if (error) return { ok: false as const, status: 500, erro: `Não consegui reprogramar (${error.message}). Recarregue: parte pode ter mudado.` };
  }
  await registrar(p.agoraMesmo ? "publicar_agora" : "reprogramar", p.operationId, p.quem, g.lista[0].card_id, { publicar_em: g.lista[0].publicar_em, estado: g.lista[0].estado }, { publicar_em: novo });
  return { ok: true as const, publicarEm: novo };
}

export async function cancelarGrupo(p: { ids: string[]; quem: string; operationId: string }) {
  const g = await lerGrupo(p.ids);
  if (!g.ok) return g;
  const agora = new Date().toISOString();
  for (const x of g.lista) {
    const { error } = await supabaseAdmin
      .from("publicacoes")
      .update({ estado: "cancelado", cancelado_por: p.quem, cancelado_em: agora, atualizado_em: agora })
      .eq("id", x.id)
      .eq("estado", x.estado);
    if (error) return { ok: false as const, status: 500, erro: `Não consegui cancelar (${error.message}). Recarregue a página.` };
  }
  await registrar("cancelar", p.operationId, p.quem, g.lista[0].card_id, g.lista.map((x) => ({ destino: x.destino, estado: x.estado })), null);
  return { ok: true as const, cancelados: g.lista.length };
}

// ─── Limpeza dos vídeos (23/12/2026) ───────────────────────────────────────

/** Vídeo de post que saiu (ou foi cancelado) há mais de 7 dias sai do bucket: até 90 MB cada, o disco enche. */
export const DIAS_ATE_APAGAR_VIDEO = 7;

/**
 * Apaga do bucket os vídeos de posts no ar ou cancelados entre 7 e 30 dias atrás, se nenhuma publicação viva usa o
 * mesmo arquivo. Imagem fica (é leve e o card pode precisar). `ensaio` só conta.
 */
export async function limparVideosAntigos(op: { agora?: number; ensaio?: boolean } = {}): Promise<{ ok: boolean; apagados: number; erro?: string }> {
  const agora = op.agora ?? Date.now();
  const ate = new Date(agora - DIAS_ATE_APAGAR_VIDEO * 86_400_000).toISOString();
  const desde = new Date(agora - 30 * 86_400_000).toISOString();
  const [velhas, vivas] = await Promise.all([
    supabaseAdmin.from("publicacoes").select("foto").in("estado", ["no_ar", "cancelado"]).lt("atualizado_em", ate).gte("atualizado_em", desde).limit(500),
    supabaseAdmin.from("publicacoes").select("foto").not("estado", "in", "(no_ar,cancelado)").limit(2000),
  ]);
  const e = velhas.error ?? vivas.error;
  if (e) return SEM_TABELA.has(e.code ?? "") ? { ok: true, apagados: 0 } : { ok: false, apagados: 0, erro: e.message };
  const caminho = (f: unknown) => ((f as { video?: { path?: string } } | null)?.video?.path ?? null);
  const emUso = new Set((vivas.data ?? []).map((l) => caminho(l.foto)).filter(Boolean));
  const apagar = [...new Set((velhas.data ?? []).map((l) => caminho(l.foto)))]
    .filter((p): p is string => !!p && p.startsWith("publicacoes/avulso/") && !emUso.has(p));
  if (op.ensaio || !apagar.length) return { ok: true, apagados: op.ensaio ? apagar.length : 0 };
  const { error } = await supabaseAdmin.storage.from(BUCKET).remove(apagar);
  if (error) return { ok: false, apagados: 0, erro: `Não apaguei os vídeos antigos: ${error.message}` };
  return { ok: true, apagados: apagar.length };
}
