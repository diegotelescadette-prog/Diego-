-- Atualização do banco que JÁ está em produção: Próximo, versículo do dia e notificações no celular.
-- Aplicar DEPOIS de 2026-12-04-privacidade-contas-grupos.sql. Cole no SQL Editor e clique em Run.
-- Não apaga dados. Pode ser aplicada de novo sem erro.
begin;
-- Próximo · Versículo do dia e notificações no celular (migração aditiva, não apaga dados).
--   Todo dia às 5h (Campo Grande) um versículo novo: aparece no alto da Início, entra no sino quando a pessoa abre
--   o app e, para quem ativou, chega como notificação no celular (web push, sem custo).
--   Cada pessoa liga ou desliga o versículo e as notificações no celular em Minha conta.

create table if not exists public.notification_prefs (
  user_id uuid primary key references auth.users (id) on delete cascade,
  verse boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.notification_prefs enable row level security;
revoke all on public.notification_prefs from anon, authenticated;
grant select on public.notification_prefs to authenticated;
drop policy if exists "proprias" on public.notification_prefs;
create policy "proprias" on public.notification_prefs for select to authenticated using (user_id = auth.uid());

-- Aparelhos que aceitaram notificações (um por navegador). Só o servidor lê para enviar.
create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now(),
  failures integer not null default 0
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

create or replace function public.set_verse_pref(p_on boolean)
returns void language sql security definer set search_path = '' as $$
  insert into public.notification_prefs (user_id, verse) values (auth.uid(), coalesce(p_on, true))
  on conflict (user_id) do update set verse = excluded.verse, updated_at = now()
$$;

create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if (select count(*) from public.push_subscriptions where user_id = me) >= 10 then
    delete from public.push_subscriptions where id = (select id from public.push_subscriptions where user_id = me order by created_at limit 1);
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (me, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = me, p256dh = excluded.p256dh, auth = excluded.auth, failures = 0;
end $$;

create or replace function public.remove_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where user_id = auth.uid() and endpoint = p_endpoint
$$;

create or replace function public.push_device_count()
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.push_subscriptions where user_id = auth.uid()
$$;

-- Aviso do versículo no sino: uma vez por dia, para quem não desligou.
create or replace function public.daily_verse_notice(p_day date, p_ref text)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null or p_day is null or p_day > (now() at time zone 'America/Campo_Grande')::date or char_length(coalesce(p_ref, '')) > 60 then return; end if;
  if exists (select 1 from public.notification_prefs p where p.user_id = me and not p.verse) then return; end if;
  if exists (select 1 from public.notifications n where n.user_id = me and n.kind = 'versiculo' and n.data ->> 'day' = p_day::text) then return; end if;
  insert into public.notifications (user_id, kind, data) values (me, 'versiculo', jsonb_build_object('day', p_day::text, 'ref', p_ref));
end $$;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita',
                  'encontro', 'evento', 'indicacao', 'versiculo'));

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('set_verse_pref', 'save_push_subscription', 'remove_push_subscription', 'push_device_count', 'daily_verse_notice')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
