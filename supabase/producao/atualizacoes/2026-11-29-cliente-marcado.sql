-- Atualização do banco que JÁ está em produção: Próximo, cliente marcado na publicação de trabalho.
-- Aplicar DEPOIS de 2026-11-26-valor-do-prestador.sql. Cole no SQL Editor e clique em Run (uma vez só).
-- Não apaga dados. Acrescenta a tabela de clientes marcados, as funções de marcar e avaliar e dois tipos de aviso.
begin;
-- Próximo · cliente marcado na publicação (migração aditiva, não apaga dados).
--   Pedido de Diego (27/11/2026): o prestador posta um trabalho e marca o cliente, como no Instagram; o cliente
--   marcado avalia, e a avaliação aparece no post e no perfil do prestador.
--   1. Uma marcação por publicação de trabalho. O prestador marca um cliente de um pedido concluído no app
--      ou gera um link de convite para mandar ao cliente (serve para quem contratou fora do app).
--   2. Ninguém é achado pelo nome: só o próprio cliente (do pedido ou de quem abriu o link) confirma.
--   3. O cliente confirma "fui eu" e avalia (nota de 1 a 5 e comentário opcional) ou recusa a marcação.
--   4. Nome do cliente, nota e comentário só aparecem no post depois que o cliente confirma.
--   5. Avisos: o cliente marcado recebe "marcou você"; o prestador recebe "avaliou seu trabalho".

create table if not exists public.post_client_tags (
  post_id uuid primary key references public.posts (id) on delete cascade,
  provider_id uuid not null references public.provider_profiles (id) on delete cascade,
  client_id uuid references auth.users (id) on delete cascade,
  booking_id uuid references public.bookings (id) on delete set null,
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  status text not null default 'pendente' check (status in ('pendente', 'confirmado', 'recusado')),
  rating smallint check (rating between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 500),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  check (status <> 'confirmado' or (rating is not null and client_id is not null))
);
create index if not exists post_client_tags_provider_idx on public.post_client_tags (provider_id) where status = 'confirmado';
create index if not exists post_client_tags_client_idx on public.post_client_tags (client_id);
alter table public.post_client_tags enable row level security;
-- Leitura direta só para o prestador e o cliente da marcação; os demais veem pelo resumo abaixo (sem o link).
drop policy if exists "partes" on public.post_client_tags;
create policy "partes" on public.post_client_tags for select to authenticated
  using (provider_id = auth.uid() or client_id = auth.uid() or public.is_admin());
revoke all on public.post_client_tags from anon, authenticated;
grant select on public.post_client_tags to authenticated;

-- Avisos novos.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao'));

-- Clientes que o prestador pode marcar: pedidos concluídos com ele nos últimos 12 meses (nome público do cliente).
create or replace function public.taggable_clients()
returns table (booking_id uuid, client_name text, service_name text, completed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select bk.id, coalesce(mn.name, 'Cliente'), s.name, bk.completed_at
    from public.bookings bk
    join public.services s on s.id = bk.service_id
    left join public.member_names mn on mn.user_id = bk.client_id
   where bk.provider_id = auth.uid() and bk.status = 'concluido'
     and bk.completed_at > now() - interval '12 months'
   order by bk.completed_at desc nulls last
   limit 30
$$;
revoke execute on function public.taggable_clients() from public, anon;
grant execute on function public.taggable_clients() to authenticated;

-- Marca o cliente numa publicação de trabalho. Com p_booking, marca o cliente do pedido (e ele é avisado);
-- sem, só cria o link de convite. Devolve o código do link. Uma marcação pendente pode ser trocada.
create or replace function public.tag_client(p_post uuid, p_booking uuid default null)
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); p record; bk record; t record; tok text; v_client uuid; v_booking uuid;
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  select id, author_id, kind, status into p from public.posts where id = p_post;
  if p.id is null or p.author_id <> me or p.status <> 'publicado' then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p.kind <> 'trabalho' then raise exception 'not_a_work_post' using errcode = '22023'; end if;
  if exists (select 1 from public.post_client_tags where post_id = p_post and status = 'confirmado') then raise exception 'already_tagged' using errcode = '22023'; end if;
  if p_booking is not null then
    select id, client_id, provider_id, status into bk from public.bookings where id = p_booking;
    if bk.id is null or bk.provider_id <> me or bk.status <> 'concluido' then raise exception 'invalid_booking' using errcode = '22023'; end if;
    v_client := bk.client_id; v_booking := bk.id;
  end if;
  delete from public.post_client_tags where post_id = p_post;
  insert into public.post_client_tags (post_id, provider_id, client_id, booking_id)
  values (p_post, me, v_client, v_booking)
  returning token into tok;
  if v_client is not null then
    perform public.notify(v_client, 'marcado', me, p_post, null, jsonb_build_object('token', tok));
  end if;
  return tok;
end $$;
revoke execute on function public.tag_client(uuid, uuid) from public, anon;
grant execute on function public.tag_client(uuid, uuid) to authenticated;

-- O prestador desfaz uma marcação que ainda não foi respondida.
create or replace function public.untag_client(p_post uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.post_client_tags
   where post_id = p_post and provider_id = auth.uid() and status = 'pendente';
  if not found then raise exception 'not_allowed' using errcode = '42501'; end if;
end $$;
revoke execute on function public.untag_client(uuid) from public, anon;
grant execute on function public.untag_client(uuid) to authenticated;

-- Abre o convite: o que o cliente vê antes de responder. Quem abre um link sem cliente passa a ser o cliente da marcação.
create or replace function public.open_client_tag(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); t record;
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  select * into t from public.post_client_tags where token = p_token;
  if t.post_id is null then raise exception 'not_found' using errcode = '22023'; end if;
  if t.provider_id = me then raise exception 'own_post' using errcode = '22023'; end if;
  if t.client_id is null and t.status = 'pendente' then
    update public.post_client_tags set client_id = me where post_id = t.post_id and client_id is null;
    t.client_id := me;
  end if;
  if t.client_id <> me then raise exception 'not_allowed' using errcode = '42501'; end if;
  return jsonb_build_object('post_id', t.post_id, 'status', t.status, 'rating', t.rating, 'comment', t.comment,
    'provider_name', (select display_name from public.provider_profiles where id = t.provider_id));
end $$;
revoke execute on function public.open_client_tag(text) from public, anon;
grant execute on function public.open_client_tag(text) to authenticated;

-- O cliente responde: confirma e avalia (nota obrigatória) ou recusa. Só uma vez.
create or replace function public.answer_client_tag(p_token text, p_accept boolean, p_rating integer default null, p_comment text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); t record; c text := nullif(trim(coalesce(p_comment, '')), '');
begin
  select * into t from public.post_client_tags where token = p_token;
  if t.post_id is null or me is null or t.client_id is distinct from me then raise exception 'not_allowed' using errcode = '42501'; end if;
  if t.status <> 'pendente' then raise exception 'already_answered' using errcode = '22023'; end if;
  if not p_accept then
    update public.post_client_tags set status = 'recusado', answered_at = now() where post_id = t.post_id;
    return 'recusado';
  end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'invalid_rating' using errcode = '22023'; end if;
  if c is not null and char_length(c) > 500 then raise exception 'comment_too_long' using errcode = '22023'; end if;
  if c is not null and public.text_offense(c) is not null then raise exception 'blocked_word' using errcode = '22023'; end if;
  update public.post_client_tags set status = 'confirmado', rating = p_rating, comment = c, answered_at = now() where post_id = t.post_id;
  perform public.notify(t.provider_id, 'avaliacao', me, t.post_id, null, jsonb_build_object('nota', p_rating));
  return 'confirmado';
end $$;
revoke execute on function public.answer_client_tag(text, boolean, integer, text) from public, anon;
grant execute on function public.answer_client_tag(text, boolean, integer, text) to authenticated;

-- O que aparece no post: só marcações confirmadas (nome público do cliente, nota e comentário).
-- O prestador vê também a própria marcação pendente, para saber que está esperando.
create or replace function public.post_client_reviews(p_posts uuid[])
returns table (post_id uuid, status text, client_name text, rating smallint, comment text)
language sql stable security definer set search_path = '' as $$
  select t.post_id, t.status, coalesce(mn.name, 'Cliente'), t.rating, t.comment
    from public.post_client_tags t
    left join public.member_names mn on mn.user_id = t.client_id
   where t.post_id = any (p_posts)
     and (t.status = 'confirmado' or (t.provider_id = auth.uid() and t.status = 'pendente'))
$$;
revoke execute on function public.post_client_reviews(uuid[]) from public, anon;
grant execute on function public.post_client_reviews(uuid[]) to authenticated;

-- Resumo no perfil: quantas avaliações de clientes marcados e a média.
create or replace function public.provider_client_reviews(p_provider uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('total', count(*), 'media', round(avg(rating)::numeric, 1))
    from public.post_client_tags t
    join public.posts p on p.id = t.post_id and p.status = 'publicado'
   where t.provider_id = p_provider and t.status = 'confirmado'
$$;
revoke execute on function public.provider_client_reviews(uuid) from public, anon;
grant execute on function public.provider_client_reviews(uuid) to authenticated;

grant execute on function public.taggable_clients(), public.tag_client(uuid, uuid), public.untag_client(uuid),
  public.open_client_tag(text), public.answer_client_tag(text, boolean, integer, text),
  public.post_client_reviews(uuid[]), public.provider_client_reviews(uuid) to service_role;
grant all on public.post_client_tags to service_role;

notify pgrst, 'reload schema';
commit;
