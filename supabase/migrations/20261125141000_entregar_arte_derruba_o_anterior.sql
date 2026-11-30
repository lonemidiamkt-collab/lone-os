-- 25/11/2026 — entregar_arte() derruba o que valia para a arte anterior NA MESMA TRANSAÇÃO (D6; revisão da Onda 4).
--
-- A entrega gravava a arte nova e só depois, em outra chamada, o servidor tirava a conferência, a aprovação e o
-- agendamento. Entre as duas, o card mostrava a arte nova como aprovada; se a segunda falhasse, ficava assim.
-- Muda três coisas em relação à 20261021120000, o resto é igual:
--   · a queda (conferência, aprovação, agendamento, volta à Revisão interna) entra no mesmo update do card; no ar não volta;
--   · o "antes" guardado no ops_log ganha os carimbos e a capa (quem repete o clique sabe o que caiu; o cancelamento usa);
--   · a idempotência é conferida depois da trava do card.
-- O servidor funciona antes e depois desta migração: a transição de etapa continua lá e, com ela, não acha o que derrubar.

create or replace function public.entregar_arte(
  p_card_id uuid,
  p_design_request_id uuid,
  p_attachment_ids uuid[],
  p_urls_externas text[],
  p_quem text,
  p_operation_id text,
  p_correlation_id text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_card content_cards%rowtype;
  v_dr design_requests%rowtype;
  v_dr_id uuid;
  v_prev jsonb;
  v_delivery_id uuid;
  v_version integer;
  v_urls text[];
  v_n_anexos integer;
  v_n_entrega integer;
  v_n_referencia integer;
  v_before jsonb;
  v_after jsonb;
  v_no_ar boolean;
  v_volta boolean;
begin
  if p_operation_id is null or length(p_operation_id) < 8 then
    raise exception 'operation_id obrigatório' using errcode = 'P0001';
  end if;

  -- trava o card (duas entregas simultâneas do mesmo card ficam em fila)
  select * into v_card from content_cards where id = p_card_id for update;
  if not found then raise exception 'card não encontrado' using errcode = 'P0002'; end if;

  -- IDEMPOTÊNCIA: já rodou? devolve o mesmo resultado, sem tocar em nada. Depois da trava: o clique duplo simultâneo
  -- espera o primeiro em vez de bater na chave única.
  select after into v_prev from ops_log where action = 'entregar_arte' and operation_id = p_operation_id;
  if v_prev is not null then
    return v_prev || jsonb_build_object('repetida', true);
  end if;
  if v_card.archived_at is not null then raise exception 'card arquivado — desarquive antes de entregar' using errcode = 'P0003'; end if;

  v_dr_id := coalesce(p_design_request_id, v_card.design_request_id);
  if v_dr_id is not null then
    select * into v_dr from design_requests where id = v_dr_id for update;
    if not found then raise exception 'demanda não encontrada' using errcode = 'P0002'; end if;
    if v_dr.content_card_id is not null and v_dr.content_card_id <> p_card_id then
      raise exception 'demanda pertence a outro card' using errcode = 'P0004';
    end if;
    if not transicao_demanda_valida(v_dr.status::text, 'done') then
      raise exception 'demanda em % não pode ser entregue', v_dr.status::text using errcode = 'P0005';
    end if;
  end if;

  -- anexos: têm que ser deste card
  select count(*) into v_n_anexos from card_attachments where id = any(coalesce(p_attachment_ids, '{}')) and card_id = p_card_id;
  if v_n_anexos <> coalesce(array_length(p_attachment_ids, 1), 0) then
    raise exception 'anexo não pertence a este card' using errcode = 'P0006';
  end if;

  -- REFERÊNCIA NÃO É ENTREGA: só conta (e só marca) o que não é referência do social.
  select count(*) into v_n_entrega from card_attachments
    where id = any(coalesce(p_attachment_ids, '{}')) and card_id = p_card_id and tipo is distinct from 'referencia';
  v_n_referencia := v_n_anexos - v_n_entrega;

  if v_n_entrega = 0 and coalesce(array_length(p_urls_externas, 1), 0) = 0 then
    if v_n_referencia > 0 then
      raise exception 'entrega sem arte: só veio referência do social — anexe a arte final ou cole o link' using errcode = 'P0007';
    end if;
    raise exception 'entrega sem arte: anexe pelo menos uma arte ou um link' using errcode = 'P0007';
  end if;

  v_before := jsonb_build_object(
    'card', jsonb_build_object('status', v_card.status::text, 'designer_delivered_at', v_card.designer_delivered_at, 'alteracao_pendente_em', v_card.alteracao_pendente_em,
      'social_confirmed_at', v_card.social_confirmed_at, 'client_approved_at', v_card.client_approved_at, 'scheduled_at', v_card.scheduled_at, 'image_url', v_card.image_url),
    'demanda', case when v_dr_id is null then null else jsonb_build_object('status', v_dr.status::text, 'attachments', to_jsonb(v_dr.attachments)) end);

  -- versão: a anterior vira "substituída"
  select coalesce(max(version), 0) + 1 into v_version from creative_deliveries where card_id = p_card_id;
  update creative_deliveries set status = 'substituida' where card_id = p_card_id and status = 'entregue';
  insert into creative_deliveries (card_id, design_request_id, version, delivered_by, status, revision_reason, operation_id, correlation_id)
    values (p_card_id, v_dr_id, v_version, p_quem, 'entregue', v_card.alteracao_motivo, p_operation_id, p_correlation_id)
    returning id into v_delivery_id;

  -- anexos desta entrega: tipo entrega + vínculo com a versão — NUNCA a referência
  update card_attachments set tipo = 'entrega', delivery_id = v_delivery_id
    where id = any(coalesce(p_attachment_ids, '{}')) and card_id = p_card_id and tipo is distinct from 'referencia';
  select coalesce(array_agg(url order by position), '{}') into v_urls from card_attachments where delivery_id = v_delivery_id;
  v_urls := v_urls || coalesce(p_urls_externas, '{}');

  -- D6: a arte nova derruba a conferência, a aprovação e o agendamento da anterior, e o card volta à Revisão interna.
  -- No ar não volta: o post já saiu.
  v_no_ar := v_card.status::text = 'published';
  v_volta := v_card.status::text in ('client_approval', 'scheduled');

  -- card: entregue, alteração pendente zerada; link externo vira capa legada só sem anexo
  update content_cards set
    social_confirmed_at = case when v_no_ar then social_confirmed_at end,
    social_confirmed_by = case when v_no_ar then social_confirmed_by end,
    client_approved_at = case when v_no_ar then client_approved_at end,
    scheduled_at = case when v_volta then null else scheduled_at end,
    status = case when v_volta then 'approval' else status end,
    status_changed_at = case when v_volta then now() else status_changed_at end,
    column_entered_at = case when v_volta then coalesce(column_entered_at::jsonb, '{}'::jsonb) || jsonb_build_object('approval', now()) else column_entered_at end,
    designer_delivered_at = now(), designer_delivered_by = p_quem,
    alteracao_pendente_em = null, alteracao_motivo = null,
    image_url = case when v_n_entrega = 0 then p_urls_externas[1] else image_url end,
    updated_at = now()
    where id = p_card_id;

  -- demanda: done, com os anexos da entrega (coluna mantida como ESPELHO para quem ainda lê dela)
  if v_dr_id is not null then
    update design_requests set status = 'done', attachments = coalesce(attachments, '{}') || v_urls, updated_at = now() where id = v_dr_id;
  end if;

  select jsonb_build_object(
    'delivery', jsonb_build_object('id', v_delivery_id, 'version', v_version, 'urls', to_jsonb(v_urls)),
    'card', (select jsonb_build_object('id', c.id, 'status', c.status::text, 'designer_delivered_at', c.designer_delivered_at, 'designer_delivered_by', c.designer_delivered_by, 'image_url', c.image_url, 'alteracao_pendente_em', c.alteracao_pendente_em) from content_cards c where c.id = p_card_id),
    'demanda', (select jsonb_build_object('id', d.id, 'status', d.status::text, 'attachments', to_jsonb(d.attachments)) from design_requests d where d.id = v_dr_id),
    'referencias_ignoradas', v_n_referencia
  ) into v_after;

  insert into ops_log (operation_id, correlation_id, action, actor, card_id, design_request_id, before, after)
    values (p_operation_id, p_correlation_id, 'entregar_arte', p_quem, p_card_id, v_dr_id, v_before, v_after);

  return v_after;
end $$;

-- anon e authenticated também (como em renomear_pessoa_equipe): onde o Supabase dá EXECUTE padrão a eles, só
-- "from public" deixaria a função security definer aberta para a chave do navegador.
revoke all on function public.entregar_arte(uuid, uuid, uuid[], text[], text, text, text) from public, anon, authenticated;
grant execute on function public.entregar_arte(uuid, uuid, uuid[], text[], text, text, text) to service_role;
notify pgrst, 'reload schema';
