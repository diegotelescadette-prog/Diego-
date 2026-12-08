-- Busca de pessoas e lojas pelo nome, e a lista de quem segue você / quem você segue (migração aditiva, não apaga nem muda dados).
--   search_people: pessoas pelo nome público (acha pelo começo de qualquer palavra do nome: "mich" acha Michele, "souza" acha Michele Souza) (só nome, foto, frase profissional, bairro; nada de telefone, e-mail ou nome completo).
--     O link de prestador só sai para quem está apto a aparecer (publicado, com área e verificado: provider_in_community).
--     Fora: a própria conta, bloqueios nos dois sentidos e contas suspensas. Só para quem tem conta, mínimo 2 letras.
--   search_shops: lojas ativas pelo nome (a mesma leitura que a política "lojas ativas" já permite, mas sem acento).
--   my_followers: quem segue o seu perfil profissional ou a sua loja. Só a própria pessoa vê a lista dela.
--   my_following: profissionais e lojas que você segue.

create or replace function public.search_people(p_q text, p_limit integer default 20)
returns table (user_id uuid, name text, photo text, headline text, neighborhood text, provider_slug text, state text)
language sql stable security definer set search_path = '' as $$
  with q as (select public.normalize_text(left(coalesce(p_q, ''), 80)) as t, auth.uid() as me),
  cand as (
    select ma.user_id, ma.neighborhood_id, public.public_name(ma.user_id) as name
      from public.member_accounts ma cross join q
     where q.me is not null and char_length(q.t) >= 2 and ma.user_id <> q.me
  )
  select c.user_id, c.name, public.public_photo(c.user_id), pp.headline, nb.name,
         case when public.provider_in_community(c.user_id) then (select p.slug from public.provider_profiles p where p.id = c.user_id) end,
         public.connection_state(c.user_id)
    from cand c cross join q
    left join public.public_profiles pp on pp.user_id = c.user_id
    left join public.neighborhoods nb on nb.id = c.neighborhood_id
   where c.name is not null
     and (' ' || public.normalize_text(c.name)) like ('% ' || q.t || '%')
     and not public.blocked_between(q.me, c.user_id)
     and not exists (select 1 from public.account_bans b where b.user_id = c.user_id and b.lifted_at is null and b.banned_until > now())
   order by (public.normalize_text(c.name) like q.t || '%') desc,
            (public.connection_state(c.user_id) = 'conectados') desc,
            c.name, c.user_id
   limit least(greatest(coalesce(p_limit, 20), 1), 50)
$$;
revoke execute on function public.search_people(text, integer) from public, anon;
grant execute on function public.search_people(text, integer) to authenticated, service_role;

create or replace function public.search_shops(p_q text, p_limit integer default 10)
returns table (id uuid, slug text, name text, logo_path text, category text, neighborhood text)
language sql stable security definer set search_path = '' as $$
  with q as (select public.normalize_text(left(coalesce(p_q, ''), 80)) as t, auth.uid() as me)
  select s.id, s.slug, s.name, s.logo_path, s.category, nb.name
    from public.shops s cross join q
    left join public.neighborhoods nb on nb.id = s.neighborhood_id
   where q.me is not null and char_length(q.t) >= 2 and s.status = 'ativa'
     and (' ' || public.normalize_text(s.name)) like ('% ' || q.t || '%')
     and not public.blocked_between(q.me, s.owner_id)
     and not exists (select 1 from public.account_bans b where b.user_id = s.owner_id and b.lifted_at is null and b.banned_until > now())
   order by (public.normalize_text(s.name) like q.t || '%') desc, s.name, s.id
   limit least(greatest(coalesce(p_limit, 10), 1), 30)
$$;
revoke execute on function public.search_shops(text, integer) from public, anon;
grant execute on function public.search_shops(text, integer) to authenticated, service_role;

-- via: 'perfil' (segue o seu perfil profissional), 'loja' (segue a sua loja) ou 'ambos'.
create or replace function public.my_followers()
returns table (user_id uuid, name text, photo text, neighborhood text, since timestamptz, via text, state text)
language sql stable security definer set search_path = '' as $$
  with me as (select auth.uid() as uid),
  f as (
    select pf.follower_id as uid, pf.created_at, 'perfil'::text as via
      from public.provider_follows pf cross join me where me.uid is not null and pf.provider_id = me.uid
    union all
    select sf.user_id, sf.created_at, 'loja'
      from public.shop_follows sf join public.shops s on s.id = sf.shop_id cross join me where me.uid is not null and s.owner_id = me.uid
  ),
  g as (
    select f.uid, min(f.created_at) as since,
           case when count(distinct f.via) > 1 then 'ambos' else min(f.via) end as via
      from f group by f.uid
  )
  select g.uid, coalesce(public.public_name(g.uid), 'Pessoa da comunidade'), public.public_photo(g.uid), nb.name, g.since, g.via,
         public.connection_state(g.uid)
    from g cross join me
    left join public.member_accounts ma on ma.user_id = g.uid
    left join public.neighborhoods nb on nb.id = ma.neighborhood_id
   where not public.blocked_between(me.uid, g.uid)
     and not exists (select 1 from public.account_bans b where b.user_id = g.uid and b.lifted_at is null and b.banned_until > now())
   order by g.since desc, g.uid
   limit 500
$$;
revoke execute on function public.my_followers() from public, anon;
grant execute on function public.my_followers() to authenticated, service_role;

-- kind: 'profissional' (link /p/slug) ou 'loja' (link /comercio/loja/slug).
create or replace function public.my_following()
returns table (kind text, id uuid, slug text, name text, photo text, since timestamptz)
language sql stable security definer set search_path = '' as $$
  select * from (
    select 'profissional'::text, p.id, p.slug, p.display_name, p.photo_path, pf.created_at
      from public.provider_follows pf join public.provider_profiles p on p.id = pf.provider_id
     where pf.follower_id = auth.uid() and p.status = 'published'
    union all
    select 'loja', s.id, s.slug, s.name, s.logo_path, sf.created_at
      from public.shop_follows sf join public.shops s on s.id = sf.shop_id
     where sf.user_id = auth.uid() and s.status = 'ativa'
  ) x order by 6 desc limit 500
$$;
revoke execute on function public.my_following() from public, anon;
grant execute on function public.my_following() to authenticated, service_role;
