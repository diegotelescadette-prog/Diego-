-- Atualização do banco que JÁ está em produção: Próximo, Fase 6 parte 1 (indicações da rede).
-- Aplicar DEPOIS de 2026-12-02-eventos.sql. Cole no SQL Editor e clique em Run (uma vez só).
-- Não apaga dados. Acrescenta a tabela de indicações, as funções de indicar e ler indicações e o aviso "indicacao".
begin;
-- Próximo · Fase 6, parte 1: Indicações da rede (migração aditiva, não apaga dados).
--   Qualquer conta indica um profissional publicado que conhece, com um recado curto opcional.
--   Quem vê o perfil enxerga "Indicado por N pessoas", e quantas e quais delas são suas conexões.
--   A Início mostra "Indicados pela sua rede": profissionais indicados pelas suas conexões.

create table if not exists public.recommendations (
  recommender_id uuid not null references auth.users (id) on delete cascade,
  provider_id uuid not null references public.provider_profiles (id) on delete cascade,
  note text check (note is null or char_length(note) <= 280),
  created_at timestamptz not null default now(),
  primary key (recommender_id, provider_id),
  check (recommender_id <> provider_id)
);
create index if not exists recommendations_provider_idx on public.recommendations (provider_id, created_at);
alter table public.recommendations enable row level security;
revoke all on public.recommendations from anon, authenticated;

create or replace function public.recommend_provider(p_provider uuid, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); n text := nullif(left(trim(coalesce(p_note, '')), 280), ''); fresh boolean;
begin
  if me is null or p_provider is null or p_provider = me then raise exception 'not_allowed' using errcode = '42501'; end if;
  if not public.provider_in_community(p_provider) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if public.blocked_between(me, p_provider) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if n is not null and public.text_offense(n) is not null then raise exception 'blocked_word'; end if;
  if (select count(*) from public.recommendations r where r.recommender_id = me and r.created_at > now() - interval '1 day') >= 20 then
    raise exception 'rate_limited';
  end if;
  fresh := not exists (select 1 from public.recommendations r where r.recommender_id = me and r.provider_id = p_provider);
  insert into public.recommendations (recommender_id, provider_id, note) values (me, p_provider, n)
  on conflict (recommender_id, provider_id) do update set note = excluded.note;
  if fresh then perform public.notify(p_provider, 'indicacao', me, null, null, '{}'); end if;
end $$;

create or replace function public.unrecommend_provider(p_provider uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.recommendations where recommender_id = auth.uid() and provider_id = p_provider
$$;

-- Indicações de um profissional, do ponto de vista de quem vê.
create or replace function public.provider_recommendations(p_provider uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is null then null else jsonb_build_object(
    'total', (select count(*) from public.recommendations r where r.provider_id = p_provider),
    'network', (select count(*) from public.recommendations r where r.provider_id = p_provider and public.are_connected(auth.uid(), r.recommender_id)),
    'names', coalesce((select jsonb_agg(x.name) from (
        select coalesce(public.public_name(r.recommender_id), 'Pessoa da comunidade') as name
          from public.recommendations r
         where r.provider_id = p_provider and public.are_connected(auth.uid(), r.recommender_id)
         order by r.created_at desc limit 3) x), '[]'),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('name', y.name, 'note', y.note, 'network', y.network)) from (
        select coalesce(public.public_name(r.recommender_id), 'Pessoa da comunidade') as name, r.note,
               public.are_connected(auth.uid(), r.recommender_id) as network
          from public.recommendations r
         where r.provider_id = p_provider and r.note is not null
           and not public.blocked_between(auth.uid(), r.recommender_id)
         order by public.are_connected(auth.uid(), r.recommender_id) desc, r.created_at desc limit 5) y), '[]'),
    'mine', exists (select 1 from public.recommendations r where r.provider_id = p_provider and r.recommender_id = auth.uid()),
    'my_note', (select r.note from public.recommendations r where r.provider_id = p_provider and r.recommender_id = auth.uid())
  ) end
$$;

-- Início: profissionais indicados pelas conexões de quem vê (o mais indicado primeiro).
create or replace function public.network_recommended(p_limit integer default 6)
returns table (provider_id uuid, slug text, name text, service text, photo_path text, network integer, names text[])
language sql stable security definer set search_path = '' as $$
  select p.id, p.slug, p.display_name, s.name, p.photo_path, count(*)::integer,
         (array_agg(coalesce(public.public_name(r.recommender_id), 'Pessoa da comunidade') order by r.created_at desc))[1:2]
    from public.recommendations r
    join public.provider_profiles p on p.id = r.provider_id
    left join public.services s on s.id = p.main_service_id
   where auth.uid() is not null and p.id <> auth.uid()
     and public.are_connected(auth.uid(), r.recommender_id)
     and public.provider_in_community(p.id)
     and not public.blocked_between(auth.uid(), p.id)
   group by p.id, p.slug, p.display_name, s.name, p.photo_path
   order by count(*) desc, max(r.created_at) desc
   limit least(greatest(coalesce(p_limit, 6), 1), 20)
$$;

-- Avisos novos.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita',
                  'encontro', 'evento', 'indicacao'));

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('recommend_provider', 'unrecommend_provider', 'provider_recommendations', 'network_recommended')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
