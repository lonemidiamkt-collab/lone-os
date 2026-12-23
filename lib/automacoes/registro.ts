// lib/automacoes/registro.ts — TODOS os jobs agendados do VPS, um por entrada.
//
// Fonte da verdade do agendamento continua sendo o crontab do servidor (retrato em
// ops/crontab-producao.txt). Isto é o mapa legível dele para a Central de Automações (/automations).
// O teste tests/automacoes-registro.test.ts falha se uma linha do crontab ficar sem entrada aqui.
//
// Mexeu no crontab? Atualize esta lista no mesmo commit e, depois do deploy, regenere o retrato
// (crontab -l > ops/crontab-producao.txt). Enquanto o retrato estiver um passo atrás, o teste
// aceita só as diferenças listadas nele (EM_TRANSICAO).

export { proximaExecucao, proximaDeVarias } from "./cron";

export type Familia =
  | "Clientes (WhatsApp)"
  | "CS / time"
  | "Tráfego"
  | "Criativos"
  | "Prospecção"
  | "Dados e sync"
  | "Infra";

export type Destino =
  | "grupos dos clientes"
  | "grupo do time"
  | "grupo de tráfego"
  | "grupo de vendas"
  | "grupo de cadastro"
  | "admin"
  | "sistema"
  | "prospects";

export const FAMILIAS: Familia[] = [
  "Clientes (WhatsApp)", "CS / time", "Tráfego", "Criativos", "Prospecção", "Dados e sync", "Infra",
];

export interface Automacao {
  /** Nome gravado em automation_runs/automation_settings: o endpoint do cron-call.sh, ou o
   *  CRON_JOB que o script passa. */
  id: string;
  nome: string;
  descricao: string;
  familia: Familia;
  destino: Destino;
  /** UTC, exatamente como no crontab. */
  cron: string;
  /** Linhas extras do crontab para o mesmo job (ex.: task-reminders roda 9h e 10h). */
  cronExtra?: string[];
  agendaBRT: string;
  /** Sem execução com sucesso por mais que isto (e ligado) = "parado". Cobre o fim de semana. */
  maxSilencioHoras: number;
  suportaEnsaio: boolean;
  enviaParaCliente: boolean;
  /** Caminho depois de /api/system/ que o cron chama. Sem endpoint = só roda pelo script. */
  endpoint?: string;
  metodo?: "GET" | "POST";
  /** Cada rota nasceu com um nome de ensaio (dry, dryRun, preview). */
  ensaio?: "dry=1" | "dryRun=1" | "preview=1";
  /** Linha do crontab quando não é cron-call.sh (script + argumentos). */
  comando?: string;
  /** Passa pelo portão do cron-call.sh: liga/desliga funciona e cada execução fica registrada. */
  controlavel: boolean;
}

/** Atalho para as ~65 entradas que o crontab chama via `cron-call.sh <endpoint>`. */
function ep(
  id: string,
  a: Omit<Automacao, "id" | "endpoint" | "metodo" | "controlavel" | "suportaEnsaio" | "enviaParaCliente"> &
    { metodo?: "GET" | "POST"; enviaParaCliente?: boolean },
): Automacao {
  return {
    ...a,
    id,
    endpoint: id,
    metodo: a.metodo ?? "POST",
    controlavel: true,
    suportaEnsaio: !!a.ensaio,
    enviaParaCliente: a.enviaParaCliente ?? false,
  };
}

/** Linhas que chamam um script direto (sem o cron-call.sh) — não registram execução. */
function script(
  id: string,
  a: Omit<Automacao, "id" | "controlavel" | "suportaEnsaio" | "enviaParaCliente" | "ensaio">,
): Automacao {
  return { ...a, id, controlavel: false, suportaEnsaio: false, enviaParaCliente: false };
}

export const AUTOMACOES: Automacao[] = [
  // ── Clientes (WhatsApp) ─────────────────────────────────────────────────────────────────────
  {
    id: "client-messages-monday", nome: "Relatório de segunda aos clientes",
    descricao: "PDF de 7 dias com mensagem personalizada no grupo de cada cliente (só-social recebe a mensagem de início de semana).",
    familia: "Clientes (WhatsApp)", destino: "grupos dos clientes", cron: "0 11 * * 1", agendaBRT: "segunda, 8h",
    maxSilencioHoras: 8 * 24, suportaEnsaio: true, enviaParaCliente: true, controlavel: true,
    endpoint: "client-messages?kind=monday", metodo: "POST", ensaio: "dryRun=1", comando: "client-messages.sh monday",
  },
  // A mensagem de quarta saiu da agenda em 12/12/2026 (Roberto: menos mensagem para o cliente, mais
  // variação). A rota ainda aceita ?kind=wed para um envio à mão.
  {
    id: "client-messages-fri", nome: "Mensagem de suporte de sexta",
    descricao: "Mensagem de fechamento da semana no grupo de cada cliente.",
    familia: "Clientes (WhatsApp)", destino: "grupos dos clientes", cron: "0 11 * * 5", agendaBRT: "sexta, 8h",
    maxSilencioHoras: 8 * 24, suportaEnsaio: true, enviaParaCliente: true, controlavel: true,
    endpoint: "client-messages?kind=fri", metodo: "POST", ensaio: "dryRun=1", comando: "client-messages.sh fri",
  },
  {
    id: "relatorio-mensal", nome: "Relatório do mês fechado",
    descricao: "Dia 1º: confere token da Meta e o ensaio, e só então manda o relatório do mês anterior nos grupos dos clientes.",
    familia: "Clientes (WhatsApp)", destino: "grupos dos clientes", cron: "0 11 1 * *", agendaBRT: "dia 1º de cada mês, 8h",
    maxSilencioHoras: 32 * 24, suportaEnsaio: false, enviaParaCliente: true, controlavel: true,
    comando: "relatorio-mensal.sh",
  },
  ep("monthly-calendar", {
    nome: "Planejamento do próximo mês", descricao: "Pergunta a promoção do mês seguinte e manda o calendário de datas em PDF no grupo de cada cliente.",
    familia: "Clientes (WhatsApp)", destino: "grupos dos clientes", cron: "0 14 20,21,22 * *",
    agendaBRT: "dias 20, 21 e 22, 11h (envia só no dia útil certo)", maxSilencioHoras: 30 * 24, ensaio: "dryRun=1", enviaParaCliente: true,
  }),
  ep("cs-reuniao-mensal", {
    nome: "Reunião mensal com o cliente", descricao: "Lembra o cliente e o time da reunião (véspera e 1h antes) e, do dia 15 ao 22, cobra quem ainda não marcou.",
    familia: "Clientes (WhatsApp)", destino: "grupos dos clientes", cron: "0 11-20 * * 1-5",
    agendaBRT: "seg a sex, de hora em hora das 8h às 17h", maxSilencioHoras: 65, ensaio: "dry=1", enviaParaCliente: true,
  }),
  // NASCE DESLIGADO (migration 20260924213000 grava enabled=false). A rota ainda exige o job ligado
  // de propósito: sem linha na Central, ela não manda nada.
  ep("cs-nps", {
    nome: "NPS depois da reunião",
    descricao: "Depois de uma reunião marcada como realizada, pergunta ao cliente no grupo dele a nota de 0 a 10 (e \"o que faria virar 10?\" quando a nota é até 8). A nota entra na saúde do cliente.",
    familia: "Clientes (WhatsApp)", destino: "grupos dos clientes", cron: "15 12-20 * * 1-5",
    agendaBRT: "seg a sex, de hora em hora das 9h15 às 17h15", maxSilencioHoras: 66, ensaio: "dry=1", enviaParaCliente: true,
  }),

  // ── CS / time ───────────────────────────────────────────────────────────────────────────────
  // cs-manha substituiu cs-bom-dia + cs-postagem + cs-pendencias + cs-setup; cs-risco-semanal
  // substituiu cs-esfriando + cs-risco (set/2026). As rotas antigas seguem chamáveis, fora do cron.
  ep("cs-manha", {
    nome: "Resumo da manhã", descricao: "Uma mensagem só no grupo interno: bom-dia, postagem do dia, sugestões pendentes e setup dos clientes novos.",
    familia: "CS / time", destino: "grupo do time", cron: "0 11 * * 1-5", agendaBRT: "seg a sex, 8h", maxSilencioHoras: 74, ensaio: "dry=1",
  }),
  ep("cs-datas", {
    nome: "Radar de datas comemorativas", descricao: "Cruza as datas dos próximos dias com o ramo de cada cliente e sugere uma ideia de post.",
    familia: "CS / time", destino: "grupo do time", cron: "30 11 * * 1", agendaBRT: "segunda, 8h30", maxSilencioHoras: 8 * 24, ensaio: "preview=1",
  }),
  ep("task-reminders", {
    nome: "Cobrança de tarefas", descricao: "Cobra no grupo da equipe as tarefas da véspera, do dia e as atrasadas, em dia útil. No máximo um PDF por pessoa por dia: a rodada das 10h só repete para quem não recebeu às 9h.",
    familia: "CS / time", destino: "grupo do time", cron: "0 12 * * *", cronExtra: ["0 13 * * *"],
    // O crontab chama todo dia; sábado, domingo e feriado a rota responde "fora de dia útil" sem enviar.
    agendaBRT: "dia útil, 9h (10h repescagem)", maxSilencioHoras: 26, ensaio: "preview=1",
  }),
  ep("cs-eventos", {
    nome: "Datas e promoções dos clientes", descricao: "Avisa o time das datas que o cliente marcou, faltando ~5 e ~2 dias.",
    familia: "CS / time", destino: "grupo do time", cron: "0 12 * * *", agendaBRT: "todo dia, 9h", maxSilencioHoras: 26,
  }),
  ep("cs-roteiro-semanal", {
    nome: "Roteiros da semana", descricao: "Gera roteiros de vídeo em PDF para parte da carteira (rodízio) e manda pro social gravar.",
    familia: "CS / time", destino: "grupo do time", cron: "0 12 * * 1", agendaBRT: "segunda, 9h", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  ep("cs-risco-semanal", {
    nome: "Clientes pedindo atenção", descricao: "Clientes em risco, em atenção ou que esfriaram, numa seção por responsável e com o porquê de cada um.",
    familia: "CS / time", destino: "grupo do time", cron: "30 12 * * 1", agendaBRT: "segunda, 9h30", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  // 26/10/2026 (semana 1 do plano de agentes): regra aprendida só vale com ok de gestor. As das rotinas de
  // domingo esperam este resumo; proposta sem resposta em 14 dias é descartada aqui.
  ep("regras-propostas", {
    nome: "Regras esperando ok", descricao: "Uma mensagem no grupo do time com as regras que o Loninho aprendeu na semana e ainda não valem, cada uma com o código para salvar (ok a1b2) ou descartar. Descarta as que passaram 14 dias sem resposta.",
    familia: "CS / time", destino: "grupo do time", cron: "15 13 * * 1", agendaBRT: "segunda, 10h15", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  // Leva 7D (N31). NASCE DESLIGADO (migration 20260926120000 grava enabled=false) e a rota exige o job
  // ligado explicitamente: sem linha na Central, não manda nada.
  ep("revisao-semanal", {
    nome: "Revisão semanal de operação (PDF)",
    descricao: "A semana que fechou numa folha: posts planejados × no ar × registrados, atrasos, reuniões e as pendências de cada responsável. PDF no grupo interno com legenda curta.",
    familia: "CS / time", destino: "grupo do time", cron: "15 12 * * 1", agendaBRT: "segunda, 9h15", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  ep("cs-autoavaliacao", {
    nome: "Acurácia do agente", descricao: "Mede quantas sugestões do agente o time aprovou ou recusou nos últimos 7 dias.",
    familia: "CS / time", destino: "grupo do time", cron: "0 13 * * 1", agendaBRT: "segunda, 10h", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  ep("cs-vigilancia", {
    nome: "Vigilância de fluxo", descricao: "Acompanha o caminho de cada post (pauta → designer → aprovação) e cobra no grupo o card que travou.",
    familia: "CS / time", destino: "grupo do time", cron: "0 13,16,19 * * 1-5", agendaBRT: "seg a sex, 10h, 13h e 16h", maxSilencioHoras: 68,
  }),
  ep("cs-saude", {
    nome: "Postagem no Instagram por pessoa", descricao: "Quem está sem postar (lido no Instagram, nunca no quadro) e o que falta no cadastro do Instagram, um PDF por responsável. Risco de cliente não é daqui: sai só no aviso de segunda das 9h30, pela nota de saúde.",
    familia: "CS / time", destino: "grupo do time", cron: "0 14 * * 1", agendaBRT: "segunda, 11h", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  // 12/12/2026 (Roberto): aviso informativo e pedido de decisão não saem mais soltos nos grupos da equipe
  // e de artes — vão para a fila (lib/avisos-time/porta.ts) e saem juntos neste PDF.
  ep("cerebro-fichas", {
    nome: "Cérebro do cliente (fichas)",
    descricao: "Monta a ficha de cada cliente ativo (contrato, proibições, regras, contato, voz, ofertas, visual, estratégia, reuniões e aprendizados) e grava uma versão nova quando algo mudou. Lista os clientes com a ficha sem revisão de pessoa há mais de 60 dias. Não manda mensagem para ninguém.",
    familia: "Dados e sync", destino: "sistema", cron: "0 9 * * *",
    agendaBRT: "todo dia, 6h", maxSilencioHoras: 2 * 24, ensaio: "dry=1",
  }),
  ep("boletim-time", {
    nome: "Boletim do time (PDF)",
    descricao: "Junta num PDF por grupo o que ficou na fila desde o último boletim: primeiro os pedidos que pedem decisão, com o código para responder \"ok a1b2\", depois os avisos. Só sai quando há algo na fila. Urgente não espera: sai na hora em texto, com teto por dia. Liga com agency_settings.avisos_time_modo = boletim (nasce desligado); qualquer outro valor volta ao texto de sempre.",
    familia: "CS / time", destino: "grupo do time", cron: "0 11,14,17,20 * * 1-5",
    agendaBRT: "seg a sex, 8h, 11h, 14h e 17h", maxSilencioHoras: 4 * 24, ensaio: "dry=1",
  }),
  ep("cs-sem-resposta", {
    nome: "Cliente sem resposta", descricao: "Avisa o time quando um cliente perguntou no grupo e ninguém respondeu dentro do prazo.",
    familia: "CS / time", destino: "grupo do time", cron: "*/15 11-20 * * 1-5",
    agendaBRT: "seg a sex, a cada 15 min das 8h às 17h45", maxSilencioHoras: 64, ensaio: "dry=1",
  }),
  // 21/10/2026 (auditoria de erro recuperável, 5.10): a falha da IA não some mais com a mensagem.
  ep("cs-nao-lidas", {
    nome: "Mensagens de cliente não lidas",
    descricao: "Relê a mensagem de cliente que a IA não conseguiu ler na hora (a sugestão nasce quando a IA volta) e avisa o time quando um grupo fica com mensagem sem leitura. Depois de 48h, pede pra ler à mão.",
    familia: "CS / time", destino: "grupo do time", cron: "*/15 * * * *",
    agendaBRT: "a cada 15 min, o dia todo (avisos só das 8h às 20h)", maxSilencioHoras: 2, ensaio: "dry=1",
  }),
  ep("cs-pauta", {
    nome: "Pauta da semana seguinte", descricao: "Propõe a pauta da próxima semana por cliente; o time responde \"ok\" e os cards nascem no board.",
    familia: "CS / time", destino: "grupo do time", cron: "0 17 * * 5", agendaBRT: "sexta, 14h", maxSilencioHoras: 8 * 24, ensaio: "preview=1",
  }),
  ep("cs-vespera", {
    nome: "Véspera de postagem", descricao: "Na tarde anterior a um dia de post, cobra a arte (e o roteiro, se for vídeo) de amanhã.",
    familia: "CS / time", destino: "grupo do time", cron: "0 19 * * 0,2,4", agendaBRT: "dom, ter e qui, 16h", maxSilencioHoras: 74, ensaio: "preview=1",
  }),
  ep("cs-raio-x", {
    nome: "Raio-X do gestor", descricao: "Gargalo do fluxo (lead time, prazo) e cards travados por social.",
    familia: "CS / time", destino: "grupo do time", cron: "0 19 * * 5", agendaBRT: "sexta, 16h", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  ep("cs-relatorio", {
    nome: "Relatório semanal de entregas", descricao: "Resumo das entregas da semana, do que está em produção e do que foi publicado.",
    familia: "CS / time", destino: "grupo do time", cron: "0 20 * * 5", agendaBRT: "sexta, 17h", maxSilencioHoras: 8 * 24, ensaio: "preview=1",
  }),
  ep("team-weekly", {
    nome: "Produção do time (PDF)", descricao: "PDF com entregas por designer, publicações por social e a rotina do tráfego na semana.",
    familia: "CS / time", destino: "grupo do time", cron: "30 20 * * 5", agendaBRT: "sexta, 17h30", maxSilencioHoras: 8 * 24, ensaio: "preview=1",
  }),
  ep("cs-desempenho", {
    nome: "Desempenho da semana (PDF)", descricao: "Um PDF com o desempenho de cada pessoa pela métrica da própria função, no grupo administrativo.",
    familia: "CS / time", destino: "admin", cron: "0 21 * * 5", agendaBRT: "sexta, 18h", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  ep("cs-conferir-postagem", {
    nome: "Conferência de postagem", descricao: "Confere no Instagram quem postou de verdade e resume no grupo quem faltou, com o dono.",
    familia: "CS / time", destino: "grupo do time", cron: "0 22 * * 1,3,5", agendaBRT: "seg, qua e sex, 19h", maxSilencioHoras: 74, ensaio: "dryRun=1",
  }),
  ep("followup", {
    nome: "Follow-up de clientes parados", descricao: "Cria notificação para o responsável quando um cliente fica 10+ dias sem interação registrada.",
    familia: "CS / time", destino: "sistema", cron: "0 8 * * *", agendaBRT: "todo dia, 5h", maxSilencioHoras: 26, metodo: "GET",
  }),
  ep("holiday-alert", {
    nome: "Feriados do próximo mês", descricao: "Avisa designers, social e gestão (sino + e-mail) dos feriados do mês seguinte.",
    familia: "CS / time", destino: "sistema", cron: "0 9 20 * *", agendaBRT: "dia 20 de cada mês, 6h", maxSilencioHoras: 32 * 24,
  }),

  // ── Tráfego ─────────────────────────────────────────────────────────────────────────────────
  ep("defense-scan", {
    nome: "Defesa Ativa (varredura)", descricao: "Compara as métricas Meta de cada conta com a média de 7 dias e grava os alertas de anomalia.",
    familia: "Tráfego", destino: "sistema", cron: "*/15 * * * *", agendaBRT: "a cada 15 min, o dia todo", maxSilencioHoras: 2,
  }),
  ep("meta-granular", {
    nome: "Coleta por campanha e anúncio", descricao: "Grava o desempenho por campanha, conjunto e anúncio (e os criativos que gastaram) dos últimos dias.",
    familia: "Tráfego", destino: "sistema", cron: "0 10 * * 1-5", agendaBRT: "seg a sex, 7h", maxSilencioHoras: 74, ensaio: "dry=1",
  }),
  {
    id: "diagnostico-mensal", nome: "Diagnóstico mensal dos clientes",
    descricao: "Dia 1º: um PDF por cliente com tráfego (nota, anúncios, Instagram, conteúdo e plano de ação) do mês fechado, no grupo de tráfego, mais o placar da carteira.",
    familia: "Tráfego", destino: "grupo de tráfego", cron: "0 12 1 * *", agendaBRT: "dia 1º de cada mês, 9h",
    maxSilencioHoras: 32 * 24, suportaEnsaio: false, enviaParaCliente: false, controlavel: true,
    comando: "diagnostico-mensal.sh",
  },
  ep("traffic-diagnostico", {
    nome: "Diagnóstico diário das contas", descricao: "PDF com o que quebrou em cada conta, ordenado pelo tamanho do estrago, no grupo de tráfego.",
    familia: "Tráfego", destino: "grupo de tráfego", cron: "0 11 * * 1-5", agendaBRT: "seg a sex, 8h", maxSilencioHoras: 74, ensaio: "dry=1",
  }),
  ep("budget-digest", {
    nome: "Saldos das contas Meta", descricao: "Atualiza os saldos e manda o resumo de verba de cada conta no grupo de tráfego.",
    familia: "Tráfego", destino: "grupo de tráfego", cron: "0 11 * * 1,3,5", agendaBRT: "seg, qua e sex, 8h", maxSilencioHoras: 74, ensaio: "dryRun=1",
  }),
  ep("sync-saldos", {
    nome: "Saldo das contas (2 em 2h)", descricao: "Lê saldo e gasto na Meta e avisa na hora a conta que cruzou o limite (no máximo 1 aviso por conta/dia). Ensaio sincroniza sem avisar.",
    familia: "Tráfego", destino: "grupo de tráfego", cron: "0 11-23/2 * * *", agendaBRT: "todo dia, de 2 em 2h das 8h às 20h", maxSilencioHoras: 14, ensaio: "dry=1",
  }),
  ep("urgent-alerts", {
    nome: "Alertas urgentes de tráfego", descricao: "Só sai se houver conta com erro, verba zerada ou anúncios parados.",
    familia: "Tráfego", destino: "grupo de tráfego", cron: "0 11 * * 2,4", agendaBRT: "ter e qui, 8h", maxSilencioHoras: 122, ensaio: "dryRun=1",
  }),
  ep("traffic-brief-segunda", {
    nome: "Brief de segunda do tráfego", descricao: "Monta e grava o brief da semana (5 linhas por conta + uma proposta); vai ao WhatsApp quando a sombra for aprovada.",
    familia: "Tráfego", destino: "grupo de tráfego", cron: "5 11 * * 1", agendaBRT: "segunda, 8h05", maxSilencioHoras: 8 * 24,
  }),
  ep("alerta-queda", {
    nome: "Alerta de queda de resultado", descricao: "Avisa o grupo de tráfego das quedas críticas das últimas 24h, uma linha por cliente.",
    familia: "Tráfego", destino: "grupo de tráfego", cron: "30 12 * * 1-5", agendaBRT: "seg a sex, 9h30", maxSilencioHoras: 74, ensaio: "dry=1",
  }),
  ep("status-clientes", {
    nome: "Status dos clientes pelo resultado", descricao: "Recalcula o status do kanban de cada cliente de anúncio pelo CPL dos últimos 7 dias.",
    familia: "Tráfego", destino: "grupo de tráfego", cron: "0 12 * * 5", agendaBRT: "sexta, 9h", maxSilencioHoras: 8 * 24, ensaio: "preview=1",
  }),
  // 05/10/2026, a pedido do Roberto: o comparativo de "quem melhorou e quem piorou" fixo toda segunda.
  ep("destaques-trafego", {
    nome: "Destaques do tráfego (PDF)", descricao: "Semana fechada contra a anterior: quem teve mais conversas com custo menor, quem teve menos com custo maior, e quem parou de gastar.",
    familia: "Tráfego", destino: "grupo de tráfego", cron: "0 14 * * 1", agendaBRT: "segunda, 11h", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  ep("traffic-policy", {
    nome: "Política de tráfego por cliente", descricao: "Deriva a meta de custo de cada cliente da mediana do próprio histórico.",
    familia: "Tráfego", destino: "sistema", cron: "0 9 1 * *", agendaBRT: "dia 1º de cada mês, 6h", maxSilencioHoras: 32 * 24, ensaio: "dry=1",
  }),
  // Leva 7A (N1). NASCE DESLIGADO (migração 20260925120000 grava enabled=false): manda no grupo de tráfego.
  // Avisos falados v2 (05/10/2026): acompanha as contas paradas e mede quanto tempo levam pra voltar.
  // Desligar aqui também CALA a voz dos avisos de tráfego (lib/avisos/trafego-server.ts).
  ep("avisos-falados", {
    nome: "Avisos falados de tráfego", descricao: "De 15 em 15 min em dia útil: confere se as contas que pararam voltaram a rodar (a medição da voz). Desligado = a voz dos avisos de tráfego fica calada; o aviso continua no sino.",
    familia: "Tráfego", destino: "sistema", cron: "*/15 11-20 * * 1-5", agendaBRT: "dia útil, de 15 em 15 min, das 8h às 18h", maxSilencioHoras: 66,
  }),
  ep("vigia-entrega", {
    nome: "Vigia de entrega da conta", descricao: "Às 11h: conta ativa que vinha gastando e não gastou nada hoje — uma mensagem no grupo de tráfego marcando o gestor de cada conta.",
    familia: "Tráfego", destino: "grupo de tráfego", cron: "5 14 * * *", agendaBRT: "todo dia, 11h05", maxSilencioHoras: 26, ensaio: "dry=1",
  }),
  // 25/10/2026 (etapa 1 do plano de tráfego): conversa zerada com gasto seguindo (Reformar, 22–25/10) e verba
  // do mês acabando. Calibrado com 30 dias por hora: ~4 episódios em 17 dias. Regras em lib/traffic/alarmes.
  ep("alarmes-trafego", {
    nome: "Alarmes de conversa e verba", descricao: "De 2 em 2h: conta com campanha de mensagem gastando sem receber conversa (WhatsApp do anúncio caiu?) e verba do mês que acaba em até 3 dias ou já acabou. Uma mensagem no grupo de tráfego marcando o gestor, mais a voz. Ensaio mostra o que sairia.",
    familia: "Tráfego", destino: "grupo de tráfego", cron: "5 11-23/2 * * *", agendaBRT: "todo dia, de 2 em 2h das 8h05 às 20h05", maxSilencioHoras: 14, ensaio: "dry=1",
  }),
  // Leva 7A (N2): o retrato diário de status e orçamento de campanhas e conjuntos. Só grava.
  ep("estado-campanhas", {
    nome: "Retrato diário das campanhas", descricao: "Grava status e orçamento de cada campanha e conjunto logo depois da meia-noite — é o que a aba \"O que mudou\" compara.",
    familia: "Tráfego", destino: "sistema", cron: "10 3 * * *", agendaBRT: "todo dia, 0h10", maxSilencioHoras: 26, ensaio: "dry=1",
  }),

  // ── Criativos ───────────────────────────────────────────────────────────────────────────────
  ep("creative-health", {
    nome: "Saúde dos criativos", descricao: "Avalia cada criativo que gastou nos últimos 21 dias (fadiga, vencedor). Só grava, não avisa.",
    familia: "Criativos", destino: "sistema", cron: "20 10 * * 1-5", agendaBRT: "seg a sex, 7h20", maxSilencioHoras: 74,
  }),
  ep("creative-atributos", {
    nome: "Atributos dos criativos", descricao: "Extrai os atributos dos anúncios que ainda não têm, começando por quem gastou mais.",
    familia: "Criativos", destino: "sistema", cron: "30 10 * * 1-5", agendaBRT: "seg a sex, 7h30", maxSilencioHoras: 74,
  }),
  ep("creative-casar", {
    nome: "Casar anúncio com arte", descricao: "Liga cada anúncio à arte entregue do mesmo cliente pela semelhança da imagem.",
    familia: "Criativos", destino: "sistema", cron: "35 10 * * 1-5", agendaBRT: "seg a sex, 7h35", maxSilencioHoras: 74,
  }),
  ep("creative-vencedores", {
    nome: "Análise dos vencedores", descricao: "Para cada criativo vencedor: hipóteses, 2 variações e roteiro. Usa IA; só grava.",
    familia: "Criativos", destino: "sistema", cron: "40 10 * * 1-5", agendaBRT: "seg a sex, 7h40", maxSilencioHoras: 74,
  }),
  ep("creative-medir", {
    nome: "Medir variações", descricao: "Compara cada variação no ar com o anúncio original e registra se a hipótese se confirmou.",
    familia: "Criativos", destino: "sistema", cron: "45 10 * * 1-5", agendaBRT: "seg a sex, 7h45", maxSilencioHoras: 74,
  }),
  ep("creative-social", {
    nome: "Vencedor vira pauta orgânica", descricao: "Transforma o vencedor do tráfego em 3 pautas no Radar para quem também tem social.",
    familia: "Criativos", destino: "sistema", cron: "50 10 * * 1-5", agendaBRT: "seg a sex, 7h50", maxSilencioHoras: 74,
  }),
  ep("creative-estilo", {
    nome: "Estilo visual dos clientes", descricao: "Lê o estilo visual de cada cliente a partir das artes entregues.",
    familia: "Criativos", destino: "sistema", cron: "55 10 * * 1-5", agendaBRT: "seg a sex, 7h55", maxSilencioHoras: 74,
  }),
  ep("radar-coleta", {
    nome: "Trend Radar — coleta", descricao: "Lê os perfis monitorados de cada nicho (os lidos há mais tempo primeiro, até o limite da Meta) e separa o conteúdo que performou acima do normal.",
    familia: "Criativos", destino: "sistema", cron: "0 9 * * *", agendaBRT: "todo dia, 6h (cerca de 30 perfis por dia, até o limite da Meta)", maxSilencioHoras: 2 * 24, ensaio: "dry=1",
  }),
  ep("radar-inteligencia", {
    nome: "Trend Radar — pautas", descricao: "Entende os destaques com IA, agrupa o que virou tendência e transforma em pauta por nicho.",
    familia: "Criativos", destino: "sistema", cron: "30 9 * * 1", agendaBRT: "segunda, 6h30", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  ep("radar-descoberta", {
    nome: "Trend Radar — descoberta", descricao: "Procura perfis novos no mercado para o Radar acompanhar (varredura funda no dia 1º).",
    familia: "Criativos", destino: "sistema", cron: "0 8 * * 1", cronExtra: ["0 7 1 * *"],
    agendaBRT: "segunda, 5h, e dia 1º, 4h", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),

  // ── Prospecção ──────────────────────────────────────────────────────────────────────────────
  // SDR (Piloto Rafaela) DESLIGADO em 17/10/2026 por decisão do Roberto: as 7 rotinas prospect-* saíram
  // do crontab e daqui. As rotas continuam no código (app/api/system/prospect-*) para religar, se um dia.
  ep("crm-followups", {
    nome: "Follow-up do comercial", descricao: "A lista do Comercial → Hoje (toque da régua, retomada, contato marcado, negociação esfriando) vira uma mensagem no grupo de vendas e uma notificação no sino. Sem valor.",
    familia: "Prospecção", destino: "grupo de vendas", cron: "0 11 * * 1-5", agendaBRT: "seg a sex, 8h", maxSilencioHoras: 74, ensaio: "dry=1",
  }),
  ep("crm-lead-novo", {
    nome: "Lead do site sem resposta", descricao: "Lead que chegou pelo formulário do site e ficou 1 hora sem resposta vira um lembrete (sino + grupo de vendas, sem valor). Uma vez por lead.",
    familia: "Prospecção", destino: "grupo de vendas", cron: "*/15 11-23 * * 1-6", agendaBRT: "seg a sáb, a cada 15 min das 8h às 20h45", maxSilencioHoras: 50, ensaio: "dry=1",
  }),
  ep("crm-meta", {
    nome: "Cobrança da meta do comercial", descricao: "No máximo 1 aviso por dia: segunda (resumo da semana), ritmo abaixo do necessário por 3 dias úteis ou projeção abaixo de 80% no dia 10/20. Números no sino; WhatsApp do dono sem valor.",
    familia: "Prospecção", destino: "admin", cron: "5 11 * * 1-5", agendaBRT: "seg a sex, 8h05", maxSilencioHoras: 74, ensaio: "dry=1",
  }),
  ep("crm-reunioes", {
    nome: "Lembretes das reuniões de venda", descricao: "Reunião de venda marcada no Comercial: lembrete no grupo de vendas e no sino na véspera (a partir das 9h) e 1 hora antes, com o link do Meet ou o endereço. Uma vez cada.",
    familia: "Prospecção", destino: "grupo de vendas", cron: "*/15 10-23 * * *", agendaBRT: "todo dia, a cada 15 min das 7h às 20h45", maxSilencioHoras: 26, ensaio: "dry=1",
  }),
  ep("crm-relatorio-mensal", {
    nome: "Relatório mensal de vendas", descricao: "No 1º dia útil do mês, o PDF do mês que fechou (vendas, oportunidades → contrato, funil, origem, perdas, ritmo do time, Rota e o que vem) no grupo de vendas, sem valor; a versão com valores vai só para o WhatsApp do Roberto. Uma vez por mês.",
    familia: "Prospecção", destino: "grupo de vendas", cron: "0 11 1-5 * *", agendaBRT: "dias 1 a 5, 8h (envia só no 1º dia útil)", maxSilencioHoras: 28 * 24, ensaio: "dry=1",
  }),
  ep("receita-vigia", {
    nome: "Vigia de CNPJ na Receita",
    descricao: "Consulta na Receita o CNPJ de cada cliente ativo, atualiza porte, atividade e situação, completa número e endereço vazios (só quando bate com o CNPJ) e avisa no sino quando um CNPJ passa a constar baixado ou inapto — a empresa pode ter fechado com a ficha ainda ativa.",
    familia: "Dados e sync", destino: "admin", cron: "0 13 2 * *", agendaBRT: "dia 2 de cada mês, 10h", maxSilencioHoras: 31 * 24 + 48, ensaio: "dry=1",
  }),
  ep("crm-ligar-cadastros", {
    nome: "Cadastro ligado ao funil", descricao: "Liga o cadastro do Lone OS (link de cadastro) ao lead de mesmo nome no Comercial quando o par é único, e avisa uma vez cada rascunho pendente que parece duplicado de um cadastro já preenchido. Não muda etapa nem apaga nada. A ligação também acontece na hora em que o cadastro é criado ou preenchido.",
    familia: "Prospecção", destino: "admin", cron: "0 12 * * *", agendaBRT: "todo dia, 9h", maxSilencioHoras: 72, ensaio: "dry=1",
  }),
  ep("crm-rota", {
    nome: "Visitas da rota no funil", descricao: "Loja marcada como visitada no app da Rota de Prospecção vira lead em Contato feito (régua contando do dia da visita) e vai para o grupo de vendas com o WhatsApp. Revisita entra no histórico.",
    familia: "Prospecção", destino: "grupo de vendas", cron: "*/30 11-23 * * *", agendaBRT: "todo dia, a cada 30 min das 8h às 20h30", maxSilencioHoras: 26, ensaio: "dry=1",
  }),

  // ── Dados e sync ────────────────────────────────────────────────────────────────────────────
  ep("crm-ancora-sincronia", {
    nome: "Âncora ligado ao cliente", descricao: "Cliente que se cadastrou no Âncora pelo link do Lone OS ganha a conexão de CRM (relatório e aba Atendimento e vendas no portal) sem esperar a segunda. Sem WhatsApp conectado lá, a conexão nasce pausada e volta sozinha quando ele conecta. Pausa feita pelo time não é desfeita.",
    familia: "Dados e sync", destino: "sistema", cron: "*/15 * * * *", agendaBRT: "a cada 15 min", maxSilencioHoras: 3, ensaio: "dry=1",
  }),
  ep("historico-cliente", {
    nome: "Histórico operacional", descricao: "Varre o banco e registra no histórico de cada cliente os fatos da operação (post publicado, entrega, etc.).",
    familia: "Dados e sync", destino: "sistema", cron: "0 * * * *", agendaBRT: "de hora em hora", maxSilencioHoras: 3, ensaio: "dry=1",
  }),
  ep("priority-recalcular", {
    nome: "Feed de prioridades", descricao: "Recalcula o \"O que precisa de você hoje\" a partir de todas as fontes.",
    familia: "Dados e sync", destino: "sistema", cron: "10 10-23 * * *", agendaBRT: "todo dia, de hora em hora das 7h10 às 20h10", maxSilencioHoras: 13,
  }),
  ep("ig-snapshots", {
    nome: "Relatórios de Instagram", descricao: "Pré-gera os relatórios de Instagram (semana e mês) de cada cliente para o portal não bater na Meta ao vivo.",
    familia: "Dados e sync", destino: "sistema", cron: "0 6,15 * * *", agendaBRT: "todo dia, 3h e 12h", maxSilencioHoras: 26,
  }),
  ep("google-sync", {
    nome: "Números do Google (Ads e Perfil da Empresa)", descricao: "Lê o Google Ads e o Perfil da Empresa (ligações, rotas, visitas ao site) de cada cliente vinculado e grava dia a dia para os relatórios e a aba Google do portal.",
    familia: "Dados e sync", destino: "sistema", cron: "0 10 * * *", agendaBRT: "todo dia, 7h", maxSilencioHoras: 26, ensaio: "dry=1",
  }),
  // 18/12/2026: descoberta de integrações por cliente (lib/integracoes/). Antes do google-sync das 7h: liga sozinho só o
  // casamento forte, único e livre (com registro e "desfazer" em Sistema › Integrações › Por cliente); o resto é sugestão.
  ep("integracoes-descoberta", {
    nome: "Procura de integrações dos clientes", descricao: "Olha o que a Lone já acessa (contas de anúncio e Instagram da Meta, Google Ads, Perfil da Empresa, Analytics, grupos do WhatsApp) e liga em cada cliente o que é certo; o que é dúvida vira sugestão na tela Integrações › Por cliente.",
    familia: "Dados e sync", destino: "sistema", cron: "50 9 * * *", agendaBRT: "todo dia, 6h50", maxSilencioHoras: 26, ensaio: "dry=1",
  }),
  ep("social-agendados", {
    nome: "Posts programados na Meta", descricao: "Lê os posts programados na Página de cada cliente (o time programa Facebook e Instagram juntos no Business Suite), mostra no mapa da semana e na agenda e, passada a hora, confere se saíram. O que não saiu no Instagram avisa o social do cliente e a administração. Só lê: não publica nem altera nada na Meta.",
    familia: "Dados e sync", destino: "sistema", cron: "*/30 * * * *", agendaBRT: "a cada 30 min", maxSilencioHoras: 3, ensaio: "dry=1",
  }),
  ep("banco-artes", {
    nome: "Banco de artes aprovadas", descricao: "Guarda no banco de cada cliente a arte final de todo card aprovado ou publicado, com tema, formato e legenda. É o contexto para o time e, depois, para a IA de imagem. Não depende do card: card apagado não leva a arte junto. Só grava no Lone OS.",
    familia: "Dados e sync", destino: "sistema", cron: "15 * * * *", agendaBRT: "de hora em hora, aos 15 min", maxSilencioHoras: 3, ensaio: "dry=1",
  }),
  ep("ajustes", {
    nome: "Ajustes de arte contados", descricao: "Traz para o registro da entrega todo ajuste pedido numa arte (do social, do cliente ou do CS) e dá categoria e causa, pela IA, ao que ninguém classificou na hora. É o que mostra ao social o que mais volta em cada cliente e alimenta a qualidade da entrega. Só grava no Lone OS.",
    familia: "Dados e sync", destino: "sistema", cron: "20,50 * * * *", agendaBRT: "a cada 30 min", maxSilencioHoras: 2, ensaio: "dry=1",
  }),
  ep("programador-vigia", {
    nome: "Vigia do Programador", descricao: "Confere se a fila do Programador (os posts que o Lone OS publica sozinho no Facebook e no Instagram) está rodando. Se parou com post para sair, avisa a gestão no sininho e no grupo interno, uma vez por hora. Também avisa o social quando um post programado precisa ser reconfirmado porque a arte ou a legenda do card mudou, e, nos clientes com “pré-programar ao aprovar” ligado, deixa sugerida a programação do card que o cliente aprovou. Não publica nada: sugerido só sai depois que o social confirma.",
    familia: "Dados e sync", destino: "sistema", cron: "*/5 * * * *", agendaBRT: "a cada 5 min", maxSilencioHoras: 2, ensaio: "dry=1",
  }),
  ep("sync-posts", {
    nome: "Postagens do mês + No ar", descricao: "Recalcula posts do mês e último post de cada cliente a partir do Instagram real, e fecha como \"No ar\" o card planejado que casou com um post real (mesmo cliente, ±1 dia, mesmo formato primeiro).",
    familia: "Dados e sync", destino: "sistema", cron: "30 9 * * *", agendaBRT: "todo dia, 6h30", maxSilencioHoras: 26, ensaio: "dry=1",
  }),
  // Leva 7D (N33): o histórico das metas. Só grava — não manda mensagem.
  ep("metas-fechamento", {
    nome: "Fechamento do mês das metas", descricao: "Calcula cada meta de Metas & OKRs sobre o mês que acabou, da fonte, e grava o histórico (valor, alvo do trimestre e status).",
    familia: "Dados e sync", destino: "sistema", cron: "0 10 1 * *", agendaBRT: "dia 1º de cada mês, 7h", maxSilencioHoras: 32 * 24, ensaio: "dry=1",
  }),
  ep("warmup-snapshots", {
    nome: "Aquecer relatórios públicos", descricao: "Gera o cache dos relatórios públicos (semana, 2 semanas, mês) de quem tem link ativo.",
    familia: "Dados e sync", destino: "sistema", cron: "40 9 * * *", agendaBRT: "todo dia, 6h40", maxSilencioHoras: 26,
  }),
  ep("contratos-d4sign", {
    nome: "Contrato assinado (D4Sign)", descricao: "Confere o cofre dos contratos na D4Sign: o que o webhook não trouxe (assinatura nova, contrato que fechou) vira mensagem no grupo de cadastro — \"✍️ Cliente X: assinado por A · falta B\" ou \"✅ Cliente X assinou o contrato em dd/mm\", cada uma uma vez — e a data entra no contrato e na ficha. Conhece os contratos que esperam assinatura (base do aviso da manhã). Sem a chave da D4Sign, só registra que está desligado.",
    familia: "Dados e sync", destino: "grupo de cadastro", cron: "15 11-23 * * *", agendaBRT: "todo dia, de hora em hora das 8h15 às 20h15 (relê até 3 contratos por vez: a D4Sign responde a 10 chamadas por hora)", maxSilencioHoras: 14, ensaio: "dry=1",
  }),
  ep("contratos-d4sign-pendentes", {
    nome: "Entrada de clientes (o que está parado)", descricao: "Dia útil de manhã, UMA mensagem no grupo de cadastro com cada cliente novo parado e onde: contrato enviado há 3 dias ou mais sem todas as assinaturas (quem falta e há quantos dias), cadastro preenchido esperando aprovação e link de cadastro sem preencher. Sem nada parado, nada sai. Relê na D4Sign os contratos antes de escrever.",
    familia: "Dados e sync", destino: "grupo de cadastro", cron: "30 11 * * 1-5", agendaBRT: "seg a sex, 8h30", maxSilencioHoras: 74, ensaio: "dry=1",
  }),
  ep("contratos-d4sign-arquivo", {
    nome: "Arquivo de contratos (D4Sign)", descricao: "De madrugada, traz da D4Sign o PDF assinado de cada contrato finalizado nos cofres de contrato e guarda no Lone OS: é o que aparece em Contratos › Arquivo por mês, para ver e baixar (um a um ou o mês num .zip). A D4Sign responde a 10 chamadas por hora, então chegam alguns por noite, os mais recentes primeiro. Documento antigo entra em silêncio: nada vai para o grupo.",
    familia: "Dados e sync", destino: "sistema", cron: "45 3-9 * * *", agendaBRT: "todo dia, de hora em hora das 0h45 às 6h45 (fora do horário da consulta, por causa do limite da D4Sign)", maxSilencioHoras: 26, ensaio: "dry=1",
  }),
  ep("contract-renewal", {
    nome: "Renovação de contratos", descricao: "Cria o rascunho de renovação dos contratos a 30 dias do fim e avisa os admins.",
    familia: "Dados e sync", destino: "admin", cron: "0 9 * * *", agendaBRT: "todo dia, 6h", maxSilencioHoras: 26,
  }),
  ep("cs-briefing-inicial", {
    nome: "Briefing de quem não tem", descricao: "Monta com IA o primeiro briefing dos clientes que nunca tiveram, a partir das conversas.",
    familia: "Dados e sync", destino: "sistema", cron: "0 9 * * 2", agendaBRT: "terça, 6h", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  ep("cs-briefing-update", {
    nome: "Regras aprendidas nas conversas", descricao: "Extrai regras das mensagens dos clientes (vão para \"Aprendido\"; não mexe no briefing).",
    familia: "Dados e sync", destino: "sistema", cron: "0 10 * * 0", agendaBRT: "domingo, 7h", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  ep("cs-releitura", {
    nome: "Releitura do ciclo", descricao: "Lê pedido → entrega → correção → aprovação de cada cliente e guarda o que o agente aprendeu.",
    familia: "Dados e sync", destino: "sistema", cron: "0 11 * * 0", agendaBRT: "domingo, 8h", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  ep("cs-estilo", {
    nome: "Estilo de comunicação", descricao: "Resume com IA o jeito de escrever de cada cliente e do time (preserva o que já foi revisado).",
    familia: "Dados e sync", destino: "sistema", cron: "0 9 * * 0", agendaBRT: "domingo, 6h", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  ep("cs-nichos", {
    nome: "Ramo de cada cliente", descricao: "Descobre o nicho de quem ainda não tem, do mais barato (nome) ao mais caro (IA).",
    familia: "Dados e sync", destino: "sistema", cron: "0 8 * * 0", agendaBRT: "domingo, 5h", maxSilencioHoras: 8 * 24, ensaio: "dry=1",
  }),
  script("generate-snapshots-cron", {
    nome: "Snapshots do portal", descricao: "Gera os snapshots do portal do cliente (script próprio com log em loneos-snapshots.log).",
    familia: "Dados e sync", destino: "sistema", cron: "0 9 * * *", agendaBRT: "todo dia, 6h", maxSilencioHoras: 26,
    comando: "generate-snapshots-cron.sh",
  }),
  script("cron-scores", {
    nome: "Score de saúde dos clientes", descricao: "Grava a saúde de cada cliente ativo com o detalhamento (único escritor de client_health_scores).",
    familia: "Dados e sync", destino: "sistema", cron: "20 9 * * *", agendaBRT: "todo dia, 6h20", maxSilencioHoras: 26,
    comando: "cron-scores.sh",
  }),

  // ── Infra ───────────────────────────────────────────────────────────────────────────────────
  ep("check-meta-token", {
    nome: "Validade do token da Meta", descricao: "Avisa admin (sino e e-mail) quando o token da Meta está a 14 dias ou menos de vencer.",
    familia: "Infra", destino: "admin", cron: "0 11 * * *", agendaBRT: "todo dia, 8h", maxSilencioHoras: 26,
  }),
  ep("whatsapp-health", {
    nome: "WhatsApp de pé", descricao: "Antes dos disparos das 8h, confere os dois números; tenta religar e só avisa se não conseguir.",
    familia: "Infra", destino: "grupo do time", cron: "50 10 * * 1-5", agendaBRT: "seg a sex, 7h50", maxSilencioHoras: 74, ensaio: "preview=1",
  }),
  ep("automacoes/vigia", {
    nome: "Vigia das automações", descricao: "Avisa no grupo administrativo os jobs que falharam ou pararam (no máximo 1 aviso por job a cada 24h).",
    familia: "Infra", destino: "admin", cron: "5 * * * *", agendaBRT: "de hora em hora (minuto 5)", maxSilencioHoras: 3, ensaio: "dry=1",
  }),
  script("healthcheck", {
    nome: "Healthcheck do servidor", descricao: "Confere se o painel está respondendo (script do servidor, fora do repositório).",
    familia: "Infra", destino: "sistema", cron: "*/5 * * * *", agendaBRT: "a cada 5 min", maxSilencioHoras: 2,
    comando: "healthcheck.sh",
  }),
  script("backup-postgres", {
    nome: "Backup do banco", descricao: "pg_dump diário com validação de tamanho e 14 dias de retenção; avisa o grupo interno se falhar.",
    familia: "Infra", destino: "sistema", cron: "0 3 * * *", agendaBRT: "todo dia, 0h", maxSilencioHoras: 26,
    comando: "backup-postgres.sh",
  }),
  script("cleanup-storage", {
    nome: "Limpeza de arquivos", descricao: "Apaga prévias e caches locais com mais de 7 dias (o banco e o Drive ficam).",
    familia: "Infra", destino: "sistema", cron: "0 3 * * 0", agendaBRT: "domingo, 0h", maxSilencioHoras: 8 * 24,
    comando: "cleanup-storage.sh",
  }),
  script("docker-builder-prune", {
    nome: "Limpeza do Docker", descricao: "Remove o cache de build do Docker com mais de 7 dias.",
    familia: "Infra", destino: "sistema", cron: "0 4 * * 0", agendaBRT: "domingo, 1h", maxSilencioHoras: 8 * 24,
    comando: "docker builder prune -af --filter \"until=168h\"",
  }),
];

const PORID = new Map(AUTOMACOES.map((a) => [a.id, a]));

export function automacaoPorId(id: string): Automacao | undefined {
  return PORID.get(id);
}

/** Todas as linhas de crontab do job. */
export function cronsDe(a: Automacao): string[] {
  return [a.cron, ...(a.cronExtra ?? [])];
}
