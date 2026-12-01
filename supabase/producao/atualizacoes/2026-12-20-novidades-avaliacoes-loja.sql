-- Próximo V5 · Fase 4, entrega 11: novidades da loja no feed e avaliações da loja. Aditiva: acrescenta posts.shop_id (vazia), troca feed_v5 pela versão que inclui lojas seguidas, cria shop_reviews e shop_review_reports com as funções e o tipo de aviso 'avaliacao_loja'; não apaga nem muda dados.
-- Aplicar depois de 2026-12-19-pagina-empresa.sql. Pode ser aplicada de novo sem erro.
begin;
-- Próximo V5 · Fase 4, entrega 11: novidades da empresa no feed e avaliações da loja (migração aditiva, não apaga nem muda dados).
--   posts.shop_id: a dona publica uma novidade em nome da própria loja (ativa). O card mostra a loja; conta no limite diário.
--   feed_v5: "Seguindo" inclui as novidades das lojas seguidas, e o "Para você" dá a elas o mesmo peso de um prestador seguido.
--   shop_reviews: 1 a 5 estrelas e comentário. Conta com mais de 7 dias, uma por pessoa (editar não duplica), até 5 por dia,
--     a dona não avalia a própria loja e responde uma vez. 3 denúncias deixam em análise até a equipe ver. Aviso "avaliou sua loja".

alter table public.posts add column if not exists shop_id uuid references public.shops (id) on delete set null;
create index if not exists posts_shop_idx on public.posts (shop_id, created_at desc) where shop_id is not null;
grant insert (shop_id) on public.posts to authenticated;

create or replace function public.posts_shop_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.shop_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.shop_id is not distinct from old.shop_id then return new; end if;
  if not exists (select 1 from public.shops s where s.id = new.shop_id and s.owner_id = new.author_id and s.status = 'ativa') then
    raise exception 'Só a dona publica em nome da loja' using errcode = '42501';
  end if;
  if new.kind <> 'dia_a_dia' or new.community_id is not null then
    raise exception 'Novidade da loja é uma publicação comum, fora de comunidades' using errcode = '23514';
  end if;
  return new;
end $$;
revoke execute on function public.posts_shop_check() from public, anon, authenticated;
drop trigger if exists posts_shop_check on public.posts;
create trigger posts_shop_check before insert or update of shop_id, kind, community_id on public.posts
  for each row execute function public.posts_shop_check();

-- ------------------------------------------------------------------ feed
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
revoke execute on function public.feed_v5(text, text, timestamptz, uuid, integer, integer, text, text, integer, text) from public, anon;
grant execute on function public.feed_v5(text, text, timestamptz, uuid, integer, integer, text, text, integer, text) to authenticated;

-- ------------------------------------------------------------------ avaliações
create table if not exists public.shop_reviews (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  author_id uuid not null references auth.users (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  body text check (body is null or char_length(body) <= 500),
  reply text check (reply is null or char_length(reply) <= 500),
  replied_at timestamptz,
  status text not null default 'visivel' check (status in ('visivel', 'em_analise', 'removida')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shop_id, author_id)
);
create index if not exists shop_reviews_shop_idx on public.shop_reviews (shop_id, created_at desc);
alter table public.shop_reviews enable row level security;
revoke all on public.shop_reviews from anon, authenticated;
grant all on public.shop_reviews to service_role;

create table if not exists public.shop_review_reports (
  id bigint generated always as identity primary key,
  review_id uuid not null references public.shop_reviews (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason text not null check (reason in ('falsa', 'ofensiva', 'spam', 'outro')),
  status text not null default 'aberta' check (status in ('aberta', 'procedente', 'improcedente')),
  created_at timestamptz not null default now(),
  unique (review_id, reporter_id)
);
alter table public.shop_review_reports enable row level security;
revoke all on public.shop_review_reports from anon, authenticated;
grant all on public.shop_review_reports to service_role;

-- Escreve (ou edita) a própria avaliação de uma loja.
create or replace function public.write_shop_review(p_shop uuid, p_rating integer, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); b text := nullif(trim(coalesce(p_body, '')), ''); s record; rid uuid; fresh boolean;
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  select id, owner_id, status, slug into s from public.shops where id = p_shop;
  if s.id is null or s.status <> 'ativa' or public.blocked_between(me, s.owner_id) then raise exception 'Loja indisponível' using errcode = '42501'; end if;
  if s.owner_id = me then raise exception 'Você não avalia a sua própria loja' using errcode = '42501'; end if;
  if not exists (select 1 from public.member_accounts ma where ma.user_id = me and ma.created_at < now() - interval '7 days') then
    raise exception 'Contas com mais de 7 dias podem avaliar' using errcode = '42501';
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then raise exception 'Escolha de 1 a 5 estrelas' using errcode = '23514'; end if;
  if b is not null and char_length(b) > 500 then raise exception 'O comentário pode ter até 500 letras' using errcode = '23514'; end if;
  if b is not null and public.text_offense(b) is not null then
    raise exception 'Quer reescrever com mais carinho? O texto tem palavras que não usamos aqui.' using errcode = '23514';
  end if;
  fresh := not exists (select 1 from public.shop_reviews r where r.shop_id = p_shop and r.author_id = me);
  if fresh and (select count(*) from public.shop_reviews r where r.author_id = me and r.created_at > now() - interval '1 day') >= 5 then
    raise exception 'Limite de 5 avaliações por dia' using errcode = '54000';
  end if;
  insert into public.shop_reviews (shop_id, author_id, rating, body) values (p_shop, me, p_rating, b)
  on conflict (shop_id, author_id) do update set rating = excluded.rating, body = excluded.body, updated_at = now()
  returning id into rid;
  if fresh then perform public.notify(s.owner_id, 'avaliacao_loja', me, null, null, jsonb_build_object('shop', p_shop, 'review', rid, 'slug', s.slug)); end if;
  return rid;
end $$;
revoke execute on function public.write_shop_review(uuid, integer, text) from public, anon;
grant execute on function public.write_shop_review(uuid, integer, text) to authenticated;

create or replace function public.delete_my_shop_review(p_shop uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.shop_reviews where shop_id = p_shop and author_id = auth.uid() and status <> 'removida'
$$;
revoke execute on function public.delete_my_shop_review(uuid) from public, anon;
grant execute on function public.delete_my_shop_review(uuid) to authenticated;

-- A dona responde (uma vez; pode corrigir a resposta).
create or replace function public.reply_shop_review(p_review uuid, p_reply text)
returns void language plpgsql security definer set search_path = '' as $$
declare b text := trim(coalesce(p_reply, ''));
begin
  if char_length(b) < 2 or char_length(b) > 500 then raise exception 'Responda com 2 a 500 letras' using errcode = '23514'; end if;
  if public.text_offense(b) is not null then
    raise exception 'Quer reescrever com mais carinho? O texto tem palavras que não usamos aqui.' using errcode = '23514';
  end if;
  update public.shop_reviews r set reply = b, replied_at = now()
    from public.shops s
   where r.id = p_review and s.id = r.shop_id and s.owner_id = auth.uid() and r.status = 'visivel';
  if not found then raise exception 'not_allowed' using errcode = '42501'; end if;
end $$;
revoke execute on function public.reply_shop_review(uuid, text) from public, anon;
grant execute on function public.reply_shop_review(uuid, text) to authenticated;

-- Denúncia. Com 3 denúncias abertas, a avaliação fica em análise até a equipe ver.
create or replace function public.report_shop_review(p_review uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); r public.shop_reviews;
begin
  select * into r from public.shop_reviews where id = p_review;
  if me is null or r.id is null or r.status <> 'visivel' or r.author_id = me or public.blocked_between(me, r.author_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_reason not in ('falsa', 'ofensiva', 'spam', 'outro') then raise exception 'Motivo inválido' using errcode = '23514'; end if;
  insert into public.shop_review_reports (review_id, reporter_id, reason) values (p_review, me, p_reason)
  on conflict (review_id, reporter_id) do nothing;
  if (select count(*) from public.shop_review_reports x where x.review_id = p_review and x.status = 'aberta') >= 3 then
    update public.shop_reviews set status = 'em_analise' where id = p_review and status = 'visivel';
  end if;
end $$;
revoke execute on function public.report_shop_review(uuid, text) from public, anon;
grant execute on function public.report_shop_review(uuid, text) to authenticated;

-- Avaliações de uma loja, como quem vê pode ver (sempre identificadas; sem bloqueio com quem escreveu).
create or replace function public.shop_reviews_of(p_shop uuid)
returns table (id uuid, author_id uuid, author_name text, author_photo text, rating smallint, body text, reply text,
               replied_at timestamptz, status text, created_at timestamptz, mine boolean)
language sql stable security definer set search_path = '' as $$
  select r.id, r.author_id, coalesce(public.public_name(r.author_id), 'Pessoa da comunidade'), public.public_photo(r.author_id),
         r.rating, r.body, r.reply, r.replied_at, r.status, r.created_at, r.author_id = auth.uid()
    from public.shop_reviews r
    join public.shops s on s.id = r.shop_id
   where r.shop_id = p_shop and auth.uid() is not null
     and (s.status = 'ativa' or s.owner_id = auth.uid())
     and (s.owner_id = auth.uid() or not public.blocked_between(auth.uid(), s.owner_id))
     and not public.blocked_between(auth.uid(), r.author_id)
     and (r.status = 'visivel' or (r.author_id = auth.uid() and r.status <> 'removida'))
   order by (r.author_id = auth.uid()) desc, r.created_at desc
   limit 100
$$;
revoke execute on function public.shop_reviews_of(uuid) from public, anon;
grant execute on function public.shop_reviews_of(uuid) to authenticated;

-- Média e total (só avaliações visíveis).
create or replace function public.shop_rating(p_shop uuid)
returns table (average numeric, total bigint)
language sql stable security definer set search_path = '' as $$
  select round(avg(r.rating)::numeric, 1), count(*)
    from public.shop_reviews r where r.shop_id = p_shop and r.status = 'visivel' and auth.uid() is not null
$$;
revoke execute on function public.shop_rating(uuid) from public, anon;
grant execute on function public.shop_rating(uuid) to authenticated;

-- Equipe: avaliações denunciadas e a decisão.
create or replace function public.admin_shop_review_reports()
returns table (id uuid, shop_name text, shop_slug text, author_name text, rating smallint, body text, status text, reports bigint, reasons text[])
language sql stable security definer set search_path = '' as $$
  select r.id, s.name, s.slug, coalesce(public.public_name(r.author_id), 'Conta sem nome'), r.rating, r.body, r.status, count(x.id), array_agg(distinct x.reason)
    from public.shop_reviews r
    join public.shops s on s.id = r.shop_id
    join public.shop_review_reports x on x.review_id = r.id and x.status = 'aberta'
   where public.is_admin()
   group by r.id, s.name, s.slug
   order by count(x.id) desc, max(x.created_at) desc
   limit 100
$$;
revoke execute on function public.admin_shop_review_reports() from public, anon;
grant execute on function public.admin_shop_review_reports() to authenticated;

create or replace function public.admin_shop_review_action(p_id uuid, p_op text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  if p_op = 'remover' then
    update public.shop_reviews set status = 'removida' where id = p_id;
    update public.shop_review_reports set status = 'procedente' where review_id = p_id and status = 'aberta';
  elsif p_op = 'manter' then
    update public.shop_reviews set status = 'visivel' where id = p_id and status = 'em_analise';
    update public.shop_review_reports set status = 'improcedente' where review_id = p_id and status = 'aberta';
  else
    raise exception 'Operação inválida' using errcode = '23514';
  end if;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), p_op || '_avaliacao_loja', 'shop_review', p_id::text, nullif(trim(coalesce(p_note, '')), ''));
end $$;
revoke execute on function public.admin_shop_review_action(uuid, text, text) from public, anon;
grant execute on function public.admin_shop_review_action(uuid, text, text) to authenticated;

-- Aviso "avaliou sua loja".
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita',
                  'encontro', 'evento', 'indicacao', 'versiculo', 'erro_app', 'nivel', 'mostrar_trabalho',
                  'curtida_comentario', 'compartilhou', 'reacao_momento', 'recomendacao', 'avaliacao_loja'));

notify pgrst, 'reload schema';
commit;
