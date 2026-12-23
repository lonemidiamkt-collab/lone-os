-- 20261223000000_registro_entrega.sql — o registro da entrega (23/12/2026).
--
-- Pedido do Roberto: usar os dados das entregas para melhorar o processo com IA, alimentar os agentes e
-- ganhar rapidez e qualidade. Medido em 23/12: 70% das artes aprovadas na primeira versão, e o motivo de
-- cada ajuste era texto solto — dava para ler, não dava para contar.
--
-- 1. entrega_ajustes: um ajuste pedido = uma linha (do social, do cliente ou do CS), com o texto, a
--    categoria e a causa. Quem grava é a transição "pedir_alteracao" (lib/conteudo/producao-server.ts);
--    o histórico entra por /api/system/ajustes (cs_rework_events + ops_log). A categoria vem de quem
--    pediu (um clique na tela) ou da IA (classificado_por = 'ia'), que a pessoa pode corrigir.
-- 2. registro_entrega: uma linha por peça, do pedido ao post real no Instagram. Só leitura, só servidor.
--
-- Idempotente. O código tolera a migration ainda não aplicada (lib/conteudo/ajustes-server.ts).

CREATE TABLE IF NOT EXISTS public.entrega_ajustes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id           uuid NOT NULL REFERENCES public.content_cards(id) ON DELETE CASCADE,
  client_id         uuid REFERENCES public.clients(id) ON DELETE CASCADE,
  -- social (recusou a arte) | cliente (pediu ajuste) | cs
  fonte             text NOT NULL CHECK (fonte IN ('social', 'cliente', 'cs')),
  -- De onde veio a linha: o id da operação (ao vivo) ou da linha de origem (histórico). Repetir não duplica.
  fonte_ref         text NOT NULL,
  versao            integer,
  texto             text NOT NULL CHECK (length(texto) BETWEEN 1 AND 4000),
  quem              text,
  -- info_errada | texto | elemento | acabamento | marca | mudou | refazer | outro (lib/conteudo/ajustes.ts)
  categorias        text[],
  -- erro_producao | pedido_incompleto | cliente_mudou | indefinida
  causa             text CHECK (causa IS NULL OR causa IN ('erro_producao', 'pedido_incompleto', 'cliente_mudou', 'indefinida')),
  classificado_por  text CHECK (classificado_por IS NULL OR classificado_por IN ('pessoa', 'ia')),
  classificado_em   timestamptz,
  confianca         real,
  corrigido_por     text,
  em                timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS entrega_ajustes_origem ON public.entrega_ajustes (fonte, fonte_ref);
CREATE INDEX IF NOT EXISTS entrega_ajustes_cliente ON public.entrega_ajustes (client_id, em DESC);
CREATE INDEX IF NOT EXISTS entrega_ajustes_card ON public.entrega_ajustes (card_id);
CREATE INDEX IF NOT EXISTS entrega_ajustes_sem_categoria ON public.entrega_ajustes (em) WHERE categorias IS NULL;

ALTER TABLE public.entrega_ajustes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.entrega_ajustes FROM anon, authenticated;
COMMENT ON TABLE public.entrega_ajustes IS
  'Cada ajuste pedido numa arte (social, cliente ou CS), com categoria e causa. Base do aprendizado da entrega.';

-- Uma linha por peça. "aprovada_de_primeira" só vale para peça com arte entregue (senão fica nulo).
CREATE OR REPLACE VIEW public.registro_entrega AS
SELECT
  c.id                    AS card_id,
  c.client_id,
  c.client_name,
  c.social_media,
  c.title,
  c.format,
  c.status::text          AS status,
  c.created_at,
  c.due_date,
  c.archived_at,
  pr.id                   AS pedido_id,
  pr.created_at           AS pedido_em,
  pr.assigned_designer    AS designer,
  length(coalesce(nullif(pr.briefing, ''), c.briefing, ''))  AS pedido_tamanho,
  coalesce(ref.n, 0) + coalesce(cardinality(pr.attachments), 0) AS referencias,
  (c.pilar IS NOT NULL)::int + (c.objetivo IS NOT NULL)::int + (c.angulo IS NOT NULL)::int
    + (c.dor_alvo IS NOT NULL)::int + (c.posicao_funil IS NOT NULL)::int AS campos_estrategia,
  coalesce(d.versoes, 0)  AS versoes,
  d.primeira_entrega_em,
  d.ultima_entrega_em,
  coalesce(aj.social, 0)  AS ajustes_social,
  coalesce(aj.cliente, 0) AS ajustes_cliente,
  coalesce(aj.total, 0)   AS ajustes_total,
  CASE WHEN coalesce(d.versoes, 0) = 0 THEN NULL
       ELSE d.versoes = 1 AND coalesce(aj.total, 0) = 0 END AS aprovada_de_primeira,
  c.client_approved_at,
  c.ig_permalink,
  ig.posted_at            AS postado_em,
  ig.curtidas,
  ig.comentarios,
  CASE WHEN ig.posted_at IS NULL OR c.due_date IS NULL THEN NULL
       ELSE (ig.posted_at AT TIME ZONE 'America/Sao_Paulo')::date = c.due_date END AS postado_no_dia
FROM public.content_cards c
LEFT JOIN LATERAL (
  SELECT r.id, r.created_at, r.assigned_designer, r.briefing, r.attachments
    FROM public.design_requests r
   WHERE r.id = c.design_request_id OR r.content_card_id = c.id
   ORDER BY (r.id = c.design_request_id) DESC, r.created_at DESC
   LIMIT 1
) pr ON true
LEFT JOIN LATERAL (
  SELECT count(*)::int AS n FROM public.card_attachments a WHERE a.card_id = c.id AND a.tipo = 'referencia'
) ref ON true
LEFT JOIN LATERAL (
  SELECT max(e.version)::int AS versoes, min(e.delivered_at) AS primeira_entrega_em, max(e.delivered_at) AS ultima_entrega_em
    FROM public.creative_deliveries e WHERE e.card_id = c.id
) d ON true
LEFT JOIN LATERAL (
  SELECT count(*)::int AS total,
         count(*) FILTER (WHERE x.fonte = 'social')::int AS social,
         count(*) FILTER (WHERE x.fonte <> 'social')::int AS cliente
    FROM public.entrega_ajustes x WHERE x.card_id = c.id
) aj ON true
LEFT JOIN public.client_ig_posts ig ON ig.media_id = c.ig_media_id;

REVOKE ALL ON public.registro_entrega FROM anon, authenticated;
COMMENT ON VIEW public.registro_entrega IS
  'Uma linha por peça: pedido, referências, versões, ajustes, aprovação e o post real. Só o servidor lê.';

NOTIFY pgrst, 'reload schema';
