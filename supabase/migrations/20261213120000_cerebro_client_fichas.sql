-- Cérebro do cliente (13/12/2026, modelo nº 1 do plano "Lone OS + IA"). Uma ficha única por cliente,
-- montada pelo código (lib/cerebro/ficha.ts) a partir do briefing, das regras, dos produtos, das datas
-- combinadas, do estilo visual, das reuniões e dos aprendizados de criativo.
--
-- client_fichas guarda cada VERSÃO da ficha: a rotina diária (api/system/cerebro-fichas) grava uma linha
-- nova só quando o conteúdo muda (hash). Serve para ver "o que o agente sabia no dia X" e para o aviso de
-- ficha sem revisão de pessoa há mais de 60 dias.
--
-- Nada financeiro entra aqui (regra do Roberto): a ficha não tem campo de verba, contrato ou pagamento.

create table if not exists public.client_fichas (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  versao integer not null,
  hash text not null,
  conteudo jsonb not null,
  desatualizada boolean not null default false,
  avisos text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (client_id, versao)
);

create index if not exists idx_client_fichas_ultima on public.client_fichas (client_id, versao desc);

alter table public.client_fichas enable row level security;
revoke all on public.client_fichas from anon, authenticated;

notify pgrst, 'reload schema';
