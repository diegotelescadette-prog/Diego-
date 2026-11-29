-- Atualização do banco que JÁ está em produção: Próximo, módulo Comércio (lojas, produtos, interesse e denúncias).
-- Aplicar DEPOIS de 2026-11-29-cliente-marcado.sql. Cole no SQL Editor e clique em Run (uma vez só).
-- Não apaga dados. Acrescenta lojas, produtos, fotos (bucket privado product-media), interesse, denúncias, limites e dois tipos de aviso.
begin;
-- Próximo · v3 item 6: módulo Comércio (migração aditiva, não apaga dados).
--   1. Minha loja (uma por conta): nome, logo, bairro, entrega/retirada, horário, categoria. Selo Verificado quando a
--      identidade do dono (prestador) ou o CNPJ/CPF de contratante foi conferido pela equipe.
--   2. Produtos: até 6 fotos (bucket privado product-media, links assinados), título, preço ou "a combinar", descrição,
--      categoria, novo/usado, disponível. Limites configuráveis: 30 ativos por loja e 10 novos por dia.
--   3. Itens proibidos (remédio controlado, arma, bebida para menor, animal silvestre, pirataria, pagamento adiantado)
--      são recusados pela lista de termos do Comércio; a lista geral de palavras bloqueadas também vale.
--   4. "Tenho interesse": o comprador registra; o lojista aceita ou recusa. O WhatsApp de cada um só aparece depois do aceite.
--   5. Denúncia em um toque e moderação na aba Comércio do admin (remover produto, pausar loja), com histórico.
--   6. O anúncio pode virar publicação na Comunidade ("Novidade na loja"), ligada ao produto.

-- ---------------------------------------------------------------------------
-- 1. Lojas
-- ---------------------------------------------------------------------------
create table if not exists public.shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users (id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 3 and 60),
  name text not null check (char_length(trim(name)) between 2 and 60),
  category text not null check (category in ('comida', 'construcao', 'casa', 'moda', 'beleza', 'artesanato', 'eletronicos', 'usados', 'outros')),
  neighborhood_id integer references public.neighborhoods (id),
  delivery boolean not null default false,
  pickup boolean not null default true,
  hours text check (hours is null or char_length(hours) <= 120),
  about text check (about is null or char_length(about) <= 400),
  logo_path text,
  status text not null default 'ativa' check (status in ('ativa', 'pausada')),
  removed_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (delivery or pickup)
);
alter table public.shops enable row level security;

-- ---------------------------------------------------------------------------
-- 2. Produtos e fotos
-- ---------------------------------------------------------------------------
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  title text not null check (char_length(trim(title)) between 3 and 80),
  price_cents integer check (price_cents is null or price_cents between 1 and 100000000),
  description text not null default '' check (char_length(description) <= 1000),
  category text not null check (category in ('comida', 'construcao', 'casa', 'moda', 'beleza', 'artesanato', 'eletronicos', 'usados', 'outros')),
  condition text not null default 'novo' check (condition in ('novo', 'usado')),
  available boolean not null default true,
  status text not null default 'publicado' check (status in ('publicado', 'removido')),
  removed_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists products_shop_idx on public.products (shop_id, created_at desc);
create index if not exists products_feed_idx on public.products (created_at desc, id desc) where status = 'publicado';
alter table public.products enable row level security;

create table if not exists public.product_media (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products (id) on delete cascade,
  path text not null unique,
  sort smallint not null default 0
);
create index if not exists product_media_product_idx on public.product_media (product_id, sort);
alter table public.product_media enable row level security;

create table if not exists public.product_reports (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason text not null check (reason in ('proibido', 'golpe', 'falso', 'ofensivo', 'outro')),
  details text check (details is null or char_length(details) <= 500),
  status text not null default 'aberta' check (status in ('aberta', 'resolvida')),
  resolution text,
  created_at timestamptz not null default now(),
  unique (product_id, reporter_id)
);
alter table public.product_reports enable row level security;

create table if not exists public.product_interests (
  product_id uuid not null references public.products (id) on delete cascade,
  buyer_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pendente' check (status in ('pendente', 'aceito', 'recusado')),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  primary key (product_id, buyer_id)
);
create index if not exists product_interests_buyer_idx on public.product_interests (buyer_id);
alter table public.product_interests enable row level security;

-- Termos que não podem aparecer em anúncios (sem acento, minúsculas, palavra ou expressão inteira).
create table if not exists public.commerce_blocked_terms (
  term text primary key,
  reason text not null
);
alter table public.commerce_blocked_terms enable row level security;
insert into public.commerce_blocked_terms (term, reason) values
  ('rivotril', 'remédio controlado'), ('clonazepam', 'remédio controlado'), ('diazepam', 'remédio controlado'),
  ('alprazolam', 'remédio controlado'), ('ritalina', 'remédio controlado'), ('sibutramina', 'remédio controlado'),
  ('tarja preta', 'remédio controlado'), ('receita controlada', 'remédio controlado'), ('anabolizante', 'remédio controlado'),
  ('arma', 'arma'), ('armas', 'arma'), ('pistola', 'arma'), ('revolver', 'arma'), ('espingarda', 'arma'), ('municao', 'arma'),
  ('garrucha', 'arma'), ('simulacro', 'arma'),
  ('papagaio', 'animal silvestre'), ('arara', 'animal silvestre'), ('tucano', 'animal silvestre'), ('jabuti', 'animal silvestre'),
  ('mico', 'animal silvestre'), ('animal silvestre', 'animal silvestre'),
  ('replica', 'produto pirata'), ('pirata', 'produto pirata'), ('primeira linha', 'produto pirata'), ('falsificado', 'produto pirata'),
  ('pague antes', 'pagamento adiantado'), ('pix antecipado', 'pagamento adiantado'), ('deposito antecipado', 'pagamento adiantado'),
  ('venda para menor', 'bebida para menores')
on conflict (term) do nothing;

-- Primeiro termo proibido encontrado no texto, com o motivo, ou null.
create or replace function public.commerce_offense(t text) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select b.reason from public.commerce_blocked_terms b
      where public.plain_text(t) ~ ('(^|[^a-z0-9])' || b.term || '([^a-z0-9]|$)') limit 1),
    case when public.text_offense(t) is not null then 'palavra ofensiva' end)
$$;
revoke execute on function public.commerce_offense(text) from public, anon;
grant execute on function public.commerce_offense(text) to authenticated, service_role;

insert into public.app_settings (key, value) values ('comercio_limites', '{"ativos": 30, "por_dia": 10}')
on conflict (key) do nothing;

-- Selo da loja: identidade conferida (prestador) ou contratante conferido (CNPJ/CPF).
create or replace function public.shop_verified(p_owner uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.employer_verified(p_owner)
      or exists (select 1 from public.provider_verification v where v.provider_id = p_owner and v.identity_checked_at is not null)
$$;
revoke execute on function public.shop_verified(uuid) from public, anon;
grant execute on function public.shop_verified(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Regras de escrita
-- ---------------------------------------------------------------------------
create or replace function public.shops_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.owner_id := old.owner_id; new.created_at := old.created_at;
    if auth.uid() is not null and not public.is_admin() then new.status := old.status; new.removed_note := old.removed_note; end if;
  end if;
  if auth.uid() is not null and not public.is_admin() and new.owner_id <> auth.uid() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if public.commerce_offense(new.name || ' ' || coalesce(new.about, '')) is not null then
    raise exception 'Texto não permitido no Comércio: %', public.commerce_offense(new.name || ' ' || coalesce(new.about, '')) using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists shops_guard on public.shops;
create trigger shops_guard before insert or update on public.shops for each row execute function public.shops_guard();

create or replace function public.products_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s record; lim jsonb; active int; today int; why text;
begin
  select id, owner_id, status into s from public.shops where id = new.shop_id;
  if tg_op = 'UPDATE' then
    new.shop_id := old.shop_id; new.created_at := old.created_at;
    if auth.uid() is not null and not public.is_admin() then
      new.removed_note := old.removed_note;
      if old.status = 'removido' then new.status := 'removido'; end if;
    end if;
  end if;
  if auth.uid() is not null and not public.is_admin() then
    if s.owner_id is distinct from auth.uid() then raise exception 'not_allowed' using errcode = '42501'; end if;
    if s.status <> 'ativa' then raise exception 'Sua loja está pausada pela equipe.' using errcode = '23514'; end if;
  end if;
  why := public.commerce_offense(new.title || ' ' || new.description);
  if why is not null then raise exception 'Anúncio não permitido no Comércio: %', why using errcode = '23514'; end if;
  if tg_op = 'INSERT' and auth.uid() is not null then
    lim := coalesce((select value from public.app_settings where key = 'comercio_limites'), '{"ativos": 30, "por_dia": 10}');
    select count(*) into active from public.products where shop_id = new.shop_id and status = 'publicado';
    select count(*) into today from public.products where shop_id = new.shop_id and created_at > now() - interval '1 day';
    if active >= coalesce((lim->>'ativos')::int, 30) then
      raise exception 'Sua loja já tem % anúncios ativos. Tire algum do ar para anunciar outro.', (lim->>'ativos') using errcode = '23514';
    end if;
    if today >= coalesce((lim->>'por_dia')::int, 10) then
      raise exception 'Limite de % anúncios novos por dia. Tente de novo amanhã.', (lim->>'por_dia') using errcode = '23514';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists products_guard on public.products;
create trigger products_guard before insert or update on public.products for each row execute function public.products_guard();

create or replace function public.product_media_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare owner uuid;
begin
  select s.owner_id into owner from public.products p join public.shops s on s.id = p.shop_id where p.id = new.product_id;
  if auth.uid() is not null and not public.is_admin() then
    if owner is distinct from auth.uid() or split_part(new.path, '/', 1) <> auth.uid()::text then
      raise exception 'not_allowed' using errcode = '42501';
    end if;
  end if;
  if (select count(*) from public.product_media where product_id = new.product_id) >= 6 then
    raise exception 'Até 6 fotos por produto.' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists product_media_guard on public.product_media;
create trigger product_media_guard before insert on public.product_media for each row execute function public.product_media_guard();

-- ---------------------------------------------------------------------------
-- 4. Quem vê o quê
-- ---------------------------------------------------------------------------
create or replace function public.product_visible(p_product uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.products p join public.shops s on s.id = p.shop_id
     where p.id = p_product
       and ((p.status = 'publicado' and s.status = 'ativa') or s.owner_id = auth.uid() or public.is_admin()))
$$;
revoke execute on function public.product_visible(uuid) from public, anon;
grant execute on function public.product_visible(uuid) to authenticated, service_role;

drop policy if exists "lojas ativas" on public.shops;
create policy "lojas ativas" on public.shops for select to authenticated
  using (status = 'ativa' or owner_id = auth.uid() or public.is_admin());
drop policy if exists "dono cria" on public.shops;
create policy "dono cria" on public.shops for insert to authenticated with check (owner_id = auth.uid());
drop policy if exists "dono edita" on public.shops;
create policy "dono edita" on public.shops for update to authenticated using (owner_id = auth.uid() or public.is_admin());

drop policy if exists "produtos visiveis" on public.products;
-- Usa as colunas da própria linha (e não product_visible), para o "insert ... returning" do dono enxergar a linha nova.
create policy "produtos visiveis" on public.products for select to authenticated
  using (public.is_admin() or exists (select 1 from public.shops s where s.id = products.shop_id
           and ((products.status = 'publicado' and s.status = 'ativa') or s.owner_id = auth.uid())));
drop policy if exists "dono cria" on public.products;
create policy "dono cria" on public.products for insert to authenticated
  with check (exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = auth.uid()));
drop policy if exists "dono edita" on public.products;
create policy "dono edita" on public.products for update to authenticated
  using (exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = auth.uid()) or public.is_admin());

drop policy if exists "fotos visiveis" on public.product_media;
create policy "fotos visiveis" on public.product_media for select to authenticated using (public.product_visible(product_id));
drop policy if exists "dono envia" on public.product_media;
create policy "dono envia" on public.product_media for insert to authenticated
  with check (exists (select 1 from public.products p join public.shops s on s.id = p.shop_id where p.id = product_id and s.owner_id = auth.uid()));
drop policy if exists "dono remove" on public.product_media;
create policy "dono remove" on public.product_media for delete to authenticated
  using (exists (select 1 from public.products p join public.shops s on s.id = p.shop_id where p.id = product_id and s.owner_id = auth.uid()));

drop policy if exists "proprias" on public.product_reports;
create policy "proprias" on public.product_reports for select to authenticated using (reporter_id = auth.uid() or public.is_admin());
drop policy if exists "partes" on public.product_interests;
create policy "partes" on public.product_interests for select to authenticated
  using (buyer_id = auth.uid() or exists (select 1 from public.products p join public.shops s on s.id = p.shop_id
                                          where p.id = product_id and s.owner_id = auth.uid()));

revoke all on public.shops, public.products, public.product_media, public.product_reports, public.product_interests,
  public.commerce_blocked_terms from anon, authenticated;
grant select, insert, update on public.shops, public.products to authenticated;
grant select, insert, delete on public.product_media to authenticated;
grant select on public.product_reports, public.product_interests to authenticated;
grant all on public.shops, public.products, public.product_media, public.product_reports, public.product_interests,
  public.commerce_blocked_terms to service_role;

-- ---------------------------------------------------------------------------
-- 5. Interesse, contato depois do aceite e denúncia
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito'));

create or replace function public.product_interest(p_product uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); owner uuid; p record;
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  select pr.id, pr.title, pr.available, s.owner_id into p
    from public.products pr join public.shops s on s.id = pr.shop_id
   where pr.id = p_product and pr.status = 'publicado' and s.status = 'ativa';
  if p.id is null then raise exception 'not_found' using errcode = '22023'; end if;
  if p.owner_id = me then raise exception 'own_product' using errcode = '22023'; end if;
  if not p.available then raise exception 'unavailable' using errcode = '22023'; end if;
  if exists (select 1 from public.product_interests where product_id = p_product and buyer_id = me) then return 'ja'; end if;
  if (select count(*) from public.product_interests where buyer_id = me and created_at > now() - interval '1 day') >= 20 then
    raise exception 'too_many' using errcode = '22023';
  end if;
  insert into public.product_interests (product_id, buyer_id) values (p_product, me);
  perform public.notify(p.owner_id, 'interesse', me, null, null, jsonb_build_object('produto', p_product, 'titulo', p.title));
  return 'ok';
end $$;

create or replace function public.answer_interest(p_product uuid, p_buyer uuid, p_accept boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); p record;
begin
  select pr.id, pr.title, s.owner_id into p from public.products pr join public.shops s on s.id = pr.shop_id where pr.id = p_product;
  if p.id is null or p.owner_id is distinct from me then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.product_interests set status = case when p_accept then 'aceito' else 'recusado' end, answered_at = now()
   where product_id = p_product and buyer_id = p_buyer and status = 'pendente';
  if not found then raise exception 'not_found' using errcode = '22023'; end if;
  if p_accept then
    perform public.notify(p_buyer, 'interesse_aceito', me, null, null, jsonb_build_object('produto', p_product, 'titulo', p.title));
  end if;
  return case when p_accept then 'aceito' else 'recusado' end;
end $$;

-- WhatsApp de cada lado, só depois do aceite (o comprador vê o do lojista e vice-versa).
create or replace function public.interest_contact(p_product uuid, p_buyer uuid)
returns table (seller_phone text, buyer_phone text, buyer_name text, seller_name text)
language sql stable security definer set search_path = '' as $$
  select ms.phone, mb.phone, coalesce(nb.name, 'Comprador'), s.name
    from public.product_interests i
    join public.products p on p.id = i.product_id
    join public.shops s on s.id = p.shop_id
    left join public.member_accounts ms on ms.user_id = s.owner_id
    left join public.member_accounts mb on mb.user_id = i.buyer_id
    left join public.member_names nb on nb.user_id = i.buyer_id
   where i.product_id = p_product and i.buyer_id = p_buyer and i.status = 'aceito'
     and auth.uid() in (s.owner_id, i.buyer_id)
$$;

-- Interessados num produto (só o lojista), com o nome público.
create or replace function public.product_interested(p_product uuid)
returns table (buyer_id uuid, buyer_name text, status text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.buyer_id, coalesce(n.name, 'Pessoa da comunidade'), i.status, i.created_at
    from public.product_interests i
    join public.products p on p.id = i.product_id
    join public.shops s on s.id = p.shop_id
    left join public.member_names n on n.user_id = i.buyer_id
   where i.product_id = p_product and s.owner_id = auth.uid()
   order by i.created_at desc
$$;

create or replace function public.report_product(p_product uuid, p_reason text, p_details text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.product_visible(p_product) then raise exception 'not_allowed' using errcode = '42501'; end if;
  insert into public.product_reports (product_id, reporter_id, reason, details)
  values (p_product, auth.uid(), p_reason, nullif(trim(coalesce(p_details, '')), ''))
  on conflict (product_id, reporter_id) do update set reason = excluded.reason, details = excluded.details, status = 'aberta';
end $$;

-- ---------------------------------------------------------------------------
-- 6. Moderação (equipe)
-- ---------------------------------------------------------------------------
create or replace function public.admin_remove_product(p_product uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.products set status = 'removido', removed_note = nullif(trim(coalesce(p_note, '')), '') where id = p_product;
  update public.product_reports set status = 'resolvida', resolution = 'removido' where product_id = p_product and status = 'aberta';
  insert into public.moderation_log (actor_id, action, target_type, target_id, note) values (auth.uid(), 'remover_produto', 'produto', p_product::text, p_note);
end $$;

create or replace function public.admin_dismiss_product_reports(p_product uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.product_reports set status = 'resolvida', resolution = 'mantido' where product_id = p_product and status = 'aberta';
  insert into public.moderation_log (actor_id, action, target_type, target_id, note) values (auth.uid(), 'manter_produto', 'produto', p_product::text, null);
end $$;

create or replace function public.admin_set_shop_status(p_shop uuid, p_status text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_status not in ('ativa', 'pausada') then raise exception 'invalid_status' using errcode = '22023'; end if;
  update public.shops set status = p_status, removed_note = case when p_status = 'pausada' then nullif(trim(coalesce(p_note, '')), '') end where id = p_shop;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), case when p_status = 'pausada' then 'pausar_loja' else 'reativar_loja' end, 'loja', p_shop::text, p_note);
end $$;

create or replace function public.admin_set_commerce_limits(p_active integer, p_daily integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_active not between 1 and 500 or p_daily not between 1 and 100 then raise exception 'invalid_value' using errcode = '22023'; end if;
  insert into public.app_settings (key, value) values ('comercio_limites', jsonb_build_object('ativos', p_active, 'por_dia', p_daily))
  on conflict (key) do update set value = excluded.value;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'limites_comercio', 'config', 'comercio_limites', p_active || ' ativos, ' || p_daily || ' por dia');
end $$;

-- Fila da aba Comércio: produtos com denúncia aberta, os mais denunciados primeiro.
create or replace function public.admin_commerce_reports()
returns table (product_id uuid, title text, shop_id uuid, shop_name text, shop_status text, product_status text,
               reports bigint, reasons text[], last_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.title, s.id, s.name, s.status, p.status, count(r.id), array_agg(distinct r.reason), max(r.created_at)
    from public.product_reports r
    join public.products p on p.id = r.product_id
    join public.shops s on s.id = p.shop_id
   where r.status = 'aberta' and public.is_admin()
   group by p.id, s.id
   order by count(r.id) desc, max(r.created_at) desc
$$;

-- ---------------------------------------------------------------------------
-- 7. Publicação "Novidade na loja" ligada ao produto
-- ---------------------------------------------------------------------------
alter table public.posts add column if not exists product_id uuid references public.products (id) on delete set null;
grant insert (product_id) on public.posts to authenticated;

create or replace function public.posts_product_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.product_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.product_id is not distinct from old.product_id then return new; end if;
  if auth.uid() is not null and not public.is_admin() and not exists (
       select 1 from public.products p join public.shops s on s.id = p.shop_id
        where p.id = new.product_id and s.owner_id = new.author_id and p.status = 'publicado') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists posts_product_guard on public.posts;
create trigger posts_product_guard before insert or update of product_id on public.posts for each row execute function public.posts_product_guard();

-- Cartão do produto nas publicações (só produtos visíveis).
drop function if exists public.post_products(uuid[]);
create or replace function public.post_products(p_posts uuid[])
returns table (post_id uuid, product_id uuid, title text, price_cents integer, available boolean, shop_name text, shop_slug text, cover text)
language sql stable security definer set search_path = '' as $$
  select po.id, p.id, p.title, p.price_cents, p.available, s.name, s.slug,
         (select m.path from public.product_media m where m.product_id = p.id order by m.sort, m.id limit 1)
    from public.posts po
    join public.products p on p.id = po.product_id
    join public.shops s on s.id = p.shop_id
   where po.id = any (p_posts) and p.status = 'publicado' and s.status = 'ativa'
$$;

-- ---------------------------------------------------------------------------
-- 8. Vitrine
-- ---------------------------------------------------------------------------
create or replace function public.commerce_search(p_q text default null, p_category text default null, p_neighborhood integer default null,
  p_delivery boolean default false, p_min integer default null, p_max integer default null, p_shop uuid default null,
  p_limit integer default 24, p_offset integer default 0)
returns table (id uuid, title text, price_cents integer, category text, condition text, available boolean, created_at timestamptz,
               shop_id uuid, shop_name text, shop_slug text, neighborhood text, delivery boolean, pickup boolean, verified boolean, cover text,
               total bigint)
language sql stable security definer set search_path = '' as $$
  with q as (select nullif(trim(public.plain_text(left(coalesce(p_q, ''), 60))), '') as term),
  base as (
    select p.*, s.name as shop_name, s.slug as shop_slug, n.name as hood, s.delivery, s.pickup, s.owner_id
      from public.products p
      join public.shops s on s.id = p.shop_id
      left join public.neighborhoods n on n.id = s.neighborhood_id, q
     where auth.uid() is not null and p.status = 'publicado' and s.status = 'ativa'
       and (p_shop is null or s.id = p_shop)
       and (p_category is null or p.category = p_category)
       and (p_neighborhood is null or s.neighborhood_id = p_neighborhood)
       and (not coalesce(p_delivery, false) or s.delivery)
       and (p_min is null or p.price_cents >= p_min)
       and (p_max is null or p.price_cents <= p_max)
       and (q.term is null or public.plain_text(p.title || ' ' || p.description || ' ' || s.name) like '%' || q.term || '%')
  )
  select b.id, b.title, b.price_cents, b.category, b.condition, b.available, b.created_at,
         b.shop_id, b.shop_name, b.shop_slug, b.hood, b.delivery, b.pickup, public.shop_verified(b.owner_id),
         (select m.path from public.product_media m where m.product_id = b.id order by m.sort, m.id limit 1),
         count(*) over ()
    from base b
   order by b.available desc, b.created_at desc, b.id desc
   limit least(greatest(coalesce(p_limit, 24), 1), 60) offset greatest(coalesce(p_offset, 0), 0)
$$;

revoke execute on function public.product_interest(uuid), public.answer_interest(uuid, uuid, boolean), public.interest_contact(uuid, uuid),
  public.product_interested(uuid), public.report_product(uuid, text, text), public.admin_remove_product(uuid, text),
  public.admin_dismiss_product_reports(uuid), public.admin_set_shop_status(uuid, text, text), public.admin_set_commerce_limits(integer, integer),
  public.admin_commerce_reports(), public.post_products(uuid[]),
  public.commerce_search(text, text, integer, boolean, integer, integer, uuid, integer, integer) from public, anon;
grant execute on function public.product_interest(uuid), public.answer_interest(uuid, uuid, boolean), public.interest_contact(uuid, uuid),
  public.product_interested(uuid), public.report_product(uuid, text, text), public.admin_remove_product(uuid, text),
  public.admin_dismiss_product_reports(uuid), public.admin_set_shop_status(uuid, text, text), public.admin_set_commerce_limits(integer, integer),
  public.admin_commerce_reports(), public.post_products(uuid[]),
  public.commerce_search(text, text, integer, boolean, integer, integer, uuid, integer, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Fotos: bucket privado product-media (cada um grava só na própria pasta; o servidor assina os links)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-media', 'product-media', false, 5242880, array['image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "produtos: dono envia na propria pasta" on storage.objects;
create policy "produtos: dono envia na propria pasta" on storage.objects for insert to authenticated
  with check (bucket_id = 'product-media' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "produtos: dono le a propria pasta" on storage.objects;
create policy "produtos: dono le a propria pasta" on storage.objects for select to authenticated
  using (bucket_id = 'product-media' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "produtos: dono remove na propria pasta" on storage.objects;
create policy "produtos: dono remove na propria pasta" on storage.objects for delete to authenticated
  using (bucket_id = 'product-media' and (storage.foldername(name))[1] = auth.uid()::text);

notify pgrst, 'reload schema';
commit;
