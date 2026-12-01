-- Próximo V5 · Fase 5, entrega 14: feed que aprende. Aditiva: tabela nova feed_hides ("Não quero ver isso", só da própria pessoa), feed_v5 com interesses, variedade e ocultos, e as funções feed_reasons e my_feed_mutes; não apaga nem muda dados.
-- Aplicar depois de 2026-12-22-descobrir.sql. Pode ser aplicada de novo sem erro.
begin;
-- Próximo V5 · Fase 5, entrega 14: feed que aprende (migração aditiva, não apaga nem muda dados).
--   feed_hides: "Não quero ver isso". Ocultar uma publicação (para sempre) ou mostrar menos de um autor (30 dias).
--     Só a própria pessoa vê, cria e desfaz.
--   feed_v5: o "Para você" soma interesse pelas categorias em que a pessoa reagiu, comentou ou salvou (até +2),
--     espalha as publicações do mesmo autor e respeita o que a pessoa ocultou (Recentes também; Seguindo mantém os autores seguidos).
--   feed_reasons: a linha "Por que estou vendo isto" do card.

create table if not exists public.feed_hides (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  post_id uuid references public.posts(id) on delete cascade,
  author_id uuid references auth.users(id) on delete cascade,
  until timestamptz,
  created_at timestamptz not null default now(),
  constraint feed_hides_one check ((post_id is null) <> (author_id is null)),
  constraint feed_hides_not_self check (author_id is null or author_id <> user_id)
);
create unique index if not exists feed_hides_post_uq on public.feed_hides (user_id, post_id) where post_id is not null;
create unique index if not exists feed_hides_author_uq on public.feed_hides (user_id, author_id) where author_id is not null;
alter table public.feed_hides enable row level security;
drop policy if exists "proprios ocultos" on public.feed_hides;
create policy "proprios ocultos" on public.feed_hides for select to authenticated using (user_id = auth.uid());
drop policy if exists "ocultar" on public.feed_hides;
create policy "ocultar" on public.feed_hides for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "desfazer" on public.feed_hides;
create policy "desfazer" on public.feed_hides for delete to authenticated using (user_id = auth.uid());
revoke all on public.feed_hides from anon;
grant select, insert, delete on public.feed_hides to authenticated;

-- "Mostrar menos" de um autor vale 30 dias, contados de quando a pessoa escolheu.
create or replace function public.feed_hides_until() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.author_id is not null then new.until := now() + interval '30 days'; else new.until := null; end if;
  new.created_at := now();
  return new;
end $$;
drop trigger if exists feed_hides_until on public.feed_hides;
create trigger feed_hides_until before insert on public.feed_hides for each row execute function public.feed_hides_until();

create or replace function public.feed_v5(
  p_mode text default 'recentes', p_city_slug text default null,
  p_before timestamptz default null, p_before_id uuid default null, p_offset integer default 0, p_limit integer default 20,
  p_kind text default null, p_category text default null, p_neighborhood integer default null,
  p_media text default null
)
returns table (
  id uuid, kind text, body text, created_at timestamptz, edited_at timestamptz, audience text,
  author_id uuid, is_provider boolean, slug text, display_name text, photo_path text,
  service_name text, service_slug text, category_name text, category_slug text, neighborhood_name text,
  area_label text, price_label text, found boolean, available_today boolean, media jsonb,
  reactions bigint, comments bigint, reacted boolean, saved boolean, last_comment jsonb,
  my_reaction text, reaction_counts jsonb, proof jsonb, score double precision
)
language sql stable set search_path = '' as $$
  with me as (
    select auth.uid() as uid,
           (select ma.neighborhood_id from public.member_accounts ma where ma.user_id = auth.uid()) as hood
  ),
  -- interesses de quem vê: categorias em que reagiu, comentou ou salvou nos últimos 60 dias (publicações de outras pessoas)
  likes as (
    select x.category_id, least(2.0, 0.5 * count(*))::double precision as w from (
      select po.category_id from public.post_reactions r join public.posts po on po.id = r.post_id cross join me
       where r.user_id = me.uid and po.author_id <> me.uid and r.created_at > now() - interval '60 days'
      union all
      select po.category_id from public.post_comments c join public.posts po on po.id = c.post_id cross join me
       where c.author_id = me.uid and po.author_id <> me.uid and c.created_at > now() - interval '60 days'
      union all
      select po.category_id from public.post_saves s join public.posts po on po.id = s.post_id cross join me
       where s.user_id = me.uid and po.author_id <> me.uid and s.created_at > now() - interval '60 days'
    ) x where x.category_id is not null and coalesce(p_mode, 'recentes') = 'para_voce'
    group by x.category_id
  ),
  base as (
    select po.*, pr.slug as pr_slug, pr.photo_path as pr_photo, pr.city_id as pr_city, pr.serves_online, pr.serves_whole_city, pr.status as pr_status,
           (po.kind in ('trabalho', 'divulgacao') or (po.kind = 'dia_a_dia' and public.provider_in_community(po.author_id))) as pro
      from public.posts po
      left join public.provider_profiles pr on pr.id = po.author_id
      cross join me
     where po.status = 'publicado'
       and po.community_id is null
       and (po.kind in ('pedido', 'dia_a_dia') or (pr.status = 'published' and public.provider_coverage(pr.id) <> 'pendente'))
       and (p_city_slug is null or po.city_id is null or po.city_id = (select c.id from public.cities c where c.slug = p_city_slug)
            or (po.kind in ('trabalho', 'divulgacao') and pr.serves_online))
       and (me.uid is null or po.author_id = me.uid or not public.blocked_between(me.uid, po.author_id))
       and (me.uid is null or not exists (select 1 from public.feed_hides h where h.user_id = me.uid and h.post_id = po.id))
       and (me.uid is null or coalesce(p_mode, 'recentes') = 'seguindo' or po.author_id = me.uid
            or not exists (select 1 from public.feed_hides h where h.user_id = me.uid and h.author_id = po.author_id and h.until > now()))
       and (p_kind is null or po.kind = p_kind)
       and (p_media is null or (p_media = 'video' and exists (select 1 from public.post_media pm where pm.post_id = po.id and pm.kind = 'video')))
       and (p_category is null or exists (select 1 from public.service_categories sc where sc.id = po.category_id and sc.slug = p_category))
       and (p_neighborhood is null or (
             case when po.kind in ('pedido', 'dia_a_dia') then po.neighborhood_id is null or po.neighborhood_id = p_neighborhood
                  else pr.serves_whole_city or exists (select 1 from public.provider_areas pa where pa.provider_id = pr.id and pa.neighborhood_id = p_neighborhood)
             end))
       and (coalesce(p_mode, 'recentes') <> 'seguindo' or (me.uid is not null and po.author_id <> me.uid and (
             exists (select 1 from public.provider_follows f where f.provider_id = po.author_id and f.follower_id = me.uid)
             or (po.shop_id is not null and exists (select 1 from public.shop_follows sf where sf.shop_id = po.shop_id and sf.user_id = me.uid))
             or public.are_connected(me.uid, po.author_id))))
       and (coalesce(p_mode, 'recentes') <> 'para_voce' or po.created_at > now() - interval '90 days')
       and (coalesce(p_mode, 'recentes') = 'para_voce' or p_before is null
            or (p_before_id is null and po.created_at < p_before)
            or (p_before_id is not null and (po.created_at, po.id) < (p_before, p_before_id)))
  ),
  scored as (
    select b.*,
      case when coalesce(p_mode, 'recentes') <> 'para_voce' then 0::double precision else
        -- recência: 10 pontos agora, metade a cada ~33 horas
        10 * exp(-extract(epoch from (now() - b.created_at)) / 172800.0)
        -- ligação com quem vê
        + case when me.uid is not null and public.are_connected(me.uid, b.author_id) then 4 else 0 end
        + case when me.uid is not null and exists (select 1 from public.provider_follows f where f.provider_id = b.author_id and f.follower_id = me.uid) then 3 else 0 end
        + case when me.uid is not null and b.shop_id is not null and exists (select 1 from public.shop_follows sf where sf.shop_id = b.shop_id and sf.user_id = me.uid) then 3 else 0 end
        -- mesmo bairro (só quando a pessoa informou e a publicação tem bairro)
        + case when me.hood is not null and b.neighborhood_id = me.hood then 2 else 0 end
        -- interesse de quem vê pela categoria (até +2)
        + coalesce((select l.w from likes l where l.category_id = b.category_id), 0)
        -- interação de outras pessoas, com teto (as do próprio autor não contam)
        + 0.15 * least(20, (select count(*) from public.post_reactions r where r.post_id = b.id and r.user_id <> b.author_id))
        + 0.25 * least(10, (select count(*) from public.post_comments c where c.post_id = b.id and c.status = 'visivel' and c.author_id <> b.author_id))
        -- qualidade: com foto ou vídeo, texto com conteúdo, trabalho comprovado por pedido
        + case when exists (select 1 from public.post_media m where m.post_id = b.id) then 1 else 0 end
        + case when char_length(b.body) >= 80 then 0.5 else 0 end
        + case when b.booking_id is not null then 1 else 0 end
        -- segurança: denúncias em aberto derrubam
        - 3 * (select count(*) from public.post_reports rp where rp.post_id = b.id and rp.status = 'aberta')
        -- a própria publicação não ocupa o topo do Para você
        - case when b.author_id = me.uid then 5 else 0 end
      end as score
      from base b cross join me
  ),
  -- variedade: cada publicação a mais do mesmo autor perde 4 pontos, para não aparecerem várias seguidas
  varied as (
    select s.*, s.score - case when coalesce(p_mode, 'recentes') = 'para_voce'
                               then 4 * (row_number() over (partition by s.author_id order by s.score desc, s.created_at desc, s.id desc) - 1)
                               else 0 end as vscore
      from scored s
  ),
  page as (
    select * from varied s
     order by case when coalesce(p_mode, 'recentes') = 'para_voce' then s.vscore end desc nulls last,
              s.created_at desc, s.id desc
     offset case when coalesce(p_mode, 'recentes') = 'para_voce' then least(greatest(coalesce(p_offset, 0), 0), 200) else 0 end
     limit least(greatest(coalesce(p_limit, 20), 1), 50)
  )
  select po.id, po.kind, po.body, po.created_at, po.edited_at, po.audience,
         po.author_id, po.pro, case when po.pro then po.pr_slug end,
         public.public_name(po.author_id), public.public_photo(po.author_id),
         s.name, s.slug, sc.name, sc.slug, nb.name,
         case when po.kind in ('trabalho', 'divulgacao') then public.provider_area_label(po.author_id)
              when po.kind = 'dia_a_dia' then coalesce(nb.name || ', ' || ci.name, ci.name)
              else coalesce(nb.name || ', ' || ci.name, ci.name || ' (cidade toda)') end,
         po.price_label, po.found,
         po.kind in ('trabalho', 'divulgacao') and po.service_id is not null and coalesce(public.urgent_match_area(po.author_id, po.service_id, po.pr_city, p_neighborhood), false),
         coalesce((select jsonb_agg(jsonb_build_object('kind', m.kind, 'path', m.path, 'label', m.label) order by m.sort, m.id)
                     from public.post_media m where m.post_id = po.id), '[]'::jsonb),
         (select count(*) from public.post_reactions r where r.post_id = po.id),
         (select count(*) from public.post_comments c where c.post_id = po.id and c.status = 'visivel'),
         exists (select 1 from public.post_reactions r where r.post_id = po.id and r.user_id = auth.uid()),
         exists (select 1 from public.post_saves sv where sv.post_id = po.id and sv.user_id = auth.uid()),
         (select jsonb_build_object('name', c.author_name, 'body', c.body)
            from public.post_comments c where c.post_id = po.id and c.status = 'visivel'
              and (auth.uid() is null or c.author_id is null or not public.blocked_between(auth.uid(), c.author_id))
           order by c.created_at desc limit 1),
         (select r.reaction from public.post_reactions r where r.post_id = po.id and r.user_id = auth.uid()),
         coalesce((select jsonb_object_agg(y.reaction, y.n) from (
                     select r.reaction, count(*) as n from public.post_reactions r where r.post_id = po.id group by r.reaction) y), '{}'::jsonb),
         case when po.booking_id is not null then public.post_proof(po.booking_id) end,
         po.vscore
    from page po
    left join public.services s on s.id = po.service_id
    left join public.service_categories sc on sc.id = po.category_id
    left join public.neighborhoods nb on nb.id = po.neighborhood_id
    left join public.cities ci on ci.id = po.city_id
   order by case when coalesce(p_mode, 'recentes') = 'para_voce' then po.vscore end desc nulls last, po.created_at desc, po.id desc
$$;

revoke execute on function public.feed_v5(text, text, timestamptz, uuid, integer, integer, text, text, integer, text) from public, anon;
grant execute on function public.feed_v5(text, text, timestamptz, uuid, integer, integer, text, text, integer, text) to authenticated;

-- Por que a publicação aparece no "Para você" (a primeira razão que vale, da mais forte para a mais fraca).
create or replace function public.feed_reasons(p_posts uuid[])
returns table (post_id uuid, reason text)
language sql stable security definer set search_path = '' as $$
  with me as (select auth.uid() as uid, (select ma.neighborhood_id from public.member_accounts ma where ma.user_id = auth.uid()) as hood),
  likes as (
    select x.category_id, count(*) as n from (
      select po.category_id from public.post_reactions r join public.posts po on po.id = r.post_id cross join me
       where r.user_id = me.uid and po.author_id <> me.uid and r.created_at > now() - interval '60 days'
      union all
      select po.category_id from public.post_comments c join public.posts po on po.id = c.post_id cross join me
       where c.author_id = me.uid and po.author_id <> me.uid and c.created_at > now() - interval '60 days'
      union all
      select po.category_id from public.post_saves s join public.posts po on po.id = s.post_id cross join me
       where s.user_id = me.uid and po.author_id <> me.uid and s.created_at > now() - interval '60 days'
    ) x where x.category_id is not null group by x.category_id
  )
  select po.id,
         case
           when po.author_id = me.uid then null
           when public.are_connected(me.uid, po.author_id) then 'Da sua rede'
           when po.shop_id is not null and exists (select 1 from public.shop_follows sf where sf.shop_id = po.shop_id and sf.user_id = me.uid) then 'Você segue esta loja'
           when exists (select 1 from public.provider_follows f where f.provider_id = po.author_id and f.follower_id = me.uid) then 'Você segue'
           when exists (select 1 from likes l where l.category_id = po.category_id) then 'Porque você se interessa por ' || sc.name
           when me.hood is not null and po.neighborhood_id = me.hood then 'Do seu bairro'
           when (select count(*) from public.post_reactions r where r.post_id = po.id and r.user_id <> po.author_id)
              + (select count(*) from public.post_comments c where c.post_id = po.id and c.status = 'visivel' and c.author_id <> po.author_id) >= 3
             then 'Em alta perto de você'
         end
    from public.posts po cross join me
    left join public.service_categories sc on sc.id = po.category_id
   where me.uid is not null and po.id = any(p_posts[1:50]) and po.status = 'publicado'
     and not public.blocked_between(me.uid, po.author_id)
$$;
revoke execute on function public.feed_reasons(uuid[]) from public, anon;
grant execute on function public.feed_reasons(uuid[]) to authenticated, service_role;

-- Autores que a pessoa escolheu ver menos (para "Minha conta"), com o nome público e até quando vale.
create or replace function public.my_feed_mutes()
returns table (id bigint, author_id uuid, name text, until timestamptz)
language sql stable security definer set search_path = '' as $$
  select h.id, h.author_id, public.public_name(h.author_id), h.until
    from public.feed_hides h
   where h.user_id = auth.uid() and h.author_id is not null and h.until > now()
   order by h.created_at desc
$$;
revoke execute on function public.my_feed_mutes() from public, anon;
grant execute on function public.my_feed_mutes() to authenticated;

notify pgrst, 'reload schema';
commit;
