-- 20261125120000_renomear_pessoa_equipe.sql — renomear alguém em Equipe leva o nome para onde ele é a chave.
--
-- Cliente, card, pedido de arte e tarefa guardam o NOME de quem cuida. Renomear em Equipe mudava só
-- team_members: a pessoa entrava no sistema com o nome novo e o quadro, a carteira e as tarefas continuavam no
-- antigo — tudo vazio, sem erro (Onda 1.2, 25/11/2026). Aqui é uma transação só: ou muda tudo, ou nada.
--
-- Muda: clients (tráfego, social, designer), design_requests não concluídos, content_cards não publicados e não
-- arquivados, tasks não concluídas, cs_demandas pendentes. NÃO muda histórico: publicado, concluído, autoria
-- (criado por, entregue por) e mensagens ficam com o nome da época.
-- Casa o nome antigo ignorando acento, caixa e espaço, igual à tela (lib/equipe/pessoa.ts). Homônimo na equipe = recusa (não dá para saber de quem é).
--
-- Só ACRESCENTA duas funções. O código (app/api/team) funciona sem ela: recusa a renomeação com frase quando há
-- registros no nome antigo, em vez de separar a pessoa do trabalho dela.

create or replace function public.chave_da_pessoa(p text) returns text
language sql immutable set search_path = public as $$
  select lower(translate(trim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')),
    'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ',
    'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn'))
$$;

create or replace function public.renomear_pessoa_equipe(
  p_id uuid,
  p_nome text,
  p_iniciais text,
  p_por text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_antigo text;
  v_chave text;
  v_nome text := trim(regexp_replace(coalesce(p_nome, ''), '\s+', ' ', 'g'));
  v_trafego int; v_social int; v_designer int; v_pedidos int; v_cards int; v_tarefas int; v_demandas int;
  v_r jsonb;
begin
  if v_nome = '' then raise exception 'nome vazio' using errcode = 'P0001'; end if;

  select name into v_antigo from team_members where id = p_id for update;
  if not found then raise exception 'pessoa não encontrada' using errcode = 'P0002'; end if;
  -- Nome antigo em branco não é ninguém: nulo não casa com nada (vazio casaria com todo campo sem responsável).
  v_chave := nullif(public.chave_da_pessoa(v_antigo), '');

  if exists (select 1 from team_members t where t.id <> p_id and t.deleted_at is null
             and public.chave_da_pessoa(t.name) in (v_chave, public.chave_da_pessoa(v_nome))) then
    raise exception 'já existe outra pessoa com esse nome na equipe' using errcode = 'P0003';
  end if;

  update team_members set name = v_nome, initials = coalesce(p_iniciais, initials) where id = p_id;

  update clients set assigned_traffic = v_nome
    where public.chave_da_pessoa(assigned_traffic) = v_chave;
  get diagnostics v_trafego = row_count;
  update clients set assigned_social = v_nome
    where public.chave_da_pessoa(assigned_social) = v_chave;
  get diagnostics v_social = row_count;
  update clients set assigned_designer = v_nome
    where public.chave_da_pessoa(assigned_designer) = v_chave;
  get diagnostics v_designer = row_count;

  update design_requests set assigned_designer = v_nome
    where status::text <> 'done' and public.chave_da_pessoa(assigned_designer) = v_chave;
  get diagnostics v_pedidos = row_count;

  update content_cards set social_media = v_nome
    where archived_at is null and status::text <> 'published'
      and public.chave_da_pessoa(social_media) = v_chave;
  get diagnostics v_cards = row_count;

  update tasks set assigned_to = v_nome
    where status::text <> 'done' and public.chave_da_pessoa(assigned_to::text) = v_chave;
  get diagnostics v_tarefas = row_count;

  update cs_demandas set responsavel = v_nome
    where status::text = 'pendente' and public.chave_da_pessoa(responsavel) = v_chave;
  get diagnostics v_demandas = row_count;

  v_r := jsonb_build_object('de', v_antigo, 'para', v_nome,
    'clientes', v_trafego + v_social + v_designer, 'pedidos', v_pedidos, 'cards', v_cards,
    'tarefas', v_tarefas, 'demandas', v_demandas);

  insert into ops_log (operation_id, action, actor, before, after)
    values ('renomear-' || p_id || '-' || gen_random_uuid(), 'renomear_pessoa', p_por, jsonb_build_object('nome', v_antigo), v_r);
  return v_r;
end $$;

revoke all on function public.renomear_pessoa_equipe(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.renomear_pessoa_equipe(uuid, text, text, text) to service_role;
notify pgrst, 'reload schema';
