-- Gavetas de processos (18/12/2026). Pedido do Roberto: "um lugar onde a gente guarde os processos da
-- empresa e cada setor tem acesso àquilo. É como se fossem gavetas: a pessoa clica na gaveta e tem o PDF".
--
-- Evolui o Hub de Processos (infrastructure/supabase/migrations/083 e 084), sem criar biblioteca nova:
--   1. duas áreas (gavetas) novas no enum process_area: design e adm (Administrativo/Financeiro);
--   2. process_attachments: PDF pronto (manual, apostila) anexado a uma gaveta, com o texto extraído no
--      upload para o Loninho e os agentes lerem (lib/processos/contexto.ts);
--   3. bucket PRIVADO `processos` para esses PDFs (link assinado, nunca público).
--
-- O código tolera esta migration ainda não aplicada (lib/processos/anexos.ts → temTabelaAnexos e a rota
-- de criação, que avisa quando o banco ainda não conhece design/adm). Idempotente: pode rodar de novo.
--
-- ALTER TYPE ... ADD VALUE não pode ser usado na mesma transação em que é criado; aqui só se adiciona,
-- nenhum INSERT usa os valores novos.

ALTER TYPE process_area ADD VALUE IF NOT EXISTS 'design' AFTER 'social';
ALTER TYPE process_area ADD VALUE IF NOT EXISTS 'adm' AFTER 'comercial';

CREATE TABLE IF NOT EXISTS public.process_attachments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- A gaveta. Texto (e não o enum) para a tabela não depender da ordem do ALTER TYPE acima;
  -- o CHECK segura os mesmos valores.
  area           text NOT NULL CHECK (area IN ('social','design','traffic','cs','comercial','adm','geral')),
  title          text NOT NULL,
  file_name      text NOT NULL,
  storage_path   text NOT NULL,
  mime_type      text NOT NULL DEFAULT 'application/pdf',
  size_bytes     bigint,
  pages          integer,
  -- Texto extraído do PDF no upload (pdf-parse). Vazio = PDF de imagem: o arquivo serve para gente,
  -- mas não dá contexto para o Loninho (a tela mostra "sem texto para o Loninho").
  extracted_text text NOT NULL DEFAULT '',
  has_text       boolean NOT NULL DEFAULT false,
  uploaded_by    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  -- Remover é soft delete: a tela oferece "Desfazer" (docs/ERRO_RECUPERAVEL.md, ponto 2).
  deleted_at     timestamptz,
  deleted_by     text
);

CREATE INDEX IF NOT EXISTS idx_process_attachments_area
  ON public.process_attachments (area, created_at DESC) WHERE deleted_at IS NULL;

-- RLS fail-closed, como processes/process_versions/process_steps: só a service role (rotas de servidor,
-- que aplicam lib/processos/permissoes.ts) lê e grava.
ALTER TABLE public.process_attachments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.process_attachments FROM anon, authenticated;

-- Bucket PRIVADO: manual interno não fica em URL pública adivinhável (vazamento de junho).
INSERT INTO storage.buckets (id, name, public)
VALUES ('processos', 'processos', false)
ON CONFLICT (id) DO UPDATE SET public = false;

COMMENT ON TABLE public.process_attachments IS
  'Gavetas de processos: PDF pronto anexado a uma area (gaveta), com texto extraido para os agentes.';

NOTIFY pgrst, 'reload schema';
