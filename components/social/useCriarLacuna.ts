"use client";

// Cria na Pauta o card de um dia de post vazio, pelo mesmo caminho do "Novo conteúdo"
// (store → /api/content-cards/create), com chave de idempotência para o clique repetido.

import { useRef, useState } from "react";
import { toast } from "sonner";
import { useContentStore } from "@/stores/useContentStore";
import { useRole } from "@/lib/context/RoleContext";
import { chaveDoEnvio, novoFormulario } from "@/lib/conteudo/chave-envio";
import { socialDoCard } from "@/lib/conteudo/dono-social";
import { statusDaEtapa } from "@/lib/conteudo/etapas";
import { chaveDaLacuna, ddmm, tituloDaLacuna, type Lacuna } from "@/lib/conteudo/lacunas";
import type { Client } from "@/lib/types";

export function useCriarLacuna(clientes: readonly Client[]) {
  const addContentCard = useContentStore((s) => s.addContentCard);
  const { currentUser, role } = useRole();
  const [criando, setCriando] = useState<Set<string>>(new Set());
  /** Chave do envio de cada lacuna, até ter resposta: a fixa (cliente + data) dizia "criado" meia hora depois sem criar. */
  const envios = useRef(new Map<string, string>());

  const criar = async (clientId: string, lacuna: Lacuna) => {
    const chave = chaveDaLacuna(clientId, lacuna.data);
    const cliente = clientes.find((c) => c.id === clientId);
    if (criando.has(chave) || !cliente) return;
    const nome = cliente.nomeFantasia || cliente.name;
    const quando = `${lacuna.rotuloDia} ${ddmm(lacuna.data)}`;
    setCriando((s) => new Set(s).add(chave));
    const formulario = envios.current.get(chave) ?? novoFormulario();
    envios.current.set(chave, formulario);
    try {
      const criado = await addContentCard({
        title: tituloDaLacuna(lacuna),
        clientId,
        clientName: cliente.name,
        socialMedia: socialDoCard(cliente, role === "social" ? currentUser : ""),
        status: statusDaEtapa("pauta"),
        priority: "medium",
        format: lacuna.formatoSugerido,
        dueDate: lacuna.data,
      }, { chave: chaveDoEnvio(formulario), criadoPor: currentUser });
      envios.current.delete(chave); // a lacuna pode reaparecer (card mudou de semana): aí é outro card
      if (criado.jaExistia) return; // o store avisou
      toast.success(`Card criado na Pauta: ${nome}, ${quando}. Defina o tema no card.`);
    } catch (err) {
      // O store desfaz na tela, mas não avisa: sem isto o clique falhava calado.
      toast.error(`Não criei o card de ${nome}, ${quando}${err instanceof Error && err.message ? `: ${err.message}` : "."}`);
    } finally {
      setCriando((s) => { const n = new Set(s); n.delete(chave); return n; });
    }
  };

  return { criar, criando };
}
