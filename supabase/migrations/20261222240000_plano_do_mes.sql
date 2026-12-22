-- 20261222240000_plano_do_mes.sql — o planejamento do mês de cada cliente, editável pelo social.
--
-- Reaproveita content_period_plans (o motor de calendário já grava aqui o objetivo e o mix de pilares).
-- O plano editável usa periodo = 'AAAA-MM' — o mesmo formato que o resumo diário (cs-digest) procura
-- para cobrar "cliente sem plano do mês que vem". Preencher o mês para a cobrança sozinha.
--
-- `dias`: [{ "dia": "2027-01-05", "tipo": "post|data|promo|evento", "tema": "...", "obs": "..." }]
-- Quem lê: a legenda (tema do dia do card) e o Loninho (foco do mês e o que vem nos próximos dias).
--
-- Só acrescenta colunas com padrão: o que o motor grava continua igual.

ALTER TABLE public.content_period_plans
  ADD COLUMN IF NOT EXISTS foco           text,
  ADD COLUMN IF NOT EXISTS dias           jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS observacoes    text,
  ADD COLUMN IF NOT EXISTS atualizado_por text,
  ADD COLUMN IF NOT EXISTS updated_at     timestamptz NOT NULL DEFAULT now();

DO $$ BEGIN
  ALTER TABLE public.content_period_plans
    ADD CONSTRAINT content_period_plans_dias_array CHECK (jsonb_typeof(dias) = 'array');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Fechada como já estava na prática (RLS ligado e nenhuma política): só as rotas do servidor leem.
ALTER TABLE public.content_period_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.content_period_plans FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';
