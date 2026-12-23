-- Programador: post avulso e vídeo (23/12/2026).
--
-- Pedido do Roberto: "às vezes ele pega um post que estava solto, que não estava ali e programa… às vezes ele quer
-- programar um vídeo". Até aqui toda publicação nascia de um card com arte entregue (imagem).
--
-- 1. Post avulso: publicacoes.card_id passa a aceitar nulo, só com origem 'avulso'. Avulso pode, opcionalmente,
--    apontar para um card (o Reels de um card de vídeo): aí a trava "uma viva por card × destino × conta" continua
--    valendo, e quando sai o card vai para No ar. A mídia do avulso NÃO vem do card, então o gatilho de "o card
--    mudou → reconfirmar" não mexe nele.
-- 2. Vídeo: coluna midia ('imagem' | 'video'). Instagram publica como Reels; o preparo começa 30 min antes (vídeo
--    demora a processar na Meta). Facebook publica em /{page}/videos.
-- 3. Bucket arts aceita MOV (video/quicktime), além de MP4.
--
-- Idempotente. Depende de 20261222200000_programador.sql e 20261222210000_programador_reconfirmar.sql.

ALTER TABLE public.publicacoes ALTER COLUMN card_id DROP NOT NULL;

ALTER TABLE public.publicacoes ADD COLUMN IF NOT EXISTS midia text NOT NULL DEFAULT 'imagem';

DO $$ BEGIN
  ALTER TABLE public.publicacoes ADD CONSTRAINT publicacoes_midia_check CHECK (midia IN ('imagem', 'video'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- origem ganha 'avulso' (o CHECK da criação não tinha nome próprio: o Postgres o chamou publicacoes_origem_check).
ALTER TABLE public.publicacoes DROP CONSTRAINT IF EXISTS publicacoes_origem_check;
ALTER TABLE public.publicacoes ADD CONSTRAINT publicacoes_origem_check
  CHECK (origem IN ('manual', 'pre_programado', 'lote', 'avulso'));

-- Sem card só o avulso.
DO $$ BEGIN
  ALTER TABLE public.publicacoes ADD CONSTRAINT publicacoes_card_ou_avulso CHECK (card_id IS NOT NULL OR origem = 'avulso');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS publicacoes_avulsas ON public.publicacoes (publicar_em) WHERE card_id IS NULL;

-- O gatilho do card não mexe em avulso (a mídia dele não é a do card).
CREATE OR REPLACE FUNCTION public.publicacoes_card_mudou()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.publicacoes
     SET estado = 'precisa_reconfirmar',
         container_id = NULL,
         container_em = NULL,
         atualizado_em = now()
   WHERE card_id = NEW.id
     AND origem <> 'avulso'
     AND estado IN ('sugerido', 'programado', 'segurado', 'preparando');
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.publicacoes_card_mudou() FROM PUBLIC, anon, authenticated;

-- Reserva da rodada: vídeo no Instagram começa o preparo 30 min antes (imagem continua 10 min).
CREATE OR REPLACE FUNCTION public.programador_reservar(p_limite integer)
RETURNS SETOF public.publicacoes
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.publicacoes p
     SET reservado_ate = now() + interval '3 minutes'
   WHERE p.id IN (
     SELECT id FROM public.publicacoes
      WHERE (reservado_ate IS NULL OR reservado_ate < now())
        AND (proxima_tentativa_em IS NULL OR proxima_tentativa_em <= now())
        AND (
              (estado = 'programado'
                 AND publicar_em <= now() + CASE
                   WHEN destino = 'instagram' AND midia = 'video' THEN interval '30 minutes'
                   WHEN destino = 'instagram' THEN interval '10 minutes'
                   ELSE interval '0' END)
           OR (estado = 'preparando' AND publicar_em <= now() + interval '1 minute')
           OR (estado IN ('publicando', 'duvida'))
        )
      ORDER BY publicar_em
      LIMIT greatest(1, least(p_limite, 20))
      FOR UPDATE SKIP LOCKED)
  RETURNING p.*;
$$;
REVOKE ALL ON FUNCTION public.programador_reservar(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.programador_reservar(integer) TO service_role;

-- MOV no bucket das artes (o limite de 25 MB do bucket continua).
UPDATE storage.buckets
   SET allowed_mime_types = array_append(allowed_mime_types, 'video/quicktime')
 WHERE id = 'arts'
   AND allowed_mime_types IS NOT NULL
   AND NOT ('video/quicktime' = ANY (allowed_mime_types));

ALTER TABLE public.publicacoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.publicacoes FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';
