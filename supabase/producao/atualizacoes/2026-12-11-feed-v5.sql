-- Atualização do banco que JÁ está em produção: Próximo V5, Fase 1, entrega 2 (feed novo: abas, foto da conta e bloqueio no feed).
-- Aplicar DEPOIS de 2026-12-10-destaques-niveis.sql. Cole no SQL Editor e clique em Run.
-- Não apaga dados. Pode ser aplicada de novo sem erro.
begin;
-- Próximo V5 · Fase 1, entrega 2: feed novo (migração aditiva, não apaga nem muda dados existentes).
--   1. Foto de perfil para qualquer conta (member_names.photo_path), no bucket profile-photos, pasta do próprio usuário.
--   2. public_photo(uid): a foto pública de alguém (do perfil de prestador publicado ou a da conta).
--   3. feed_v5: o feed com três modos (Para você, Seguindo, Recentes), foto de todos os autores, quem vê (audience)
--      e sem publicações de quem está bloqueado (nos dois sentidos). A feed_posts antiga continua igual.
--   4. Índices para as contagens do feed.

alter table public.member_names add column if not exists photo_path text
  check (photo_path is null or (char_length(photo_path) <= 200 and photo_path ~ '^[0-9a-f-]{36}/member-[0-9a-f-]{36}\.webp$'));
grant insert (photo_path) on public.member_names to authenticated;
grant update (photo_path) on public.member_names to authenticated;

-- A foto só pode ficar na pasta da própria conta.
create or replace function public.member_photo_check() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.photo_path is not null and split_part(new.photo_path, '/', 1) <> new.user_id::text then
    raise exception 'foto fora da pasta da conta' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.member_photo_check() from public, anon, authenticated;
drop trigger if exists member_names_photo_check on public.member_names;
create trigger member_names_photo_check before insert or update of photo_path on public.member_names
  for each row execute function public.member_photo_check();

-- Foto pública: a do perfil profissional publicado vale mais; senão, a da conta. Nada além do caminho da foto.
create or replace function public.public_photo(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select p.photo_path from public.provider_profiles p where p.id = p_user and p.status = 'published' and p.photo_path is not null),
    (select m.photo_path from public.member_names m where m.user_id = p_user))
$$;
revoke execute on function public.public_photo(uuid) from public, anon;
grant execute on function public.public_photo(uuid) to authenticated, service_role;

create index if not exists post_reactions_post_idx on public.post_reactions (post_id);
create index if not exists post_comments_visible_idx on public.post_comments (post_id) where status = 'visivel';
create index if not exists provider_follows_follower_idx on public.provider_follows (follower_id);
create index if not exists posts_main_feed_idx on public.posts (created_at desc, id desc) where status = 'publicado' and community_id is null;

-- Feed V5. Roda com os direitos de quem vê (RLS de posts decide Público, Só conexões e comunidades).
--   p_mode = 'recentes': cronológico, cursor (p_before, p_before_id).
--   p_mode = 'seguindo': cronológico, só de quem a pessoa segue ou com quem está conectada.
--   p_mode = 'para_voce': pontuação (recência, ligação, bairro, interação de outras pessoas, qualidade, denúncias),
--                         últimos 90 dias, paginação por p_offset (até 200). Pontos do prestador não entram.
create or replace function public.feed_v5(
  p_mode text default 'recentes', p_city_slug text default null,
  p_before timestamptz default null, p_before_id uuid default null, p_offset integer default 0, p_limit integer default 20,
  p_kind text default null, p_category text default null, p_neighborhood integer default null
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
       and (p_kind is null or po.kind = p_kind)
       and (p_category is null or exists (select 1 from public.service_categories sc where sc.id = po.category_id and sc.slug = p_category))
       and (p_neighborhood is null or (
             case when po.kind in ('pedido', 'dia_a_dia') then po.neighborhood_id is null or po.neighborhood_id = p_neighborhood
                  else pr.serves_whole_city or exists (select 1 from public.provider_areas pa where pa.provider_id = pr.id and pa.neighborhood_id = p_neighborhood)
             end))
       and (coalesce(p_mode, 'recentes') <> 'seguindo' or (me.uid is not null and po.author_id <> me.uid and (
             exists (select 1 from public.provider_follows f where f.provider_id = po.author_id and f.follower_id = me.uid)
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
        -- mesmo bairro (só quando a pessoa informou e a publicação tem bairro)
        + case when me.hood is not null and b.neighborhood_id = me.hood then 2 else 0 end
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
  page as (
    select * from scored s
     order by case when coalesce(p_mode, 'recentes') = 'para_voce' then s.score end desc nulls last,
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
         po.score
    from page po
    left join public.services s on s.id = po.service_id
    left join public.service_categories sc on sc.id = po.category_id
    left join public.neighborhoods nb on nb.id = po.neighborhood_id
    left join public.cities ci on ci.id = po.city_id
   order by case when coalesce(p_mode, 'recentes') = 'para_voce' then po.score end desc nulls last, po.created_at desc, po.id desc
$$;
revoke execute on function public.feed_v5(text, text, timestamptz, uuid, integer, integer, text, text, integer) from public, anon;
grant execute on function public.feed_v5(text, text, timestamptz, uuid, integer, integer, text, text, integer) to authenticated;

-- Contas bloqueadas por quem vê ou que bloquearam quem vê (só os ids), para esconder os comentários delas.
create or replace function public.my_block_peers()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select case when b.blocker_id = auth.uid() then b.blocked_id else b.blocker_id end
    from public.user_blocks b
   where auth.uid() is not null and (b.blocker_id = auth.uid() or b.blocked_id = auth.uid())
$$;
revoke execute on function public.my_block_peers() from public, anon;
grant execute on function public.my_block_peers() to authenticated;

-- Fotos públicas de várias contas de uma vez (páginas de publicação, comentários, conexões). Só o caminho da foto.
create or replace function public.public_photos(p_ids uuid[])
returns table (user_id uuid, photo_path text) language sql stable security definer set search_path = '' as $$
  select u.id, public.public_photo(u.id) from unnest(p_ids[1:200]) as u(id) where auth.uid() is not null
$$;
revoke execute on function public.public_photos(uuid[]) from public, anon;
grant execute on function public.public_photos(uuid[]) to authenticated;

notify pgrst, 'reload schema';
commit;
