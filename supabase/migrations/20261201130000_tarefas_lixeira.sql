-- 20261201130000_tarefas_lixeira.sql — auditoria B17, 01/12/2026.
--
-- POR QUE. Excluir tarefa (POST /api/tasks/delete) apagava a linha de vez, sem volta. Agora a rota copia a linha
-- inteira para cá e só então a tira de `tasks`. Assim TODO leitor de `tasks` (listas, Meu Trabalho, cobrança,
-- Início, cockpit, revisão semanal) ignora a tarefa excluída sem precisar de filtro novo, e a tarefa pode voltar.
--
-- Antes desta migration a rota continua funcionando: sem a tabela, ela apaga como antes (e a tela já segura o
-- "Desfazer" antes de chamar o servidor). Ver app/api/tasks/delete/route.ts.
--
-- Para devolver uma tarefa da lixeira (por enquanto, à mão):
--   insert into public.tasks select * from jsonb_populate_record(null::public.tasks, (select tarefa from public.tarefas_lixeira where id = '<id>'));
--   delete from public.tarefas_lixeira where id = '<id>';
--
-- Privado: RLS ligada e sem policy — só a service role (servidor) lê e grava.

create table if not exists public.tarefas_lixeira (
  -- o mesmo id da tarefa (volta com ele)
  id uuid primary key,
  tarefa jsonb not null,
  excluida_por text,
  excluida_em timestamptz not null default now()
);
create index if not exists tarefas_lixeira_excluida_em_idx on public.tarefas_lixeira (excluida_em desc);

alter table public.tarefas_lixeira enable row level security;
revoke all on public.tarefas_lixeira from anon, authenticated;
