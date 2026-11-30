-- Próximo · Admin: área "Contas", só para o dono do app (migração aditiva, não apaga dados).
--   O dono (registrado em app_owners, fora do código) vê todas as contas: nome, e-mail do cadastro, data do cadastro
--   e último acesso. Pode banir (com motivo obrigatório e prazo) e desfazer o banimento. Tudo fica no histórico.
--   Banir bloqueia a entrada (banned_until do Auth) e encerra as sessões abertas.

create table if not exists public.app_owners (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.app_owners enable row level security;
revoke all on public.app_owners from anon, authenticated;

create table if not exists public.account_bans (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  reason text not null check (char_length(trim(reason)) between 5 and 500),
  banned_until timestamptz not null,
  banned_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  lifted_at timestamptz,
  lifted_by uuid references auth.users (id) on delete set null
);
create index if not exists account_bans_user_idx on public.account_bans (user_id, created_at desc);
alter table public.account_bans enable row level security;
revoke all on public.account_bans from anon, authenticated;

create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (select 1 from public.app_owners o where o.user_id = auth.uid())
$$;

-- Lista de contas (50 por página), com busca por nome ou e-mail. Telefone e documentos não aparecem.
create or replace function public.owner_accounts(p_query text default null, p_page integer default 1, p_filter text default null)
returns table (user_id uuid, email text, full_name text, public_name text, created_at timestamptz, last_sign_in_at timestamptz,
               confirmed boolean, banned_until timestamptz, ban_reason text, is_provider boolean, is_admin boolean, is_owner boolean, total bigint)
language plpgsql stable security definer set search_path = '' as $$
declare q text := nullif(trim(coalesce(p_query, '')), '');
begin
  if not public.is_owner() then raise exception 'not_allowed' using errcode = '42501'; end if;
  return query
  select u.id, u.email::text, ma.full_name, public.public_name(u.id), u.created_at, u.last_sign_in_at,
         u.email_confirmed_at is not null,
         case when u.banned_until > now() then u.banned_until end,
         case when u.banned_until > now() then (select b.reason from public.account_bans b where b.user_id = u.id and b.lifted_at is null order by b.created_at desc limit 1) end,
         exists (select 1 from public.provider_profiles p where p.id = u.id),
         exists (select 1 from public.user_roles r where r.user_id = u.id and r.role = 'admin'),
         exists (select 1 from public.app_owners o where o.user_id = u.id),
         count(*) over ()
    from auth.users u
    left join public.member_accounts ma on ma.user_id = u.id
   where u.deleted_at is null
     and (q is null or u.email ilike '%' || q || '%' or ma.full_name ilike '%' || q || '%' or public.public_name(u.id) ilike '%' || q || '%')
     and (p_filter is null
          or (p_filter = 'banidas' and u.banned_until > now())
          or (p_filter = 'sem_acesso_30' and (u.last_sign_in_at is null or u.last_sign_in_at < now() - interval '30 days'))
          or (p_filter = 'novas_7' and u.created_at > now() - interval '7 days'))
   order by u.last_sign_in_at desc nulls last, u.created_at desc
   limit 50 offset (greatest(coalesce(p_page, 1), 1) - 1) * 50;
end $$;

create or replace function public.owner_ban_account(p_user uuid, p_reason text, p_days integer default null)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); r text := trim(coalesce(p_reason, '')); until timestamptz;
begin
  if not public.is_owner() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_user is null or p_user = me or exists (select 1 from public.app_owners o where o.user_id = p_user) then
    raise exception 'cannot_ban' using errcode = '42501';
  end if;
  if char_length(r) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then raise exception 'not_found' using errcode = '22023'; end if;
  until := case when p_days is null or p_days <= 0 then now() + interval '100 years' else now() + make_interval(days => least(p_days, 3650)) end;
  update auth.users set banned_until = until where id = p_user;
  delete from auth.sessions where user_id = p_user;
  delete from auth.refresh_tokens where user_id = p_user::text;
  update public.account_bans set lifted_at = now(), lifted_by = me where user_id = p_user and lifted_at is null;
  insert into public.account_bans (user_id, reason, banned_until, banned_by) values (p_user, left(r, 500), until, me);
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (me, 'conta_banida', 'conta', p_user::text,
          left(r, 400) || case when p_days is null or p_days <= 0 then ' (sem prazo)' else ' (' || least(p_days, 3650) || ' dias)' end);
  return until;
end $$;

create or replace function public.owner_unban_account(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if not public.is_owner() then raise exception 'not_allowed' using errcode = '42501'; end if;
  update auth.users set banned_until = null where id = p_user;
  update public.account_bans set lifted_at = now(), lifted_by = me where user_id = p_user and lifted_at is null;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note) values (me, 'banimento_desfeito', 'conta', p_user::text, null);
end $$;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('is_owner', 'owner_accounts', 'owner_ban_account', 'owner_unban_account')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;
