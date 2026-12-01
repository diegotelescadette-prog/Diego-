-- Próximo V5 · Fase 5, entrega 17: indicadores de engajamento. Aditiva: tabelas novas profile_visits e activity_days (fechadas, RLS ligada), coluna nova usage_events.owner_id e o tipo 'contato_loja' (check ampliado), e as funções record_visit, record_activity, purge_activity (só o servidor), my_performance e admin_engagement (só administradores); não apaga nem muda dados.
-- Aplicar depois de 2026-12-25-meu-bairro.sql. Pode ser aplicada de novo sem erro.
begin;
-- Próximo V5 · Fase 5, entrega 17: indicadores de engajamento (migração aditiva, não apaga nem muda dados).
--   profile_visits: visitas ao perfil ou à loja, uma por pessoa por dia. Ninguém lê a tabela: quem é visitado só vê
--     o total, pela função my_performance, e nunca quem visitou.
--   activity_days: o dia em que cada pessoa usou o app (uma linha por pessoa por dia), para contar pessoas ativas.
--     Some depois de 13 meses (purge_activity, chamada pelo agendador semanal).
--   usage_events ganha owner_id (de quem foi o contato pelo WhatsApp) e o tipo 'contato_loja'.
--   my_performance: "Seu desempenho" de quem está vendo, em 7 ou 30 dias, comparando com o período anterior.
--   admin_engagement: números da rede para a equipe (só agregados, só administradores).

create table if not exists public.profile_visits (
  owner_id uuid not null references auth.users(id) on delete cascade,
  visitor_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('perfil', 'loja')),
  day date not null default (now() at time zone 'America/Campo_Grande')::date,
  primary key (owner_id, kind, day, visitor_id)
);
create index if not exists profile_visits_visitor_idx on public.profile_visits (visitor_id);
alter table public.profile_visits enable row level security;
revoke all on public.profile_visits from anon, authenticated;

create table if not exists public.activity_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default (now() at time zone 'America/Campo_Grande')::date,
  primary key (day, user_id)
);
create index if not exists activity_days_user_idx on public.activity_days (user_id);
alter table public.activity_days enable row level security;
revoke all on public.activity_days from anon, authenticated;

alter table public.usage_events add column if not exists owner_id uuid references auth.users(id) on delete set null;
create index if not exists usage_events_owner_idx on public.usage_events (owner_id, created_at desc) where owner_id is not null;
alter table public.usage_events drop constraint if exists usage_events_kind_check;
alter table public.usage_events add constraint usage_events_kind_check
  check (kind in ('busca', 'busca_hoje', 'contato_geral', 'contato_hoje', 'canal_oficial', 'contato_loja'));

-- Conta uma visita (uma por pessoa por dia). Não conta a própria, quem não tem conta nem quem está bloqueado.
create or replace function public.record_visit(p_owner uuid, p_kind text)
returns void language sql security definer set search_path = '' as $$
  insert into public.profile_visits (owner_id, visitor_id, kind)
  select p_owner, auth.uid(), p_kind
   where auth.uid() is not null and p_owner is not null and p_owner <> auth.uid() and p_kind in ('perfil', 'loja')
     and exists (select 1 from auth.users u where u.id = p_owner)
     and not public.blocked_between(auth.uid(), p_owner)
  on conflict do nothing
$$;
revoke execute on function public.record_visit(uuid, text) from public, anon;
grant execute on function public.record_visit(uuid, text) to authenticated;

-- Marca que a pessoa usou o app hoje.
create or replace function public.record_activity()
returns void language sql security definer set search_path = '' as $$
  insert into public.activity_days (user_id) select auth.uid() where auth.uid() is not null on conflict do nothing
$$;
revoke execute on function public.record_activity() from public, anon;
grant execute on function public.record_activity() to authenticated;

create or replace function public.purge_activity()
returns integer language sql security definer set search_path = '' as $$
  with d as (delete from public.activity_days where day < (now() - interval '13 months')::date returning 1),
       v as (delete from public.profile_visits where day < (now() - interval '13 months')::date returning 1)
  select ((select count(*) from d) + (select count(*) from v))::integer
$$;
revoke execute on function public.purge_activity() from public, anon, authenticated;
grant execute on function public.purge_activity() to service_role;

-- "Seu desempenho": números de quem está vendo, no período (7 ou 30 dias) e no período anterior, mais as publicações
-- que mais engajaram. Interações de quem a pessoa bloqueou e as dela mesma não contam.
create or replace function public.my_performance(p_days integer default 7)
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (select auth.uid() as uid, case when p_days = 30 then 30 else 7 end as d),
  w as (select uid, d, now() - make_interval(days => d) as since, now() - make_interval(days => 2 * d) as before from me),
  shop as (select s.id from public.shops s join w on s.owner_id = w.uid limit 1),
  mine as (select po.id from public.posts po join w on po.author_id = w.uid where po.status = 'publicado'),
  ev as (
    select 'reacoes' as k, r.created_at as t from public.post_reactions r join mine on mine.id = r.post_id cross join w
     where r.user_id <> w.uid and not public.blocked_between(w.uid, r.user_id)
    union all
    select 'comentarios', c.created_at from public.post_comments c join mine on mine.id = c.post_id cross join w
     where c.author_id <> w.uid and c.status = 'visivel' and not public.blocked_between(w.uid, c.author_id)
    union all
    select 'compartilhamentos', s.created_at from public.posts s join mine on mine.id = s.shared_post_id cross join w
     where s.author_id <> w.uid and s.status = 'publicado'
    union all
    select 'salvos', sv.created_at from public.post_saves sv join mine on mine.id = sv.post_id cross join w where sv.user_id <> w.uid
    union all
    select 'seguidores', f.created_at from public.provider_follows f cross join w where f.provider_id = w.uid
    union all
    select 'seguidores', sf.created_at from public.shop_follows sf join shop on shop.id = sf.shop_id
    union all
    select 'conexoes', coalesce(c.answered_at, c.created_at) from public.connections c cross join w
     where c.status = 'aceita' and w.uid in (c.requester_id, c.addressee_id)
    union all
    select 'visitas_perfil', v.day::timestamptz from public.profile_visits v cross join w where v.owner_id = w.uid and v.kind = 'perfil'
    union all
    select 'visitas_loja', v.day::timestamptz from public.profile_visits v cross join w where v.owner_id = w.uid and v.kind = 'loja'
    union all
    select 'whatsapp', u.created_at from public.usage_events u cross join w where u.owner_id = w.uid and u.kind in ('contato_geral', 'contato_hoje', 'contato_loja')
  ),
  agg as (
    select k, count(*) filter (where t > w.since) as now_n, count(*) filter (where t > w.before and t <= w.since) as prev_n
      from ev cross join w group by k
  ),
  top as (
    select po.id, left(po.body, 120) as body, po.kind,
           (select count(*) from public.post_reactions r cross join w where r.post_id = po.id and r.user_id <> w.uid and r.created_at > w.since)
         + (select count(*) from public.post_comments c cross join w where c.post_id = po.id and c.author_id <> w.uid and c.status = 'visivel' and c.created_at > w.since) as n
      from public.posts po join mine on mine.id = po.id
     order by n desc, po.created_at desc limit 3
  )
  select case when (select uid from me) is null then null else jsonb_build_object(
    'days', (select d from me),
    'has_shop', exists (select 1 from shop),
    'metrics', coalesce((select jsonb_object_agg(k, jsonb_build_object('now', now_n, 'prev', prev_n)) from agg), '{}'::jsonb),
    'top', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'body', body, 'kind', kind, 'n', n) order by n desc) from top where n > 0), '[]'::jsonb)
  ) end
$$;
revoke execute on function public.my_performance(integer) from public, anon;
grant execute on function public.my_performance(integer) to authenticated;

-- Números da rede para a equipe: só agregados, nenhum dado pessoal.
create or replace function public.admin_engagement()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone 'America/Campo_Grande')::date;
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  return jsonb_build_object(
    'dau', (select count(*) from public.activity_days a where a.day = today),
    'wau', (select count(distinct a.user_id) from public.activity_days a where a.day > today - 7),
    'mau', (select count(distinct a.user_id) from public.activity_days a where a.day > today - 30),
    -- quem usou na semana retrasada e voltou na semana passada
    'retention', (select case when count(*) = 0 then null else round(100.0 * count(*) filter (where back) / count(*)) end from (
        select a.user_id, exists (select 1 from public.activity_days b where b.user_id = a.user_id and b.day > today - 7) as back
          from public.activity_days a where a.day > today - 14 and a.day <= today - 7 group by a.user_id) r),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', g.d, 'active', (select count(*) from public.activity_days a where a.day = g.d),
               'posts', (select count(*) from public.posts p where (p.created_at at time zone 'America/Campo_Grande')::date = g.d),
               'interactions', (select count(*) from public.post_reactions r where (r.created_at at time zone 'America/Campo_Grande')::date = g.d)
                             + (select count(*) from public.post_comments c where (c.created_at at time zone 'America/Campo_Grande')::date = g.d))
               order by g.d desc), '[]'::jsonb)
             from (select (today - i) as d from generate_series(0, 13) i) g),
    'groups', (select coalesce(jsonb_agg(x order by (x->>'posts')::int desc), '[]'::jsonb) from (
        select jsonb_build_object('name', c.name, 'slug', c.slug, 'posts', count(p.id)) as x
          from public.communities c join public.posts p on p.community_id = c.id and p.created_at > now() - interval '7 days' and p.status = 'publicado'
         group by c.id order by count(p.id) desc limit 5) t),
    'hoods', (select coalesce(jsonb_agg(x order by (x->>'posts')::int desc), '[]'::jsonb) from (
        select jsonb_build_object('name', n.name, 'posts', count(p.id)) as x
          from public.neighborhoods n join public.posts p on p.neighborhood_id = n.id and p.created_at > now() - interval '7 days' and p.status = 'publicado'
         group by n.id order by count(p.id) desc limit 5) t)
  );
end $$;
revoke execute on function public.admin_engagement() from public, anon;
grant execute on function public.admin_engagement() to authenticated;

notify pgrst, 'reload schema';
commit;
