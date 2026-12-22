-- Até quando cada cliente está programado (22/12/2026). Pedido do Roberto: a data do card é o prazo do
-- designer, não o dia do post, e o time programa fora do painel — o mapa da semana acusava falta de post
-- em cliente já programado para o mês. Aqui o social informa "programado até" por cliente.
--
-- O código tolera esta migration ainda não aplicada (lib/conteudo/programacao-server.ts). Idempotente.

CREATE TABLE IF NOT EXISTS public.social_programacao (
  client_id      uuid PRIMARY KEY REFERENCES public.clients(id) ON DELETE CASCADE,
  -- Último dia com post programado. NULL = informação retirada ("não sei").
  ate            date,
  informado_por  text,
  informado_em   timestamptz NOT NULL DEFAULT now()
);

-- RLS fail-closed: só a service role (a rota /api/conteudo/programacao, que confere o papel) lê e grava.
ALTER TABLE public.social_programacao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.social_programacao FROM anon, authenticated;

COMMENT ON TABLE public.social_programacao IS
  'Ate que dia os posts de cada cliente estao programados, informado pelo social.';

NOTIFY pgrst, 'reload schema';
