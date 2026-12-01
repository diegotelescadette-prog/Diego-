-- Próximo V5 · Fase 4, entrega 10: página da empresa e seguidores. Aditiva: acrescenta colunas vazias em shops (capa, apresentação, endereço, WhatsApp desligado), cria shop_follows e as funções shop_card e shop_whatsapp, e deixa lojas ativas receberem mensagem; não apaga nem muda dados.
-- Aplicar depois de 2026-12-18-portfolio.sql. Pode ser aplicada de novo sem erro.
begin;
-- Próximo V5 · Fase 4, entrega 10: página da empresa e seguidores (migração aditiva, não apaga nem muda dados).
--   shops ganha capa, descrição longa, endereço comercial opcional e "mostrar WhatsApp" (desligado por padrão).
--   shop_follows: quem segue a loja. Seguir não dá ponto.
--   shop_card(loja): seguidores e se quem vê segue; shop_whatsapp(loja): o WhatsApp só quando a dona ligou, só com conta e sem bloqueio.
--   can_message: lojas ativas também recebem mensagem (como prestadores), sempre respeitando o bloqueio.

alter table public.shops add column if not exists cover_path text;
alter table public.shops add column if not exists about_long text;
alter table public.shops add column if not exists address_public text;
alter table public.shops add column if not exists whatsapp_open boolean not null default false;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'shops_about_long_len') then
    alter table public.shops add constraint shops_about_long_len check (about_long is null or char_length(about_long) <= 1500);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'shops_address_public_len') then
    alter table public.shops add constraint shops_address_public_len check (address_public is null or char_length(address_public) <= 160);
  end if;
end $$;

create or replace function public.shops_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  if tg_op = 'UPDATE' then
    new.owner_id := old.owner_id; new.created_at := old.created_at;
    if auth.uid() is not null and not public.is_admin() then new.status := old.status; new.removed_note := old.removed_note; end if;
  end if;
  if auth.uid() is not null and not public.is_admin() and new.owner_id <> auth.uid() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  -- capa e logo só na pasta da própria dona
  if new.cover_path is not null and (tg_op = 'INSERT' or new.cover_path is distinct from old.cover_path)
     and new.cover_path not like new.owner_id::text || '/%' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  t := new.name || ' ' || coalesce(new.about, '') || ' ' || coalesce(new.about_long, '') || ' ' || coalesce(new.address_public, '');
  if public.commerce_offense(t) is not null then
    raise exception 'Texto não permitido no Comércio: %', public.commerce_offense(t) using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end $$;

-- ------------------------------------------------------------------ seguidores
create table if not exists public.shop_follows (
  shop_id uuid not null references public.shops (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (shop_id, user_id)
);
create index if not exists shop_follows_user_idx on public.shop_follows (user_id);
alter table public.shop_follows enable row level security;
revoke all on public.shop_follows from anon, authenticated;
grant select, delete on public.shop_follows to authenticated;
grant insert (shop_id, user_id) on public.shop_follows to authenticated;
grant all on public.shop_follows to service_role;

drop policy if exists "quem segue" on public.shop_follows;
create policy "quem segue" on public.shop_follows for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.shop_follows_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s record;
begin
  select owner_id, status into s from public.shops where id = new.shop_id;
  if s.owner_id is null or s.status <> 'ativa' then raise exception 'Loja indisponível' using errcode = '42501'; end if;
  if s.owner_id = new.user_id then raise exception 'Você não precisa seguir a sua própria loja' using errcode = '23514'; end if;
  if public.blocked_between(new.user_id, s.owner_id) then raise exception 'not_allowed' using errcode = '42501'; end if;
  return new;
end $$;
revoke execute on function public.shop_follows_check() from public, anon, authenticated;
drop trigger if exists shop_follows_check on public.shop_follows;
create trigger shop_follows_check before insert on public.shop_follows for each row execute function public.shop_follows_check();

-- Seguidores da loja e se quem vê segue (só com conta; bloqueio esconde).
create or replace function public.shop_card(p_shop uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'followers', (select count(*) from public.shop_follows f where f.shop_id = s.id),
           'following', exists (select 1 from public.shop_follows f where f.shop_id = s.id and f.user_id = auth.uid()),
           'whatsapp', s.whatsapp_open and exists (select 1 from public.member_accounts m where m.user_id = s.owner_id and m.phone is not null),
           'blocked', public.blocked_between(auth.uid(), s.owner_id))
    from public.shops s
   where s.id = p_shop and auth.uid() is not null and (s.status = 'ativa' or s.owner_id = auth.uid() or public.is_admin())
$$;
revoke execute on function public.shop_card(uuid) from public, anon;
grant execute on function public.shop_card(uuid) to authenticated, service_role;

-- WhatsApp da loja: só quando a dona ligou "mostrar WhatsApp", com conta e sem bloqueio. O número nunca vai na página.
create or replace function public.shop_whatsapp(p_shop uuid)
returns text language sql stable security definer set search_path = '' as $$
  select m.phone
    from public.shops s join public.member_accounts m on m.user_id = s.owner_id
   where s.id = p_shop and s.status = 'ativa' and s.whatsapp_open
     and auth.uid() is not null and auth.uid() <> s.owner_id
     and not public.blocked_between(auth.uid(), s.owner_id)
$$;
revoke execute on function public.shop_whatsapp(uuid) from public, anon;
grant execute on function public.shop_whatsapp(uuid) to authenticated, service_role;

-- Mensagem: lojas ativas também podem ser chamadas (como prestadores), respeitando o bloqueio.
create or replace function public.can_message(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and p_user is not null and p_user <> auth.uid()
     and not public.blocked_between(auth.uid(), p_user)
     and (public.are_connected(auth.uid(), p_user)
          or public.provider_in_community(p_user)
          or exists (select 1 from public.shops s where s.owner_id = p_user and s.status = 'ativa')
          or exists (select 1 from public.conversation_members a join public.conversation_members b using (conversation_id)
                      where a.user_id = auth.uid() and b.user_id = p_user)
          or exists (select 1 from public.bookings bk where (bk.client_id = auth.uid() and bk.provider_id = p_user)
                                                        or (bk.client_id = p_user and bk.provider_id = auth.uid()))
          or exists (select 1 from public.product_interests i join public.products pr on pr.id = i.product_id
                       join public.shops s on s.id = pr.shop_id
                      where i.status = 'aceito' and ((i.buyer_id = auth.uid() and s.owner_id = p_user) or (i.buyer_id = p_user and s.owner_id = auth.uid()))))
$$;
revoke execute on function public.can_message(uuid) from public, anon;
grant execute on function public.can_message(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
