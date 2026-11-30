// lib/whatsapp/relatorio-envio.ts — por qual número sai o PDF do relatório de segunda.
//
// O relatório sai pelo número do GESTOR (decisão de 27/07: entrega de tom pessoal, e um número só
// para tudo faria uma queda silenciar a comunicação inteira). Mas em 30/11/2026 o número do Julio
// estava fora desde 24/11 (aparelho removido no celular) e os PDFs não tinham para onde cair — o
// suporte de qua/sex já caía para o agente, o relatório não. Roberto autorizou: gestor fora → agente.
//
//   · gestor vivo (teste real de socket, antes da rodada) → manda pelo gestor; se for CERTO que não
//     saiu (4xx, conexão recusada), tenta pelo agente. Incerto (timeout) não troca: duplicaria.
//   · gestor fora → direto pelo agente (o perfil "Lone Mídia"). Sem isso cada envio travava 60 s e
//     voltava incerto, sem segunda chance.

import { csSendGroupDocument } from "@/lib/cs/notify";
import { sendMediaDocument } from "@/lib/whatsapp/evolution";
import { podeTrocarDeNumero } from "@/lib/whatsapp/desfecho-envio";

export type NumeroDoEnvio = "gestor" | "agente";

export interface EnvioRelatorio { ok: boolean; error?: string; incerto?: boolean; via: NumeroDoEnvio }

export async function enviarRelatorioPdf(p: { jid: string; base64: string; fileName: string; legenda: string; gestorVivo: boolean }): Promise<EnvioRelatorio> {
  if (p.gestorVivo) {
    const r = await sendMediaDocument(p.jid, p.base64, p.fileName, p.legenda);
    if (!podeTrocarDeNumero(r)) return { ok: r.ok, error: r.error, incerto: r.incerto, via: "gestor" };
    const a = await csSendGroupDocument(p.jid, p.base64, p.fileName, p.legenda);
    return a.ok ? { ok: true, via: "agente" } : { ok: false, incerto: a.incerto, error: `gestor: ${r.error} | agente: ${a.error}`, via: "agente" };
  }
  const a = await csSendGroupDocument(p.jid, p.base64, p.fileName, p.legenda);
  return { ok: a.ok, error: a.ok ? undefined : `gestor fora; agente: ${a.error}`, incerto: a.incerto, via: "agente" };
}
