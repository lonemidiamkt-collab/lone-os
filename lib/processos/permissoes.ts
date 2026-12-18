// lib/processos/permissoes.ts — quem pode o quê no Hub de Processos (e em cada gaveta).
//
// Puro de propósito: permissão é a coisa que mais dá errado em silêncio, então precisa ser
// testável sem subir servidor. As rotas chamam daqui; esconder botão na tela NÃO é proteção
// (a lição está escrita em lib/api/require-role.ts).

import type { Papel } from "@/lib/api/require-role";
import { AREAS_PROCESSO, type AreaProcesso } from "./gavetas";

export type AcaoProcesso = "ver" | "criar" | "editar_rascunho" | "publicar" | "descontinuar" | "anexar";

/** Qual papel de login "manda" em cada área — quem pode escrever processo dela e anexar PDF na gaveta. */
const DONO_DA_AREA: Record<AreaProcesso, Papel[]> = {
  social: ["social", "designer"],
  design: ["designer"],
  traffic: ["traffic"],
  cs: ["social"],          // o CS é operado pelo time de social hoje
  comercial: ["comercial"],
  adm: [],                 // administrativo/financeiro é da gestão
  geral: [],               // área geral é da gestão
};

const GESTAO: Papel[] = ["admin", "manager"];

/**
 * Gavetas que só a gestão abre. Por padrão todo login vê todas (processo escondido é processo não
 * seguido); a exceção é o Administrativo/Financeiro, que fala de contrato e cobrança.
 */
const SO_GESTAO: AreaProcesso[] = ["adm"];

/** A gaveta que abre primeiro para cada papel: a do próprio setor. */
const SETOR_DO_PAPEL: Record<Papel, AreaProcesso> = {
  admin: "adm", manager: "adm",
  social: "social", designer: "design", traffic: "traffic", comercial: "comercial",
};

/** Este papel pode abrir esta gaveta? Vale para lista, processo, PDF e anexos — a rota confere. */
export function podeVerGaveta(papel: Papel | null, area: AreaProcesso | string): boolean {
  if (!papel) return false;
  if ((SO_GESTAO as string[]).includes(area)) return GESTAO.includes(papel);
  return true;
}

/**
 * Regra:
 *  · ver ................ todo mundo que tem login, menos a gaveta ADM (só gestão)
 *  · criar/editar/anexar  gestão, ou quem é do setor daquela área
 *  · publicar ........... SÓ gestão. Publicar é dizer "isto é como a Lone trabalha".
 *  · descontinuar ....... SÓ gestão
 * Quem não vê a gaveta não faz nada nela, nem com o papel de dono.
 */
export function pode(papel: Papel | null, acao: AcaoProcesso, area: AreaProcesso): boolean {
  if (!papel) return false;
  if (!podeVerGaveta(papel, area)) return false;
  if (acao === "ver") return true;
  if (GESTAO.includes(papel)) return true;
  if (acao === "publicar" || acao === "descontinuar") return false;
  return (DONO_DA_AREA[area] ?? []).includes(papel);
}

/** Áreas em que este papel consegue criar processo — usado pra montar a tela sem prometer o que a rota nega. */
export function areasQuePodeCriar(papel: Papel | null): AreaProcesso[] {
  if (!papel) return [];
  return AREAS_PROCESSO.filter((a) => pode(papel, "criar", a));
}

/** A gaveta do setor deste papel (null sem papel). */
export function gavetaDoPapel(papel: Papel | null): AreaProcesso | null {
  return papel ? SETOR_DO_PAPEL[papel] ?? null : null;
}

/**
 * As gavetas que este papel vê, na ordem da tela: a do próprio setor primeiro, o resto na ordem
 * de GAVETAS. Sem papel, nenhuma.
 */
export function gavetasVisiveis(papel: Papel | null): AreaProcesso[] {
  if (!papel) return [];
  const visiveis = AREAS_PROCESSO.filter((a) => podeVerGaveta(papel, a));
  const minha = gavetaDoPapel(papel);
  if (!minha || !visiveis.includes(minha)) return visiveis;
  return [minha, ...visiveis.filter((a) => a !== minha)];
}
