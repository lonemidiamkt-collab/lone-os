-- 25/11/2026 — cancelar_entrega(): desfaz a última entrega de arte enquanto o social não conferiu (Onda 4, 4.11).
--
-- Entregar o arquivo errado não tinha volta: a versão ficava valendo e o card seguia na Revisão. Aqui, numa transação:
--   · a versão sai de creative_deliveries e os anexos dela ficam SEM classificação: não entram sozinhos na próxima
--     entrega nem saem em zip, envio ou publicação; quem quiser reaproveitar marca "entrega" na arte;
--   · a versão anterior volta a ser a atual, com os anexos dela: os da lixeira (ops_log), os que a reentrega tinha
--     levado para a versão nova e o link que o upload transformou em anexo;
--   · se a anterior valia (a entrega foi uma troca) e está COMPLETA, o card continua onde está, com ela; senão volta
--     para o designer, com a alteração que estava pedida e o pedido de arte em andamento.
-- Só quando ninguém conferiu nem aprovou, e só a entrega ATUAL. Idempotente por operation_id.
-- Os carimbos que a troca derrubou (D6) NÃO voltam sozinhos: o social confere a versão anterior de novo.

create or replace function public.cancelar_entrega(
  p_card_id uuid,
  p_delivery_id uuid,
  p_status_lido text,
  p_status_volta text,
  p_quem text,
  p_operation_id text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_card content_cards%rowtype;
  v_entrega creative_deliveries%rowtype;
  v_anterior creative_deliveries%rowtype;
  v_antes jsonb;
  v_depois_anterior jsonb;
  v_urls_anterior text[] := '{}';
  v_link_anterior text;
  v_era_link boolean;
  v_tem_anexo boolean := false;
  v_faltam integer := 0;
  v_era_troca boolean;
  v_valia boolean;
  v_restaurados integer := 0;
  v_capa text;
  v_status_novo content_cards.status%type;
  v_status_dr design_requests.status%type;
  v_anexos_dr text[];
  v_resultado jsonb;
begin
  if p_operation_id is null or length(p_operation_id) < 8 then
    raise exception 'operation_id obrigatório' using errcode = 'P0001';
  end if;

  select * into v_card from content_cards where id = p_card_id for update;
  if not found then raise exception 'card não encontrado' using errcode = 'P0002'; end if;
  -- Depois da trava: o clique duplo espera o primeiro e recebe a resposta dele.
  select after into v_resultado from ops_log where action = 'cancelar_entrega' and operation_id = p_operation_id;
  if v_resultado is not null then return v_resultado || jsonb_build_object('repetida', true); end if;

  if v_card.archived_at is not null then raise exception 'card arquivado — desarquive antes de mexer na entrega' using errcode = 'P0003'; end if;
  if v_card.status::text <> p_status_lido then raise exception 'o card mudou de etapa agora há pouco — confira antes de cancelar' using errcode = 'P0004'; end if;
  if v_card.social_confirmed_at is not null or v_card.client_approved_at is not null then
    raise exception 'a arte já foi conferida — para mudar, peça alteração' using errcode = 'P0005';
  end if;

  select * into v_entrega from creative_deliveries where id = p_delivery_id and card_id = p_card_id for update;
  if not found or v_entrega.status <> 'entregue' or v_card.designer_delivered_at is null
     or exists (select 1 from creative_deliveries where card_id = p_card_id and version > v_entrega.version) then
    raise exception 'esta entrega já não é a atual — confira o card' using errcode = 'P0006';
  end if;

  select before into v_antes from ops_log where action = 'entregar_arte' and operation_id = v_entrega.operation_id;
  select * into v_anterior from creative_deliveries where card_id = p_card_id and version < v_entrega.version order by version desc limit 1 for update;
  v_era_link := not exists (select 1 from card_attachments where delivery_id = v_entrega.id);

  if v_anterior.id is not null then
    select after into v_depois_anterior from ops_log where action = 'entregar_arte' and operation_id = v_anterior.operation_id;
    if jsonb_typeof(v_depois_anterior->'delivery'->'urls') = 'array' then
      select coalesce(array_agg(u), '{}') into v_urls_anterior from jsonb_array_elements_text(v_depois_anterior->'delivery'->'urls') u;
    end if;

    -- 1) o que saiu do card volta com a versão dela (a última fotografia de cada anexo)
    insert into card_attachments
      select (jsonb_populate_record(null::card_attachments, l.before)).*
        from (select distinct on (before->>'id') before from ops_log
               where action = 'anexo:excluir' and card_id = p_card_id and before->>'delivery_id' = v_anterior.id::text
               order by before->>'id', created_at desc) l
      on conflict (id) do nothing;
    get diagnostics v_restaurados = row_count;

    -- 2) a reentrega da mesma arte a tinha levado para a versão nova; o link da anterior pode ter virado anexo no upload
    update card_attachments set delivery_id = v_anterior.id, tipo = 'entrega'
      where card_id = p_card_id and url = any(v_urls_anterior) and tipo is distinct from 'referencia'
        and (delivery_id is null or delivery_id = v_entrega.id);

    v_tem_anexo := exists (select 1 from card_attachments where delivery_id = v_anterior.id);
    if not v_tem_anexo and (v_depois_anterior->'card'->>'image_url') = any(v_urls_anterior) then
      v_link_anterior := v_depois_anterior->'card'->>'image_url';
    end if;
    -- 3) está completa? Arte do nosso armazenamento que não voltou falta (apagada antes da lixeira). Link externo
    --    colado junto de anexos nunca foi anexo: não conta.
    if v_tem_anexo then
      select count(*) into v_faltam from unnest(v_urls_anterior) u
        where u like '%/storage/v1/object/%' and not exists (select 1 from card_attachments a where a.delivery_id = v_anterior.id and a.url = u);
    end if;
  end if;

  -- A entrega cancelada foi uma TROCA de arte que valia? Sem registro do antes (carga antiga), diz a própria versão:
  -- nasceu de uma alteração pedida, ou não.
  v_era_troca := case when v_antes is null then v_entrega.revision_reason is null
    else (v_antes->'card'->>'designer_delivered_at') is not null end;
  v_valia := v_anterior.id is not null and v_era_troca and v_faltam = 0 and (v_tem_anexo or v_link_anterior is not null);

  -- A arte cancelada não é mais entrega. A chave estrangeira solta o vínculo quando a versão sai.
  update card_attachments set tipo = null where delivery_id = v_entrega.id;
  delete from creative_deliveries where id = v_entrega.id;
  if v_anterior.id is not null then
    update creative_deliveries set status = 'entregue' where id = v_anterior.id;
  end if;

  -- A capa: o link da versão anterior volta; o link cancelado sai (a não ser que fosse o mesmo de antes).
  v_capa := case when v_link_anterior is not null then v_link_anterior
    when v_era_link then v_antes->'card'->>'image_url'
    else v_card.image_url end;

  if v_valia then
    v_status_novo := v_card.status;
    update content_cards set
      designer_delivered_at = coalesce((v_antes->'card'->>'designer_delivered_at')::timestamptz, v_anterior.delivered_at),
      designer_delivered_by = v_anterior.delivered_by,
      image_url = v_capa,
      updated_at = now()
      where id = p_card_id;
  else
    v_status_novo := p_status_volta;
    update content_cards set
      status = v_status_novo, status_changed_at = now(),
      column_entered_at = coalesce(column_entered_at::jsonb, '{}'::jsonb) || jsonb_build_object(p_status_volta, now()),
      designer_delivered_at = null, designer_delivered_by = null,
      alteracao_pendente_em = (v_antes->'card'->>'alteracao_pendente_em')::timestamptz,
      alteracao_motivo = case when (v_antes->'card'->>'alteracao_pendente_em') is null then null else v_entrega.revision_reason end,
      image_url = v_capa,
      updated_at = now()
      where id = p_card_id;
  end if;

  if v_entrega.design_request_id is not null then
    v_status_dr := case when v_valia then coalesce(v_antes->'demanda'->>'status', 'done') else 'in_progress' end;
    if jsonb_typeof(v_antes->'demanda'->'attachments') = 'array' then
      select coalesce(array_agg(x), '{}') into v_anexos_dr from jsonb_array_elements_text(v_antes->'demanda'->'attachments') x;
    end if;
    update design_requests set status = v_status_dr, attachments = coalesce(v_anexos_dr, attachments), updated_at = now() where id = v_entrega.design_request_id;
  end if;

  v_resultado := jsonb_build_object('versao', v_entrega.version, 'valia_anterior', v_valia, 'versao_anterior', v_anterior.version,
    'entrega_atual', v_anterior.id, 'status', v_status_novo::text, 'anexos_restaurados', v_restaurados, 'demanda', v_entrega.design_request_id,
    -- quantas artes da anterior não existem mais: só interessa quando era ela que deveria voltar a valer
    'faltam', case when v_era_troca then v_faltam else 0 end);
  insert into ops_log (operation_id, action, actor, card_id, design_request_id, before, after)
    values (p_operation_id, 'cancelar_entrega', p_quem, p_card_id, v_entrega.design_request_id,
      jsonb_build_object('entrega', to_jsonb(v_entrega), 'status', v_card.status::text, 'designer_delivered_at', v_card.designer_delivered_at, 'image_url', v_card.image_url), v_resultado);
  return v_resultado;
end $$;

-- anon e authenticated também (como em renomear_pessoa_equipe): onde o Supabase dá EXECUTE padrão a eles, só
-- "from public" deixaria a função security definer aberta para a chave do navegador.
revoke all on function public.cancelar_entrega(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.cancelar_entrega(uuid, uuid, text, text, text, text) to service_role;
notify pgrst, 'reload schema';
