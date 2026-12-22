-- Posts programados lidos da Meta (22/12/2026). O time programa no Business Suite, sempre Facebook + Instagram
-- juntos; a Meta só lista os programados da PÁGINA (/{page}/scheduled_posts), então o Facebook responde pelos dois
-- até a hora do post, e depois dela a rotina social-agendados confere o que saiu em cada rede.
--
-- O código tolera esta migration ainda não aplicada (lib/conteudo/programacao-server.ts). Idempotente.

CREATE TABLE IF NOT EXISTS public.social_agendados (
  post_id        text PRIMARY KEY,
  client_id      uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  agendado_para  timestamptz NOT NULL,
  legenda        text,
  thumb          text,
  -- programado · publicado (achado no Instagram) · so_facebook · nao_publicado · retirado (saiu da lista antes da hora)
  estado         text NOT NULL DEFAULT 'programado'
                 CHECK (estado IN ('programado', 'publicado', 'so_facebook', 'nao_publicado', 'retirado')),
  ig_media_id    text,
  visto_em       timestamptz NOT NULL DEFAULT now(),
  conferido_em   timestamptz
);
CREATE INDEX IF NOT EXISTS social_agendados_cliente_quando ON public.social_agendados (client_id, agendado_para);
CREATE INDEX IF NOT EXISTS social_agendados_estado_quando ON public.social_agendados (estado, agendado_para);

-- Como foi a última leitura de cada cliente: sem isto, "a Meta recusou" ficaria igual a "não tem nada programado".
CREATE TABLE IF NOT EXISTS public.social_meta_leitura (
  client_id    uuid PRIMARY KEY REFERENCES public.clients(id) ON DELETE CASCADE,
  tentou_em    timestamptz NOT NULL DEFAULT now(),
  lido_em      timestamptz,
  programados  integer,
  erro         text
);

ALTER TABLE public.social_agendados ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_meta_leitura ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.social_agendados, public.social_meta_leitura FROM anon, authenticated;

COMMENT ON TABLE public.social_agendados IS 'Posts programados nas Paginas dos clientes, lidos da Meta, e se sairam na hora.';
COMMENT ON TABLE public.social_meta_leitura IS 'Resultado da ultima leitura dos programados de cada cliente na Meta.';

NOTIFY pgrst, 'reload schema';
