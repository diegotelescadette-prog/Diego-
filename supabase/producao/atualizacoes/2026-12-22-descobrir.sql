-- Próximo V5 · Fase 4, entrega 13: Descobrir com filtros. Só cria duas funções de leitura (discover_people e discover_shops), fechadas para visitantes sem conta; não muda tabelas nem dados.
-- Aplicar depois de 2026-12-21-comunidades-v5.sql. Pode ser aplicada de novo sem erro.
begin;
-- Próximo V5 · Fase 4, entrega 13: Descobrir com filtros (não muda tabelas nem dados; só cria funções de leitura).
--   discover_people: pessoas para conhecer (conexões em comum, mesmo bairro, perfil profissional), sem quem já é conexão,
--     sem pedido pendente e sem bloqueio. Só nome público, foto, frase profissional e bairro: nada de telefone ou e-mail.
--   discover_shops: empresas locais ativas (logo, categoria, bairro, seguidores e nota), com filtro de bairro.

create or replace function public.discover_people(p_neighborhood integer default null, p_limit integer default 6)
returns table (user_id uuid, name text, photo text, headline text, open_to_work boolean, neighborhood text, mutual bigint, reason text)
language sql stable security definer set search_path = '' as $$
  with me as (select auth.uid() as uid, (select ma.neighborhood_id from public.member_accounts ma where ma.user_id = auth.uid()) as hood),
  mine as (
    select case when c.requester_id = me.uid then c.addressee_id else c.requester_id end as friend
      from public.connections c cross join me
     where c.status = 'aceita' and me.uid in (c.requester_id, c.addressee_id)
  ),
  cand as (
    select ma.user_id, ma.neighborhood_id,
           (select count(*) from public.connections c join mine on mine.friend = case when c.requester_id = ma.user_id then c.addressee_id else c.requester_id end
             where c.status = 'aceita' and ma.user_id in (c.requester_id, c.addressee_id)) as mutual
      from public.member_accounts ma cross join me
      join public.member_names nm on nm.user_id = ma.user_id
     where me.uid is not null and ma.user_id <> me.uid
       and (p_neighborhood is null or ma.neighborhood_id = p_neighborhood)
       and not exists (select 1 from public.connections c where (c.requester_id = me.uid and c.addressee_id = ma.user_id) or (c.requester_id = ma.user_id and c.addressee_id = me.uid))
       and not public.blocked_between(me.uid, ma.user_id)
       and not exists (select 1 from public.account_bans b where b.user_id = ma.user_id and b.lifted_at is null and b.banned_until > now())
  )
  select c.user_id, public.public_name(c.user_id), public.public_photo(c.user_id), pp.headline, coalesce(pp.open_to_work, false), nb.name, c.mutual,
         case when c.mutual = 1 then '1 conexão em comum' when c.mutual > 1 then c.mutual || ' conexões em comum'
              when c.neighborhood_id is not null and c.neighborhood_id = me.hood then 'Do seu bairro'
              when pp.open_to_work then 'Aberto a trabalho' else 'Novo por aqui' end
    from cand c cross join me
    left join public.public_profiles pp on pp.user_id = c.user_id
    left join public.neighborhoods nb on nb.id = c.neighborhood_id
   order by c.mutual * 3 + case when c.neighborhood_id = me.hood then 2 else 0 end + case when pp.headline is not null then 1 else 0 end desc,
            c.user_id
   limit least(greatest(coalesce(p_limit, 6), 1), 24)
$$;

create or replace function public.discover_shops(p_neighborhood integer default null, p_limit integer default 6)
returns table (id uuid, slug text, name text, category text, neighborhood text, logo_path text, followers bigint, rating numeric, reviews bigint, verified boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, s.slug, s.name, s.category, nb.name, s.logo_path,
         (select count(*) from public.shop_follows f where f.shop_id = s.id),
         (select round(avg(r.rating)::numeric, 1) from public.shop_reviews r where r.shop_id = s.id and r.status = 'visivel'),
         (select count(*) from public.shop_reviews r where r.shop_id = s.id and r.status = 'visivel'),
         public.shop_verified(s.owner_id)
    from public.shops s
    left join public.neighborhoods nb on nb.id = s.neighborhood_id
   where auth.uid() is not null and s.status = 'ativa'
     and (p_neighborhood is null or s.neighborhood_id = p_neighborhood)
     and not public.blocked_between(auth.uid(), s.owner_id)
   order by (select count(*) from public.shop_follows f where f.shop_id = s.id) desc, s.created_at desc
   limit least(greatest(coalesce(p_limit, 6), 1), 24)
$$;

revoke execute on function public.discover_people(integer, integer) from public, anon;
grant execute on function public.discover_people(integer, integer) to authenticated, service_role;
revoke execute on function public.discover_shops(integer, integer) from public, anon;
grant execute on function public.discover_shops(integer, integer) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
