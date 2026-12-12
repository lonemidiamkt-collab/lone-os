-- Avisos do time em boletim (12/12/2026). Roberto: tirar a mensagem solta dos grupos da equipe e de
-- artes; o que é informativo ou pede decisão vai junto num PDF (8h, 11h, 14h e 17h, dias úteis).
-- Só o urgente sai na hora, em texto, com teto por grupo por dia.
--
-- avisos_time_fila: o que espera o próximo boletim. enviado_em nulo = ainda não saiu.
-- cs_outbound.prioridade: para contar os urgentes do dia (teto) e auditar o que foi para a fila.

create table if not exists public.avisos_time_fila (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  grupo_jid text not null,
  prioridade text not null check (prioridade in ('decisao', 'info')),
  titulo text not null,
  texto text not null,
  codigo text,
  client_id uuid,
  mencionados text[],
  origem text not null default 'desconhecida',
  enviado_em timestamptz,
  boletim text
);

create index if not exists idx_avisos_time_fila_pendentes
  on public.avisos_time_fila (grupo_jid, created_at) where enviado_em is null;

alter table public.avisos_time_fila enable row level security;
revoke all on public.avisos_time_fila from anon, authenticated;

alter table public.cs_outbound add column if not exists prioridade text;
create index if not exists idx_cs_outbound_urgente_dia
  on public.cs_outbound (dia, group_jid) where prioridade = 'urgente' and enviado = true;
