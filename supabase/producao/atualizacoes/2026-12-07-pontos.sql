-- Atualização do banco que JÁ está em produção: Próximo, pontos do prestador.
-- Aplicar DEPOIS de 2026-12-06-admin-numeros.sql. Cole no SQL Editor e clique em Run.
-- Não apaga dados. Pode ser aplicada de novo sem erro.
begin;
-- Próximo · Pontos do prestador (migração aditiva, não apaga dados).
--   Pedido do Diego (30/11/2026): pagamento fica entre cliente e prestador; o app foca em contato direto,
--   publicações mostrando os serviços que valem pontos, e segurança.
--   Os pontos são calculados na hora a partir do que já existe (nada novo para gravar ou apagar):
--     publicação de trabalho com foto ou vídeo ...... 10 (até 2 por dia contam)
--     cliente confirmou o trabalho no post ........... 30 (+10 com nota 5)
--     pedido concluído pelo app ...................... 20
--     avaliação de pedido com nota 4 ou 5 ............ 10
--     indicação recebida ............................. 15
--     reação de outra pessoa nas publicações de trabalho  1 (até 10 por publicação)
--     verificação aprovada ........................... 50 (uma vez)
--     denúncia procedente ........................... -50
--   O total nunca fica abaixo de zero. Todos veem o total; o detalhe só a própria pessoa e a equipe.
--   Na busca, entre quem está no mesmo grupo (atende hoje ou não), quem tem mais pontos aparece antes.

create or replace function public.points_breakdown(p_provider uuid)
returns table (rule text, qty integer, points integer)
language sql stable security definer set search_path = '' as $$
  with posts_ok as (
    select po.id, (po.created_at at time zone 'America/Campo_Grande')::date as day
      from public.posts po
     where po.author_id = p_provider and po.kind = 'trabalho' and po.status = 'publicado'
       and exists (select 1 from public.post_media m where m.post_id = po.id)
  ),
  per_day as (select least(count(*), 2)::int as n from posts_ok group by day),
  tags as (select t.rating from public.post_client_tags t where t.provider_id = p_provider and t.status = 'confirmado'),
  reacts as (
    select least(count(*), 10)::int as n
      from public.post_reactions r join posts_ok po on po.id = r.post_id
     where r.user_id <> p_provider
     group by r.post_id
  )
  select 'publicacoes', coalesce((select sum(n) from per_day), 0)::int, coalesce((select sum(n) from per_day), 0)::int * 10
  union all
  select 'cliente_confirmou', (select count(*) from tags)::int,
         ((select count(*) from tags) * 30 + (select count(*) from tags where rating = 5) * 10)::int
  union all
  select 'pedidos', c::int, c::int * 20 from (select count(*) c from public.bookings b where b.provider_id = p_provider and b.status = 'concluido') x
  union all
  select 'avaliacoes', c::int, c::int * 10 from (select count(*) c from public.booking_reviews r where r.provider_id = p_provider and r.rating >= 4) x
  union all
  select 'indicacoes', c::int, c::int * 15 from (select count(*) c from public.recommendations r where r.provider_id = p_provider) x
  union all
  select 'reacoes', coalesce((select sum(n) from reacts), 0)::int, coalesce((select sum(n) from reacts), 0)::int
  union all
  select 'verificacao', c::int, c::int * 50 from (select count(*) c from public.provider_verification v where v.provider_id = p_provider and v.status = 'aprovado') x
  union all
  select 'denuncias', c::int, c::int * -50 from (select count(*) c from public.reports r where r.provider_id = p_provider and r.status = 'procedente') x
$$;

create or replace function public.provider_points_total(p_provider uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select greatest(0, coalesce(sum(points), 0))::int from public.points_breakdown(p_provider)
$$;

-- Total de pontos de vários perfis (cards da busca, favoritos, perfil). Só perfis visíveis, o próprio ou para a equipe.
create or replace function public.provider_points(p_ids uuid[])
returns table (provider_id uuid, points integer)
language sql stable security definer set search_path = '' as $$
  select p.id, public.provider_points_total(p.id)
    from public.provider_profiles p
   where p.id = any (p_ids[1:60])
     and ((p.status = 'published' and public.provider_cleared(p.id)) or p.id = auth.uid() or public.is_admin())
$$;

-- Detalhe dos próprios pontos (painel do prestador).
create or replace function public.my_points()
returns table (rule text, qty integer, points integer)
language sql stable security definer set search_path = '' as $$
  select b.rule, b.qty, b.points from public.points_breakdown(auth.uid()) b
   where exists (select 1 from public.provider_profiles p where p.id = auth.uid())
$$;

-- Busca: mesma regra de antes, com os pontos desempatando dentro de cada grupo.
create or replace function public.search_providers(
  p_q text default null,
  p_service_slug text default null,
  p_city_slug text default null,
  p_neighborhood_slug text default null,
  p_online boolean default false,
  p_today boolean default false,
  p_limit integer default 20,
  p_offset integer default 0,
  p_category_slug text default null
)
returns table (
  id uuid, slug text, display_name text, photo_path text, main_service text,
  area_label text, serves_online boolean, available_today boolean, total_count bigint,
  main_category text
)
language sql stable set search_path = '' as $$
  with q as (select nullif(public.normalize_text(p_q), '') as qn),
  matched as (select m.service_id from public.query_service_ids(p_q) m),
  city as (select c.id from public.cities c where c.slug = p_city_slug),
  nb as (
    select n.id, n.city_id from public.neighborhoods n join public.cities c on c.id = n.city_id
     where n.slug = p_neighborhood_slug and (p_city_slug is null or c.slug = p_city_slug)
  ),
  svc as (select s.id from public.services s join public.service_categories sc on sc.id = s.category_id and sc.active
           where s.slug = p_service_slug and s.active),
  cat as (select s.id from public.services s join public.service_categories sc on sc.id = s.category_id
           where sc.slug = p_category_slug and sc.active and s.active),
  base as (
    select p.*,
      exists (select 1 from public.availability_today a
               where a.provider_id = p.id and a.expires_at > now()) as avail
      from public.provider_profiles p
     where p.status = 'published'
       and public.provider_cleared(p.id)
       -- perfil sem nenhum serviço visível (ex.: só crédito, ainda desligado) fica fora
       and exists (select 1 from public.provider_services ps where ps.provider_id = p.id and public.provider_service_public(p.id, ps.service_id))
       and (p_service_slug is null
            or exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id = (select id from svc)
                         and public.provider_service_public(p.id, ps.service_id)))
       and (p_category_slug is null
            or exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id in (select id from cat)
                         and public.provider_service_public(p.id, ps.service_id)))
       and ((select qn from q) is null
            or p.name_norm like '%' || (select qn from q) || '%'
            or exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id in (select service_id from matched)
                         and public.provider_service_public(p.id, ps.service_id)))
       and (not coalesce(p_online, false) or p.serves_online)
       and (p.serves_online or p.serves_whole_city
            or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id))
       and (coalesce(p_online, false) or p_city_slug is null or p.city_id = (select id from city))
       and (coalesce(p_online, false) or p_neighborhood_slug is null
            or (p.serves_whole_city and p.city_id = (select city_id from nb))
            or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = (select id from nb)))
       and (not coalesce(p_today, false) or exists (
              select 1 from public.availability_today a
               where a.provider_id = p.id and a.expires_at > now()
                 and (p_service_slug is null or (select id from svc) = any (a.service_ids))
                 and (p_neighborhood_slug is null or a.whole_city or (select id from nb) = any (a.neighborhood_ids))))
  )
  select b.id, b.slug, b.display_name, b.photo_path, ms.name,
         public.provider_area_label(b.id), b.serves_online, b.avail, count(*) over (),
         mc.slug
    from base b
    left join public.services ms on ms.id = b.main_service_id and public.provider_service_public(b.id, ms.id)
    left join public.service_categories mc on mc.id = ms.category_id
   order by b.avail desc, public.provider_points_total(b.id) desc, b.published_at desc nulls last, b.id
   limit least(coalesce(p_limit, 20), 50) offset greatest(coalesce(p_offset, 0), 0)
$$;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('points_breakdown', 'provider_points_total', 'provider_points', 'my_points')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('provider_points', 'my_points', 'provider_points_total') then
      execute format('grant execute on function %s to authenticated, service_role', f.sig);
    else
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
