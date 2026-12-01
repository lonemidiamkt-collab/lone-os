-- 20261201120000_tarefas_cobranca_envios.sql — auditoria B14, 01/12/2026.
--
-- POR QUE. A cobrança de tarefas (POST /api/system/task-reminders) roda às 9h e às 10h. O dedup era por TAREFA
-- (tasks.last_reminded_at): a rodada das 10h cobrava as tarefas de véspera e as novas, e a mesma pessoa recebia um
-- segundo PDF no dia. Esta tabela é o registro POR PESSOA E DIA: a rodada reserva a linha antes de enviar, e a chave
-- primária (dia, pessoa) impede o segundo envio, inclusive numa rodada repetida ou simultânea. Envio que falha apaga
-- a reserva, e a rodada seguinte tenta de novo. Ver lib/tarefas/cobranca-registro.ts.
--
-- `pessoa` é a chave normalizada do nome (sem acento, minúscula, espaços únicos), ou "sem dono".
-- `status`: enviando (reservado, envio em curso) | pdf | texto | incerto (a Evolution não confirmou, mas pode ter
-- entregue — conta como recebido).
--
-- Privado: RLS ligada e sem policy — só a service role (servidor) lê e grava.

create table if not exists public.tarefas_cobranca_envios (
  dia date not null,
  pessoa text not null,
  status text not null default 'enviando' check (status in ('enviando', 'pdf', 'texto', 'incerto')),
  tarefas integer not null default 0,
  enviado_em timestamptz,
  created_at timestamptz not null default now(),
  primary key (dia, pessoa)
);

alter table public.tarefas_cobranca_envios enable row level security;
revoke all on public.tarefas_cobranca_envios from anon, authenticated;
