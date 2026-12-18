// lib/integracoes/por-cliente.ts — A LINHA DE CADA CLIENTE NA VISÃO "INTEGRAÇÕES POR CLIENTE" (18/12/2026).
//
// Uma coluna por tipo de integração, cada célula num de quatro estados que a pessoa lê de relance:
//   ligado   — está na ficha e funcionando (ou sem erro conhecido);
//   sugestao — não está ligado, mas a descoberta achou algo que parece ser do cliente (botão "ligar");
//   falta    — não está ligado e não há o que sugerir;
//   erro     — está ligado mas a última leitura falhou, o grupo sumiu, a conta está bloqueada, o CRM está pausado.
// "Não consegui conferir" NUNCA vira "ligado" nem "falta" (docs/ERRO_RECUPERAVEL.md, ponto 5): quem monta a linha
// passa `naoConferido` e a célula diz isso.
//
// Módulo PURO — testado em tests/integracoes-por-cliente.test.ts.

import type { TipoDescobrivel } from "./casamento";

export type TipoIntegracao = TipoDescobrivel | "ancora" | "site";
export type EstadoCelula = "ligado" | "sugestao" | "falta" | "erro";

export const COLUNAS: readonly { tipo: TipoIntegracao; rotulo: string; ajuda: string }[] = [
  { tipo: "meta", rotulo: "Meta Ads", ajuda: "Conta de anúncio na Meta (ficha › Admin)" },
  { tipo: "instagram", rotulo: "Instagram", ajuda: "Conta profissional do Instagram ligada pela página" },
  { tipo: "google_ads", rotulo: "Google Ads", ajuda: "Conta do Google Ads sob a MCC da Lone (ficha › Admin)" },
  { tipo: "perfil", rotulo: "Perfil da Empresa", ajuda: "Perfil da Empresa no Google (ficha › Admin)" },
  { tipo: "analytics", rotulo: "Analytics", ajuda: "Propriedade do Google Analytics do site (ficha › Admin)" },
  { tipo: "whatsapp", rotulo: "WhatsApp", ajuda: "Grupo do cliente no WhatsApp (Grupos dos Clientes)" },
  { tipo: "ancora", rotulo: "Âncora / CRM", ajuda: "CRM do cliente no relatório (ficha › Integrações)" },
  { tipo: "site", rotulo: "Site", ajuda: "Formulário do site do cliente mandando lead pela API aberta (ficha › Integrações)" },
];

export interface SugestaoCelula {
  chave: string;
  nome: string;
  pontos: number;
  motivo: string;
  porque?: string;
  extra?: Record<string, string | null>;
}

export interface Celula {
  estado: EstadoCelula;
  /** O que está ligado (nome da conta, @, nome do grupo) ou a frase do que falta. */
  texto: string;
  /** Linha menor: o erro, a origem, a data. */
  detalhe?: string;
  sugestoes?: SugestaoCelula[];
  /** Ligado sozinho pela descoberta: o registro que o "desfazer" usa. */
  automatico?: { logId: string; em: string };
}

/** O que a rota junta de cada cliente — tudo opcional para a linha sobreviver a uma leitura que faltou. */
export interface DadosCliente {
  id: string;
  nome: string;
  meta?: { conta: string | null; nomeConta: string | null; erro?: string | null };
  instagram?: { igId: string | null; arroba: string | null; publico: string | null };
  googleAds?: { conta: string | null; nome: string | null; erro?: string | null };
  perfil?: { local: string | null; nome: string | null; erro?: string | null };
  analytics?: { propriedade: string | null; nome: string | null; erro?: string | null };
  whatsapp?: { jid: string | null; nome: string | null; sumiu?: boolean };
  crm?: { provedor: string; ativa: boolean; erro: string | null } | null;
  /** Âncora: o cliente já se cadastrou lá mas ainda não tem conexão (vem do Âncora; null = não conferido). */
  ancoraCadastrou?: boolean | null;
  sugestoes?: Partial<Record<TipoIntegracao, SugestaoCelula[]>>;
  automaticos?: Partial<Record<TipoIntegracao, { logId: string; em: string }>>;
  /** Tipos que não deu para conferir agora (leitura falhou): a célula diz isso em vez de inventar. */
  naoConferido?: Partial<Record<TipoIntegracao, string>>;
}

const PROVEDOR: Record<string, string> = { ancora: "Âncora", kommo: "Kommo", api_aberta: "API aberta" };

function ligadoOuErro(texto: string, erro: string | null | undefined): Celula {
  return erro ? { estado: "erro", texto, detalhe: erro } : { estado: "ligado", texto };
}

/** A célula de um tipo. Pura. */
export function celula(tipo: TipoIntegracao, d: DadosCliente): Celula {
  const sug = d.sugestoes?.[tipo] ?? [];
  const auto = d.automaticos?.[tipo];
  const semNada = (frase: string): Celula => {
    if (d.naoConferido?.[tipo]) return { estado: "erro", texto: "Não consegui conferir", detalhe: d.naoConferido[tipo] };
    return sug.length ? { estado: "sugestao", texto: sug[0].nome, detalhe: sug.length > 1 ? `${sug.length} opções` : sug[0].motivo, sugestoes: sug } : { estado: "falta", texto: frase };
  };
  const comAuto = (c: Celula): Celula => (auto && c.estado !== "falta" ? { ...c, automatico: auto, detalhe: c.detalhe ?? "ligado sozinho pela descoberta" } : c);

  switch (tipo) {
    case "meta":
      return d.meta?.conta ? comAuto(ligadoOuErro(d.meta.nomeConta || d.meta.conta, d.meta.erro)) : semNada("Sem conta de anúncio");
    case "instagram":
      if (d.instagram?.igId) return comAuto({ estado: "ligado", texto: d.instagram.arroba ? `@${d.instagram.arroba}` : "Conta ligada" });
      // Só o @ público: aparece, mas os números são os públicos (sem alcance nem stories). Sugestão do perfil completo, se houver.
      if (d.instagram?.publico) {
        return sug.length
          ? { estado: "sugestao", texto: `@${d.instagram.publico} (só público)`, detalhe: `achei a conta completa: ${sug[0].nome}`, sugestoes: sug }
          : { estado: "ligado", texto: `@${d.instagram.publico}`, detalhe: "só o perfil público" };
      }
      return semNada("Sem Instagram");
    case "google_ads":
      return d.googleAds?.conta ? comAuto(ligadoOuErro(d.googleAds.nome || d.googleAds.conta, d.googleAds.erro)) : semNada("Sem Google Ads");
    case "perfil":
      return d.perfil?.local ? comAuto(ligadoOuErro(d.perfil.nome || "Perfil ligado", d.perfil.erro)) : semNada("Sem Perfil da Empresa");
    case "analytics":
      return d.analytics?.propriedade ? comAuto(ligadoOuErro(d.analytics.nome || d.analytics.propriedade, d.analytics.erro)) : semNada("Sem Analytics");
    case "whatsapp":
      if (d.whatsapp?.jid) {
        const nome = d.whatsapp.nome || "Grupo ligado";
        return comAuto(d.whatsapp.sumiu ? { estado: "erro", texto: nome, detalhe: "o número da Lone não está mais neste grupo" } : { estado: "ligado", texto: nome });
      }
      return semNada("Sem grupo");
    case "ancora": {
      if (d.naoConferido?.ancora && d.crm === undefined) return { estado: "erro", texto: "Não consegui conferir", detalhe: d.naoConferido.ancora };
      if (d.crm) {
        const nome = PROVEDOR[d.crm.provedor] ?? d.crm.provedor;
        if (!d.crm.ativa) return { estado: "erro", texto: `${nome} pausado`, detalhe: "fora do relatório até retomar" };
        return ligadoOuErro(nome, d.crm.erro);
      }
      if (d.ancoraCadastrou) return { estado: "sugestao", texto: "Cadastrou no Âncora", detalhe: "conectar na ficha › Integrações" };
      return { estado: "falta", texto: "Sem CRM" };
    }
    case "site":
      if (d.naoConferido?.site && d.crm === undefined) return { estado: "erro", texto: "Não consegui conferir", detalhe: d.naoConferido.site };
      if (d.crm?.provedor === "api_aberta") {
        return d.crm.ativa ? ligadoOuErro("Formulário pela API", d.crm.erro) : { estado: "erro", texto: "API pausada", detalhe: "fora do relatório até retomar" };
      }
      return { estado: "falta", texto: "Sem formulário ligado" };
  }
}

export interface LinhaCliente { id: string; nome: string; celulas: Record<TipoIntegracao, Celula> }

export function montarLinha(d: DadosCliente): LinhaCliente {
  const celulas = {} as Record<TipoIntegracao, Celula>;
  for (const c of COLUNAS) celulas[c.tipo] = celula(c.tipo, d);
  return { id: d.id, nome: d.nome, celulas };
}

/** "Faltando algo": alguma célula que não está ligada. `tipo` restringe a uma coluna. Pura. */
export function faltaAlgo(l: LinhaCliente, tipo?: TipoIntegracao | null): boolean {
  const cs = tipo ? [l.celulas[tipo]] : Object.values(l.celulas);
  return cs.some((c) => c.estado !== "ligado");
}

/** Quantos clientes em cada estado, por coluna — o rodapé/resumo da tela. */
export function contarPorColuna(linhas: readonly LinhaCliente[]): Record<TipoIntegracao, Record<EstadoCelula, number>> {
  const out = {} as Record<TipoIntegracao, Record<EstadoCelula, number>>;
  for (const c of COLUNAS) {
    out[c.tipo] = { ligado: 0, sugestao: 0, falta: 0, erro: 0 };
    for (const l of linhas) out[c.tipo][l.celulas[c.tipo].estado]++;
  }
  return out;
}

/**
 * O "ligar" de uma sugestão passa pela rota que JÁ grava aquele campo (com as checagens de dono e os efeitos dela).
 * Aqui só se monta o pedido. Pura (testada).
 */
export function pedidoDeLigar(tipo: TipoDescobrivel, clientId: string, s: Pick<SugestaoCelula, "chave" | "nome" | "extra">): { url: string; corpo: unknown } {
  switch (tipo) {
    case "meta":
      return { url: "/api/clients/update", corpo: { id: clientId, metaAdAccountId: s.chave, metaAdAccountName: s.nome } };
    case "instagram":
      return { url: "/api/meta/instagram/discover", corpo: { clientId, igId: s.chave, pageId: s.extra?.pageId ?? null, igUsername: s.extra?.username ?? null } };
    case "google_ads":
      return { url: `/api/clients/${clientId}/google`, corpo: { acao: "vincular_ads", id: s.chave, nome: s.nome, loginId: s.extra?.loginId ?? null } };
    case "perfil":
      return { url: `/api/clients/${clientId}/google`, corpo: { acao: "vincular_perfil", local: s.chave, nome: s.nome } };
    case "analytics":
      return { url: `/api/clients/${clientId}/google`, corpo: { acao: "vincular_analytics", propriedade: s.chave, nome: s.nome } };
    case "whatsapp":
      return { url: "/api/clients/group-mapping", corpo: { mappings: [{ clientId, groupJid: s.chave, groupName: s.nome }] } };
  }
}

/** Onde se resolve cada coluna na ficha (ou na tela própria). */
export function ondeResolver(tipo: TipoIntegracao, clientId: string): string {
  if (tipo === "whatsapp") return "/settings/grupos";
  if (tipo === "ancora" || tipo === "site") return `/clients/${clientId}?tab=integracoes`;
  return `/clients/${clientId}?tab=admin`;
}
