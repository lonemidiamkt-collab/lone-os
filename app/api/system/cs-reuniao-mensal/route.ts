export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { requireCron } from "@/lib/api/cron-guard";
import { csSendGroupText } from "@/lib/cs/notify";
import { spNow, isBusinessDay, isBusinessHour } from "@/lib/cs/vigilancia";
import { mencionar } from "@/lib/cs/mencao";
import { lerAbordagem, podeAbordar, descrever } from "@/lib/cs/piloto";
import { porExtenso } from "@/lib/cs/parse-horario";
import {
  janelaDoMes, montarCobranca, textoCobranca, lembretesDevidos, textoLembrete,
  decidirAcao, HORA_OFERTA, type ClienteCiclo, lembreteRepeteAviso, avisoMaisRecente, ORIGENS_CONFIRMACAO_CLIENTE,
} from "@/lib/cs/reuniao-mensal";
import {
  sugerirHorarios, textoOfertaTentativa, textoPassarProSocial, textoCobrarSocial,
  textoLembreteCliente,
} from "@/lib/cs/agendar-reuniao";
import { porExtenso as extenso } from "@/lib/cs/parse-horario";
import { resultadoDosEnvios, SEM_GRUPO_INTERNO, type FalhaEnvio } from "@/lib/automacoes/envios";
import { atualizarReuniao, gravarReuniaoDoCiclo } from "@/lib/cs/reuniao-ciclo-server";

// POST /api/system/cs-reuniao-mensal — o ciclo mensal de reuniões com o cliente.
//
// Faz duas coisas por rodada, porque são o mesmo assunto e separá-las em dois crons dobraria as
// mensagens no grupo:
//   1. LEMBRETES das reuniões já agendadas (véspera e uma hora antes) — todo dia útil, de hora
//      em hora.
//   2. COBRANÇA de quem ainda não marcou — só dentro da janela (dia 15 a 22) e uma vez por dia.
//
// Cron sugerido: `0 11-20 * * 1-5` (8h às 17h BRT, de hora em hora).
//   ?dry=1 não posta · ?forcar=1 ignora o dedup diário da cobrança

export async function POST(req: NextRequest) {
  const denied = requireCron(req);
  if (denied) return denied;
  const dry = req.nextUrl.searchParams.get("dry") !== null;
  const forcar = req.nextUrl.searchParams.get("forcar") === "1";

  // DOIS RELÓGIOS, e trocar um pelo outro é o bug do lembrete atrasado (05/11/2026). `agora` é o
  // spNow(): serve para perguntar que dia e que hora são em SP (getHours, janelaDoMes), mas no
  // container em UTC está 3 horas atrás do instante real. Qualquer conta com reunião, oferta ou
  // proposta usa o `instante`. Com o `agora`, a reunião das 10:00 era lembrada às 12:00.
  const agora = spNow();
  const instante = new Date();
  const janela = janelaDoMes(agora);
  const internalJid = process.env.CS_INTERNAL_GROUP_JID || null;
  // `ok` só quando tudo o que devia sair saiu (24/10/2026, auditoria 5.12): lembrete, oferta, entrega ao social e
  // cobrança que o WhatsApp recusou entram aqui e aparecem na resposta (a Central lê o ok).
  const falhas: FalhaEnvio[] = [];

  // ── 1. LEMBRETES ────────────────────────────────────────────────────────
  // Rodam sempre, inclusive fora da janela: uma reunião marcada dia 20 para o dia 28 precisa do
  // lembrete no dia 27, quando a janela já fechou.
  const { data: agendadas } = await supabaseAdmin
    .from("meetings")
    .select("id, client_id, title, start_at, created_at, confirmado_em, responsavel, attendees, link_reuniao, lembrete_vespera_em, lembrete_hora_em, lembrete_cliente_vespera_em, lembrete_cliente_hora_em, clients(name, nome_fantasia, whatsapp_group_jid, agente_ativo)")
    .eq("estado", "agendada")
    .is("deleted_at", null)
    .gte("start_at", instante.toISOString())
    // 4 dias: na sexta, a véspera da reunião de segunda ainda precisa estar na lista.
    .lte("start_at", new Date(instante.getTime() + 4 * 86400_000).toISOString());

  // AGENTE PAUSADO NÃO FALA NO GRUPO DO CLIENTE (01/12/2026). O lembrete ao cliente sai pelo número
  // do Loninho e ignorava `clients.agente_ativo`: com o agente pausado para um cliente (a cobrança,
  // o NPS e a conversa já respeitavam), o lembrete ainda aparecia no grupo dele. A equipe continua
  // sendo lembrada — a reunião existe; o que pausa é o agente falar com o cliente.
  const grupoLembravel = (c: { whatsapp_group_jid?: string; agente_ativo?: boolean | null } | null) =>
    c?.whatsapp_group_jid && c.agente_ativo !== false ? c.whatsapp_group_jid : null;
  const agentePausado = new Set((agendadas ?? [])
    .filter((m) => (m.clients as unknown as { agente_ativo?: boolean | null } | null)?.agente_ativo === false)
    .map((m) => m.id as string));

  const lembretes = lembretesDevidos(
    (agendadas ?? []).map((m) => {
      const c = m.clients as unknown as { name?: string; nome_fantasia?: string; whatsapp_group_jid?: string; agente_ativo?: boolean | null } | null;
      // Só está lembrado quando saiu para TODOS. Se o WhatsApp recusou o do cliente, a próxima
      // rodada ainda tenta; a da equipe não repete (ver `jaLembrouEquipe`). Agente pausado conta
      // como "sem grupo": o lado do cliente não sai, então não fica esperando por ele.
      const semGrupo = !grupoLembravel(c);
      return {
        clientId: m.id as string,   // aqui o id é o da REUNIÃO: é ela que marcamos como lembrada
        cliente: c?.nome_fantasia || c?.name || (m.title as string) || "Cliente",
        responsavel: (m.responsavel as string) || null,
        quando: m.start_at as string,
        lembrouVespera: !!m.lembrete_vespera_em && (semGrupo || !!m.lembrete_cliente_vespera_em),
        lembrouUmaHora: !!m.lembrete_hora_em && (semGrupo || !!m.lembrete_cliente_hora_em),
      };
    }),
    instante,
  );

  // Mapa id-da-reunião → grupo do cliente, para lembrar os dois lados.
  const grupoDaReuniao = new Map<string, string | null>(
    (agendadas ?? []).map((m) => {
      const c = m.clients as unknown as { whatsapp_group_jid?: string; agente_ativo?: boolean | null } | null;
      return [m.id as string, grupoLembravel(c)];
    }),
  );
  // Convidados e link, por reunião: o lembrete precisa marcar quem VAI, não só o responsável, e
  // levar o link junto — um lembrete de reunião online sem o link obriga a pessoa a ir procurar.
  const extras = new Map<string, { colaboradores: string[]; link: string | null }>(
    (agendadas ?? []).map((m) => [m.id as string, {
      colaboradores: (m.attendees as string[]) ?? [],
      link: (m.link_reuniao as string) ?? null,
    }]),
  );
  const jaLembrouCliente = new Map<string, { vespera: boolean; hora: boolean }>(
    (agendadas ?? []).map((m) => [m.id as string, {
      vespera: !!m.lembrete_cliente_vespera_em, hora: !!m.lembrete_cliente_hora_em,
    }]),
  );

  const jaLembrouEquipe = new Map<string, { vespera: boolean; hora: boolean }>(
    (agendadas ?? []).map((m) => [m.id as string, {
      vespera: !!m.lembrete_vespera_em, hora: !!m.lembrete_hora_em,
    }]),
  );

  // QUANDO CADA LADO FOI AVISADO DA MARCAÇÃO (30/11/2026) — para o lembrete não repetir a confirmação
  // (`lembreteRepeteAviso`). A equipe sempre recebe o aviso na hora de marcar (convite da tela, o
  // "📅 Fechado!" da conversa, o registro pelo grupo): vale o `confirmado_em`, senão o `created_at`.
  // O cliente só quando a confirmação saiu de fato no grupo dele, e isso quem sabe é o cs_outbound.
  const avisoEquipe = new Map<string, string | null>(
    (agendadas ?? []).map((m) => [m.id as string, avisoMaisRecente([m.confirmado_em as string | null, m.created_at as string | null])]),
  );
  const gruposComLembrete = [...new Set(lembretes.map((l) => grupoDaReuniao.get(l.clientId)).filter(Boolean) as string[])];
  const avisoClientePorGrupo = new Map<string, string>();
  if (gruposComLembrete.length) {
    const { data: confirmacoes } = await supabaseAdmin.from("cs_outbound")
      .select("group_jid, created_at")
      .in("group_jid", gruposComLembrete)
      .in("origem", ORIGENS_CONFIRMACAO_CLIENTE)
      .eq("enviado", true)
      .gte("created_at", new Date(instante.getTime() - 36 * 3600_000).toISOString());
    for (const c of confirmacoes ?? []) {
      const g = c.group_jid as string;
      avisoClientePorGrupo.set(g, avisoMaisRecente([avisoClientePorGrupo.get(g) ?? null, c.created_at as string]) as string);
    }
  }

  const lembretesEnviados: string[] = [];
  for (const l of lembretes) {
    const quandoTxt = porExtenso(l.quando);
    const ext = extras.get(l.clientId) ?? { colaboradores: [], link: null };
    // Todo mundo que VAI: o responsável e quem foi convidado. Marcar só o responsável deixaria o
    // convidado sem aviso — e ele foi chamado justamente porque precisa estar lá.
    const envolvidos = [l.responsavel, ...ext.colaboradores].filter(Boolean) as string[];
    const mencoes = await Promise.all(
      [...new Set(envolvidos)].map((nome) =>
        mencionar(nome).catch(() => ({ trecho: "", jids: [] as string[] }))),
    );
    const m = {
      trecho: mencoes.map((x) => x.trecho).filter(Boolean).join(" "),
      jids: [...new Set(mencoes.flatMap((x) => x.jids))],
    };
    const comLink = ext.link ? `${textoLembrete(l, quandoTxt, m.trecho)}\n🔗 ${ext.link}` : textoLembrete(l, quandoTxt, m.trecho);

    // ── 1a. EQUIPE ────────────────────────────────────────────────────────
    const feitoEquipe = jaLembrouEquipe.get(l.clientId);
    const equipeJaSabe = l.tipo === "vespera" ? feitoEquipe?.vespera : feitoEquipe?.hora;
    if (equipeJaSabe) {
      // Saiu numa rodada anterior e esta só está tentando de novo o do cliente.
    } else if (lembreteRepeteAviso(l.tipo, avisoEquipe.get(l.clientId), instante)) {
      // A equipe leu a marcação há pouco: o lembrete só repetiria. Não grava nada — a próxima
      // rodada decide de novo, e no dia seguinte (véspera) ou 2h depois (uma hora) ele já vale.
      lembretesEnviados.push(`(dispensado: confirmado há pouco) equipe:${l.cliente}/${l.tipo}`);
    } else if (!dry && !internalJid) {
      falhas.push({ alvo: `lembrete da equipe (${l.cliente})`, erro: SEM_GRUPO_INTERNO });
    } else if (!dry && internalJid) {
      const r = await csSendGroupText(internalJid, comLink, undefined,
        { origem: "cs-reuniao-lembrete", destino: "interno", prioridade: "urgente" }, m.jids);
      if (!r.ok) falhas.push({ alvo: `lembrete da equipe (${l.cliente})`, erro: r.error ?? "o WhatsApp recusou" });
      if (r.ok) {
        // Marca ANTES de qualquer outra coisa dar errado: repetir o lembrete é pior que perdê-lo.
        await supabaseAdmin.from("meetings")
          .update(l.tipo === "vespera"
            ? { lembrete_vespera_em: new Date().toISOString() }
            : { lembrete_hora_em: new Date().toISOString() })
          .eq("id", l.clientId);
        lembretesEnviados.push(`equipe:${l.cliente}/${l.tipo}`);
      }
    } else {
      lembretesEnviados.push(`(dry) equipe:${l.cliente}/${l.tipo}`);
    }

    // ── 1b. CLIENTE ───────────────────────────────────────────────────────
    // Roberto: "lembra o cliente 1 dia antes e 1h antes no grupo do cliente". É o lembrete que faz
    // a reunião acontecer — sem ele, o compromisso existe só na agenda da agência.
    const grupoCli = grupoDaReuniao.get(l.clientId);
    if (agentePausado.has(l.clientId)) lembretesEnviados.push(`(dispensado: agente pausado para o cliente) cliente:${l.cliente}/${l.tipo}`);
    const feito = jaLembrouCliente.get(l.clientId);
    const jaMandou = l.tipo === "vespera" ? feito?.vespera : feito?.hora;
    const repete = !!grupoCli && lembreteRepeteAviso(l.tipo, avisoClientePorGrupo.get(grupoCli), instante);
    if (grupoCli && !jaMandou && repete) {
      lembretesEnviados.push(`(dispensado: confirmado há pouco) cliente:${l.cliente}/${l.tipo}`);
    } else if (grupoCli && !jaMandou) {
      if (!dry) {
        const baseCli = textoLembreteCliente(quandoTxt, l.tipo, { faltamMin: l.faltamMin, diaVespera: l.diaVespera });
        const textoCli = ext.link ? `${baseCli}\n🔗 ${ext.link}` : baseCli;
        const rc = await csSendGroupText(grupoCli, textoCli, undefined,
          { origem: "cs-reuniao-lembrete-cliente", destino: "cliente" });
        if (!rc.ok) falhas.push({ alvo: `lembrete do cliente (${l.cliente})`, erro: rc.error ?? "o WhatsApp recusou" });
        if (rc.ok) {
          await supabaseAdmin.from("meetings")
            .update(l.tipo === "vespera"
              ? { lembrete_cliente_vespera_em: new Date().toISOString() }
              : { lembrete_cliente_hora_em: new Date().toISOString() })
            .eq("id", l.clientId);
          lembretesEnviados.push(`cliente:${l.cliente}/${l.tipo}`);
        }
      } else {
        lembretesEnviados.push(`(dry) cliente:${l.cliente}/${l.tipo}`);
      }
    }
  }

  // O PORTÃO DO LANÇAMENTO PROGRESSIVO — lido AQUI, antes de qualquer retorno.
  //
  // Ele estava sendo lido só na hora de ofertar, e por isso não aparecia na resposta fora da
  // janela: justamente quando alguém abre o log para conferir se está ligado antes do dia 15.
  // "Não mandou nada" e "está desligado" precisam ser distinguíveis em toda execução.
  const abordagem = await lerAbordagem();

  // ── 2. COBRANÇA DA JANELA ───────────────────────────────────────────────
  if (!janela.aberta) {
    return NextResponse.json({
      ...resultadoDosEnvios(falhas), janela: { ...janela }, abordagem: descrever(abordagem), lembretes: lembretesEnviados,
      cobranca: "fora da janela (dia 15 a 22)",
    });
  }
  // Cobrança é de horário comercial: ninguém marca reunião às 21h de sábado.
  if (!(await isBusinessDay(agora)) || !isBusinessHour(agora)) {
    return NextResponse.json({ ...resultadoDosEnvios(falhas), janela, abordagem: descrever(abordagem), lembretes: lembretesEnviados, cobranca: "fora do expediente" });
  }

  // Uma cobrança por dia. O cron roda de hora em hora por causa dos lembretes; sem este dedup,
  // a mesma lista sairia nove vezes.
  const hojeStr = agora.toISOString().slice(0, 10);
  if (!forcar && !dry) {
    const { data: jaHoje } = await supabaseAdmin.from("cs_outbound")
      .select("id").eq("origem", "cs-reuniao-cobranca").eq("dia", hojeStr).limit(1);
    if (jaHoje?.length) {
      return NextResponse.json({ ...resultadoDosEnvios(falhas), janela, abordagem: descrever(abordagem), lembretes: lembretesEnviados, cobranca: "já cobrado hoje" });
    }
  }

  const { data: clientes } = await supabaseAdmin
    .from("clients")
    .select("id, name, nome_fantasia, assigned_social, service_type, status, whatsapp_group_jid, paused_at, paused_until")
    .or("active.is.null,active.eq.true")
    .eq("agente_ativo", true)
    .neq("status", "onboarding")
    // PAUSA (23/09): cliente pausado não é cobrado por reunião — ver lib/clients/pausa.ts.
    .is("paused_at", null);

  // Reunião mensal é de quem tem acompanhamento. Cliente só de anúncio não entra na roda de
  // social — cobrar reunião dele inventaria pendência.
  const elegiveis = (clientes ?? []).filter((c) =>
    !/\(teste\)/i.test((c.name as string) || "") && !!c.assigned_social);

  const { data: doMes } = await supabaseAdmin
    .from("meetings")
    .select("id, client_id, estado, start_at, proposto_em, proposto_lado, tentativas, ofertado_em, perguntado_social_em, horario_proposto")
    .eq("mes_referencia", janela.mes)
    .eq("meeting_type", "mensal");
  const porCliente = new Map((doMes ?? []).map((m) => [m.client_id as string, m]));

  const ciclo: ClienteCiclo[] = elegiveis.map((c) => {
    const m = porCliente.get(c.id as string);
    return {
      clientId: c.id as string,
      cliente: (c.nome_fantasia as string) || (c.name as string) || "Cliente",
      responsavel: (c.assigned_social as string) || null,
      estado: (m?.estado as ClienteCiclo["estado"]) ?? "pendente",
      quando: (m?.start_at as string) ?? null,
      propostoEm: (m?.proposto_em as string) ?? null,
      tentativas: Number(m?.tentativas ?? 0),
      ofertadoEm: (m?.ofertado_em as string) ?? null,
      perguntadoAoSocialEm: (m?.perguntado_social_em as string) ?? null,
      propostoLado: (m?.proposto_lado as string) ?? null,
    };
  });

  // ── 3. O AGENTE AGE: oferta, reoferta, entrega ao social, cobra ─────────
  //
  // Roberto: "ele pode mandar todo dia oito horas da manhã já perguntando". A oferta sai UMA vez
  // por dia, na primeira rodada da manhã — o cron roda de hora em hora por causa dos lembretes, e
  // sem esta trava o mesmo cliente receberia oferta nove vezes.
  const horaAgora = agora.getHours();
  const podeOfertar = horaAgora >= HORA_OFERTA && horaAgora < HORA_OFERTA + 1;

  const grupoDoCliente = new Map(elegiveis.map((c) => [c.id as string, (c.whatsapp_group_jid as string) || null]));
  const idReuniao = new Map((doMes ?? []).map((m) => [m.client_id as string, m.id as string]));
  const acoes: string[] = [];

  for (const c of ciclo) {
    const acao = decidirAcao(c, janela, instante);
    if (acao.tipo === "nada") continue;

    const grupoCli = grupoDoCliente.get(c.clientId);
    const agoraIso = new Date().toISOString();

    // ── Ofertar / reofertar no grupo do cliente ──────────────────────────
    if (acao.tipo === "ofertar" || acao.tipo === "reofertar") {
      if (!podeOfertar || !grupoCli) continue;
      // Fora do piloto o agente NÃO puxa conversa. O cliente continua no ciclo — ele aparece na
      // cobrança do time normalmente, e alguém marca à mão. O que não acontece é o agente
      // escrever no grupo dele sem estar liberado.
      if (!podeAbordar(abordagem, c.clientId)) {
        acoes.push(`(fora do piloto) ${c.cliente}`);
        continue;
      }
      // Sugere dentro da janela: a reunião deve caber no próprio ciclo sempre que der.
      const opcoes = sugerirHorarios(instante, 2, janela.fecha);
      const texto = textoOfertaTentativa(c.cliente, opcoes.map((o) => o.texto), acao.tentativa);
      if (dry) { acoes.push(`(dry) ofertar#${acao.tentativa} ${c.cliente}`); continue; }

      // GRAVA ANTES DE MANDAR. Sem o registro, amanhã o cliente ainda é "pendente" e leva a mesma
      // oferta de novo. Oferta que não sai é recuperável; a repetida todo dia, no grupo dele, não.
      const gravou = await gravarReuniaoDoCiclo(c.clientId, janela.mes, {
        title: `Reunião mensal — ${c.cliente}`,
        estado: "ofertada",
        // Oferta nova apaga a proposta velha: é o que faz a resposta do cliente ser lida contra ela.
        horario_proposto: null,
        proposto_lado: null,
        responsavel: c.responsavel,
        tentativas: acao.tentativa,
        ofertado_em: agoraIso,
        group_jid: grupoCli,
        // start_at é NOT NULL na tabela: sem horário fechado, marca o fim da janela como
        // provisório. O que diz se a reunião existe é o `estado`, não esta data.
        start_at: `${janela.fecha}T12:00:00-03:00`,
        end_at: `${janela.fecha}T13:00:00-03:00`,
      });
      if (!gravou.id) {
        acoes.push(`FALHA gravar oferta ${c.cliente}: ${gravou.erro}`);
        falhas.push({ alvo: `oferta ao cliente (${c.cliente})`, erro: `não gravou, então não mandei: ${gravou.erro}` });
        continue;
      }

      const r = await csSendGroupText(grupoCli, texto, undefined,
        { origem: "cs-reuniao-oferta", destino: "cliente", clientId: c.clientId });
      if (!r.ok) {
        // Não saiu: desfaz, para a contagem de tentativas não gastar uma oferta que ninguém leu.
        await atualizarReuniao(gravou.id, { estado: c.estado, tentativas: c.tentativas ?? 0, ofertado_em: c.ofertadoEm ?? null });
        acoes.push(`FALHA ofertar ${c.cliente}: ${r.error}`);
        falhas.push({ alvo: `oferta ao cliente (${c.cliente})`, erro: r.error ?? "o WhatsApp recusou" });
        continue;
      }
      acoes.push(`ofertou#${acao.tentativa} ${c.cliente}`);
      await new Promise((r2) => setTimeout(r2, 1500));
      continue;
    }

    // ── Entregar a conversa ao social ────────────────────────────────────
    if (acao.tipo === "passar_pro_social") {
      if (!internalJid) { if (!dry) falhas.push({ alvo: `entrega ao social (${c.cliente})`, erro: SEM_GRUPO_INTERNO }); continue; }
      const m = c.responsavel ? await mencionar(c.responsavel).catch(() => ({ trecho: "", jids: [] as string[] })) : { trecho: "", jids: [] as string[] };
      const texto = textoPassarProSocial(c.cliente, acao.motivo, m.trecho);
      if (dry) { acoes.push(`(dry) passar ${c.cliente}`); continue; }
      const r = await csSendGroupText(internalJid, texto, undefined,
        { origem: "cs-reuniao-entrega", destino: "interno", prioridade: "info" }, m.jids);
      if (!r.ok) falhas.push({ alvo: `entrega ao social (${c.cliente})`, erro: r.error ?? "o WhatsApp recusou" });
      if (r.ok) {
        const id = idReuniao.get(c.clientId);
        if (id) await supabaseAdmin.from("meetings")
          .update({ estado: "pendente", entregue_ao_social_em: agoraIso }).eq("id", id);
        acoes.push(`entregou ao social: ${c.cliente}`);
        await new Promise((r2) => setTimeout(r2, 1200));
      }
      continue;
    }

    // ── Cobrar o social que não respondeu ao horário do cliente ──────────
    if (acao.tipo === "cobrar_social") {
      if (!internalJid) { if (!dry) falhas.push({ alvo: `cobrança ao social (${c.cliente})`, erro: SEM_GRUPO_INTERNO }); continue; }
      const id = idReuniao.get(c.clientId);
      const prop = (doMes ?? []).find((x) => x.client_id === c.clientId)?.horario_proposto as string | undefined;
      const m = c.responsavel ? await mencionar(c.responsavel).catch(() => ({ trecho: "", jids: [] as string[] })) : { trecho: "", jids: [] as string[] };
      const texto = textoCobrarSocial(c.cliente, prop ? extenso(prop) : "o horário pedido", acao.diasEsperando, m.trecho);
      if (dry) { acoes.push(`(dry) cobrar social ${c.cliente}`); continue; }
      const r = await csSendGroupText(internalJid, texto, undefined,
        { origem: "cs-reuniao-cobra-social", destino: "interno", prioridade: "info" }, m.jids);
      if (!r.ok) falhas.push({ alvo: `cobrança ao social (${c.cliente})`, erro: r.error ?? "o WhatsApp recusou" });
      if (r.ok) {
        // Reinicia o relógio: senão a mesma cobrança sairia todo dia até alguém responder.
        if (id) await supabaseAdmin.from("meetings").update({ perguntado_social_em: agoraIso }).eq("id", id);
        acoes.push(`cobrou social: ${c.cliente}`);
        await new Promise((r2) => setTimeout(r2, 1200));
      }
    }
  }

  const cobrancas = montarCobranca(ciclo, janela, instante);
  const postadas: string[] = [];
  for (const c of cobrancas) {
    const m = c.pessoa === "sem responsável"
      ? { trecho: "", jids: [] as string[] }
      : await mencionar(c.pessoa).catch(() => ({ trecho: "", jids: [] as string[] }));
    const texto = textoCobranca(c, janela, m.trecho);
    if (!dry && !internalJid) {
      falhas.push({ alvo: `cobrança de ${c.pessoa}`, erro: SEM_GRUPO_INTERNO });
    } else if (!dry && internalJid) {
      const r = await csSendGroupText(internalJid, texto, undefined,
        { origem: "cs-reuniao-cobranca", destino: "interno", prioridade: "info" }, m.jids);
      if (r.ok) postadas.push(c.pessoa);
      else falhas.push({ alvo: `cobrança de ${c.pessoa}`, erro: r.error ?? "o WhatsApp recusou" });
      await new Promise((r2) => setTimeout(r2, 1200));
    } else {
      postadas.push(`(dry) ${c.pessoa}`);
    }
  }

  return NextResponse.json({
    ...resultadoDosEnvios(falhas),
    janela,
    // Sai no log de toda execução. Sem isto, "o agente não mandou nada" e "o agente está
    // desligado" ficam indistinguíveis — e é assim que se perde uma janela inteira.
    abordagem: descrever(abordagem),
    lembretes: lembretesEnviados,
    cobrancas: cobrancas.map((c) => ({
      pessoa: c.pessoa, pendentes: c.pendentes.length, agendadas: c.agendadas,
      esperando_cliente: c.propostasSemResposta.length, intensidade: c.intensidade,
    })),
    postadas,
    acoes,
    preview: cobrancas[0] ? textoCobranca(cobrancas[0], janela, "") : null,
  });
}
