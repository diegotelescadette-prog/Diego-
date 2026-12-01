-- Próximo V5 · Fase 4, entrega 12: comunidades aprimoradas. Aditiva: colunas vazias em communities (foto, capa, regras), tipos novos de grupo e papel 'admin' (checks ampliados), funções de administração, membros, denúncias e recomendadas, e as tabelas de enquete; não apaga nem muda dados (ninguém muda de papel).
-- Aplicar depois de 2026-12-20-novidades-avaliacoes-loja.sql. Pode ser aplicada de novo sem erro.
begin;
-- Próximo V5 · Fase 4, entrega 12: comunidades aprimoradas (migração aditiva, não apaga nem muda dados).
--   communities ganha foto, capa e regras, e três tipos novos de grupo: empreendedores, compra e venda, eventos.
--   community_members ganha o papel 'admin'. Quem criou o grupo conta como administrador (sem mudar o papel de ninguém).
--     O administrador edita o grupo e nomeia ou tira moderadores; moderadores aprovam entradas e ocultam publicações.
--   Enquetes nas publicações de grupo (2 a 5 opções, prazo de 1 a 7 dias, um voto por pessoa; o resultado aparece depois de votar).
--   Denúncias de publicações do grupo chegam também à moderação do grupo. Lista de membros e comunidades recomendadas.

alter table public.communities add column if not exists photo_path text;
alter table public.communities add column if not exists cover_path text;
alter table public.communities add column if not exists rules text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'communities_rules_len') then
    alter table public.communities add constraint communities_rules_len check (rules is null or char_length(rules) <= 1000);
  end if;
end $$;
alter table public.communities drop constraint if exists communities_kind_check;
alter table public.communities add constraint communities_kind_check
  check (kind in ('bairro', 'profissao', 'interesse', 'empreendedores', 'compra_venda', 'eventos'));
-- Bairro e profissão continuam sempre abertos; os outros tipos podem ser fechados.
alter table public.communities drop constraint if exists communities_check2;
alter table public.communities drop constraint if exists communities_open_kind;
alter table public.communities add constraint communities_open_kind check (kind not in ('bairro', 'profissao') or open);
alter table public.community_members drop constraint if exists community_members_role_check;
alter table public.community_members add constraint community_members_role_check check (role in ('membro', 'moderador', 'admin'));

-- Administrador do grupo: a equipe, quem criou (e continua no grupo) ou quem tem o papel 'admin'.
create or replace function public.community_admin(p_community uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (public.is_admin() or exists (
    select 1 from public.community_members m join public.communities c on c.id = m.community_id
     where m.community_id = p_community and m.user_id = auth.uid() and m.status = 'ativo'
       and (m.role = 'admin' or c.created_by = auth.uid())))
$$;
create or replace function public.community_moderator(p_community uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or public.community_admin(p_community) or exists (select 1 from public.community_members
     where community_id = p_community and user_id = auth.uid() and status = 'ativo' and role in ('moderador', 'admin'))
$$;

-- Moderação: aprovar, recusar, remover (não remove quem modera); o administrador nomeia ou tira moderadores.
create or replace function public.moderate_member(p_community uuid, p_user uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.community_moderator(p_community) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_action = 'aprovar' then
    update public.community_members set status = 'ativo', joined_at = now() where community_id = p_community and user_id = p_user and status = 'pendente';
  elsif p_action = 'recusar' or p_action = 'remover' then
    if p_user = auth.uid() then raise exception 'not_allowed' using errcode = '42501'; end if;
    delete from public.community_members m using public.communities c
     where m.community_id = p_community and m.user_id = p_user and c.id = m.community_id
       and m.role = 'membro' and c.created_by is distinct from p_user;
  elsif p_action = 'moderador' then
    if not public.community_admin(p_community) then raise exception 'not_allowed' using errcode = '42501'; end if;
    update public.community_members set role = 'moderador' where community_id = p_community and user_id = p_user and status = 'ativo' and role = 'membro';
  elsif p_action = 'membro' then
    if not public.community_admin(p_community) or p_user = auth.uid() then raise exception 'not_allowed' using errcode = '42501'; end if;
    update public.community_members m set role = 'membro' from public.communities c
     where m.community_id = p_community and m.user_id = p_user and c.id = m.community_id
       and m.role = 'moderador' and c.created_by is distinct from p_user;
  else
    raise exception 'invalid_action' using errcode = '22023';
  end if;
  if not found then raise exception 'not_found' using errcode = '22023'; end if;
end $$;

-- Ocultar publicação do grupo também encerra as denúncias abertas dela.
create or replace function public.moderate_community_post(p_post uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  select community_id into c from public.posts where id = p_post;
  if c is null or not public.community_moderator(c) then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.posts set status = 'removido' where id = p_post;
  update public.post_reports set status = 'procedente', resolved_by = auth.uid(), resolved_at = now() where post_id = p_post and status = 'aberta';
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'ocultar_post_comunidade', 'publicacao', p_post::text, null);
end $$;

-- Denúncias abertas de publicações do grupo (só para quem modera). Quem denunciou não aparece.
create or replace function public.community_reports(p_community uuid)
returns table (post_id uuid, author_name text, body text, reasons text[], reports bigint, last_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, coalesce(public.public_name(p.author_id), 'Pessoa da comunidade'), left(p.body, 280),
         array_agg(distinct r.reason), count(r.id), max(r.created_at)
    from public.post_reports r join public.posts p on p.id = r.post_id
   where p.community_id = p_community and p.status = 'publicado' and r.status = 'aberta'
     and public.community_moderator(p_community)
   group by p.id
   order by count(r.id) desc, max(r.created_at) desc
   limit 50
$$;

-- Moderação decide que a denúncia não procede (a publicação fica).
create or replace function public.community_dismiss_reports(p_post uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  select community_id into c from public.posts where id = p_post;
  if c is null or not public.community_moderator(c) then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.post_reports set status = 'improcedente', resolved_by = auth.uid(), resolved_at = now() where post_id = p_post and status = 'aberta';
end $$;

-- Cria um grupo (tipos que qualquer conta cria). Quem cria vira administrador.
create or replace function public.create_group(p_name text, p_about text, p_open boolean, p_kind text, p_rules text)
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); n text := trim(coalesce(p_name, '')); a text := nullif(trim(coalesce(p_about, '')), '');
        r text := nullif(trim(coalesce(p_rules, '')), ''); base text; sl text; c uuid; i int := 0;
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_kind not in ('interesse', 'empreendedores', 'compra_venda', 'eventos') then raise exception 'invalid_kind' using errcode = '22023'; end if;
  if char_length(n) not between 3 and 60 then raise exception 'invalid_name' using errcode = '22023'; end if;
  if a is not null and char_length(a) > 400 then raise exception 'too_long' using errcode = '22023'; end if;
  if r is not null and char_length(r) > 1000 then raise exception 'too_long' using errcode = '22023'; end if;
  if public.text_offense(n || ' ' || coalesce(a, '') || ' ' || coalesce(r, '')) is not null then raise exception 'blocked_word' using errcode = '22023'; end if;
  if (select count(*) from public.communities where created_by = me and created_at > now() - interval '1 day') >= 3 then
    raise exception 'too_many' using errcode = '22023';
  end if;
  base := trim(both '-' from regexp_replace(public.plain_text(n), '[^a-z0-9]+', '-', 'g'));
  if char_length(base) < 3 then base := 'grupo-' || base; end if;
  base := left(base, 60); sl := base;
  while exists (select 1 from public.communities where slug = sl) loop i := i + 1; sl := base || '-' || i; end loop;
  insert into public.communities (slug, name, kind, about, rules, open, created_by) values (sl, n, p_kind, a, r, coalesce(p_open, true), me) returning id into c;
  insert into public.community_members (community_id, user_id, role) values (c, me, 'admin');
  return sl;
end $$;

-- O administrador edita apresentação, regras, foto, capa e (nos grupos) aberto ou fechado.
create or replace function public.update_community(p_community uuid, p_about text, p_rules text, p_open boolean, p_photo text, p_cover text)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); a text := nullif(trim(coalesce(p_about, '')), ''); r text := nullif(trim(coalesce(p_rules, '')), ''); c record;
begin
  if not public.community_admin(p_community) then raise exception 'not_allowed' using errcode = '42501'; end if;
  select * into c from public.communities where id = p_community;
  if a is not null and char_length(a) > 400 then raise exception 'too_long' using errcode = '22023'; end if;
  if r is not null and char_length(r) > 1000 then raise exception 'too_long' using errcode = '22023'; end if;
  if public.text_offense(coalesce(a, '') || ' ' || coalesce(r, '')) is not null then raise exception 'blocked_word' using errcode = '22023'; end if;
  if (p_photo is not null and p_photo <> coalesce(c.photo_path, '') and p_photo not like me::text || '/%')
     or (p_cover is not null and p_cover <> coalesce(c.cover_path, '') and p_cover not like me::text || '/%') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update public.communities set about = a, rules = r,
         open = case when kind in ('bairro', 'profissao') then true else coalesce(p_open, open) end,
         photo_path = case when p_photo = '' then null else coalesce(p_photo, photo_path) end,
         cover_path = case when p_cover = '' then null else coalesce(p_cover, cover_path) end
   where id = p_community;
end $$;

-- Quem participa (para quem pode ver o grupo): nome público, foto e papel. Pendentes não aparecem.
create or replace function public.community_people(p_community uuid)
returns table (user_id uuid, name text, photo text, role text, joined_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.user_id, coalesce(public.public_name(m.user_id), 'Pessoa da comunidade'), public.public_photo(m.user_id),
         case when c.created_by = m.user_id then 'admin' else m.role end, m.joined_at
    from public.community_members m join public.communities c on c.id = m.community_id
   where m.community_id = p_community and m.status = 'ativo' and auth.uid() is not null
     and public.community_visible(p_community)
     and not public.blocked_between(auth.uid(), m.user_id)
   order by case when c.created_by = m.user_id or m.role = 'admin' then 0 when m.role = 'moderador' then 1 else 2 end, m.joined_at
   limit 200
$$;

-- Cabeçalho da comunidade (com foto, capa, regras e o papel de quem vê).
create or replace function public.community_page(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'kind', c.kind, 'about', c.about, 'open', c.open,
           'rules', c.rules, 'photo_path', c.photo_path, 'cover_path', c.cover_path,
           'members', (select count(*) from public.community_members m where m.community_id = c.id and m.status = 'ativo'),
           'my_status', mm.status, 'my_role', case when mm.status = 'ativo' and c.created_by = auth.uid() then 'admin' else mm.role end,
           'can_moderate', public.community_moderator(c.id), 'can_admin', public.community_admin(c.id),
           'visible', c.open or mm.status = 'ativo' or public.is_admin(),
           'pending', case when public.community_moderator(c.id) then
             coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', coalesce(public.public_name(m.user_id), 'Pessoa da comunidade')) order by m.joined_at)
                         from public.community_members m where m.community_id = c.id and m.status = 'pendente'), '[]') end,
           'moderators', coalesce((select jsonb_agg(coalesce(public.public_name(m.user_id), 'Pessoa da comunidade'))
                                     from public.community_members m where m.community_id = c.id and m.status = 'ativo'
                                      and (m.role in ('moderador', 'admin') or c.created_by = m.user_id)), '[]'))
    from public.communities c
    left join public.community_members mm on mm.community_id = c.id and mm.user_id = auth.uid()
   where c.slug = p_slug and (c.status = 'ativa' or public.is_admin())
$$;

-- Comunidades recomendadas para quem vê: mesmo bairro, mesma profissão, conexões que participam e movimento.
create or replace function public.recommended_communities()
returns table (id uuid, slug text, name text, kind text, about text, open boolean, photo_path text, members bigint, friends bigint, reason text)
language sql stable security definer set search_path = '' as $$
  with me as (
    select auth.uid() as uid, (select ma.neighborhood_id from public.member_accounts ma where ma.user_id = auth.uid()) as hood,
           (select array_agg(s.category_id) from public.provider_services ps join public.services s on s.id = ps.service_id where ps.provider_id = auth.uid()) as cats
  ), scored as (
    select c.*, (select count(*) from public.community_members m where m.community_id = c.id and m.status = 'ativo') as n_members,
           (select count(*) from public.community_members m where m.community_id = c.id and m.status = 'ativo' and public.are_connected(me.uid, m.user_id)) as n_friends,
           (c.neighborhood_id is not null and c.neighborhood_id = me.hood) as same_hood,
           (c.category_id is not null and c.category_id = any (coalesce(me.cats, '{}'))) as same_cat,
           (select count(*) from public.posts p where p.community_id = c.id and p.status = 'publicado' and p.created_at > now() - interval '7 days') as week
      from public.communities c cross join me
     where me.uid is not null and c.status = 'ativa'
       and not exists (select 1 from public.community_members x where x.community_id = c.id and x.user_id = me.uid)
  )
  select s.id, s.slug, s.name, s.kind, s.about, s.open, s.photo_path, s.n_members, s.n_friends,
         case when s.same_hood then 'Do seu bairro' when s.same_cat then 'Da sua profissão'
              when s.n_friends > 0 then case when s.n_friends = 1 then '1 conexão participa' else s.n_friends || ' conexões participam' end
              else 'Movimentado esta semana' end
    from scored s
   order by (case when s.same_hood then 5 else 0 end + case when s.same_cat then 5 else 0 end + least(s.n_friends, 5) * 2 + least(s.week, 10) * 0.3 + least(s.n_members, 50) * 0.05) desc, s.name
   limit 6
$$;

-- ------------------------------------------------------------------ enquetes
create table if not exists public.post_polls (
  post_id uuid primary key references public.posts (id) on delete cascade,
  question text not null check (char_length(trim(question)) between 3 and 140),
  closes_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table if not exists public.post_poll_options (
  id bigint generated always as identity primary key,
  post_id uuid not null references public.post_polls (post_id) on delete cascade,
  label text not null check (char_length(trim(label)) between 1 and 60),
  sort smallint not null default 0
);
create index if not exists post_poll_options_post_idx on public.post_poll_options (post_id, sort);
create table if not exists public.post_poll_votes (
  post_id uuid not null references public.post_polls (post_id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  option_id bigint not null references public.post_poll_options (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
alter table public.post_polls enable row level security;
alter table public.post_poll_options enable row level security;
alter table public.post_poll_votes enable row level security;
revoke all on public.post_polls, public.post_poll_options, public.post_poll_votes from anon, authenticated;
grant all on public.post_polls, public.post_poll_options, public.post_poll_votes to service_role;

-- Cria a enquete de uma publicação própria de grupo (logo depois de publicar).
create or replace function public.create_poll(p_post uuid, p_question text, p_options text[], p_days integer)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); q text := trim(coalesce(p_question, '')); opts text[]; o text; i int := 0;
begin
  if me is null or not exists (select 1 from public.posts p where p.id = p_post and p.author_id = me and p.community_id is not null and p.status = 'publicado') then
    raise exception 'Enquetes são para publicações suas dentro de um grupo' using errcode = '42501';
  end if;
  if exists (select 1 from public.post_polls where post_id = p_post) then raise exception 'Esta publicação já tem enquete' using errcode = '23505'; end if;
  select array_agg(x) into opts from (select trim(u) as x from unnest(coalesce(p_options, '{}')) u where trim(u) <> '') y;
  if char_length(q) < 3 or char_length(q) > 140 then raise exception 'A pergunta precisa de 3 a 140 letras' using errcode = '23514'; end if;
  if coalesce(array_length(opts, 1), 0) not between 2 and 5 then raise exception 'Coloque de 2 a 5 opções' using errcode = '23514'; end if;
  if (select count(distinct lower(x)) from unnest(opts) x) <> array_length(opts, 1) then raise exception 'As opções precisam ser diferentes' using errcode = '23514'; end if;
  if exists (select 1 from unnest(opts) x where char_length(x) > 60) then raise exception 'Cada opção pode ter até 60 letras' using errcode = '23514'; end if;
  if coalesce(p_days, 0) not between 1 and 7 then raise exception 'O prazo é de 1 a 7 dias' using errcode = '23514'; end if;
  if public.text_offense(q || ' ' || array_to_string(opts, ' ')) is not null then
    raise exception 'Quer reescrever com mais carinho? O texto tem palavras que não usamos aqui.' using errcode = '23514';
  end if;
  insert into public.post_polls (post_id, question, closes_at) values (p_post, q, now() + make_interval(days => p_days));
  foreach o in array opts loop
    insert into public.post_poll_options (post_id, label, sort) values (p_post, o, i); i := i + 1;
  end loop;
end $$;

-- Vota (ou troca o voto) enquanto a enquete está aberta. Só quem participa do grupo.
create or replace function public.vote_poll(p_post uuid, p_option bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); pl record;
begin
  select pp.post_id, pp.closes_at, p.community_id, p.author_id into pl
    from public.post_polls pp join public.posts p on p.id = pp.post_id where pp.post_id = p_post and p.status = 'publicado';
  if me is null or pl.post_id is null or not public.community_member(pl.community_id, me) or public.blocked_between(me, pl.author_id) then
    raise exception 'Só quem participa do grupo vota' using errcode = '42501';
  end if;
  if pl.closes_at <= now() then raise exception 'A enquete já terminou' using errcode = '23514'; end if;
  if not exists (select 1 from public.post_poll_options o where o.id = p_option and o.post_id = p_post) then raise exception 'Opção inválida' using errcode = '23514'; end if;
  insert into public.post_poll_votes (post_id, user_id, option_id) values (p_post, me, p_option)
  on conflict (post_id, user_id) do update set option_id = excluded.option_id, created_at = now();
end $$;

-- Enquetes das publicações que quem vê pode ver. Os números aparecem depois de votar, para quem publicou ou quando termina.
create or replace function public.poll_view(p_posts uuid[])
returns table (post_id uuid, question text, closes_at timestamptz, closed boolean, my_vote bigint, total bigint, options jsonb, can_vote boolean)
language sql stable security definer set search_path = '' as $$
  select pp.post_id, pp.question, pp.closes_at, pp.closes_at <= now(), v.option_id,
         (select count(*) from public.post_poll_votes x where x.post_id = pp.post_id),
         (select jsonb_agg(jsonb_build_object('id', o.id, 'label', o.label,
                   'votes', case when v.option_id is not null or p.author_id = auth.uid() or pp.closes_at <= now()
                                 then (select count(*) from public.post_poll_votes x where x.option_id = o.id) end) order by o.sort, o.id)
            from public.post_poll_options o where o.post_id = pp.post_id),
         pp.closes_at > now() and public.community_member(p.community_id, auth.uid()) and not public.blocked_between(auth.uid(), p.author_id)
    from public.post_polls pp
    join public.posts p on p.id = pp.post_id
    left join public.post_poll_votes v on v.post_id = pp.post_id and v.user_id = auth.uid()
   where pp.post_id = any (p_posts) and auth.uid() is not null and p.status = 'publicado'
     and public.community_visible(p.community_id)
     and not public.blocked_between(auth.uid(), p.author_id)
$$;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('community_admin', 'community_moderator', 'moderate_member', 'moderate_community_post', 'community_reports',
                         'community_dismiss_reports', 'create_group', 'update_community', 'community_people', 'community_page',
                         'recommended_communities', 'create_poll', 'vote_poll', 'poll_view')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
