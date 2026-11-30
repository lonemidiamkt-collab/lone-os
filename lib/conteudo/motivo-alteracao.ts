// lib/conteudo/motivo-alteracao.ts — dois pedidos de alteração antes da entrega: os dois valem (Onda 2, 2.10).
// O segundo gravava por cima do primeiro; o designer entregava metade e voltava de novo. Puro, testado em
// tests/motivo-alteracao.test.ts.

/** Teto por pedido (o banco não limita; isto é só contra texto colado por engano). */
export const MAX_MOTIVO = 4000;

const CABECALHO = /(?:^|\n\n)\[[^\]\n]+ · \d{2}\/\d{2} \d{2}:\d{2}\]\n/g;
/** Já começa com cabeçalho (é uma soma). */
const TEM_CABECALHO = /^\[[^\]\n]+ · \d{2}\/\d{2} \d{2}:\d{2}\]\n/;

function quando(iso: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month} ${p.hour}:${p.minute}`;
}

/** Cada pedido que está no motivo, do mais antigo para o mais novo. */
export function motivosPedidos(texto: string | null | undefined): string[] {
  return (texto ?? "").split(CABECALHO).map((t) => t.trim()).filter(Boolean);
}

/**
 * O motivo que fica no card. Sem alteração pendente, é só o novo. Com uma pendente, soma — com autor e hora —
 * em vez de trocar. O mesmo texto de novo (clique repetido, reenvio) não entra duas vezes.
 */
export function somarMotivo(anterior: { motivo?: string | null; em?: string | null }, novo: { motivo: string; quem?: string | null; em: string }): string {
  const texto = novo.motivo.trim().slice(0, MAX_MOTIVO);
  const antes = (anterior.motivo ?? "").trim();
  if (!anterior.em || !antes) return texto;
  if (motivosPedidos(antes).includes(texto)) return antes;
  const primeiro = TEM_CABECALHO.test(antes) ? antes : `[1º pedido · ${quando(anterior.em)}]\n${antes}`;
  const autor = (novo.quem ?? "").replace(/[\[\]\n]/g, " ").trim() || "Equipe";
  return `${primeiro}\n\n[${autor} · ${quando(novo.em)}]\n${texto}`;
}

/** Uma linha para lista: com mais de um pedido, diz quantos e mostra o último. */
export function resumoDoMotivo(texto: string | null | undefined): string {
  const m = motivosPedidos(texto);
  return m.length > 1 ? `${m.length} pedidos · último: ${m[m.length - 1]}` : (m[0] ?? "");
}
