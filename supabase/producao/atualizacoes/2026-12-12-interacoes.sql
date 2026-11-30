-- Atualização do banco que JÁ está em produção: Próximo V5, Fase 1, entrega 3 (curtir comentário e compartilhar dentro do Próximo).
-- Aplicar DEPOIS de 2026-12-11-feed-v5.sql. Cole no SQL Editor e clique em Run.
-- Não apaga dados. Pode ser aplicada de novo sem erro.
begin;
-- Próximo V5 · Fase 1, entrega 3: curtir comentário e compartilhar dentro do Próximo (migração aditiva, não apaga nem muda dados).
--   1. post_comment_likes: curtir um comentário (uma vez por pessoa; tocar de novo tira). Sem pontos.
--   2. posts.shared_post_id: compartilhar uma publicação no próprio feed, com um texto opcional.
--      Só publicações públicas, fora de comunidades e de quem não está bloqueado. Compartilhar um compartilhamento
--      aponta para a publicação original. A cópia nunca é feita: o original é lido de novo, com os direitos de quem vê,
--      então se ele for apagado, ficar só para conexões ou o autor bloquear alguém, deixa de aparecer no compartilhamento.
--   3. Contagens (comment_likes, share_counts), avisos (curtida_comentario, compartilhou) e limites por hora.

-- ---------------------------------------------------------------------------
-- 1. Curtir comentário
-- ---------------------------------------------------------------------------
create table if not exists public.post_comment_likes (
  comment_id bigint not null references public.post_comments (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);
create index if not exists post_comment_likes_user_idx on public.post_comment_likes (user_id, created_at desc);
alter table public.post_comment_likes enable row level security;
revoke all on public.post_comment_likes from anon, authenticated;
grant select, delete on public.post_comment_likes to authenticated;
grant insert (comment_id, user_id) on public.post_comment_likes to authenticated;

-- Quem vê o comentário vê as curtidas dele (a RLS de post_comments e de posts vale dentro da subconsulta).
drop policy if exists "curtidas de comentarios visiveis" on public.post_comment_likes;
create policy "curtidas de comentarios visiveis" on public.post_comment_likes for select to authenticated
  using (user_id = auth.uid() or exists (select 1 from public.post_comments c where c.id = comment_id and c.status = 'visivel'));
drop policy if exists "curte com a propria conta" on public.post_comment_likes;
create policy "curte com a propria conta" on public.post_comment_likes for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.post_comments c where c.id = comment_id and c.status = 'visivel'));
drop policy if exists "tira a propria curtida" on public.post_comment_likes;
create policy "tira a propria curtida" on public.post_comment_likes for delete to authenticated using (user_id = auth.uid());

create or replace function public.post_comment_likes_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c_author uuid;
begin
  select c.author_id into c_author from public.post_comments c
    join public.posts p on p.id = c.post_id and p.status = 'publicado'
   where c.id = new.comment_id and c.status = 'visivel';
  if not found then raise exception 'Comentário não encontrado' using errcode = 'P0002'; end if;
  if auth.uid() is not null then
    if new.user_id <> auth.uid() then raise exception 'Curta com a sua conta' using errcode = '42501'; end if;
    if c_author is not null and public.blocked_between(new.user_id, c_author) then
      raise exception 'Comentário não encontrado' using errcode = 'P0002';
    end if;
    if (select count(*) from public.post_comment_likes l where l.user_id = new.user_id and l.created_at > now() - interval '1 hour') >= 120 then
      raise exception 'Muitas curtidas em pouco tempo. Aguarde um pouco.' using errcode = '54000';
    end if;
  end if;
  new.created_at := now();
  return new;
end $$;
revoke execute on function public.post_comment_likes_check() from public, anon, authenticated;
drop trigger if exists post_comment_likes_check on public.post_comment_likes;
create trigger post_comment_likes_check before insert on public.post_comment_likes
  for each row execute function public.post_comment_likes_check();

-- Curtidas por comentário de uma publicação, e se quem vê curtiu. Roda com os direitos de quem vê.
create or replace function public.comment_likes(p_post uuid)
returns table (comment_id bigint, likes bigint, mine boolean)
language sql stable set search_path = '' as $$
  select l.comment_id, count(*), bool_or(l.user_id = auth.uid())
    from public.post_comment_likes l
    join public.post_comments c on c.id = l.comment_id
   where c.post_id = p_post
   group by l.comment_id
$$;
revoke execute on function public.comment_likes(uuid) from public, anon;
grant execute on function public.comment_likes(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Compartilhar no Próximo
-- ---------------------------------------------------------------------------
-- Sem chave estrangeira de propósito: se o original for apagado, o compartilhamento continua dizendo
-- "Esta publicação não está mais disponível" em vez de virar uma publicação vazia.
alter table public.posts add column if not exists shared_post_id uuid;
create index if not exists posts_shared_idx on public.posts (shared_post_id) where shared_post_id is not null;
create unique index if not exists posts_share_once on public.posts (author_id, shared_post_id)
  where shared_post_id is not null and status = 'publicado';
grant insert (shared_post_id) on public.posts to authenticated;

-- Dispara depois de posts_check (ordem alfabética): o tipo já foi conferido.
create or replace function public.posts_share_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare root public.posts%rowtype;
begin
  if tg_op = 'UPDATE' then
    if new.shared_post_id is distinct from old.shared_post_id and auth.uid() is not null and not public.is_admin() then
      new.shared_post_id := old.shared_post_id;
    end if;
    return new;
  end if;
  if new.shared_post_id is null then return new; end if;
  -- Compartilhar um compartilhamento aponta para o original.
  select * into root from public.posts p
   where p.id = coalesce((select s.shared_post_id from public.posts s where s.id = new.shared_post_id), new.shared_post_id);
  if not found or root.status <> 'publicado' or root.audience <> 'publico' or root.community_id is not null
     or not (root.kind in ('pedido', 'dia_a_dia') or public.provider_in_community(root.author_id)) then
    raise exception 'Esta publicação não pode ser compartilhada' using errcode = '23514';
  end if;
  if root.author_id = new.author_id then
    raise exception 'Esta publicação já é sua' using errcode = '23514';
  end if;
  if public.blocked_between(new.author_id, root.author_id) then
    raise exception 'Esta publicação não pode ser compartilhada' using errcode = '23514';
  end if;
  if new.kind <> 'dia_a_dia' or new.community_id is not null or new.booking_id is not null or new.product_id is not null then
    raise exception 'Compartilhamento inválido' using errcode = '23514';
  end if;
  if auth.uid() is not null and (select count(*) from public.posts s where s.author_id = new.author_id
       and s.shared_post_id is not null and s.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Muitos compartilhamentos em pouco tempo. Aguarde um pouco.' using errcode = '54000';
  end if;
  new.shared_post_id := root.id;
  return new;
end $$;
revoke execute on function public.posts_share_check() from public, anon, authenticated;
drop trigger if exists posts_share_check on public.posts;
create trigger posts_share_check before insert or update of shared_post_id on public.posts
  for each row execute function public.posts_share_check();

-- Quantas vezes cada publicação foi compartilhada (só o número; quem compartilhou aparece no próprio feed, conforme a RLS).
create or replace function public.share_counts(p_posts uuid[])
returns table (post_id uuid, shares bigint)
language sql stable security definer set search_path = '' as $$
  select s.shared_post_id, count(*)
    from public.posts s
   where s.shared_post_id = any (p_posts[1:100]) and s.status = 'publicado'
   group by s.shared_post_id
$$;
revoke execute on function public.share_counts(uuid[]) from public;
grant execute on function public.share_counts(uuid[]) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Avisos
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita',
                  'encontro', 'evento', 'indicacao', 'versiculo', 'erro_app', 'nivel', 'mostrar_trabalho',
                  'curtida_comentario', 'compartilhou'));

-- Uma curtida avisa uma vez só (curtir, tirar e curtir de novo não repete o aviso).
create or replace function public.notify_comment_like() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c record;
begin
  select cm.author_id, cm.post_id into c from public.post_comments cm where cm.id = new.comment_id;
  if c.author_id is null or exists (select 1 from public.notifications n where n.user_id = c.author_id
       and n.kind = 'curtida_comentario' and n.actor_id = new.user_id and n.comment_id = new.comment_id) then
    return new;
  end if;
  perform public.notify(c.author_id, 'curtida_comentario', new.user_id, c.post_id, new.comment_id, '{}');
  return new;
end $$;
revoke execute on function public.notify_comment_like() from public, anon, authenticated;
drop trigger if exists post_comment_likes_notify on public.post_comment_likes;
create trigger post_comment_likes_notify after insert on public.post_comment_likes
  for each row execute function public.notify_comment_like();

create or replace function public.notify_share() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.shared_post_id is not null then
    perform public.notify((select p.author_id from public.posts p where p.id = new.shared_post_id), 'compartilhou', new.author_id,
                          new.shared_post_id, null, jsonb_build_object('share', new.id));
  end if;
  return new;
end $$;
revoke execute on function public.notify_share() from public, anon, authenticated;
drop trigger if exists posts_share_notify on public.posts;
create trigger posts_share_notify after insert on public.posts
  for each row when (new.shared_post_id is not null) execute function public.notify_share();

notify pgrst, 'reload schema';
commit;
