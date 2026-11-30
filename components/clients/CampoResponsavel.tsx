"use client";

// Campo de responsável do cliente (tráfego, social, designer) — o mesmo em Novo cliente, Editar e Pendentes.
// Mostra sempre quem está gravado (mesmo fora da equipe), "Nenhum" quando pode, e diz quando a equipe não
// carregou em vez de abrir uma lista vazia.

import { Users } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { opcoesDePessoa } from "@/lib/equipe/pessoa";

/** O Select do Radix não aceita item com value="" — "Nenhum" usa um valor sentinela e vira "" ao gravar. */
const NENHUM = "__nenhum__";

export default function CampoResponsavel({ rotulo, valor, candidatos, onChange, permiteNenhum = true, dica, equipe, gravado }: {
  rotulo: string;
  valor: string;
  /** Quem estava gravado ao abrir: continua na lista mesmo depois de escolher outra pessoa. */
  gravado?: string | null;
  candidatos: readonly { name: string }[];
  onChange: (nome: string) => void;
  /** Cadastro de função obrigatória não oferece "Nenhum". */
  permiteNenhum?: boolean;
  dica?: string | null;
  equipe: { loading?: boolean; erro?: string | null; recarregar?: () => void };
}) {
  const opcoes = opcoesDePessoa(gravado || valor, candidatos);
  const vazia = !candidatos.length;
  return (
    <div className="space-y-1.5">
      <Label className="flex items-center gap-1.5"><Users size={12} aria-hidden="true" /> {rotulo}</Label>
      <Select value={valor || (permiteNenhum ? NENHUM : "")} onValueChange={(v) => onChange(v === NENHUM ? "" : v)}>
        <SelectTrigger aria-label={rotulo}>
          <SelectValue placeholder={equipe.loading ? "Carregando a equipe…" : equipe.erro ? "Equipe não carregou" : vazia ? "Ninguém com esta função na equipe" : "Escolha"} />
        </SelectTrigger>
        <SelectContent>
          {permiteNenhum && <SelectItem value={NENHUM}>Nenhum</SelectItem>}
          {opcoes.map((o) => <SelectItem key={o.valor} value={o.valor}>{o.rotulo}</SelectItem>)}
        </SelectContent>
      </Select>
      {vazia && equipe.loading && <p role="status" className="text-[10px] text-muted-foreground">Carregando a equipe…</p>}
      {equipe.erro && !equipe.loading && (
        <p role="alert" className="text-[10px] text-destructive">
          Não consegui carregar a equipe.{" "}
          <button type="button" onClick={() => equipe.recarregar?.()} className="underline">Tentar de novo</button>
        </p>
      )}
      {dica && <p className="text-[10px] text-muted-foreground">{dica}</p>}
    </div>
  );
}
