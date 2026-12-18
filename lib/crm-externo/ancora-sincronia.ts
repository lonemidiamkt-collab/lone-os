// lib/crm-externo/ancora-sincronia.ts — A SINCRONIA DO ÂNCORA, a parte PURA (sem rede, sem banco).
//
// Dezembro/2026: o cliente se cadastrou no Âncora numa quinta, conectou o WhatsApp, e o Lone OS só ia perceber na
// segunda seguinte (a detecção rodava só antes do relatório). Agora a detecção roda num cron curto
// (/api/system/crm-ancora-sincronia), quando a aba Âncora abre e quando a ficha abre; o que ela decide fazer é daqui.
//
// O VÍNCULO entre os dois sistemas é o convite: o link de cadastro gerado no Lone OS leva o id do cliente
// (`ref_externa`). Conta criada direto no Âncora, sem o link daqui, não tem como ser ligada — nem por nome, nem por CNPJ:
// a porta de parceiro do Âncora só responde pela referência.
//
// As três decisões:
//   1. cadastrou e não tem conexão → a conexão nasce. Sem WhatsApp conectado lá, nasce PAUSADA com o motivo
//      "sem_whatsapp" (CRM sem uso não vai para o portal nem vira folha de zeros — a regra de 01/12).
//   2. pausada por "sem_whatsapp" e o WhatsApp conectou → volta sozinha, e o início do uso passa a ser hoje
//      (o histórico que o Âncora importa ao conectar não conta como uso do CRM).
//   3. conexão do Âncora sem o dia do cadastro → completa (config.inicio).
// Pausa feita por gente (motivo "manual", ou pausa antiga sem motivo) NUNCA é desfeita aqui.

import { diaDoCadastro, type EstadoDoCliente } from "@/lib/integracoes/ancora";
import type { ProvedorCrm } from "./metricas";

/** Por que a conexão está pausada. Sem motivo (pausas antigas) conta como decisão de gente. */
export type MotivoPausa = "sem_whatsapp" | "manual";

export interface ConfigCrm {
  subdominio?: string;
  funil_id?: number | null;
  etapa_orcamento_id?: number | null;
  /** Âncora: dia (AAAA-MM-DD, São Paulo) do começo do uso do CRM. Antes disso, só histórico importado. */
  inicio?: string;
  /** Só quando ativa = false. "sem_whatsapp" volta sozinha quando o WhatsApp conecta no Âncora. */
  pausa?: MotivoPausa;
}

/** O dia de início guardado na conexão, se for uma data válida. */
export function inicioDaConfig(config: ConfigCrm | null | undefined): string | null {
  const d = config?.inicio;
  return typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
}

export function motivoDaPausa(config: ConfigCrm | null | undefined): MotivoPausa | null {
  const m = config?.pausa;
  return m === "sem_whatsapp" || m === "manual" ? m : null;
}

/** A config sem o motivo de pausa (para quando a conexão volta a valer). */
export function semPausa(config: ConfigCrm | null | undefined): ConfigCrm {
  const { pausa: _fora, ...resto } = config ?? {};
  return resto;
}

export interface ConexaoExistente { id: string; provedor: ProvedorCrm; ativa: boolean; config: ConfigCrm | null }

export interface NovaConexao {
  client_id: string;
  provedor: "ancora";
  ativa: boolean;
  origem: "automatica";
  criado_por: string;
  config: ConfigCrm;
}

export interface MudancaNaConexao {
  id: string;
  client_id: string;
  /** "whatsapp" = volta a valer (ativa = true); "inicio" = só completa o dia do cadastro */
  motivo: "whatsapp" | "inicio";
  dados: { ativa?: true; config: ConfigCrm };
}

export interface PlanoSincronia { novas: NovaConexao[]; mudancas: MudancaNaConexao[] }

export const CRIADO_POR_DETECCAO = "detecção automática";

/**
 * O que fazer com o que o Âncora respondeu. `pedidos` = os ids perguntados (uma referência estranha vinda de lá
 * derrubaria o lote na chave estrangeira); `hoje` = AAAA-MM-DD em São Paulo.
 */
export function planejarSincronia(
  estados: EstadoDoCliente[], pedidos: ReadonlySet<string>, existentes: ReadonlyMap<string, ConexaoExistente>, hoje: string,
): PlanoSincronia {
  const plano: PlanoSincronia = { novas: [], mudancas: [] };
  const vistos = new Set<string>();
  for (const e of estados) {
    if (e.estado !== "cadastrou" || !pedidos.has(e.ref_externa) || vistos.has(e.ref_externa)) continue;
    vistos.add(e.ref_externa);
    const dia = diaDoCadastro(e);
    // empresa ausente = não sabemos do WhatsApp: segue como antes (ativa) e a leitura avisa se vier sem uso.
    const whatsapp = e.empresa ? e.empresa.whatsapp_conectado : null;
    const atual = existentes.get(e.ref_externa);

    if (!atual) {
      const config: ConfigCrm = dia ? { inicio: dia } : {};
      const esperando = whatsapp === false;
      plano.novas.push({
        client_id: e.ref_externa, provedor: "ancora", ativa: !esperando, origem: "automatica", criado_por: CRIADO_POR_DETECCAO,
        config: esperando ? { ...config, pausa: "sem_whatsapp" } : config,
      });
      continue;
    }
    // Outro CRM conectado: o dele vale.
    if (atual.provedor !== "ancora") continue;

    if (!atual.ativa && motivoDaPausa(atual.config) === "sem_whatsapp" && whatsapp === true) {
      // O uso começa quando o WhatsApp conecta — nunca antes do cadastro.
      const inicio = [dia, inicioDaConfig(atual.config), hoje].filter((d): d is string => !!d).sort().at(-1)!;
      plano.mudancas.push({ id: atual.id, client_id: e.ref_externa, motivo: "whatsapp", dados: { ativa: true, config: { ...semPausa(atual.config), inicio } } });
      continue;
    }
    if (dia && !inicioDaConfig(atual.config)) {
      plano.mudancas.push({ id: atual.id, client_id: e.ref_externa, motivo: "inicio", dados: { config: { ...(atual.config ?? {}), inicio: dia } } });
    }
  }
  return plano;
}

/** A frase da ficha para uma conexão pausada do Âncora (null = não é caso de explicar). */
export function explicarPausaAncora(config: ConfigCrm | null | undefined, whatsappConectado: boolean | null): string | null {
  const motivo = motivoDaPausa(config);
  if (motivo === "sem_whatsapp") {
    return whatsappConectado
      ? "O WhatsApp já aparece conectado no Âncora: a conexão volta a entrar no relatório e no portal na próxima conferência (a cada 15 minutos)."
      : "Esperando o cliente conectar o WhatsApp no Âncora. Quando ele conectar, a conexão volta sozinha para o relatório e o portal (conferido a cada 15 minutos).";
  }
  if (!motivo && whatsappConectado) {
    return "O WhatsApp do cliente já está conectado no Âncora. Se a pausa foi por falta dele, use \"Voltar a usar no relatório\".";
  }
  return null;
}
