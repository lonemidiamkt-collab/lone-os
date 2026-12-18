-- 18/12/2026 — Integrações por cliente: descoberta automática com registro e "desfazer" (lib/integracoes/).
--
-- Pedido do Roberto: "o sistema já tem que tentar fazer isso de forma automática: viu que a Lone Mídia tem acesso
-- àquele cliente, então já tem que linkar". A descoberta (POST /api/system/integracoes-descoberta) casa contas de
-- anúncio, páginas/Instagram, contas do Google Ads, perfis, propriedades do Analytics e grupos do WhatsApp com os
-- clientes. Liga sozinho só o casamento forte, único e livre; o resto vira sugestão.
--
-- Duas tabelas:
--   integracao_vinculos  — TODA ligação feita pela descoberta (e toda confirmação de sugestão): quem, quando, de onde,
--                          o que havia antes. É daqui que sai o "desfazer". Desfazer não apaga a linha: marca
--                          desfeito_em/por — o histórico fica.
--   integracao_sugestoes — o que a descoberta achou e não ligou sozinha (aberta), e o que a pessoa recusou ou desfez
--                          (recusada): par recusado não volta nem como sugestão, nem como ligação automática.
--
-- Sem esta migração o código continua funcionando como antes: a descoberta roda só em modo de ensaio (não liga nada
-- sozinha, porque não teria como desfazer) e a tela mostra o estado de cada cliente sem as sugestões novas.

create table if not exists public.integracao_vinculos (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  tipo text not null check (tipo in ('meta', 'instagram', 'google_ads', 'perfil', 'analytics', 'whatsapp')),
  chave text not null,
  nome text,
  -- automatica = a descoberta ligou sozinha; sugestao = a pessoa confirmou uma sugestão na tela
  origem text not null check (origem in ('automatica', 'sugestao')),
  pontos smallint,
  motivo text,
  -- valor das colunas da ficha antes de ligar (sempre vazio na automática — ela só liga quem não tem)
  antes jsonb not null default '{}'::jsonb,
  feito_por text not null,
  feito_em timestamptz not null default now(),
  desfeito_por text,
  desfeito_em timestamptz
);

comment on table public.integracao_vinculos is
  'Ligações de integração feitas pela descoberta automática ou confirmadas de sugestão. Desfazer marca desfeito_em (não apaga).';

create index if not exists idx_integracao_vinculos_cliente on public.integracao_vinculos (client_id, feito_em desc);
create index if not exists idx_integracao_vinculos_abertos on public.integracao_vinculos (tipo, chave) where desfeito_em is null;

create table if not exists public.integracao_sugestoes (
  client_id uuid not null references public.clients(id) on delete cascade,
  tipo text not null check (tipo in ('meta', 'instagram', 'google_ads', 'perfil', 'analytics', 'whatsapp')),
  chave text not null,
  nome text,
  pontos smallint,
  motivo text,
  -- o que a gravação precisa além da chave (login da MCC, página do Instagram); sem segredo
  extra jsonb not null default '{}'::jsonb,
  estado text not null default 'aberta' check (estado in ('aberta', 'recusada')),
  recusada_por text,
  recusada_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  primary key (client_id, tipo, chave)
);

comment on table public.integracao_sugestoes is
  'O que a descoberta achou e não ligou sozinha (aberta) e o que a pessoa recusou/desfez (recusada — não volta).';

create index if not exists idx_integracao_sugestoes_abertas on public.integracao_sugestoes (tipo) where estado = 'aberta';

alter table public.integracao_vinculos enable row level security;
alter table public.integracao_sugestoes enable row level security;

drop policy if exists integracao_vinculos_service on public.integracao_vinculos;
create policy integracao_vinculos_service on public.integracao_vinculos
  for all to service_role using (true) with check (true);
drop policy if exists integracao_sugestoes_service on public.integracao_sugestoes;
create policy integracao_sugestoes_service on public.integracao_sugestoes
  for all to service_role using (true) with check (true);

drop trigger if exists audit_integracao_vinculos on public.integracao_vinculos;
create trigger audit_integracao_vinculos after insert or update or delete on public.integracao_vinculos
  for each row execute function public.audit_trigger_func();

notify pgrst, 'reload schema';
