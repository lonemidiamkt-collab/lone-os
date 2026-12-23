"use client";

// components/conteudo/AprendizadoDoCliente.tsx — "o que mais volta para ajuste neste cliente", na hora de fazer o
// pedido da arte (23/12/2026). Os ajustes contados por categoria (lib/conteudo/ajustes.ts) viram o que conferir no
// pedido. Nada a mostrar = não aparece; falha de leitura aparece como falha, nunca como "nada volta".

import { useEffect, useState } from "react";
import { Lightbulb } from "lucide-react";

interface Resposta {
  aprendizado: { pecas: number; primeira: number | null; ajustes: number; top: Array<{ id: string; rotulo: string; n: number; exemplos: string[] }> };
  dicas: Array<{ categoria: string; dica: string | null }>;
}

export default function AprendizadoDoCliente({ clientId, nomeCliente }: { clientId: string; nomeCliente?: string }) {
  const [dados, setDados] = useState<Resposta | null>(null);
  const [erro, setErro] = useState(false);

  useEffect(() => {
    let vivo = true;
    setDados(null); setErro(false);
    fetch(`/api/conteudo/aprendizado?clientId=${encodeURIComponent(clientId)}`)
      .then(async (r) => {
        if (!vivo) return;
        // Sem permissão (ex.: comercial) não é falha: só não mostra.
        if (r.status === 401 || r.status === 403) return;
        if (!r.ok) { setErro(true); return; }
        setDados((await r.json()) as Resposta);
      })
      .catch(() => { if (vivo) setErro(true); });
    return () => { vivo = false; };
  }, [clientId]);

  if (erro) return <p className="text-[11px] text-muted-foreground">Não consegui ler o histórico de ajustes deste cliente agora.</p>;
  const top = dados?.aprendizado.top ?? [];
  if (!top.length) return null;
  const dica = (id: string) => dados?.dicas.find((d) => d.categoria === id)?.dica;
  const primeira = dados!.aprendizado.primeira;

  return (
    <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 space-y-1.5" aria-label="O que mais volta para ajuste neste cliente">
      <p className="text-[11px] font-medium text-foreground flex items-center gap-1.5">
        <Lightbulb size={13} className="text-amber-600" aria-hidden />
        O que mais volta para ajuste{nomeCliente ? ` em ${nomeCliente}` : ""}
        {primeira !== null && <span className="font-normal text-muted-foreground">· {Math.round(primeira * 100)}% aprovadas de primeira</span>}
      </p>
      <ul className="space-y-1">
        {top.map((t) => (
          <li key={t.id} className="text-[11px] text-muted-foreground leading-snug">
            <b className="text-foreground font-medium">{t.rotulo}</b> ({t.n}x){dica(t.id) ? ` — ${dica(t.id)}.` : "."}
            {t.exemplos[0] && <span className="block opacity-80">Ex.: “{t.exemplos[0]}”</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
