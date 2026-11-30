-- Atualização do banco que JÁ está em produção: Próximo, destaques da semana, aviso de nível e lembrete para mostrar o trabalho.
-- Aplicar DEPOIS de 2026-12-09-avisos-de-erro.sql. Cole no SQL Editor e clique em Run.
-- Não apaga dados. Pode ser aplicada de novo sem erro.
begin;
-- Próximo · Destaques da semana, aviso de nível e lembrete para mostrar o trabalho (migração aditiva, não apaga dados).
--   1. Pontos ganhos num período (mesmas regras de points_breakdown, contando só o que aconteceu desde a data).
--   2. "Destaques da semana": quem mais ganhou pontos nos últimos 7 dias (perfis visíveis).
--   3. Aviso no sino quando o prestador sobe de nível (Ativo 100, Destaque 300, Referência 700).
--   4. Pedido concluído: o prestador recebe um lembrete para mostrar o trabalho e marcar o cliente.

-- 1. Pontos ganhos desde uma data.
create or replace function public.points_since(p_provider uuid, p_since timestamptz)
returns integer language sql stable security definer set search_path = '' as $$
  with posts_ok as (
    select po.id, po.created_at, (po.created_at at time zone 'America/Campo_Grande')::date as day
      from public.posts po
     where po.author_id = p_provider and po.kind = 'trabalho' and po.status = 'publicado'
       and exists (select 1 from public.post_media m where m.post_id = po.id)
  ),
  per_day as (select least(count(*), 2)::int as n from posts_ok where created_at >= p_since group by day),
  reacts as (
    select least(count(*), 10)::int as n
      from public.post_reactions r join posts_ok po on po.id = r.post_id
     where r.user_id <> p_provider and r.created_at >= p_since
     group by r.post_id
  )
  select (
      coalesce((select sum(n) from per_day), 0) * 10
    + coalesce((select sum(30 + case when t.rating = 5 then 10 else 0 end) from public.post_client_tags t
                 where t.provider_id = p_provider and t.status = 'confirmado' and t.answered_at >= p_since), 0)
    + (select count(*) from public.bookings b where b.provider_id = p_provider and b.status = 'concluido' and b.completed_at >= p_since) * 20
    + (select count(*) from public.booking_reviews r where r.provider_id = p_provider and r.rating >= 4 and r.created_at >= p_since) * 10
    + (select count(*) from public.recommendations r where r.provider_id = p_provider and r.created_at >= p_since) * 15
    + coalesce((select sum(n) from reacts), 0)
    + (select count(*) from public.provider_verification v where v.provider_id = p_provider and v.status = 'aprovado' and v.decided_at >= p_since) * 50
    - (select count(*) from public.reports r where r.provider_id = p_provider and r.status = 'procedente' and r.resolved_at >= p_since) * 50
  )::int
$$;

-- 2. Destaques da semana (só quem ganhou pontos; nunca lista vazia com zeros).
create or replace function public.weekly_highlights(p_limit integer default 6)
returns table (id uuid, slug text, display_name text, photo_path text, main_service text, week_points integer, total_points integer)
language sql stable security definer set search_path = '' as $$
  select x.id, x.slug, x.display_name, x.photo_path, x.main_service, x.week_points, public.provider_points_total(x.id)
    from (
      select p.id, p.slug, p.display_name, p.photo_path, s.name as main_service, public.points_since(p.id, now() - interval '7 days') as week_points, p.published_at
        from public.provider_profiles p
        left join public.services s on s.id = p.main_service_id
       where p.status = 'published' and public.provider_cleared(p.id)
    ) x
   where x.week_points > 0
   order by x.week_points desc, x.published_at desc nulls last, x.id
   limit least(greatest(coalesce(p_limit, 6), 1), 12)
$$;

-- 3. Nível de cada prestador já avisado (para avisar só quando sobe).
create table if not exists public.provider_levels (
  provider_id uuid primary key references public.provider_profiles (id) on delete cascade,
  level_min integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.provider_levels enable row level security;
revoke all on public.provider_levels from anon, authenticated;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita',
                  'encontro', 'evento', 'indicacao', 'versiculo', 'erro_app', 'nivel', 'mostrar_trabalho'));

-- Confere o nível da própria conta (o app chama ao abrir). A primeira vez só registra, sem aviso.
create or replace function public.check_my_level()
returns void language plpgsql security definer set search_path = '' as $$
declare
  pts integer; lvl integer; prev integer;
begin
  if auth.uid() is null or not exists (select 1 from public.provider_profiles where id = auth.uid()) then return; end if;
  pts := public.provider_points_total(auth.uid());
  lvl := case when pts >= 700 then 700 when pts >= 300 then 300 when pts >= 100 then 100 else 0 end;
  select level_min into prev from public.provider_levels where provider_id = auth.uid();
  if prev is null then
    insert into public.provider_levels (provider_id, level_min) values (auth.uid(), lvl) on conflict (provider_id) do nothing;
    return;
  end if;
  if lvl > prev then
    update public.provider_levels set level_min = lvl, updated_at = now() where provider_id = auth.uid();
    perform public.notify(auth.uid(), 'nivel', null, null, null, jsonb_build_object('nivel',
      case lvl when 700 then 'Referência' when 300 then 'Destaque' else 'Ativo' end, 'pontos', pts));
  elsif lvl < prev then
    -- Caiu (denúncia confirmada): registra sem aviso, para avisar de novo quando voltar a subir.
    update public.provider_levels set level_min = lvl, updated_at = now() where provider_id = auth.uid();
  end if;
end $$;

-- 4. Pedido concluído: lembrete para mostrar o trabalho (uma vez por pedido).
create or replace function public.notify_show_work() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'concluido' and old.status is distinct from 'concluido' then
    perform public.notify(new.provider_id, 'mostrar_trabalho', null, null, null, jsonb_build_object('pedido', new.id::text));
  end if;
  return new;
end $$;
drop trigger if exists bookings_show_work on public.bookings;
create trigger bookings_show_work after update of status on public.bookings for each row execute function public.notify_show_work();

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('points_since', 'weekly_highlights', 'check_my_level', 'notify_show_work')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('weekly_highlights', 'check_my_level') then
      execute format('grant execute on function %s to authenticated, service_role', f.sig);
    else
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;
notify pgrst, 'reload schema';
commit;
