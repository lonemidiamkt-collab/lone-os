// lib/conteudo/programador-server.ts — programar, reprogramar, cancelar e reconfirmar posts (22/12/2026).
//
// Programar congela a "foto" do post: a arte da versão entregue, convertida em JPEG e copiada para o storage (o
// anexo do card pode ser trocado depois; o que vai ao ar é o que foi confirmado), a legenda e os destinos.
// Cada ação grava no ops_log. Nada aqui publica: quem publica é a rodada da fila.

import { supabaseAdmin } from "@/lib/supabase/server";
import { lerArtesDaEntrega } from "./artes-da-entrega-server";
import { etapaDoStatus, statusDaEtapa } from "./etapas";
import { legendaCompleta } from "./previa";
import { trocarEtapa } from "./producao-server";
import {
  DESTINOS,
  conferirHorario,
  FRASE_HORARIO,
  podeMexerPelaTela,
  podeProgramar,
  sugestaoDoCard,
  type ArteDaFoto,
  type Destino,
  type EstadoPublicacao,
  type FotoDoPost,
} from "./programador";
import { conferirCarrossel, paraJpegDoFeed } from "@/lib/meta/jpeg";
import { hashDaFoto } from "./programador-hash";

const BUCKET = "arts";
/** Código de operação vindo do navegador (crypto.randomUUID): só letras, números e hífen. */
export const OPERACAO_RE = /^[A-Za-z0-9-]{8,100}$/;
const SEM_TABELA = new Set(["42P01", "PGRST205"]);

export interface Publicacao {
  id: string;
  /** Nulo no post avulso (aba Programar) sem card. */
  card_id: string | null;
  client_id: string;
  destino: Destino;
  conta_id: string;
  publicar_em: string;
  estado: EstadoPublicacao;
  origem: string;
  /** 'imagem' | 'video' (coluna da migration 20261223100000; antes dela, sempre imagem). */
  midia?: string;
  foto: FotoDoPost;
  foto_hash: string;
  operation_id: string;
  tentativas: number;
  proxima_tentativa_em: string | null;
  reservado_ate: string | null;
  container_id: string | null;
  container_em: string | null;
  post_id: string | null;
  permalink: string | null;
  publicado_em: string | null;
  erro: string | null;
  erro_codigo: number | null;
  motivo_segurado: string | null;
  motivo_sem_aprovacao: string | null;
  programado_por: string;
  programado_em: string;
}

export type Falha = { ok: false; status: number; erro: string };

// ─── Chave ─────────────────────────────────────────────────────────────────

/** O Programador fica desligado até a gestão ligar. Desligado, só a gestão usa (para o piloto). */
export async function programadorLigado(): Promise<boolean> {
  const { data } = await supabaseAdmin.from("agency_settings").select("value").eq("key", "programador_ligado").maybeSingle();
  return data?.value === "true";
}

// ─── Leitura ───────────────────────────────────────────────────────────────

export async function publicacoesDoCard(cardId: string): Promise<{ ok: true; lista: Publicacao[]; semTabela: boolean } | Falha> {
  const { data, error } = await supabaseAdmin.from("publicacoes").select("*").eq("card_id", cardId).order("programado_em", { ascending: false });
  if (error) {
    if (SEM_TABELA.has(error.code ?? "")) return { ok: true, lista: [], semTabela: true };
    return { ok: false, status: 500, erro: `Não consegui ler as publicações deste card (${error.message}).` };
  }
  return { ok: true, lista: (data ?? []) as Publicacao[], semTabela: false };
}

// ─── O post como está agora no card ────────────────────────────────────────

export interface PostDoCard {
  cardId: string;
  clientId: string;
  cliente: string;
  etapa: string;
  clientApprovedAt: string | null;
  alteracaoPendente: boolean;
  arquivado: boolean;
  /** Marca da versão entregue (designer_delivered_at): muda quando entra arte nova. */
  entrega: string | null;
  legenda: string;
  artes: { anexoId: string; url: string; path: string | null }[];
  contas: Partial<Record<Destino, string | null>>;
  sugestao: string | null;
  avisos: string[];
}

export async function lerPostDoCard(cardId: string): Promise<{ ok: true; post: PostDoCard } | Falha> {
  const { data: card, error } = await supabaseAdmin
    .from("content_cards")
    .select("id, client_id, status, caption, hashtags, image_url, client_approved_at, alteracao_pendente_em, archived_at, designer_delivered_at, due_date, due_time")
    .eq("id", cardId)
    .maybeSingle();
  if (error) return { ok: false, status: 500, erro: `Não consegui ler o card (${error.message}). Nada mudou.` };
  if (!card) return { ok: false, status: 404, erro: "Card não encontrado — ele pode ter sido apagado." };

  const { data: cli, error: eCli } = await supabaseAdmin
    .from("clients")
    .select("name, nome_fantasia, ig_business_account_id, fb_page_id, active")
    .eq("id", card.client_id)
    .maybeSingle();
  if (eCli) return { ok: false, status: 500, erro: `Não consegui ler o cliente (${eCli.message}). Nada mudou.` };
  if (!cli) return { ok: false, status: 404, erro: "Cliente do card não encontrado." };
  if (cli.active === false) return { ok: false, status: 409, erro: "O cliente está inativo. Nada é programado para cliente inativo." };

  const lidas = await lerArtesDaEntrega([{ id: cardId, image_url: card.image_url as string | null }]);
  if (!lidas.ok) return { ok: false, status: 500, erro: `${lidas.erro}. Nada mudou.` };
  const escolha = lidas.porCard.get(cardId)!;
  const avisos: string[] = [];
  if (escolha.legado) {
    return {
      ok: false,
      status: 409,
      erro: "Este card tem anexos sem classificação (referência ou entrega). Abra o card e marque qual é a arte final antes de programar.",
    };
  }
  const artes = escolha.artes
    .filter((a): a is { id: string; url: string; path: string | null } => !!a.id)
    .filter((a, i, arr) => arr.findIndex((b) => b.url === a.url) === i)
    .map((a) => ({ anexoId: a.id, url: a.url, path: a.path }));
  if (escolha.fora.referencias) avisos.push(`${escolha.fora.referencias} referência(s) do social ficam de fora do post.`);
  if (escolha.fora.versaoAnterior) avisos.push(`${escolha.fora.versaoAnterior} arte(s) de versão anterior ficam de fora.`);

  const legenda = legendaCompleta(card.caption as string | null, card.hashtags as string | null);
  if (!legenda) avisos.push("O card está SEM legenda: o post sairia sem texto.");

  return {
    ok: true,
    post: {
      cardId,
      clientId: card.client_id as string,
      cliente: ((cli.nome_fantasia as string) || (cli.name as string)) ?? "",
      etapa: etapaDoStatus(card.status as string),
      clientApprovedAt: (card.client_approved_at as string | null) ?? null,
      alteracaoPendente: !!card.alteracao_pendente_em,
      arquivado: !!card.archived_at,
      entrega: (card.designer_delivered_at as string | null) ?? null,
      legenda,
      artes,
      contas: { instagram: (cli.ig_business_account_id as string | null) ?? null, facebook: (cli.fb_page_id as string | null) ?? null },
      sugestao: sugestaoDoCard({ dueDate: card.due_date as string | null, dueTime: card.due_time as string | null }),
      avisos,
    },
  };
}

// ─── Foto: JPEG copiado para o storage ─────────────────────────────────────

function urlPublica(path: string): string {
  const { data } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(path);
  const interno = process.env.SUPABASE_INTERNAL_URL ?? "";
  const publico = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  return interno && publico && data.publicUrl.startsWith(interno) ? publico + data.publicUrl.slice(interno.length) : data.publicUrl;
}

async function baixarArte(a: { url: string; path: string | null }): Promise<Buffer | null> {
  if (a.path) {
    const { data } = await supabaseAdmin.storage.from(BUCKET).download(a.path);
    if (data) return Buffer.from(await data.arrayBuffer());
  }
  const r = await fetch(a.url, { signal: AbortSignal.timeout(45_000) }).catch(() => null);
  return r?.ok ? Buffer.from(await r.arrayBuffer()) : null;
}

/** Converte as artes e guarda as cópias. Falha em qualquer arte = nada é gravado como programado. */
export async function congelarArtes(post: PostDoCard, chave: string): Promise<{ ok: true; artes: ArteDaFoto[] } | Falha> {
  const saida: ArteDaFoto[] = [];
  for (let i = 0; i < post.artes.length; i++) {
    const a = post.artes[i];
    const bruto = await baixarArte(a);
    if (!bruto) return { ok: false, status: 502, erro: `Não consegui baixar a arte ${i + 1} do card. Nada foi programado; tente de novo.` };
    const j = await paraJpegDoFeed(bruto);
    if (!j.ok) return { ok: false, status: 422, erro: `Arte ${i + 1}: ${j.erro}` };
    const path = `publicacoes/${post.cardId}/${chave}/${i + 1}.jpg`;
    const { error } = await supabaseAdmin.storage.from(BUCKET).upload(path, j.jpeg, { contentType: "image/jpeg", upsert: true });
    if (error) return { ok: false, status: 502, erro: `Não consegui guardar a arte ${i + 1} convertida (${error.message}). Nada foi programado.` };
    saida.push({ anexoId: a.anexoId, url: urlPublica(path), largura: j.largura, altura: j.altura });
  }
  const carrossel = conferirCarrossel(saida.map((s) => ({ largura: s.largura ?? 0, altura: s.altura ?? 0 })));
  if (carrossel) return { ok: false, status: 422, erro: carrossel[0].toUpperCase() + carrossel.slice(1) };
  return { ok: true, artes: saida };
}

// ─── Registro ──────────────────────────────────────────────────────────────

async function registrar(acao: string, operationId: string, quem: string, cardId: string, antes: unknown, depois: unknown) {
  const { error } = await supabaseAdmin.from("ops_log").insert({
    operation_id: operationId,
    action: `publicacao:${acao}`,
    actor: quem,
    card_id: cardId,
    before: antes ?? null,
    after: depois ?? null,
  });
  // 23505 = a mesma operação já foi registrada (clique repetido): não é erro.
  if (error && error.code !== "23505") console.error(`[programador] ops_log ${acao}:`, error.message);
}

// ─── Programar ─────────────────────────────────────────────────────────────

export interface PedidoProgramar {
  cardId: string;
  publicarEm: string;
  destinos: Destino[];
  operationId: string;
  quem: string;
  papel: string | null;
  motivoSemAprovacao?: string | null;
  /** pre_programado: criado pela automação quando o cliente aprova; entra como "sugerido" e só sai depois de confirmado. */
  origem?: "manual" | "lote" | "pre_programado";
  agora?: number;
}

export type ResultadoProgramar =
  | { ok: true; previa: true; post: PostDoCard }
  | { ok: true; previa: false; publicacoes: Publicacao[]; repetido: boolean; aviso: string | null }
  | Falha;

/** Sem `confirmar`, devolve só a prévia e não grava nada. */
export async function programar(p: PedidoProgramar, confirmar: boolean): Promise<ResultadoProgramar> {
  if (!OPERACAO_RE.test(p.operationId)) return { ok: false, status: 400, erro: "Pedido sem identificação válida. Recarregue a página." };

  // Clique repetido: devolve o que o primeiro clique gravou (comparação exata: o código vem do navegador).
  const ja = await supabaseAdmin.from("publicacoes").select("*").in("operation_id", DESTINOS.map((d) => `${p.operationId}:${d}`));
  if (ja.error && SEM_TABELA.has(ja.error.code ?? "")) {
    return { ok: false, status: 503, erro: "O Programador ainda não foi instalado no banco. Avise a gestão." };
  }
  if (ja.data?.length) return { ok: true, previa: false, publicacoes: ja.data as Publicacao[], repetido: true, aviso: null };

  const lido = await lerPostDoCard(p.cardId);
  if (!lido.ok) return lido;
  const post = lido.post;
  const destinos = [...new Set(p.destinos)];

  const pode = podeProgramar({
    papel: p.papel,
    etapa: post.etapa,
    clientApprovedAt: post.clientApprovedAt,
    alteracaoPendente: post.alteracaoPendente,
    arquivado: post.arquivado,
    qtdArtes: post.artes.length,
    legenda: post.legenda,
    destinos,
    contas: post.contas,
    motivoSemAprovacao: p.motivoSemAprovacao,
  });
  if (!pode.ok) return { ok: false, status: 422, erro: pode.motivo };
  const horario = conferirHorario(p.publicarEm, p.agora ?? Date.now());
  if (horario) return { ok: false, status: 422, erro: FRASE_HORARIO[horario] };

  if (!confirmar) return { ok: true, previa: true, post };

  const vivas = await publicacoesDoCard(p.cardId);
  if (!vivas.ok) return vivas;
  const ocupado = vivas.lista.find((x) => x.estado !== "cancelado" && destinos.includes(x.destino));
  if (ocupado) {
    return {
      ok: false,
      status: 409,
      erro: `Este card já tem publicação no ${ocupado.destino === "instagram" ? "Instagram" : "Facebook"} (${ocupado.estado}). Reprograme ou cancele a que existe.`,
    };
  }

  const congelado = await congelarArtes(post, p.operationId.slice(0, 40));
  if (!congelado.ok) return congelado;

  const foto: FotoDoPost = { legenda: post.legenda, artes: congelado.artes, deliveryId: post.entrega };
  const linhas = destinos.map((d) => ({
    card_id: p.cardId,
    client_id: post.clientId,
    destino: d,
    conta_id: post.contas[d] as string,
    publicar_em: new Date(p.publicarEm).toISOString(),
    estado: p.origem === "pre_programado" ? ("sugerido" as const) : ("programado" as const),
    origem: p.origem ?? "manual",
    foto,
    foto_hash: hashDaFoto(foto, d, post.contas[d] as string),
    operation_id: `${p.operationId}:${d}`,
    programado_por: p.quem,
    motivo_sem_aprovacao: p.motivoSemAprovacao?.trim() || null,
  }));
  // Os dois destinos entram juntos ou nenhum: um insert só.
  const { data: gravadas, error } = await supabaseAdmin.from("publicacoes").insert(linhas).select("*");
  if (error) {
    if (error.code === "23505") {
      return { ok: false, status: 409, erro: "Alguém programou este card agora há pouco. Recarreguei — confira e tente de novo." };
    }
    return { ok: false, status: 500, erro: `Não consegui programar (${error.message}). Nada foi programado.` };
  }

  await registrar(p.origem === "pre_programado" ? "sugerir" : "programar", p.operationId, p.quem, p.cardId, null, {
    destinos,
    publicar_em: linhas[0].publicar_em,
    artes: congelado.artes.length,
    sem_aprovacao: p.motivoSemAprovacao?.trim() || null,
  });

  // Programado = Agendado no quadro. Só anda para a frente: card que já está em Agendado fica.
  // Sugerido ainda não é programado: o card só anda quando alguém confirmar.
  let aviso: string | null = null;
  if (post.etapa === "com_cliente" && p.origem !== "pre_programado") {
    const t = await trocarEtapa(p.cardId, statusDaEtapa("agendado"), { quem: p.quem, soDe: ["com_cliente"] }).catch((e) => ({
      ok: false as const,
      erro: e instanceof Error ? e.message : "erro",
    }));
    if (!t.ok) aviso = `Programado, mas o card não foi para Agendado: ${"erro" in t ? t.erro : ""} Mova à mão.`;
  }
  return { ok: true, previa: false, publicacoes: (gravadas ?? []) as Publicacao[], repetido: false, aviso };
}

// ─── Reprogramar, cancelar, reconfirmar ────────────────────────────────────

async function vivasMexiveis(cardId: string): Promise<{ ok: true; lista: Publicacao[] } | Falha> {
  const r = await publicacoesDoCard(cardId);
  if (!r.ok) return r;
  const vivas = r.lista.filter((x) => x.estado !== "cancelado" && x.estado !== "no_ar");
  if (!vivas.length) return { ok: false, status: 404, erro: "Este card não tem publicação programada." };
  const presa = vivas.find((x) => !podeMexerPelaTela(x.estado));
  if (presa) {
    return {
      ok: false,
      status: 409,
      erro: "O post já foi enviado à Meta e está sendo conferido. Espere um minuto: não dá para mudar agora sem risco de sair em dobro.",
    };
  }
  return { ok: true, lista: vivas };
}

/** "Publicar agora" de um post segurado ou que falhou: sai em 2 minutos. A rodada confere o card de novo antes. */
export const AGORA_MESMO_MIN = 2;

export async function reprogramar(p: { cardId: string; publicarEm: string; quem: string; operationId: string; agora?: number; agoraMesmo?: boolean }) {
  const agora = p.agora ?? Date.now();
  if (!p.agoraMesmo) {
    const horario = conferirHorario(p.publicarEm, agora);
    if (horario) return { ok: false as const, status: 422, erro: FRASE_HORARIO[horario] };
  }
  const v = await vivasMexiveis(p.cardId);
  if (!v.ok) return v;
  if (p.agoraMesmo && v.lista.some((x) => x.estado !== "segurado" && x.estado !== "falhou")) {
    return { ok: false as const, status: 409, erro: "Publicar agora só vale para post segurado ou que falhou. Para os outros, escolha um novo horário." };
  }
  const novo = p.agoraMesmo ? new Date(agora + AGORA_MESMO_MIN * 60_000).toISOString() : new Date(p.publicarEm).toISOString();
  for (const x of v.lista) {
    // Mudou a hora: preparo antigo não serve (vence em 24 h); falha e segurado voltam para a fila do zero.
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
    if (error) return { ok: false as const, status: 500, erro: `Não consegui reprogramar (${error.message}). Confira o card: parte pode ter mudado.` };
  }
  await registrar(p.agoraMesmo ? "publicar_agora" : "reprogramar", p.operationId, p.quem, p.cardId, { publicar_em: v.lista[0].publicar_em, estado: v.lista[0].estado }, { publicar_em: novo });
  return { ok: true as const, publicarEm: novo };
}

export async function cancelar(p: { cardId: string; destino?: Destino | null; quem: string; operationId: string }) {
  const v = await vivasMexiveis(p.cardId);
  if (!v.ok) return v;
  const alvo = v.lista.filter((x) => !p.destino || x.destino === p.destino);
  if (!alvo.length) return { ok: false as const, status: 404, erro: "Não há publicação programada nesse destino." };
  const agora = new Date().toISOString();
  for (const x of alvo) {
    const { error } = await supabaseAdmin
      .from("publicacoes")
      .update({ estado: "cancelado", cancelado_por: p.quem, cancelado_em: agora, atualizado_em: agora })
      .eq("id", x.id)
      .eq("estado", x.estado);
    if (error) return { ok: false as const, status: 500, erro: `Não consegui cancelar (${error.message}). Confira o card.` };
  }
  await registrar("cancelar", p.operationId, p.quem, p.cardId, alvo.map((x) => ({ destino: x.destino, estado: x.estado })), null);
  return { ok: true as const, cancelados: alvo.length };
}

/** Arte ou legenda mudou (ou o post veio sugerido): refaz a foto com o card de agora e volta para a fila. */
export async function reconfirmar(p: { cardId: string; quem: string; papel: string | null; operationId: string; agora?: number }) {
  const r = await publicacoesDoCard(p.cardId);
  if (!r.ok) return r;
  const alvo = r.lista.filter((x) => x.estado === "precisa_reconfirmar" || x.estado === "sugerido");
  if (!alvo.length) return { ok: false as const, status: 404, erro: "Não há nada para reconfirmar neste card." };

  const lido = await lerPostDoCard(p.cardId);
  if (!lido.ok) return lido;
  const post = lido.post;
  const pode = podeProgramar({
    papel: p.papel,
    etapa: post.etapa,
    clientApprovedAt: post.clientApprovedAt,
    alteracaoPendente: post.alteracaoPendente,
    arquivado: post.arquivado,
    qtdArtes: post.artes.length,
    legenda: post.legenda,
    destinos: alvo.map((x) => x.destino),
    contas: post.contas,
    // A gestão já escreveu como o cliente aprovou quando programou: vale para a reconfirmação.
    motivoSemAprovacao: alvo.find((x) => x.motivo_sem_aprovacao)?.motivo_sem_aprovacao ?? null,
  });
  if (!pode.ok) return { ok: false as const, status: 422, erro: pode.motivo };
  const horario = conferirHorario(alvo[0].publicar_em, p.agora ?? Date.now());
  if (horario === "cedo_demais") {
    return { ok: false as const, status: 422, erro: "A hora marcada já passou ou está muito perto. Reprograme para um novo horário e confirme de novo." };
  }

  const congelado = await congelarArtes(post, p.operationId.slice(0, 40));
  if (!congelado.ok) return congelado;
  const foto: FotoDoPost = { legenda: post.legenda, artes: congelado.artes, deliveryId: post.entrega };
  for (const x of alvo) {
    const conta = post.contas[x.destino] as string;
    const { error } = await supabaseAdmin
      .from("publicacoes")
      .update({ estado: "programado", foto, foto_hash: hashDaFoto(foto, x.destino, conta), conta_id: conta, atualizado_em: new Date().toISOString() })
      .eq("id", x.id)
      .eq("estado", x.estado);
    if (error) return { ok: false as const, status: 500, erro: `Não consegui reconfirmar (${error.message}).` };
  }
  await registrar("reconfirmar", p.operationId, p.quem, p.cardId, alvo.map((x) => x.foto_hash), { legenda: post.legenda.slice(0, 80), artes: congelado.artes.length });
  // Confirmar um sugerido é programar: o card vai para Agendado, como no programar à mão.
  if (post.etapa === "com_cliente") {
    const t = await trocarEtapa(p.cardId, statusDaEtapa("agendado"), { quem: p.quem, soDe: ["com_cliente"] }).catch((e) => ({ ok: false as const, erro: e instanceof Error ? e.message : "erro" }));
    if (!t.ok) return { ok: true as const, aviso: `Confirmado, mas o card não foi para Agendado: ${"erro" in t ? t.erro : ""} Mova à mão.` };
  }
  return { ok: true as const };
}
