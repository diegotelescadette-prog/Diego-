-- Próximo V5 · Fase 5, entrega 16: descoberta local. Aditiva: coluna nova notification_prefs.hood_digest (ligada por padrão), tipo de aviso 'bairro_semana' (check ampliado), feed_v5 com o modo 'bairro' (mesma assinatura) e as funções set_hood_digest_pref, new_in_hood e send_hood_digest (só o servidor); não apaga nem muda dados.
-- Aplicar depois de 2026-12-24-sugestoes-conexoes.sql. Pode ser aplicada de novo sem erro.
begin;
-- Próximo V5 · Fase 5, entrega 16: descoberta local (migração aditiva, não apaga nem muda dados).
--   feed_v5 ganha o modo 'bairro' (aba "Meu bairro"): publicações do bairro de quem vê, de quem mora lá e de quem atende lá.
--   new_in_hood: "Novo no seu bairro" (profissionais, lojas e eventos que chegaram nos últimos 14 dias).
--   Aviso semanal "Novidades do seu bairro": notification_prefs.hood_digest (ligado por padrão), set_hood_digest_pref
--     e send_hood_digest (só o servidor chama, uma vez por semana; só números, sem dados pessoais).

alter table public.notification_prefs add column if not exists hood_digest boolean not null default true;

create or replace function public.set_hood_digest_pref(p_on boolean)
returns void language sql security definer set search_path = '' as $$
  insert into public.notification_prefs (user_id, hood_digest) values (auth.uid(), coalesce(p_on, true))
  on conflict (user_id) do update set hood_digest = excluded.hood_digest, updated_at = now()
$$;
revoke execute on function public.set_hood_digest_pref(boolean) from public, anon;
grant execute on function public.set_hood_digest_pref(boolean) to authenticated;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita',
                  'encontro', 'evento', 'indicacao', 'versiculo', 'erro_app', 'nivel', 'mostrar_trabalho',
                  'curtida_comentario', 'compartilhou', 'reacao_momento', 'recomendacao', 'avaliacao_loja', 'bairro_semana'));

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
       -- Meu bairro: publicado no bairro de quem vê, de quem mora lá ou de quem atende lá (área escolhida)
       and (coalesce(p_mode, 'recentes') <> 'bairro' or (me.hood is not null and (
             po.neighborhood_id = me.hood
             or exists (select 1 from public.member_accounts mb where mb.user_id = po.author_id and mb.neighborhood_id = me.hood)
             or (po.kind in ('trabalho', 'divulgacao') and exists (select 1 from public.provider_areas pa where pa.provider_id = po.author_id and pa.neighborhood_id = me.hood)))))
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

-- Novo no seu bairro: profissionais (publicados, que atendem ou moram no bairro), lojas ativas do bairro e eventos
-- publicados no bairro que ainda vão acontecer. Só o que chegou nos últimos p_days dias, sem bloqueios.
create or replace function public.new_in_hood(p_days integer default 14, p_limit integer default 9)
returns table (kind text, id uuid, slug text, name text, subtitle text, photo_path text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with me as (select auth.uid() as uid, (select ma.neighborhood_id from public.member_accounts ma where ma.user_id = auth.uid()) as hood,
                     now() - make_interval(days => least(greatest(coalesce(p_days, 14), 1), 60)) as since)
  select * from (
    select 'profissional'::text, p.id, p.slug, p.display_name, s.name, p.photo_path, p.created_at
      from public.provider_profiles p cross join me
      left join public.services s on s.id = p.main_service_id
     where p.status = 'published' and p.created_at > me.since and p.id <> me.uid
       and (exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = me.hood)
            or exists (select 1 from public.member_accounts mb where mb.user_id = p.id and mb.neighborhood_id = me.hood))
       and not public.blocked_between(me.uid, p.id)
    union all
    select 'loja', sh.id, sh.slug, sh.name, sh.category, null, sh.created_at
      from public.shops sh cross join me
     where sh.status = 'ativa' and sh.neighborhood_id = me.hood and sh.created_at > me.since and sh.owner_id <> me.uid
       and not public.blocked_between(me.uid, sh.owner_id)
    union all
    select 'evento', e.id, null, e.title, to_char(e.starts_at at time zone 'America/Campo_Grande', 'DD/MM HH24:MI'), null, e.created_at
      from public.events e cross join me
     where e.status = 'publicado' and e.neighborhood_id = me.hood and e.starts_at > now() and e.created_at > me.since
       and not public.blocked_between(me.uid, e.organizer_id)
  ) x
  where (select uid from me) is not null and (select hood from me) is not null
  order by 7 desc
  limit least(greatest(coalesce(p_limit, 9), 1), 30)
$$;
revoke execute on function public.new_in_hood(integer, integer) from public, anon;
grant execute on function public.new_in_hood(integer, integer) to authenticated, service_role;

-- Aviso semanal: para cada pessoa com bairro e o aviso ligado, conta o que apareceu no bairro nos últimos 7 dias
-- (publicações, profissionais, lojas e eventos). Só manda se tiver novidade, e no máximo um por semana.
-- Devolve quem recebeu (para a notificação no celular). Só o servidor chama.
create or replace function public.send_hood_digest()
returns table (user_id uuid, hood text, posts bigint, pros bigint, shops bigint, events bigint)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with people as (
    select ma.user_id, ma.neighborhood_id as hood, nb.name as hood_name
      from public.member_accounts ma
      join public.neighborhoods nb on nb.id = ma.neighborhood_id
      left join public.notification_prefs np on np.user_id = ma.user_id
     where coalesce(np.hood_digest, true)
       and not exists (select 1 from public.notifications n where n.user_id = ma.user_id and n.kind = 'bairro_semana' and n.created_at > now() - interval '6 days')
       and not exists (select 1 from public.account_bans b where b.user_id = ma.user_id and b.lifted_at is null and b.banned_until > now())
  ),
  counts as (
    select pe.user_id, pe.hood_name,
           (select count(*) from public.posts po where po.status = 'publicado' and po.community_id is null and po.audience = 'publico'
               and po.created_at > now() - interval '7 days' and po.author_id <> pe.user_id and po.neighborhood_id = pe.hood) as posts,
           (select count(*) from public.provider_profiles p where p.status = 'published' and p.created_at > now() - interval '7 days'
               and exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = pe.hood)) as pros,
           (select count(*) from public.shops sh where sh.status = 'ativa' and sh.neighborhood_id = pe.hood and sh.created_at > now() - interval '7 days') as shops,
           (select count(*) from public.events e where e.status = 'publicado' and e.neighborhood_id = pe.hood and e.starts_at > now()
               and e.created_at > now() - interval '7 days') as events
      from people pe
  ),
  sent as (
    insert into public.notifications (user_id, kind, data)
    select c.user_id, 'bairro_semana',
           jsonb_build_object('hood', c.hood_name, 'posts', c.posts, 'pros', c.pros, 'shops', c.shops, 'events', c.events)
      from counts c where c.posts + c.pros + c.shops + c.events > 0
    returning notifications.user_id, notifications.data
  )
  select s.user_id, s.data->>'hood', (s.data->>'posts')::bigint, (s.data->>'pros')::bigint, (s.data->>'shops')::bigint, (s.data->>'events')::bigint
    from sent s;
end $$;
revoke execute on function public.send_hood_digest() from public, anon, authenticated;
grant execute on function public.send_hood_digest() to service_role;

notify pgrst, 'reload schema';
commit;
