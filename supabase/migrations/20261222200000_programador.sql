-- Programador (22/12/2026): o Lone OS programa e publica no Facebook e no Instagram.
--
-- Por quê: o que é programado no Business Suite não aparece na API da Meta (Página de um cliente, 22/12:
-- /{page}/scheduled_posts vazio com post marcado para o dia seguinte). Só o que o Lone OS publicar ele enxerga.
--
-- Esta parte cria só a base: nenhuma tela grava aqui ainda e nenhuma rotina publica. Idempotente.

-- Uma linha por card × destino × conta. A "foto" é o post como estava quando foi programado.
CREATE TABLE IF NOT EXISTS public.publicacoes (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id               uuid NOT NULL REFERENCES public.content_cards(id) ON DELETE CASCADE,
  client_id             uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  destino               text NOT NULL CHECK (destino IN ('instagram', 'facebook')),
  conta_id              text NOT NULL,            -- id do Instagram ou da Página, congelado ao programar
  publicar_em           timestamptz NOT NULL,
  estado                text NOT NULL DEFAULT 'programado' CHECK (estado IN (
                          'sugerido', 'programado', 'precisa_reconfirmar', 'segurado', 'preparando',
                          'publicando', 'duvida', 'no_ar', 'falhou', 'cancelado')),
  origem                text NOT NULL DEFAULT 'manual' CHECK (origem IN ('manual', 'pre_programado', 'lote')),
  foto                  jsonb NOT NULL,           -- { legenda, artes[{anexoId,url,largura,altura}], deliveryId, altText }
  foto_hash             text NOT NULL,
  operation_id          text NOT NULL UNIQUE,     -- do clique: repetir o clique não cria outra linha
  tentativas            integer NOT NULL DEFAULT 0,
  proxima_tentativa_em  timestamptz,
  reservado_ate         timestamptz,              -- a rodada da fila que pegou a linha; vencido = livre de novo
  container_id          text,                     -- Instagram: mídia preparada na Meta
  container_em          timestamptz,
  post_id               text,
  permalink             text,
  publicado_em          timestamptz,
  erro                  text,
  erro_codigo           integer,
  motivo_segurado       text,
  motivo_sem_aprovacao  text,
  programado_por        text NOT NULL,
  programado_em         timestamptz NOT NULL DEFAULT now(),
  cancelado_por         text,
  cancelado_em          timestamptz,
  atualizado_em         timestamptz NOT NULL DEFAULT now()
);

-- A trava contra post em dobro: só uma publicação viva por card × destino × conta. "No ar" e "falhou" também
-- travam (reprogramar uma falha reaproveita a linha); só "cancelado" libera.
CREATE UNIQUE INDEX IF NOT EXISTS publicacoes_uma_viva
  ON public.publicacoes (card_id, destino, conta_id) WHERE estado <> 'cancelado';
-- O mesmo post da Meta nunca é de duas publicações.
CREATE UNIQUE INDEX IF NOT EXISTS publicacoes_post_unico
  ON public.publicacoes (destino, post_id) WHERE post_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS publicacoes_fila ON public.publicacoes (estado, publicar_em);
CREATE INDEX IF NOT EXISTS publicacoes_cliente ON public.publicacoes (client_id, publicar_em);
CREATE INDEX IF NOT EXISTS publicacoes_card ON public.publicacoes (card_id);

-- Pausas: client_id nulo = pausa geral. Nenhuma volta sozinha pela data: só alguém retomando.
CREATE TABLE IF NOT EXISTS public.programador_pausas (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    uuid REFERENCES public.clients(id) ON DELETE CASCADE,
  motivo       text NOT NULL,
  automatica   boolean NOT NULL DEFAULT false,
  causa        text NOT NULL DEFAULT 'manual' CHECK (causa IN ('manual', 'token', 'falhas', 'cota')),
  pausado_por  text NOT NULL,
  pausado_em   timestamptz NOT NULL DEFAULT now(),
  retomado_por text,
  retomado_em  timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS programador_uma_pausa_aberta
  ON public.programador_pausas (coalesce(client_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE retomado_em IS NULL;

-- Padrões de post por cliente: horários, destinos, hashtags fixas e se a aprovação já sugere a programação.
CREATE TABLE IF NOT EXISTS public.client_padroes_post (
  client_id      uuid PRIMARY KEY REFERENCES public.clients(id) ON DELETE CASCADE,
  horarios       jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{"dia":1,"hora":"11:30"}] (dia: 0 = domingo)
  destinos       text[] NOT NULL DEFAULT '{instagram,facebook}',
  hashtags_fixas text,
  pre_programar  boolean NOT NULL DEFAULT false,
  -- Desde quando: só card aprovado depois disto vira sugestão (o de antes pode estar no mLabs).
  pre_programar_desde timestamptz,
  atualizado_por text,
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);

-- Batida de vida da fila: o vigia (crontab, fora do worker) acusa fila parada.
CREATE TABLE IF NOT EXISTS public.programador_estado (
  id             smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  ultima_rodada  timestamptz,
  ultimo_ok      boolean,
  detalhe        text
);
INSERT INTO public.programador_estado (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Reserva atômica da rodada (supabase-js não faz SKIP LOCKED). Não muda o estado: só põe uma reserva de
-- 3 minutos. Se o app cair no meio, a reserva vence e a próxima rodada pega de novo — e uma linha que ficou em
-- "publicando" é tratada como dúvida (confere na conta antes de tentar), nunca publicada às cegas.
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
                 AND publicar_em <= now() + CASE WHEN destino = 'instagram' THEN interval '10 minutes' ELSE interval '0' END)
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

ALTER TABLE public.publicacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.programador_pausas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_padroes_post ADD COLUMN IF NOT EXISTS pre_programar_desde timestamptz;
ALTER TABLE public.client_padroes_post ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.programador_estado ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.publicacoes, public.programador_pausas, public.client_padroes_post, public.programador_estado
  FROM anon, authenticated;

COMMENT ON TABLE public.publicacoes IS 'Posts que o Lone OS programa e publica: um por card, destino e conta.';
COMMENT ON TABLE public.programador_pausas IS 'Pausas do Programador; client_id nulo = pausa geral. So volta com alguem retomando.';
COMMENT ON TABLE public.client_padroes_post IS 'Horarios, destinos e hashtags padrao de post de cada cliente.';
COMMENT ON TABLE public.programador_estado IS 'Ultima rodada da fila do Programador (vigia de fila parada).';

NOTIFY pgrst, 'reload schema';
