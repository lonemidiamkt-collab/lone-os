-- 13/12/2026 — Revisão das regras ATIVAS de cliente que estragam a ficha (lib/cerebro).
--
-- No teste do Cérebro do cliente com 31 pedidos reais, o erro que sobrou veio de regras ruins em
-- cs_client_rules: contradição no mesmo cliente, data/evento que já passou e ajuste de uma peça só que
-- virou regra eterna. lib/cs/regras-limpeza.ts acha esses casos; esta tabela é a FILA em que uma pessoa
-- decide cada um. Nada é desligado sem o "ok <código>" de um gestor, e tudo que for desligado volta com
-- "volta <código>" (docs/ERRO_RECUPERAVEL.md).
--
-- Por que tabela própria e não um estado novo em cs_client_rules: a regra continua ATIVA enquanto espera
-- a decisão (o agente segue lendo), e a mesma regra pode passar por mais de uma revisão ao longo do
-- tempo. `antes` guarda como a regra estava na hora de desligar, para o "volta" devolver exatamente isso.
create table if not exists public.cs_regras_revisao (
  id uuid primary key default gen_random_uuid(),
  rule_id uuid not null references public.cs_client_rules(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  grupo text not null check (grupo in ('contradicao', 'vencida', 'pontual')),
  motivo text not null,
  -- alta = o código bastou; ia = era dúvida e a IA confirmou (origem cs:revisao-regras)
  certeza text not null default 'alta' check (certeza in ('alta', 'ia')),
  conflito text,
  lado text,
  sugerida boolean,
  evidencia jsonb not null default '{}'::jsonb,
  codigo text not null,
  estado text not null default 'pendente'
    check (estado in ('pendente', 'desativada', 'mantida', 'desfeita', 'expirada')),
  lote text not null,
  msg_id text,
  antes jsonb,
  decidida_por text,
  decidida_em timestamptz,
  desfeita_por text,
  desfeita_em timestamptz,
  created_at timestamptz not null default now()
);

comment on table public.cs_regras_revisao is
  'Fila de revisão de regras ativas (contradição, vencida, pontual). Só desliga com ok de gestor; volta com "volta <código>".';
comment on column public.cs_regras_revisao.estado is
  'pendente = espera decisão (regra segue ativa); desativada = ok dado; mantida = alguém disse não; desfeita = voltou; expirada = 14 dias sem resposta (regra segue ativa)';
comment on column public.cs_regras_revisao.antes is
  'ativo, estado, motivo_desativacao e desativada_em da regra no momento em que foi desligada';

-- Uma revisão aberta por regra: rodar a varredura de novo não duplica a pergunta.
create unique index if not exists uq_cs_regras_revisao_pendente
  on public.cs_regras_revisao (rule_id) where estado = 'pendente';
-- O código precisa achar uma linha só enquanto ainda serve para alguma coisa ("ok" ou "volta").
create unique index if not exists uq_cs_regras_revisao_codigo_aberto
  on public.cs_regras_revisao (codigo) where estado in ('pendente', 'desativada');
create index if not exists idx_cs_regras_revisao_msg
  on public.cs_regras_revisao (msg_id) where msg_id is not null;
create index if not exists idx_cs_regras_revisao_cliente
  on public.cs_regras_revisao (client_id, created_at desc);

alter table public.cs_regras_revisao enable row level security;
drop policy if exists cs_regras_revisao_service on public.cs_regras_revisao;
create policy cs_regras_revisao_service on public.cs_regras_revisao
  for all to service_role using (true) with check (true);
drop policy if exists cs_regras_revisao_leitura on public.cs_regras_revisao;
create policy cs_regras_revisao_leitura on public.cs_regras_revisao
  for select to authenticated using (true);

drop trigger if exists audit_cs_regras_revisao on public.cs_regras_revisao;
create trigger audit_cs_regras_revisao after insert or update or delete on public.cs_regras_revisao
  for each row execute function public.audit_trigger_func();

notify pgrst, 'reload schema';
