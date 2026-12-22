// lib/conteudo/agendados.ts — regras dos posts programados lidos da Meta (dez/2026). Puro
// (tests/conteudo-agendados.test.ts). Quem fala com a Meta e o banco: lib/meta/agendados-server.ts.

export type EstadoAgendado = "programado" | "publicado" | "so_facebook" | "nao_publicado" | "retirado";

export interface PostProgramado { id: string; quando: string; legenda: string | null; thumb: string | null }
export interface PublicadoNaRede { id: string; quando: string }

/** Só confere depois disto: a Meta atrasa alguns minutos, e o vídeo ainda processa. */
export const MINUTOS_PARA_CONFERIR = 25;
/** Depois disto não adianta mais procurar. */
export const HORAS_CONFERINDO = 48;
/** Diferença aceita entre a hora marcada e a hora em que saiu. */
const TOLERANCIA_MS = 20 * 60_000;

/** Linha de /{page}/scheduled_posts. A hora vem em segundos (número ou texto). Sem hora não dá para pôr no mapa: null. */
export function lerProgramado(b: Record<string, unknown>): PostProgramado | null {
  const seg = Number(b.scheduled_publish_time);
  if (typeof b.id !== "string" || !Number.isFinite(seg) || seg <= 0) return null;
  const texto = typeof b.message === "string" ? b.message.trim() : "";
  return { id: b.id, quando: new Date(seg * 1000).toISOString(), legenda: texto.slice(0, 2200) || null, thumb: typeof b.full_picture === "string" ? b.full_picture : null };
}

/** O publicado mais perto da hora marcada, dentro da tolerância e ainda sem dono. */
export function acharPelaHora<T extends PublicadoNaRede>(quando: string, publicados: readonly T[], usados: ReadonlySet<string>): T | null {
  const alvo = Date.parse(quando);
  let melhor: T | null = null, menor = TOLERANCIA_MS + 1;
  for (const p of publicados) {
    const d = Math.abs(Date.parse(p.quando) - alvo);
    if (!usados.has(p.id) && d < menor) { melhor = p; menor = d; }
  }
  return melhor;
}

export interface Conferido { id: string; estado: EstadoAgendado; igMediaId: string | null }

/** O que aconteceu com cada programado cuja hora já passou. Só chamar com as DUAS redes lidas sem erro. */
export function conferir(vencidos: readonly { id: string; quando: string }[], instagram: readonly PublicadoNaRede[], facebook: readonly PublicadoNaRede[], jaUsados: Iterable<string> = []): Conferido[] {
  const usadosIg = new Set<string>(jaUsados), usadosFb = new Set<string>();
  const idsFb = new Set(facebook.map((p) => p.id));
  return [...vencidos].sort((a, b) => a.quando.localeCompare(b.quando)).map((v) => {
    const ig = acharPelaHora(v.quando, instagram, usadosIg);
    if (ig) { usadosIg.add(ig.id); return { id: v.id, estado: "publicado", igMediaId: ig.id }; }
    const fb = idsFb.has(v.id) ? { id: v.id } : acharPelaHora(v.quando, facebook, usadosFb);
    if (fb) { usadosFb.add(fb.id); return { id: v.id, estado: "so_facebook", igMediaId: null }; }
    return { id: v.id, estado: "nao_publicado", igMediaId: null };
  });
}

/** Comparar legenda da Meta com a do card: sem acento, espaço nem pontuação. Curta demais não identifica nada. */
export function chaveDaLegenda(s: string | null | undefined): string | null {
  const k = (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 80);
  return k.length >= 20 ? k : null;
}

export function textoDoAviso(estado: "so_facebook" | "nao_publicado", cliente: string, hora: string, social: string | null): { title: string; body: string } {
  return {
    title: `Falha de publicação: ${cliente}`,
    body: `${estado === "so_facebook"
      ? `O post programado para ${hora} saiu no Facebook, mas não apareceu no Instagram.`
      : `O post programado para ${hora} não apareceu no Facebook nem no Instagram.`}${social ? ` Responsável: ${social}.` : ""}`,
  };
}
