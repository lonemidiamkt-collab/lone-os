// lib/cs/snapshot.ts — RETRATO do estado atual do CS num só lugar. Alimenta duas coisas:
//  (1) a Lone respondendo com DADOS na conversa ("quantas demandas pendentes?", "quem tá esfriando?")
//  (2) o "bom dia" diário no grupo interno.
// Determinístico (sem IA): junta cs_demandas + content_cards + clients num resumo compacto.

import { supabaseAdmin } from "@/lib/supabase/server";
import { donoDaDemanda } from "@/lib/design/dono";
import { cardsDosPedidos, semCardArquivado } from "@/lib/design/pedido-de-card-arquivado";
import { cardsArquivadosEntre } from "@/lib/design/pedido-de-card-arquivado-server";
import { ETAPAS_COMPROMETIDAS, ETAPAS_DE_APROVACAO, ETAPAS_FINAIS, infoEtapa, statusDasEtapas, statusNaEtapa } from "@/lib/conteudo/etapas";
import { spNow, ymd } from "@/lib/cs/vigilancia";
import { clientesSemPostNaSemana, semanaAlvo } from "@/lib/cs/lacunas";
import { proximasDatas, formatDataCurta } from "@/lib/cs/datas";
import { cumpriuODia, diasDePostAnteriores } from "@/lib/cs/vespera-classificar";
import { temSocial } from "@/lib/clients/servico";

const DIAS_QUIETO = 7; // igual ao cs-esfriando: cliente que falava e sumiu há >= N dias

const ATRASO_MAX = 30; // acima disso o card é "encalhado" (higiene), não atraso acionável do dia

export interface SnapshotCS {
  pendentes: { codigo: string; cliente: string; tipo: string; resumo: string; dias: number; responsavel: string | null }[];
  /** O que cada DESIGNER tem na mão agora: fila, em produção e alterações pedidas pelo social. */
  porDesigner: { designer: string; fila: number; emProducao: number; alteracoes: number; itens: string[] }[];
  emProducao: number;
  aguardandoAprovacao: number;
  aguardandoDesigner: number;          // cards comprometidos onde o DESIGNER ainda não entregou a arte
  entreguesAguardandoSocial: number;   // designer JÁ entregou; falta o SOCIAL confirmar/postar
  // Lista das prontas: arte entregue pelo designer, só falta o social confirmar/postar (dias parada).
  prontasPraPostar: { cliente: string; titulo: string; dias: number; responsavel: string | null }[];
  // resp = SOCIAL/gestor da conta (não é o designer). designerEntregou = a arte já foi produzida.
  atrasados: { cliente: string; titulo: string; dias: number; responsavel: string | null; designerEntregou: boolean }[];
  encalhados: number;        // cards vencidos há > 30d (parados no board → arquivar/fechar)
  esfriando: { cliente: string; dias: number }[];
  semPostsSemana: { nome: string; social?: string | null }[]; // clientes de social SEM post planejado na semana-alvo
  semPostsLabel: string;     // "essa semana" (seg-qua) ou "semana que vem" (qui-dom)
  novosHoje: number;         // cards criados hoje
  eventosClientes: { cliente: string; titulo: string; data: string }[]; // datas/promos que os clientes marcaram (14d)
  texto: string;             // resumo factual compacto (p/ a IA ler e o bom-dia montar)
}

const ehTeste = (nome?: string | null) => /\(teste\)/i.test(nome || "");

const diasDesde = (iso?: string | null) =>
  iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : 0;

export async function montarSnapshotCS(): Promise<SnapshotCS> {
  // TUDO em horário de SP (o servidor roda em UTC). Antes usava new Date() do servidor → das 21h
  // à meia-noite de SP o "dia" virava 3h cedo e a Lone reportava atraso/novos errados de madrugada.
  const agora = spNow();
  const hojeData = ymd(agora); // YYYY-MM-DD em SP, p/ comparar com due_date (também date SP)
  // Meia-noite de HOJE em SP como instante real (SP = UTC-3 fixo) p/ comparar com created_at (ISO UTC).
  const meiaNoiteSP = new Date(`${hojeData}T00:00:00-03:00`).toISOString();
  const limiteFrio = new Date(Date.now() - DIAS_QUIETO * 86400000).toISOString();

  // O QUE FOI AO AR DE VERDADE (02/10). O time posta a maioria dos clientes sem card no quadro —
  // na sexta 25/09, 31 postaram e 9 tinham card. Sem o Instagram, "sem post planejado" e "arte
  // pronta parada" contavam como pendência quem já estava no ar.
  const desdePosts = new Date(Date.now() - 35 * 86400000).toISOString();
  const [clientsRes, demRes, cardsRes, drRes, rejRes, postsRes] = await Promise.all([
    supabaseAdmin.from("clients")
      .select("id, name, nome_fantasia, last_client_msg_at, agente_ativo, assigned_social, assigned_designer, service_type, perfil_conteudo, ig_business_account_id")
      .or("active.is.null,active.eq.true"),
    supabaseAdmin.from("cs_demandas")
      // `responsavel` entrou pro digest conseguir agrupar por QUEM decide — sem ele, as 58
      // pendências caíam todas num balaio "sem dono" e ninguém se sentia dono de nenhuma.
      .select("codigo, cliente_nome, client_id, tipo, resumo, created_at, responsavel")
      .eq("status", "pendente").order("created_at", { ascending: true }),
    supabaseAdmin.from("content_cards")
      .select("id, client_id, status, title, due_date, created_at, social_media, designer_delivered_at, social_confirmed_at")
      .is("archived_at", null),
    // O QUE CADA DESIGNER TEM NA MÃO. Sem isto o modelo respondia "não tem nada pendente pra você"
    // a um designer com 3 alterações — o snapshot só via content_cards, e o texto dizia ao modelo
    // que "resp NÃO é o designer". Dado ausente virou resposta errada com convicção (11/09/2026).
    supabaseAdmin.from("design_requests")
      .select("id, title, client_id, status, assigned_designer, content_card_id")
      .neq("status", "done"),
    supabaseAdmin.from("content_approvals")
      .select("card_id, status, reviewed_at")
      .eq("status", "rejected")
      .order("reviewed_at", { ascending: false })
      .limit(300),
    supabaseAdmin.from("client_ig_posts").select("client_id, posted_at").gte("posted_at", desdePosts).limit(6000),
  ]);
  const diasComPost = new Map<string, Set<string>>();
  for (const p of postsRes.data ?? []) {
    const set = diasComPost.get(p.client_id as string) ?? new Set<string>();
    set.add(ymd(spNow(new Date(p.posted_at as string))));
    diasComPost.set(p.client_id as string, set);
  }
  const dataCoberta = (clientId: string, dia: string) => cumpriuODia(dia, diasComPost.get(clientId) ?? new Set());
  const primeiroNome = (n?: string | null) => (n || "").trim().split(/\s+/)[0] || null;

  const clients = clientsRes.data ?? [];
  const nomeDe = new Map<string, string>();
  const testeIds = new Set<string>(); // clientes de teste → fora do retrato
  for (const c of clients) {
    const nome = (c.nome_fantasia as string) || (c.name as string) || "Cliente";
    nomeDe.set(c.id as string, nome);
    if (ehTeste(c.name as string) || ehTeste(c.nome_fantasia as string)) testeIds.add(c.id as string);
  }
  const cardDeTeste = (clientId?: string | null) => !!clientId && testeIds.has(clientId);

  const pendentes = (demRes.data ?? [])
    .filter((d) => !cardDeTeste(d.client_id as string) && !ehTeste(d.cliente_nome as string))
    .map((d) => ({
      codigo: (d.codigo as string) || "—",
      cliente: (d.cliente_nome as string) || "Cliente",
      tipo: (d.tipo as string) || "demanda",
      resumo: ((d.resumo as string) || "").slice(0, 80),
      dias: diasDesde(d.created_at as string),
      responsavel: (d.responsavel as string) || null,
    }));

  const cards = (cardsRes.data ?? []).filter((k) => !cardDeTeste(k.client_id as string));
  const emProducao = cards.filter((k) => statusNaEtapa(k.status as string, "com_designer")).length;
  const aguardandoAprovacao = cards.filter((k) => statusNaEtapa(k.status as string, ...ETAPAS_DE_APROVACAO)).length;
  const novosHoje = cards.filter((k) => (k.created_at as string) >= meiaNoiteSP).length;
  // Só conta como atraso o trabalho COMPROMETIDO (lib/conteudo/etapas.ts): a Pauta é backlog — prazo
  // ali é aspiracional, não vira alarme; Agendado e No ar já saíram.
  const COMPROMETIDO: string[] = statusDasEtapas(...ETAPAS_COMPROMETIDAS);
  // Gargalo do pipeline: onde a peça está TRAVADA — no designer (arte não produzida) ou no social
  // (arte já entregue, falta confirmar/postar). designer_delivered_at é a fonte de verdade (o status
  // nem sempre acompanha). Fora do "ideas"/"published"/"scheduled".
  const aguardandoDesigner = cards.filter((k) => COMPROMETIDO.includes(k.status as string) && !k.designer_delivered_at).length;
  // ARTE PRONTA PARADA = entregue, ainda não no ar, e o dia dela NÃO teve post no feed. Fica de
  // fora: (a) card cujo dia teve post — a arte foi junto (carrossel, stories); o casamento de
  // "No ar" é um post pra um card, e 5 artes num carrossel deixavam 4 cards "prontos" pra sempre;
  // (b) card de mais de 30 dias — já está em "encalhados" e era contado duas vezes.
  const limite30 = ymd(new Date(agora.getTime() - 30 * 86400000));
  const prontas = cards.filter((k) => {
    if (!k.designer_delivered_at || k.social_confirmed_at || statusNaEtapa(k.status as string, "pauta", ...ETAPAS_FINAIS)) return false;
    const dia = (k.due_date as string | null) ?? ymd(spNow(new Date(k.designer_delivered_at as string)));
    if (dia < limite30) return false;
    if (dia < hojeData && dataCoberta(k.client_id as string, dia)) return false;
    return true;
  });
  const entreguesAguardandoSocial = prontas.length;
  const prontasPraPostar = prontas
    .map((k) => ({
      cliente: nomeDe.get(k.client_id as string) || "Cliente",
      titulo: ((k.title as string) || "sem título").slice(0, 60),
      dias: diasDesde(k.designer_delivered_at as string), // há quantos dias a arte está pronta parada
      responsavel: primeiroNome(k.social_media as string),
    }))
    .sort((a, b) => b.dias - a.dias); // mais parada primeiro
  const vencidos = cards
    .filter((k) => k.due_date && (k.due_date as string) < hojeData && COMPROMETIDO.includes(k.status as string))
    .map((k) => ({
      cliente: nomeDe.get(k.client_id as string) || "Cliente",
      titulo: ((k.title as string) || "sem título").slice(0, 60),
      dias: diasDesde(`${k.due_date}T00:00:00Z`),
      responsavel: primeiroNome(k.social_media as string),
      designerEntregou: !!k.designer_delivered_at,
    }))
    .sort((a, b) => a.dias - b.dias); // prazo mais recente primeiro = ainda dá pra salvar
  const atrasados = vencidos.filter((v) => v.dias <= ATRASO_MAX);
  const encalhados = vencidos.filter((v) => v.dias > ATRASO_MAX).length;

  const esfriando = clients
    .filter((c) => c.agente_ativo !== false && !testeIds.has(c.id as string) && c.last_client_msg_at && (c.last_client_msg_at as string) < limiteFrio)
    .map((c) => ({
      cliente: (c.nome_fantasia as string) || (c.name as string) || "Cliente",
      dias: diasDesde(c.last_client_msg_at as string),
    }))
    .sort((a, b) => b.dias - a.dias);

  // Lacuna semanal: cliente de social sem NENHUM card com due_date nesta semana (seg-dom) —
  // "ninguém fica pra trás". Semana em horário de SP (agora já é spNow(), definido no topo).
  // Só quem contratou social — e quem NÃO está postando em dia. Sem card na semana e postando
  // normalmente no Instagram é o time trabalhando fora do quadro, não cliente esquecido.
  const emDiaNoInstagram = (c: (typeof clients)[number]) => {
    const posts = diasComPost.get(c.id as string);
    if (!posts?.size) return false; // sem post (ou sem Instagram): não dá pra dizer que está em dia
    const video = c.perfil_conteudo === "video" || c.perfil_conteudo === "completo";
    const esperados = diasDePostAnteriores(hojeData, video ? [1, 3, 5] : [1, 5], 6);
    return esperados.length - esperados.filter((d) => cumpriuODia(d, posts)).length < 2;
  };
  const elegiveis = clients
    .filter((c) => c.assigned_social && temSocial({ service_type: c.service_type as string | null })
      && !testeIds.has(c.id as string) && !emDiaNoInstagram(c))
    .map((c) => ({ id: c.id as string, nome: nomeDe.get(c.id as string) || "Cliente", social: (c.assigned_social as string) || null }));
  const semana = semanaAlvo(agora); // seg-qua: essa semana · qui-dom: a que vem (mais acionável)
  const semPostsSemana = clientesSemPostNaSemana(
    elegiveis,
    cards.map((k) => ({ clientId: (k.client_id as string) || null, dueDate: (k.due_date as string) || null })),
    semana.segunda,
  );

  // Datas comemorativas chegando (14 dias, só as relevantes) — a Lone responde "que datas vêm aí?".
  const datasProx = proximasDatas(agora, 14).filter((d) => d.peso >= 2);

  // Datas/promoções que os CLIENTES marcaram (cs_client_events, próx. 14 dias) — o mais acionável pro
  // social planejar conteúdo com antecedência (ex.: "Império tem promoção de 15% dia 12").
  const em14 = ymd(new Date(agora.getTime() + 14 * 86400000));
  const { data: evData } = await supabaseAdmin.from("cs_client_events")
    .select("titulo, event_date, client:clients(name, nome_fantasia)")
    .eq("status", "ativo").gte("event_date", hojeData).lte("event_date", em14)
    .order("event_date", { ascending: true }).limit(12);
  const eventosClientes = ((evData ?? []) as Array<{ titulo: string; event_date: string; client?: { name?: string; nome_fantasia?: string } }>)
    .filter((e) => !!e.client && !ehTeste(e.client.nome_fantasia) && !ehTeste(e.client.name))
    .map((e) => ({
      cliente: e.client?.nome_fantasia || e.client?.name || "Cliente",
      titulo: (e.titulo || "").slice(0, 60),
      data: new Date(`${e.event_date}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }),
    }));

  // ── POR DESIGNER: fila, em produção e alterações — a mesma regra de dono do quadro (lib/design/dono).
  const clientesDesigner = (clientsRes.data ?? []).map((c) => ({ id: c.id as string, assignedDesigner: (c.assigned_designer as string) || null }));
  const nomeCliente = new Map((clientsRes.data ?? []).map((c) => [c.id as string, (c.nome_fantasia as string) || (c.name as string) || "Cliente"]));
  const porDesignerMap = new Map<string, { fila: number; emProducao: number; alteracoes: number; itens: string[] }>();
  const bucket = (d: string) => {
    if (!porDesignerMap.has(d)) porDesignerMap.set(d, { fila: 0, emProducao: 0, alteracoes: 0, itens: [] });
    return porDesignerMap.get(d)!;
  };
  // Pedido de card arquivado não é o que o designer "tem na mão" (01/12/2026): o card foi descartado.
  const pedidosLidos = (drRes.data ?? []) as Array<Record<string, unknown> & { content_card_id?: string | null }>;
  const { arquivados: cardsArquivados } = await cardsArquivadosEntre(cardsDosPedidos(pedidosLidos));
  for (const d of semCardArquivado(pedidosLidos, cardsArquivados)) {
    const dono = donoDaDemanda({ clientId: d.client_id as string, assignedDesigner: d.assigned_designer as string | null }, clientesDesigner) ?? "sem designer";
    const b = bucket(dono);
    if (d.status === "in_progress") b.emProducao++; else b.fila++;
    if (b.itens.length < 6) b.itens.push(`${nomeCliente.get(d.client_id as string) ?? "Cliente"}: ${String(d.title ?? "").slice(0, 40)} (${d.status === "in_progress" ? "fazendo" : "na fila"})`);
  }
  // Alteração pendente = rejeição mais recente que a última entrega do card.
  const ultimaRejeicao = new Map<string, string>();
  for (const r of rejRes.data ?? []) {
    const k = r.card_id as string;
    if (!ultimaRejeicao.has(k)) ultimaRejeicao.set(k, (r.reviewed_at as string) || "");
  }
  for (const k of cards) {
    const rej = ultimaRejeicao.get(k.id as string);
    if (!rej) continue;
    if (k.designer_delivered_at && rej <= (k.designer_delivered_at as string)) continue; // já refez
    const dono = donoDaDemanda({ clientId: k.client_id as string, assignedDesigner: null }, clientesDesigner) ?? "sem designer";
    const b = bucket(dono);
    b.alteracoes++;
    if (b.itens.length < 6) b.itens.push(`${nomeCliente.get(k.client_id as string) ?? "Cliente"}: ${String(k.title ?? "").slice(0, 40)} (ALTERAÇÃO pedida pelo social)`);
  }
  const porDesigner = [...porDesignerMap.entries()]
    .map(([designer, v]) => ({ designer, ...v }))
    .sort((a, b) => (b.fila + b.emProducao + b.alteracoes) - (a.fila + a.emProducao + a.alteracoes));

  // Resumo factual compacto — a IA lê ISTO pra responder com números reais (não inventa).
  const linhas = [
    `Demandas pendentes esperando ok/não: ${pendentes.length} no total` +
      (pendentes.length ? ` (algumas: ${pendentes.slice(0, 8).map((p) => `${p.cliente} (${p.tipo}, há ${p.dias}d)`).join("; ")})` : ""),
    `${infoEtapa("com_designer").rotulo}: ${emProducao} · ${infoEtapa("revisao").rotulo} ou ${infoEtapa("com_cliente").rotulo.toLowerCase()}: ${aguardandoAprovacao} · Novos cards hoje: ${novosHoje}`,
    `Pipeline de produção: ${aguardandoDesigner} aguardando o DESIGNER entregar a arte; ${entreguesAguardandoSocial} já entregues pelo designer, aguardando o SOCIAL confirmar/postar. (resp = social/gestor da conta, NÃO é o designer)`,
    porDesigner.length
      ? `DESIGNERS — o que cada um tem na mão AGORA (use isto quando um designer perguntar o que tem pra ele): ${porDesigner.map((d) => `${d.designer}: ${d.fila} na fila, ${d.emProducao} fazendo, ${d.alteracoes} alteração(ões)${d.itens.length ? ` [${d.itens.join("; ")}]` : ""}`).join(" · ")}`
      : "DESIGNERS: nenhuma demanda aberta para nenhum designer.",
    prontasPraPostar.length
      ? `Artes PRONTAS (designer entregou, falta o social postar): ${prontasPraPostar.map((p) => `${p.cliente} - ${p.titulo} (${p.dias}d parada${p.responsavel ? `, resp: ${p.responsavel}` : ""})`).slice(0, 10).join("; ")}`
      : "",
    atrasados.length
      ? `Atrasados (prazo vencido, acionável): ${atrasados.length} — ${atrasados.slice(0, 10).map((a) => `${a.cliente}: ${a.titulo} (${a.dias}d${a.responsavel ? `, resp: ${a.responsavel}` : ""}, designer: ${a.designerEntregou ? "entregue" : "pendente"})`).join("; ")}`
      : `Atrasados: nenhum`,
    encalhados ? `Encalhados (cards parados há +${ATRASO_MAX}d — arquivar/fechar): ${encalhados}` : "",
    esfriando.length
      ? `Esfriando (cliente sumiu do grupo): ${esfriando.length} — ${esfriando.slice(0, 6).map((e) => `${e.cliente} (${e.dias}d)`).join("; ")}`
      : `Esfriando: nenhum`,
    semPostsSemana.length
      ? `Sem NENHUM post planejado ${semana.label} (seg-dom): ${semPostsSemana.length} — ${semPostsSemana.slice(0, 8).map((c) => c.nome).join("; ")}`
      : `Todos os clientes de social têm post planejado ${semana.label}`,
    datasProx.length
      ? `Datas comemorativas próximas (14d): ${datasProx.slice(0, 4).map((d) => formatDataCurta(d).replace(/\*/g, "")).join("; ")}`
      : "",
    eventosClientes.length
      ? `📅 Datas/promoções que os CLIENTES marcaram (14d — planejar conteúdo com antecedência): ${eventosClientes.map((e) => `${e.cliente}: ${e.titulo} (${e.data})`).join("; ")}`
      : "",
  ].filter(Boolean);

  return { pendentes, porDesigner, emProducao, aguardandoAprovacao, aguardandoDesigner, entreguesAguardandoSocial, prontasPraPostar, atrasados, encalhados, esfriando, semPostsSemana, semPostsLabel: semana.label, novosHoje, eventosClientes, texto: linhas.join("\n") };
}
