// Trocou o social do cliente: os cards abertos continuam com a pessoa anterior até alguém mover (Onda 3, 3.2). Só gestão.

import { toast } from "sonner";
import { chamar } from "@/lib/api/chamar";
import { mesmaPessoa } from "@/lib/equipe/pessoa";

const ROTA = "/api/content-cards/mover-responsavel";
export interface Movidos { movidos: number; ids: string[]; para: string; ficaram: number; aviso?: string }

async function atualizarQuadro(r: Movidos) {
  const { useContentStore, marcarMutacao } = await import("@/stores/useContentStore");
  marcarMutacao();
  const ids = new Set(r.ids);
  useContentStore.setState((s) => ({ contentCards: s.contentCards.map((c) => (ids.has(c.id) ? { ...c, socialMedia: r.para } : c)) }));
}

export async function moverCards(corpo: { clientId: string; de: string; para: string } | { cardId: string; de: string; para: string }): Promise<{ erro: string | null; movidos: number; aviso?: string }> {
  const r = await chamar<Movidos>(ROTA, corpo);
  if (!r.ok || !r.data) return { erro: r.erro ?? "o servidor não respondeu.", movidos: 0 };
  // Um card que já estava com a pessoa (outro gestor chegou antes): a tela mostra como está.
  const jaEstava = "cardId" in corpo && !r.data.movidos && !r.data.ficaram;
  await atualizarQuadro(jaEstava ? { ...r.data, ids: [(corpo as { cardId: string }).cardId] } : r.data);
  if (r.data.aviso) toast.warning(r.data.aviso, { duration: 12_000 });
  return { erro: null, movidos: r.data.movidos, aviso: r.data.aviso };
}

export async function oferecerMoverCards(clientId: string, de: string | null | undefined, para: string | null | undefined): Promise<void> {
  const antes = (de ?? "").trim(), depois = (para ?? "").trim();
  if (!antes || !depois || mesmaPessoa(antes, depois)) return;
  const r = await chamar<{ total: number }>(`${ROTA}?clientId=${encodeURIComponent(clientId)}&de=${encodeURIComponent(antes)}`);
  if (r.status === 403 || r.status === 401) return; // não é gestão: não oferece
  if (!r.ok || !r.data) { toast.warning(`O social mudou, mas não consegui ver se há cards abertos com ${antes}. Confira no quadro.`, { duration: 12_000 }); return; }
  const n = r.data.total;
  if (!n) return;
  const cards = n === 1 ? "1 card aberto" : `${n} cards abertos`;
  const mover = async () => {
    const m = await moverCards({ clientId, de: antes, para: depois });
    if (m.erro) toast.error(`Não movi os cards: ${m.erro}`, { duration: Infinity, action: { label: "Tentar de novo", onClick: () => { void mover(); } } });
    else if (!m.movidos) { if (!m.aviso) toast.info("Nenhum card mudou: já não havia cards abertos para mover. Confira no quadro."); }
    else toast.success(`${m.movidos === 1 ? "1 card passou" : `${m.movidos} cards passaram`} para ${depois}.`);
  };
  toast.info(`${cards} deste cliente continua${n === 1 ? "" : "m"} com ${antes}.`, {
    duration: Infinity, action: { label: `Mover para ${depois}`, onClick: () => { void mover(); } }, cancel: { label: "Deixar assim", onClick: () => {} },
  });
}
