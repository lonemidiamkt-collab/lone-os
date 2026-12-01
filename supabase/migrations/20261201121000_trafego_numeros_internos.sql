-- 20261201121000_trafego_numeros_internos.sql — números de tráfego internos (auditoria de 01/12/2026).
--
-- 1) ad_accounts.current_month_spend_mes (bug B10). `current_month_spend` não dizia de que mês era. O sync
--    (lib/traffic/sync-core.ts) só regrava o gasto quando a leitura do mês na Meta dá certo; se ela falha na
--    virada, o banco segue com o gasto do mês ANTERIOR e no dia 1º a tela mostrava "Verba estourada". Agora
--    o sync grava aqui o 1º dia do mês (São Paulo) a que o gasto se refere, e toda leitura
--    (lib/trafego/gasto-do-mes.ts) ignora valor de outro mês ou sem marca ("sem leitura do mês", nunca o
--    número velho). Sem backfill de propósito: não dá para saber de que mês é o valor guardado hoje — a
--    marca chega no próximo sync que ler o mês (até lá a tela mostra "sync pendente").
--
-- 2) meta_campaign_cache.account_totals (bugs B5/B6). A aba Anúncios Meta somava o alcance de cada campanha
--    (a mesma pessoa contada várias vezes) e só listava campanhas ativas/pausadas (o gasto de campanha
--    arquivada que gastou no período sumia do total). O servidor (lib/trafego/anuncios-server.ts) passa a
--    guardar aqui os totais da CONTA no período: {spend, impressions, reach, clicks}. NULL = a leitura da
--    conta falhou (a tela mostra "indisponível"). Antes desta migração a aba lê/grava sem a coluna.
--
-- ORDEM DE DEPLOY: aplicar ANTES do código que lê current_month_spend_mes (Início, Hoje, Contas & Verba,
-- Metas, carteira Meta e fila de prioridades selecionam a coluna). Idempotente.

alter table public.ad_accounts add column if not exists current_month_spend_mes date;
comment on column public.ad_accounts.current_month_spend_mes is
  'Mês (1º dia, fuso de São Paulo) a que current_month_spend se refere. Valor de outro mês ou sem marca é ignorado na leitura (lib/trafego/gasto-do-mes.ts).';

alter table public.meta_campaign_cache add column if not exists account_totals jsonb;
comment on column public.meta_campaign_cache.account_totals is
  'Totais da conta no período {spend, impressions, reach, clicks}: alcance deduplicado e gasto de todas as campanhas, arquivadas inclusive. NULL = leitura da conta falhou.';

notify pgrst, 'reload schema';
