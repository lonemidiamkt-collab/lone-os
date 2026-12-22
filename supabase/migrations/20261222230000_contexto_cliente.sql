-- Contexto do cliente (22/12/2026). Pedido do Roberto: guardar o máximo de contexto de cada cliente
-- para a IA (legenda, Loninho, designer, IA de imagem) e para o time consultar a mesma ficha.
--
-- 1. client_briefings: colunas que o código já lê e grava em produção mas nunca tiveram migration
--    (contato e os campos do estrategista), mais a ficha de legenda (voz, abertura, estrutura, fecho),
--    as pendências a confirmar com o cliente e os assuntos mais tratados. Tudo dentro da versão do
--    briefing: salvar continua criando versão nova, com histórico.
-- 2. client_legendas_modelo: legendas de exemplo por cliente. Só as APROVADAS entram no prompt como
--    exemplo de estilo — as publicadas pela conta têm vícios (asteriscos, telefone errado) e entram
--    guardadas, mas desligadas, até alguém aprovar.
-- 3. client_art_bank: o banco de artes aprovadas. Cópia da referência ao arquivo no momento da
--    aprovação; não depende do card (card apagado apaga card_attachments por cascata, o arquivo no
--    Storage fica). Quem grava é a rotina /api/system/banco-artes, com a mesma regra do "Enviar pro
--    cliente" (lib/cs/envio-aprovacao.ts) — não há gatilho no banco de propósito.
--
-- Idempotente. O código tolera a migration ainda não aplicada (ver lib/conteudo/banco-artes-server.ts
-- e lib/cs/ficha-legenda-server.ts).

-- ── 1. client_briefings ─────────────────────────────────────────────────────
ALTER TABLE public.client_briefings
  ADD COLUMN IF NOT EXISTS contato              text,
  ADD COLUMN IF NOT EXISTS desejos              text[],
  ADD COLUMN IF NOT EXISTS objecoes             text[],
  ADD COLUMN IF NOT EXISTS crenca_atual         text,
  ADD COLUMN IF NOT EXISTS crenca_desejada      text,
  ADD COLUMN IF NOT EXISTS diferenciais         text[],
  ADD COLUMN IF NOT EXISTS angulos_concorrencia text[],
  ADD COLUMN IF NOT EXISTS maturidade_marca     text,
  ADD COLUMN IF NOT EXISTS mix_pilares          jsonb,
  -- { voz, abre, estrutura: string[], fecho } — como a gente escreve para este cliente.
  ADD COLUMN IF NOT EXISTS ficha_legenda        jsonb,
  -- O que ainda precisa ser confirmado com o cliente. Nunca é tratado como fato pela IA.
  ADD COLUMN IF NOT EXISTS pendencias           text[],
  -- { "Assunto": contagem } — temas mais tratados nos últimos 3 meses.
  ADD COLUMN IF NOT EXISTS assuntos             jsonb;

-- ── 2. client_legendas_modelo ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.client_legendas_modelo (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  -- produto | institucional | publicada
  tipo          text NOT NULL CHECK (tipo IN ('produto', 'institucional', 'publicada')),
  texto         text NOT NULL CHECK (length(texto) BETWEEN 10 AND 3000),
  -- guia (escrita no padrão Lone) | publicada (tirada do Instagram) | social (o time cadastrou)
  origem        text NOT NULL CHECK (origem IN ('guia', 'publicada', 'social')),
  aprovado      boolean NOT NULL DEFAULT false,
  aprovado_por  text,
  aprovado_em   timestamptz,
  publicado_em  date,
  formato       text,
  curtidas      integer,
  ativo         boolean NOT NULL DEFAULT true,
  criado_por    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_legendas_modelo_cliente ON public.client_legendas_modelo (client_id) WHERE ativo;
-- O mesmo texto não entra duas vezes para o mesmo cliente (importação repetida).
CREATE UNIQUE INDEX IF NOT EXISTS client_legendas_modelo_unico ON public.client_legendas_modelo (client_id, md5(texto));

ALTER TABLE public.client_legendas_modelo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.client_legendas_modelo FROM anon, authenticated;
COMMENT ON TABLE public.client_legendas_modelo IS
  'Legendas de exemplo por cliente. So as aprovadas entram no prompt da legenda.';

-- ── 3. client_art_bank ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.client_art_bank (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  -- Sem FK de propósito: o banco guarda a arte mesmo se o card for apagado.
  card_id       uuid NOT NULL,
  delivery_id   uuid,
  attachment_id uuid,
  n             smallint NOT NULL DEFAULT 1,
  url           text NOT NULL,
  path          text,
  formato       text,
  tema          text,
  pilar         text,
  objetivo      text,
  legenda       text,
  -- aprovacao | publicacao | historico (cards de antes da rotina) | drive (importado à mão)
  origem        text NOT NULL CHECK (origem IN ('aprovacao', 'publicacao', 'historico', 'drive')),
  aprovado_em   timestamptz,
  publicado_em  timestamptz,
  ig_permalink  text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
-- A mesma arte (mesmo arquivo do mesmo card) entra uma vez; a rotina pode rodar quantas vezes quiser.
CREATE UNIQUE INDEX IF NOT EXISTS client_art_bank_unico ON public.client_art_bank (card_id, url);
CREATE INDEX IF NOT EXISTS client_art_bank_cliente ON public.client_art_bank (client_id, aprovado_em DESC);

ALTER TABLE public.client_art_bank ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.client_art_bank FROM anon, authenticated;
COMMENT ON TABLE public.client_art_bank IS
  'Banco de artes aprovadas por cliente (contexto para o time e para a IA de imagem).';

NOTIFY pgrst, 'reload schema';
