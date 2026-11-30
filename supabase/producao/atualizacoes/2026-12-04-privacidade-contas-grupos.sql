-- Atualização do banco que JÁ está em produção: Próximo, privacidade por publicação, área Contas (só o dono)
-- e mensagens em grupo com fotos e áudios.
-- Aplicar DEPOIS de 2026-12-03-indicacoes.sql. Cole no SQL Editor e clique em Run.
-- Não apaga dados. Pode ser aplicada de novo sem erro.
-- O dono da área Contas NÃO está neste arquivo: ele é cadastrado à parte, com um comando de uma linha
-- (insert em public.app_owners), para o e-mail não ficar no repositório.
begin;

-- ====== 20261204000100_privacidade_post ======
-- Próximo · Fase 3 extra: privacidade por publicação (migração aditiva, não apaga dados).
--   Cada publicação escolhe quem vê: Público (toda a comunidade do app) ou Conexões (só quem está conectado com o autor).
--   Publicação feita dentro de uma comunidade continua "Só comunidade", pela regra que já existe.
--   As publicações que já existem ficam como Público.

alter table public.posts add column if not exists audience text not null default 'publico';
alter table public.posts drop constraint if exists posts_audience_check;
alter table public.posts add constraint posts_audience_check check (audience in ('publico', 'conexoes'));
grant insert (audience) on public.posts to authenticated;
grant update (audience) on public.posts to authenticated;

drop policy if exists "publicadas, proprias ou admin" on public.posts;
create policy "publicadas, proprias ou admin" on public.posts for select to anon, authenticated
  using ((status = 'publicado' and (kind in ('pedido', 'dia_a_dia') or public.provider_in_community(author_id))
          and (community_id is null or public.community_visible(community_id))
          and (audience = 'publico' or (auth.uid() is not null and public.are_connected(auth.uid(), author_id))))
         or author_id = auth.uid() or public.is_admin());

-- ====== 20261204000200_contas_dono ======
-- Próximo · Admin: área "Contas", só para o dono do app (migração aditiva, não apaga dados).
--   O dono (registrado em app_owners, fora do código) vê todas as contas: nome, e-mail do cadastro, data do cadastro
--   e último acesso. Pode banir (com motivo obrigatório e prazo) e desfazer o banimento. Tudo fica no histórico.
--   Banir bloqueia a entrada (banned_until do Auth) e encerra as sessões abertas.

create table if not exists public.app_owners (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.app_owners enable row level security;
revoke all on public.app_owners from anon, authenticated;

create table if not exists public.account_bans (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  reason text not null check (char_length(trim(reason)) between 5 and 500),
  banned_until timestamptz not null,
  banned_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  lifted_at timestamptz,
  lifted_by uuid references auth.users (id) on delete set null
);
create index if not exists account_bans_user_idx on public.account_bans (user_id, created_at desc);
alter table public.account_bans enable row level security;
revoke all on public.account_bans from anon, authenticated;

create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (select 1 from public.app_owners o where o.user_id = auth.uid())
$$;

-- Lista de contas (50 por página), com busca por nome ou e-mail. Telefone e documentos não aparecem.
create or replace function public.owner_accounts(p_query text default null, p_page integer default 1, p_filter text default null)
returns table (user_id uuid, email text, full_name text, public_name text, created_at timestamptz, last_sign_in_at timestamptz,
               confirmed boolean, banned_until timestamptz, ban_reason text, is_provider boolean, is_admin boolean, is_owner boolean, total bigint)
language plpgsql stable security definer set search_path = '' as $$
declare q text := nullif(trim(coalesce(p_query, '')), '');
begin
  if not public.is_owner() then raise exception 'not_allowed' using errcode = '42501'; end if;
  return query
  select u.id, u.email::text, ma.full_name, public.public_name(u.id), u.created_at, u.last_sign_in_at,
         u.email_confirmed_at is not null,
         case when u.banned_until > now() then u.banned_until end,
         case when u.banned_until > now() then (select b.reason from public.account_bans b where b.user_id = u.id and b.lifted_at is null order by b.created_at desc limit 1) end,
         exists (select 1 from public.provider_profiles p where p.id = u.id),
         exists (select 1 from public.user_roles r where r.user_id = u.id and r.role = 'admin'),
         exists (select 1 from public.app_owners o where o.user_id = u.id),
         count(*) over ()
    from auth.users u
    left join public.member_accounts ma on ma.user_id = u.id
   where u.deleted_at is null
     and (q is null or u.email ilike '%' || q || '%' or ma.full_name ilike '%' || q || '%' or public.public_name(u.id) ilike '%' || q || '%')
     and (p_filter is null
          or (p_filter = 'banidas' and u.banned_until > now())
          or (p_filter = 'sem_acesso_30' and (u.last_sign_in_at is null or u.last_sign_in_at < now() - interval '30 days'))
          or (p_filter = 'novas_7' and u.created_at > now() - interval '7 days'))
   order by u.last_sign_in_at desc nulls last, u.created_at desc
   limit 50 offset (greatest(coalesce(p_page, 1), 1) - 1) * 50;
end $$;

create or replace function public.owner_ban_account(p_user uuid, p_reason text, p_days integer default null)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); r text := trim(coalesce(p_reason, '')); until timestamptz;
begin
  if not public.is_owner() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_user is null or p_user = me or exists (select 1 from public.app_owners o where o.user_id = p_user) then
    raise exception 'cannot_ban' using errcode = '42501';
  end if;
  if char_length(r) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then raise exception 'not_found' using errcode = '22023'; end if;
  until := case when p_days is null or p_days <= 0 then now() + interval '100 years' else now() + make_interval(days => least(p_days, 3650)) end;
  update auth.users set banned_until = until where id = p_user;
  delete from auth.sessions where user_id = p_user;
  delete from auth.refresh_tokens where user_id = p_user::text;
  update public.account_bans set lifted_at = now(), lifted_by = me where user_id = p_user and lifted_at is null;
  insert into public.account_bans (user_id, reason, banned_until, banned_by) values (p_user, left(r, 500), until, me);
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (me, 'conta_banida', 'conta', p_user::text,
          left(r, 400) || case when p_days is null or p_days <= 0 then ' (sem prazo)' else ' (' || least(p_days, 3650) || ' dias)' end);
  return until;
end $$;

create or replace function public.owner_unban_account(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if not public.is_owner() then raise exception 'not_allowed' using errcode = '42501'; end if;
  update auth.users set banned_until = null where id = p_user;
  update public.account_bans set lifted_at = now(), lifted_by = me where user_id = p_user and lifted_at is null;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note) values (me, 'banimento_desfeito', 'conta', p_user::text, null);
end $$;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('is_owner', 'owner_accounts', 'owner_ban_account', 'owner_unban_account')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

-- ====== 20261204000300_mensagens_grupo_midia ======
-- Próximo · Fase 3 extra: conversas em grupo e fotos e áudios nas mensagens (migração aditiva, não apaga dados).
--   Grupo: quem cria escolhe um nome e chama suas conexões (até 30 pessoas). Quem criou adiciona e tira pessoas;
--   qualquer um sai quando quiser. Mensagens mostram quem mandou.
--   Mídia: foto (reprocessada no servidor, sem dados de localização) ou áudio de até 2 minutos, em área privada.
--   Só quem está na conversa recebe o link (temporário) do arquivo.

alter table public.conversations add column if not exists is_group boolean not null default false;
alter table public.conversations add column if not exists title text check (title is null or char_length(trim(title)) between 2 and 60);
alter table public.conversations add column if not exists created_by uuid references auth.users (id) on delete set null;
alter table public.conversation_members add column if not exists joined_at timestamptz not null default now();

alter table public.messages add column if not exists media_kind text check (media_kind in ('foto', 'audio'));
alter table public.messages add column if not exists media_path text;
alter table public.messages add column if not exists media_seconds integer check (media_seconds is null or media_seconds between 1 and 120);
alter table public.messages drop constraint if exists messages_body_check;
alter table public.messages drop constraint if exists messages_body_or_media;
alter table public.messages add constraint messages_body_or_media
  check (char_length(body) <= 2000 and (char_length(body) >= 1 or media_path is not null));
alter table public.messages add column if not exists system text check (system in ('grupo_criado', 'entrou', 'saiu', 'removido', 'renomeado'));

-- Arquivos das mensagens: privados; cada conta grava só na própria pasta. A leitura é por link assinado do servidor.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('message-media', 'message-media', false, 3145728, array['image/webp', 'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "mensagem: dono envia na propria pasta" on storage.objects;
create policy "mensagem: dono envia na propria pasta" on storage.objects for insert to authenticated
  with check (bucket_id = 'message-media' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "mensagem: dono remove na propria pasta" on storage.objects;
create policy "mensagem: dono remove na propria pasta" on storage.objects for delete to authenticated
  using (bucket_id = 'message-media' and (storage.foldername(name))[1] = auth.uid()::text);

-- 1:1 continua 1:1: um grupo de duas pessoas não é reaproveitado como conversa individual.
create or replace function public.start_conversation(p_user uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); c uuid;
begin
  select a.conversation_id into c from public.conversation_members a join public.conversation_members b using (conversation_id)
    join public.conversations cv on cv.id = a.conversation_id
   where a.user_id = me and b.user_id = p_user and not cv.is_group
     and (select count(*) from public.conversation_members x where x.conversation_id = a.conversation_id) = 2
   limit 1;
  if c is not null then
    if public.blocked_between(me, p_user) then raise exception 'not_allowed' using errcode = '42501'; end if;
    return c;
  end if;
  if not public.can_message(p_user) then raise exception 'not_allowed' using errcode = '42501'; end if;
  insert into public.conversations default values returning id into c;
  insert into public.conversation_members (conversation_id, user_id) values (c, me), (c, p_user);
  return c;
end $$;

create or replace function public.group_system(p_conv uuid, p_actor uuid, p_kind text, p_text text)
returns void language sql security definer set search_path = '' as $$
  insert into public.messages (conversation_id, sender_id, body, system) values (p_conv, p_actor, left(p_text, 2000), p_kind);
  update public.conversations set last_message_at = now() where id = p_conv;
$$;
revoke execute on function public.group_system(uuid, uuid, text, text) from public, anon, authenticated;

-- Cria o grupo com conexões de quem cria (sem bloqueios). De 2 a 30 pessoas além de quem cria; até 10 grupos novos por dia.
create or replace function public.create_group(p_title text, p_members uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); t text := trim(coalesce(p_title, '')); c uuid; m uuid; ok uuid[];
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if char_length(t) < 2 or char_length(t) > 60 then raise exception 'invalid_title' using errcode = '22023'; end if;
  if public.text_offense(t) is not null then raise exception 'blocked_word' using errcode = '22023'; end if;
  select coalesce(array_agg(distinct x), '{}') into ok from unnest(coalesce(p_members, '{}')) x
   where x <> me and public.are_connected(me, x) and not public.blocked_between(me, x);
  if cardinality(ok) < 2 then raise exception 'too_few' using errcode = '22023'; end if;
  if cardinality(ok) > 30 then raise exception 'too_many_members' using errcode = '22023'; end if;
  if (select count(*) from public.conversations where created_by = me and is_group and created_at > now() - interval '1 day') >= 10 then
    raise exception 'too_many' using errcode = '22023';
  end if;
  insert into public.conversations (is_group, title, created_by) values (true, t, me) returning id into c;
  insert into public.conversation_members (conversation_id, user_id, last_read_at) values (c, me, now());
  foreach m in array ok loop
    insert into public.conversation_members (conversation_id, user_id) values (c, m);
  end loop;
  perform public.group_system(c, me, 'grupo_criado', coalesce(public.public_name(me), 'Alguém') || ' criou o grupo "' || t || '".');
  return c;
end $$;

-- Quem criou o grupo adiciona conexões suas, tira pessoas e muda o nome. Qualquer um sai.
create or replace function public.group_add_member(p_conv uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if not exists (select 1 from public.conversations where id = p_conv and is_group and created_by = me) or not public.in_conversation(p_conv) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_user is null or not public.are_connected(me, p_user) or public.blocked_between(me, p_user) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if exists (select 1 from public.conversation_members where conversation_id = p_conv and user_id = p_user) then return; end if;
  if (select count(*) from public.conversation_members where conversation_id = p_conv) >= 31 then raise exception 'too_many_members' using errcode = '22023'; end if;
  insert into public.conversation_members (conversation_id, user_id) values (p_conv, p_user);
  perform public.group_system(p_conv, me, 'entrou', coalesce(public.public_name(p_user), 'Uma pessoa') || ' entrou no grupo.');
end $$;

create or replace function public.group_remove_member(p_conv uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if p_user = me then raise exception 'use_leave' using errcode = '22023'; end if;
  if not exists (select 1 from public.conversations where id = p_conv and is_group and created_by = me) or not public.in_conversation(p_conv) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  delete from public.conversation_members where conversation_id = p_conv and user_id = p_user;
  if found then perform public.group_system(p_conv, me, 'removido', coalesce(public.public_name(p_user), 'Uma pessoa') || ' saiu do grupo.'); end if;
end $$;

create or replace function public.leave_group(p_conv uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); nxt uuid;
begin
  if not exists (select 1 from public.conversations where id = p_conv and is_group) or not public.in_conversation(p_conv) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  delete from public.conversation_members where conversation_id = p_conv and user_id = me;
  perform public.group_system(p_conv, me, 'saiu', coalesce(public.public_name(me), 'Uma pessoa') || ' saiu do grupo.');
  -- Quem criou saiu: a administração do grupo passa para quem está há mais tempo.
  if (select created_by from public.conversations where id = p_conv) = me then
    select user_id into nxt from public.conversation_members where conversation_id = p_conv order by joined_at, user_id limit 1;
    update public.conversations set created_by = nxt where id = p_conv;
  end if;
end $$;

create or replace function public.rename_group(p_conv uuid, p_title text)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); t text := trim(coalesce(p_title, ''));
begin
  if not exists (select 1 from public.conversations where id = p_conv and is_group and created_by = me) or not public.in_conversation(p_conv) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if char_length(t) < 2 or char_length(t) > 60 then raise exception 'invalid_title' using errcode = '22023'; end if;
  if public.text_offense(t) is not null then raise exception 'blocked_word' using errcode = '22023'; end if;
  update public.conversations set title = t where id = p_conv;
  perform public.group_system(p_conv, me, 'renomeado', coalesce(public.public_name(me), 'Alguém') || ' mudou o nome do grupo para "' || t || '".');
end $$;

-- Detalhes da conversa para quem participa: grupo (nome, quem administra, participantes) ou a outra pessoa.
create or replace function public.conversation_info(p_conv uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when not public.in_conversation(p_conv) then null else jsonb_build_object(
    'id', c.id, 'is_group', c.is_group, 'title', c.title, 'admin', c.created_by = auth.uid(),
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', coalesce(public.public_name(m.user_id), 'Pessoa da comunidade'),
                                                             'me', m.user_id = auth.uid(), 'admin', m.user_id = c.created_by) order by m.joined_at, m.user_id)
                           from public.conversation_members m where m.conversation_id = c.id), '[]')
  ) end
    from public.conversations c where c.id = p_conv
$$;

-- Envio com texto e/ou um arquivo já enviado para a própria pasta (foto ou áudio).
drop function if exists public.send_message(uuid, text);
create or replace function public.send_message(p_conv uuid, p_body text, p_media_kind text default null, p_media_path text default null, p_media_seconds integer default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); b text := trim(coalesce(p_body, '')); other uuid; grp boolean; mid bigint;
begin
  if me is null or not exists (select 1 from public.conversation_members where conversation_id = p_conv and user_id = me) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select is_group into grp from public.conversations where id = p_conv;
  if not grp then
    select user_id into other from public.conversation_members where conversation_id = p_conv and user_id <> me limit 1;
    if other is null or public.blocked_between(me, other) then raise exception 'blocked' using errcode = '42501'; end if;
  end if;
  if p_media_path is not null then
    -- O arquivo precisa estar na pasta de quem envia (a regra do storage só deixa cada conta gravar na própria pasta).
    if p_media_kind not in ('foto', 'audio') or split_part(p_media_path, '/', 1) <> me::text
       or p_media_path !~ ('^' || me::text || '/(foto|audio)-[0-9a-f-]{36}\.(webp|webm|ogg|m4a|mp3|aac)$')
       or (p_media_kind = 'foto') <> (p_media_path ~ '\.webp$') then
      raise exception 'invalid_media' using errcode = '22023';
    end if;
    if exists (select 1 from public.messages where media_path = p_media_path) then raise exception 'invalid_media' using errcode = '22023'; end if;
  end if;
  if char_length(b) = 0 and p_media_path is null then raise exception 'empty' using errcode = '22023'; end if;
  if char_length(b) > 2000 then raise exception 'too_long' using errcode = '22023'; end if;
  if b <> '' and public.text_offense(b) is not null then raise exception 'blocked_word' using errcode = '22023'; end if;
  if (select count(*) from public.messages where sender_id = me and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'too_many' using errcode = '22023';
  end if;
  insert into public.messages (conversation_id, sender_id, body, alert, media_kind, media_path, media_seconds)
  values (p_conv, me, b, case when b <> '' and public.money_alert(b) then 'dinheiro' end,
          case when p_media_path is not null then p_media_kind end, p_media_path,
          case when p_media_kind = 'audio' then least(greatest(coalesce(p_media_seconds, 1), 1), 120) end)
  returning id into mid;
  update public.conversations set last_message_at = now() where id = p_conv;
  update public.conversation_members set last_read_at = now() where conversation_id = p_conv and user_id = me;
  return mid;
end $$;

-- Caixa de entrada: conversas 1:1 e grupos, com a última mensagem e as não lidas.
drop function if exists public.inbox();
create or replace function public.inbox()
returns table (conversation_id uuid, other_id uuid, other_name text, last_body text, last_at timestamptz, last_mine boolean, unread bigint, blocked boolean,
               is_group boolean, members integer, last_sender text)
language sql stable security definer set search_path = '' as $$
  select me.conversation_id, o.user_id,
         case when c.is_group then c.title else coalesce(public.public_name(o.user_id), 'Pessoa da comunidade') end,
         case when lm.body <> '' then lm.body when lm.media_kind = 'foto' then 'Foto' when lm.media_kind = 'audio' then 'Áudio' else '' end,
         lm.created_at, lm.sender_id = auth.uid() and lm.system is null,
         (select count(*) from public.messages m where m.conversation_id = me.conversation_id and m.sender_id <> auth.uid()
             and m.status = 'visivel' and m.system is null and m.created_at > coalesce(me.last_read_at, '-infinity')
             and not exists (select 1 from public.user_blocks b where b.blocker_id = auth.uid() and b.blocked_id = m.sender_id)),
         case when c.is_group then false else o.user_id is null or public.blocked_between(auth.uid(), o.user_id) end,
         c.is_group, (select count(*)::integer from public.conversation_members x where x.conversation_id = c.id),
         case when c.is_group and lm.system is null and lm.sender_id <> auth.uid() then coalesce(public.public_name(lm.sender_id), 'Alguém') end
    from public.conversation_members me
    join public.conversations c on c.id = me.conversation_id
    left join lateral (select x.user_id from public.conversation_members x
                        where not c.is_group and x.conversation_id = me.conversation_id and x.user_id <> me.user_id limit 1) o on true
    join lateral (select m.body, m.created_at, m.sender_id, m.media_kind, m.system from public.messages m
                   where m.conversation_id = me.conversation_id and m.status = 'visivel' order by m.id desc limit 1) lm on true
   where me.user_id = auth.uid()
   order by lm.created_at desc
   limit 100
$$;

create or replace function public.unread_messages()
returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.conversation_members me
    join public.messages m on m.conversation_id = me.conversation_id
   where me.user_id = auth.uid() and m.sender_id <> auth.uid() and m.status = 'visivel' and m.system is null
     and m.created_at > coalesce(me.last_read_at, '-infinity')
     and not exists (select 1 from public.user_blocks b where b.blocker_id = auth.uid() and b.blocked_id = m.sender_id)
$$;

-- Mensagens com quem mandou (para grupos) e o arquivo. Em grupo, mensagens de quem você bloqueou ficam ocultas.
drop function if exists public.conversation_messages(uuid, bigint);
create or replace function public.conversation_messages(p_conv uuid, p_after bigint default 0)
returns table (id bigint, sender_id uuid, body text, alert text, removed boolean, created_at timestamptz, mine boolean,
               sender_name text, media_kind text, media_path text, media_seconds integer, system text)
language sql stable security definer set search_path = '' as $$
  select m.id, m.sender_id, case when m.status = 'removido' then '' else m.body end, m.alert, m.status = 'removido', m.created_at,
         m.sender_id = auth.uid(), coalesce(public.public_name(m.sender_id), 'Pessoa da comunidade'),
         case when m.status = 'removido' then null else m.media_kind end,
         case when m.status = 'removido' then null else m.media_path end,
         m.media_seconds, m.system
    from public.messages m
   where m.conversation_id = p_conv and public.in_conversation(p_conv) and m.id > coalesce(p_after, 0)
     and not exists (select 1 from public.user_blocks b where b.blocker_id = auth.uid() and b.blocked_id = m.sender_id and m.sender_id <> auth.uid()
                       and (select is_group from public.conversations where id = p_conv))
   order by m.id
   limit 300
$$;

-- Equipe vê se a mensagem denunciada tinha foto ou áudio.
create or replace function public.report_message(p_message bigint, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  select id, conversation_id, sender_id, system into m from public.messages where id = p_message;
  if m.id is null or m.system is not null or not public.in_conversation(m.conversation_id) or m.sender_id = auth.uid() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_reason not in ('golpe', 'ofensa', 'assedio', 'spam', 'outro') then raise exception 'invalid_reason' using errcode = '22023'; end if;
  insert into public.message_reports (message_id, reporter_id, reason) values (p_message, auth.uid(), p_reason)
  on conflict (message_id, reporter_id) do update set reason = excluded.reason, status = 'aberta';
end $$;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('start_conversation', 'create_group', 'group_add_member', 'group_remove_member', 'leave_group',
                                                  'rename_group', 'conversation_info', 'send_message', 'inbox', 'unread_messages', 'conversation_messages', 'report_message')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
