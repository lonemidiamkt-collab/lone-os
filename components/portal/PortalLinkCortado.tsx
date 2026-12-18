// components/portal/PortalLinkCortado.tsx — o que o cliente vê quando o link do painel chegou pela metade.
//
// 01/12/2026: iPhones abriram o link com só o começo do código e viam "link expirado ou inválido" — o
// cliente achava que o painel tinha caído. O painel está no ar; o link é que veio incompleto. A tela diz
// isso e já abre o WhatsApp da equipe com o pedido de ajuda escrito. Sem JavaScript.
//
// 11/12/2026: antes desta tela a página tenta abrir o link inteiro pelo pedaço (lib/portal/link-cortado.ts). Ela só
// aparece quando não deu (aparelho que nunca abriu o link e pedaço curto ou ambíguo) — e o botão do WhatsApp da
// equipe fica sempre à vista, para o cliente nunca ficar sem saída.

import { Link2Off } from "lucide-react";
import { linkWhatsapp } from "@/lib/portal/contato";

export const PEDIDO_LINK_DE_NOVO = "Oi! Tentei abrir meu painel de resultados e o link abriu pela metade. Podem me ajudar?";

export default function PortalLinkCortado() {
  const whatsapp = `${linkWhatsapp()}?text=${encodeURIComponent(PEDIDO_LINK_DE_NOVO)}`;
  return (
    <main className="min-h-screen bg-background text-foreground flex items-center justify-center px-4">
      <meta name="robots" content="noindex, nofollow" />
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 text-center space-y-4">
        <div className="mx-auto w-14 h-14 rounded-full bg-muted flex items-center justify-center">
          <Link2Off size={24} className="text-muted-foreground" aria-hidden="true" />
        </div>
        <p className="text-lone-eyebrow uppercase text-muted-foreground">Painel de Resultados</p>
        <h1 className="text-xl font-semibold">Esse link chegou incompleto</h1>
        <p className="text-sm text-muted-foreground">
          Seu painel está funcionando, mas o endereço abriu pela metade. Toque no link de novo, direto na
          conversa, ou fale com a equipe que a gente resolve.
        </p>
        <a
          href={whatsapp}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-full text-sm font-semibold bg-whatsapp text-primary-foreground"
        >
          Falar com a equipe no WhatsApp
        </a>
      </div>
    </main>
  );
}
