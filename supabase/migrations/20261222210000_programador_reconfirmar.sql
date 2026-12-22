-- Programador (22/12/2026): mudou o card depois de programar → a publicação vai para "precisa reconfirmar".
--
-- A arte nova derruba a aprovação em dois lugares (função entregar_arte no banco e quedaPelaArteNova no código), e
-- "cancelar entrega" mexe no card por SQL. Por isso a regra fica num gatilho no próprio card, e não nas rotas.
-- A rodada da fila também recalcula o hash antes de publicar: este gatilho existe para a tela e o aviso
-- mostrarem na hora, não para ser a única trava. Idempotente; depende de 20261222200000_programador.sql.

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
     AND estado IN ('sugerido', 'programado', 'segurado', 'preparando');
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS publicacoes_card_mudou ON public.content_cards;
CREATE TRIGGER publicacoes_card_mudou
  AFTER UPDATE OF caption, hashtags, designer_delivered_at, archived_at, alteracao_pendente_em, status
  ON public.content_cards
  FOR EACH ROW
  WHEN (
       OLD.caption IS DISTINCT FROM NEW.caption
    OR OLD.hashtags IS DISTINCT FROM NEW.hashtags
    OR OLD.designer_delivered_at IS DISTINCT FROM NEW.designer_delivered_at
    OR (NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL)
    OR (NEW.alteracao_pendente_em IS NOT NULL AND OLD.alteracao_pendente_em IS NULL)
    -- Card que sai de Agendado para trás (alteração, volta ao cliente). Ir para No ar não conta.
    OR (OLD.status = 'scheduled' AND NEW.status NOT IN ('scheduled', 'published'))
  )
  EXECUTE FUNCTION public.publicacoes_card_mudou();

REVOKE ALL ON FUNCTION public.publicacoes_card_mudou() FROM PUBLIC, anon, authenticated;
