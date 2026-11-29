-- Atualização do banco que JÁ está em produção: Próximo, Fase 3 parte 3 (conexões, mensagens e comunidades).
-- Aplicar DEPOIS de 2026-11-29-comercio.sql. Cole no SQL Editor e clique em Run (uma vez só).
-- Não apaga dados. Acrescenta conexões, bloqueio, conversas e mensagens, denúncias de mensagem, comunidades e posts.community_id.
-- Troca a regra de leitura das publicações e a função feed_posts (publicações de comunidade ficam só na comunidade).
begin;
-- Próximo · Fase 3, parte 3 (migração aditiva, não apaga dados).
--   1. Conectar: conexão mútua entre duas contas (pedido e aceite), além do "Seguir" que já existe.
--   2. Bloquear: quem bloqueia some para o outro em conexões e mensagens.
--   3. Mensagens no app (1:1). Só conversa quem já tem ligação: conexão, prestador publicado, pedido de serviço ou interesse
--      aceito no Comércio. O filtro de ofensas barra o envio; pedido de Pix, dinheiro ou dados bancários mostra um alerta.
--      Denúncia de mensagem em um toque; a equipe vê só as mensagens denunciadas.
--   4. Comunidades por bairro, profissão e interesse. As de bairro e de profissão são abertas e nascem quando alguém entra.
--      Grupos de interesse são criados por qualquer conta, abertos ou fechados, e quem cria é moderador.
--      Publicações feitas numa comunidade aparecem só nela (e, nos grupos fechados, só para quem participa).

-- ---------------------------------------------------------------------------
-- 1. Bloqueio
-- ---------------------------------------------------------------------------
create table if not exists public.user_blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
alter table public.user_blocks enable row level security;
drop policy if exists "meus bloqueios" on public.user_blocks;
create policy "meus bloqueios" on public.user_blocks for select to authenticated using (blocker_id = auth.uid());
revoke all on public.user_blocks from anon, authenticated;
grant select on public.user_blocks to authenticated;
grant all on public.user_blocks to service_role;

create or replace function public.blocked_between(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_blocks
                  where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a))
$$;
revoke execute on function public.blocked_between(uuid, uuid) from public, anon;
grant execute on function public.blocked_between(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Conexões
-- ---------------------------------------------------------------------------
create table if not exists public.connections (
  requester_id uuid not null references auth.users (id) on delete cascade,
  addressee_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pendente' check (status in ('pendente', 'aceita')),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  primary key (requester_id, addressee_id),
  check (requester_id <> addressee_id)
);
create unique index if not exists connections_pair_idx on public.connections (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index if not exists connections_addressee_idx on public.connections (addressee_id, status);
alter table public.connections enable row level security;
drop policy if exists "partes" on public.connections;
create policy "partes" on public.connections for select to authenticated
  using (requester_id = auth.uid() or addressee_id = auth.uid());
revoke all on public.connections from anon, authenticated;
grant select on public.connections to authenticated;
grant all on public.connections to service_role;

create or replace function public.are_connected(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.connections c where c.status = 'aceita'
                  and ((c.requester_id = a and c.addressee_id = b) or (c.requester_id = b and c.addressee_id = a)))
$$;

-- Situação entre quem vê e outra conta: nenhuma, enviada, recebida, conectados ou bloqueado.
create or replace function public.connection_state(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when auth.uid() is null or p_user = auth.uid() then 'eu'
    when public.blocked_between(auth.uid(), p_user) then 'bloqueado'
    when public.are_connected(auth.uid(), p_user) then 'conectados'
    when exists (select 1 from public.connections where requester_id = auth.uid() and addressee_id = p_user) then 'enviada'
    when exists (select 1 from public.connections where requester_id = p_user and addressee_id = auth.uid()) then 'recebida'
    else 'nenhuma' end
$$;

create or replace function public.connection_count(p_user uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.connections where status = 'aceita' and p_user in (requester_id, addressee_id)
$$;

-- Pede conexão. Se a outra pessoa já tinha pedido, vira conexão na hora.
create or replace function public.connect_request(p_user uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null or p_user is null or p_user = me then raise exception 'not_allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.member_accounts where user_id = p_user) then raise exception 'not_found' using errcode = '22023'; end if;
  if public.blocked_between(me, p_user) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if public.are_connected(me, p_user) then return 'conectados'; end if;
  if exists (select 1 from public.connections where requester_id = p_user and addressee_id = me and status = 'pendente') then
    update public.connections set status = 'aceita', answered_at = now() where requester_id = p_user and addressee_id = me;
    perform public.notify(p_user, 'conexao_aceita', me, null, null, '{}');
    return 'conectados';
  end if;
  if exists (select 1 from public.connections where requester_id = me and addressee_id = p_user) then return 'enviada'; end if;
  if (select count(*) from public.connections where requester_id = me and created_at > now() - interval '1 day') >= 50 then
    raise exception 'too_many' using errcode = '22023';
  end if;
  insert into public.connections (requester_id, addressee_id) values (me, p_user);
  perform public.notify(p_user, 'conexao', me, null, null, '{}');
  return 'enviada';
end $$;

create or replace function public.answer_connection(p_user uuid, p_accept boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_accept then
    update public.connections set status = 'aceita', answered_at = now()
     where requester_id = p_user and addressee_id = me and status = 'pendente';
    if not found then raise exception 'not_found' using errcode = '22023'; end if;
    perform public.notify(p_user, 'conexao_aceita', me, null, null, '{}');
    return 'conectados';
  end if;
  delete from public.connections where requester_id = p_user and addressee_id = me and status = 'pendente';
  if not found then raise exception 'not_found' using errcode = '22023'; end if;
  return 'nenhuma';
end $$;

-- Desfaz a conexão ou cancela o pedido enviado.
create or replace function public.remove_connection(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.connections
   where (requester_id = auth.uid() and addressee_id = p_user)
      or (requester_id = p_user and addressee_id = auth.uid() and status = 'aceita');
end $$;

-- Minhas conexões e pedidos recebidos, com o nome público e o bairro.
create or replace function public.my_connections()
returns table (user_id uuid, name text, neighborhood text, status text, incoming boolean, since timestamptz, provider_slug text)
language sql stable security definer set search_path = '' as $$
  select o.id, coalesce(public.public_name(o.id), 'Pessoa da comunidade'), n.name, c.status, c.addressee_id = auth.uid(),
         coalesce(c.answered_at, c.created_at),
         (select p.slug from public.provider_profiles p where p.id = o.id and p.status = 'published')
    from public.connections c
    cross join lateral (select case when c.requester_id = auth.uid() then c.addressee_id else c.requester_id end as id) o
    left join public.member_accounts ma on ma.user_id = o.id
    left join public.neighborhoods n on n.id = ma.neighborhood_id
   where auth.uid() in (c.requester_id, c.addressee_id)
     and not public.blocked_between(c.requester_id, c.addressee_id)
   order by (c.status = 'pendente' and c.addressee_id = auth.uid()) desc, coalesce(c.answered_at, c.created_at) desc
$$;

-- Bloqueia (desfaz conexão e pedidos) ou desbloqueia.
create or replace function public.set_block(p_user uuid, p_block boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null or p_user is null or p_user = me then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_block then
    insert into public.user_blocks (blocker_id, blocked_id) values (me, p_user) on conflict do nothing;
    delete from public.connections where (requester_id = me and addressee_id = p_user) or (requester_id = p_user and addressee_id = me);
  else
    delete from public.user_blocks where blocker_id = me and blocked_id = p_user;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Mensagens
-- ---------------------------------------------------------------------------
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  last_message_at timestamptz
);
create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  last_read_at timestamptz,
  primary key (conversation_id, user_id)
);
create index if not exists conversation_members_user_idx on public.conversation_members (user_id);
create table if not exists public.messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  alert text check (alert in ('dinheiro')),
  status text not null default 'visivel' check (status in ('visivel', 'removido')),
  created_at timestamptz not null default now()
);
create index if not exists messages_conversation_idx on public.messages (conversation_id, id);
create table if not exists public.message_reports (
  id bigint generated always as identity primary key,
  message_id bigint not null references public.messages (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason text not null check (reason in ('golpe', 'ofensa', 'assedio', 'spam', 'outro')),
  status text not null default 'aberta' check (status in ('aberta', 'resolvida')),
  resolution text,
  created_at timestamptz not null default now(),
  unique (message_id, reporter_id)
);
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.message_reports enable row level security;

create or replace function public.in_conversation(p_conv uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.conversation_members where conversation_id = p_conv and user_id = auth.uid())
$$;
drop policy if exists "participantes" on public.conversations;
create policy "participantes" on public.conversations for select to authenticated using (public.in_conversation(id));
drop policy if exists "participantes" on public.conversation_members;
create policy "participantes" on public.conversation_members for select to authenticated using (public.in_conversation(conversation_id));
drop policy if exists "participantes" on public.messages;
create policy "participantes" on public.messages for select to authenticated using (public.in_conversation(conversation_id));
drop policy if exists "proprias" on public.message_reports;
create policy "proprias" on public.message_reports for select to authenticated using (reporter_id = auth.uid() or public.is_admin());
revoke all on public.conversations, public.conversation_members, public.messages, public.message_reports from anon, authenticated;
grant select on public.conversations, public.conversation_members, public.messages, public.message_reports to authenticated;
grant all on public.conversations, public.conversation_members, public.messages, public.message_reports to service_role;

-- Pode mandar mensagem para alguém com quem já tem ligação no app (e sem bloqueio).
create or replace function public.can_message(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and p_user is not null and p_user <> auth.uid()
     and not public.blocked_between(auth.uid(), p_user)
     and (public.are_connected(auth.uid(), p_user)
          or public.provider_in_community(p_user)
          or exists (select 1 from public.conversation_members a join public.conversation_members b using (conversation_id)
                      where a.user_id = auth.uid() and b.user_id = p_user)
          or exists (select 1 from public.bookings bk where (bk.client_id = auth.uid() and bk.provider_id = p_user)
                                                        or (bk.client_id = p_user and bk.provider_id = auth.uid()))
          or exists (select 1 from public.product_interests i join public.products pr on pr.id = i.product_id
                       join public.shops s on s.id = pr.shop_id
                      where i.status = 'aceito' and ((i.buyer_id = auth.uid() and s.owner_id = p_user) or (i.buyer_id = p_user and s.owner_id = auth.uid()))))
$$;

-- Cartão público de uma pessoa: nome público, bairro, conexões e situação com quem vê. Nada de telefone ou nome completo.
create or replace function public.member_card(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when ma.user_id is null
                 or exists (select 1 from public.user_blocks b where b.blocker_id = p_user and b.blocked_id = auth.uid()) then null else
    jsonb_build_object(
      'id', ma.user_id,
      'name', coalesce(public.public_name(ma.user_id), 'Pessoa da comunidade'),
      'neighborhood', n.name,
      'since', ma.created_at,
      'connections', public.connection_count(ma.user_id),
      'state', public.connection_state(ma.user_id),
      'provider_slug', (select p.slug from public.provider_profiles p where p.id = ma.user_id and p.status = 'published'),
      'can_message', public.can_message(ma.user_id)
    ) end
    from public.member_accounts ma
    left join public.neighborhoods n on n.id = ma.neighborhood_id
   where ma.user_id = p_user
$$;

-- Abre (ou reaproveita) a conversa 1:1 com outra conta.
create or replace function public.start_conversation(p_user uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); c uuid;
begin
  select a.conversation_id into c from public.conversation_members a join public.conversation_members b using (conversation_id)
   where a.user_id = me and b.user_id = p_user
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

-- Pedido de dinheiro, Pix ou dados bancários na mensagem (mostra alerta para quem recebe).
create or replace function public.money_alert(t text)
returns boolean language sql stable set search_path = '' as $$
  select public.plain_text(t) ~ '(^|[^a-z])(pix|chave pix|transferencia|transfere|deposito|deposita|adiantad[oa]|sinal|conta bancaria|agencia|cartao de credito|numero do cartao|codigo de seguranca|boleto|me empresta|empresta(r)? dinheiro|manda(r)? dinheiro)([^a-z]|$)'
$$;

create or replace function public.send_message(p_conv uuid, p_body text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); b text := trim(coalesce(p_body, '')); other uuid; mid bigint;
begin
  if me is null or not exists (select 1 from public.conversation_members where conversation_id = p_conv and user_id = me) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select user_id into other from public.conversation_members where conversation_id = p_conv and user_id <> me limit 1;
  if other is not null and public.blocked_between(me, other) then raise exception 'blocked' using errcode = '42501'; end if;
  if char_length(b) = 0 then raise exception 'empty' using errcode = '22023'; end if;
  if char_length(b) > 2000 then raise exception 'too_long' using errcode = '22023'; end if;
  if public.text_offense(b) is not null then raise exception 'blocked_word' using errcode = '22023'; end if;
  if (select count(*) from public.messages where sender_id = me and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'too_many' using errcode = '22023';
  end if;
  insert into public.messages (conversation_id, sender_id, body, alert)
  values (p_conv, me, b, case when public.money_alert(b) then 'dinheiro' end)
  returning id into mid;
  update public.conversations set last_message_at = now() where id = p_conv;
  update public.conversation_members set last_read_at = now() where conversation_id = p_conv and user_id = me;
  return mid;
end $$;

-- Caixa de entrada: a outra pessoa, a última mensagem e quantas não li.
create or replace function public.inbox()
returns table (conversation_id uuid, other_id uuid, other_name text, last_body text, last_at timestamptz, last_mine boolean, unread bigint, blocked boolean)
language sql stable security definer set search_path = '' as $$
  select me.conversation_id, o.user_id, coalesce(public.public_name(o.user_id), 'Pessoa da comunidade'),
         lm.body, lm.created_at, lm.sender_id = auth.uid(),
         (select count(*) from public.messages m where m.conversation_id = me.conversation_id and m.sender_id <> auth.uid()
             and m.status = 'visivel' and m.created_at > coalesce(me.last_read_at, '-infinity')),
         public.blocked_between(auth.uid(), o.user_id)
    from public.conversation_members me
    join public.conversation_members o on o.conversation_id = me.conversation_id and o.user_id <> me.user_id
    join lateral (select m.body, m.created_at, m.sender_id from public.messages m
                   where m.conversation_id = me.conversation_id and m.status = 'visivel' order by m.id desc limit 1) lm on true
   where me.user_id = auth.uid()
   order by lm.created_at desc
   limit 100
$$;

create or replace function public.unread_messages()
returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.conversation_members me
    join public.messages m on m.conversation_id = me.conversation_id
   where me.user_id = auth.uid() and m.sender_id <> auth.uid() and m.status = 'visivel'
     and m.created_at > coalesce(me.last_read_at, '-infinity')
     and not exists (select 1 from public.user_blocks b where b.blocker_id = auth.uid() and b.blocked_id = m.sender_id)
$$;

-- Mensagens da conversa (depois de p_after, para ir buscando as novas). Mensagem removida pela equipe vira aviso.
create or replace function public.conversation_messages(p_conv uuid, p_after bigint default 0)
returns table (id bigint, sender_id uuid, body text, alert text, removed boolean, created_at timestamptz, mine boolean)
language sql stable security definer set search_path = '' as $$
  select m.id, m.sender_id, case when m.status = 'removido' then '' else m.body end, m.alert, m.status = 'removido', m.created_at,
         m.sender_id = auth.uid()
    from public.messages m
   where m.conversation_id = p_conv and public.in_conversation(p_conv) and m.id > coalesce(p_after, 0)
   order by m.id
   limit 300
$$;

create or replace function public.mark_conversation_read(p_conv uuid)
returns void language sql security definer set search_path = '' as $$
  update public.conversation_members set last_read_at = now() where conversation_id = p_conv and user_id = auth.uid()
$$;

create or replace function public.report_message(p_message bigint, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  select id, conversation_id, sender_id into m from public.messages where id = p_message;
  if m.id is null or not public.in_conversation(m.conversation_id) or m.sender_id = auth.uid() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_reason not in ('golpe', 'ofensa', 'assedio', 'spam', 'outro') then raise exception 'invalid_reason' using errcode = '22023'; end if;
  insert into public.message_reports (message_id, reporter_id, reason) values (p_message, auth.uid(), p_reason)
  on conflict (message_id, reporter_id) do update set reason = excluded.reason, status = 'aberta';
end $$;

-- Equipe: só as mensagens denunciadas (com as 5 anteriores, para entender o contexto).
create or replace function public.admin_message_reports()
returns table (report_id bigint, message_id bigint, reason text, created_at timestamptz, sender_name text, reporter_name text, body text, context jsonb)
language sql stable security definer set search_path = '' as $$
  select r.id, m.id, r.reason, r.created_at, coalesce(public.public_name(m.sender_id), 'Conta sem nome'),
         coalesce(public.public_name(r.reporter_id), 'Conta sem nome'), m.body,
         coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(public.public_name(x.sender_id), 'Conta'), 'body', x.body) order by x.id)
                     from (select * from public.messages p where p.conversation_id = m.conversation_id and p.id < m.id order by p.id desc limit 5) x), '[]')
    from public.message_reports r join public.messages m on m.id = r.message_id
   where r.status = 'aberta' and public.is_admin()
   order by r.created_at desc
$$;

create or replace function public.admin_resolve_message_report(p_report bigint, p_remove boolean, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  select * into r from public.message_reports where id = p_report;
  if r.id is null then raise exception 'not_found' using errcode = '22023'; end if;
  if p_remove then update public.messages set status = 'removido' where id = r.message_id; end if;
  update public.message_reports set status = 'resolvida', resolution = case when p_remove then 'removida' else 'mantida' end
   where message_id = r.message_id and status = 'aberta';
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), case when p_remove then 'remover_mensagem' else 'manter_mensagem' end, 'mensagem', r.message_id::text, p_note);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Comunidades
-- ---------------------------------------------------------------------------
create table if not exists public.communities (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,70}$'),
  name text not null check (char_length(trim(name)) between 3 and 60),
  kind text not null check (kind in ('bairro', 'profissao', 'interesse')),
  neighborhood_id integer unique references public.neighborhoods (id),
  category_id integer unique references public.service_categories (id),
  about text check (about is null or char_length(about) <= 400),
  open boolean not null default true,
  created_by uuid references auth.users (id) on delete set null,
  status text not null default 'ativa' check (status in ('ativa', 'arquivada')),
  created_at timestamptz not null default now(),
  check (kind <> 'bairro' or neighborhood_id is not null),
  check (kind <> 'profissao' or category_id is not null),
  check (kind = 'interesse' or open)
);
create table if not exists public.community_members (
  community_id uuid not null references public.communities (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'membro' check (role in ('membro', 'moderador')),
  status text not null default 'ativo' check (status in ('ativo', 'pendente')),
  joined_at timestamptz not null default now(),
  primary key (community_id, user_id)
);
create index if not exists community_members_user_idx on public.community_members (user_id);
alter table public.communities enable row level security;
alter table public.community_members enable row level security;

create or replace function public.community_member(p_community uuid, p_user uuid default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.community_members
                  where community_id = p_community and user_id = coalesce(p_user, auth.uid()) and status = 'ativo')
$$;
create or replace function public.community_moderator(p_community uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (select 1 from public.community_members
     where community_id = p_community and user_id = auth.uid() and status = 'ativo' and role = 'moderador')
$$;

drop policy if exists "ativas" on public.communities;
create policy "ativas" on public.communities for select to authenticated using (status = 'ativa' or public.is_admin());
-- Membros: os da comunidade aberta (ou para quem participa); os pendentes só para moderadores e a própria pessoa.
drop policy if exists "membros" on public.community_members;
create policy "membros" on public.community_members for select to authenticated
  using (user_id = auth.uid() or public.community_moderator(community_id)
         or (status = 'ativo' and (public.community_member(community_id)
             or exists (select 1 from public.communities c where c.id = community_members.community_id and c.open))));
revoke all on public.communities, public.community_members from anon, authenticated;
grant select on public.communities, public.community_members to authenticated;
grant all on public.communities, public.community_members to service_role;

create or replace function public.community_visible(p_community uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.communities c where c.id = p_community and c.status = 'ativa'
                  and (c.open or public.community_member(c.id) or public.is_admin()))
$$;

-- Publicação dentro de uma comunidade.
alter table public.posts add column if not exists community_id uuid references public.communities (id) on delete set null;
create index if not exists posts_community_idx on public.posts (community_id, created_at desc) where community_id is not null;
grant insert (community_id) on public.posts to authenticated;
create or replace function public.posts_community_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.community_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.community_id is not distinct from old.community_id then return new; end if;
  if tg_op = 'UPDATE' then new.community_id := old.community_id; return new; end if;
  if auth.uid() is not null and not public.is_admin() and not public.community_member(new.community_id, new.author_id) then
    raise exception 'not_member' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists posts_community_guard on public.posts;
create trigger posts_community_guard before insert or update of community_id on public.posts for each row execute function public.posts_community_guard();

-- A regra de leitura das publicações ganha a condição da comunidade (grupo fechado: só quem participa).
drop policy if exists "publicadas, proprias ou admin" on public.posts;
create policy "publicadas, proprias ou admin" on public.posts for select to anon, authenticated
  using ((status = 'publicado' and (kind in ('pedido', 'dia_a_dia') or public.provider_in_community(author_id))
          and (community_id is null or public.community_visible(community_id)))
         or author_id = auth.uid() or public.is_admin());


-- ---------------------------------------------------------------------------
-- 4b. Feed: publicações de comunidade saem do feed geral e ganham o filtro p_community
-- ---------------------------------------------------------------------------
drop function if exists public.feed_posts(text, uuid, uuid, timestamptz, integer, text, text, integer, boolean, uuid, boolean);
create or replace function public.feed_posts(
  p_city_slug text default null, p_author uuid default null, p_post uuid default null,
  p_before timestamptz default null, p_limit integer default 20,
  p_kind text default null, p_category text default null, p_neighborhood integer default null,
  p_saved boolean default false, p_before_id uuid default null, p_following boolean default false,
  p_community uuid default null
)
returns table (
  id uuid, kind text, body text, created_at timestamptz, edited_at timestamptz,
  author_id uuid, is_provider boolean, slug text, display_name text, photo_path text,
  service_name text, service_slug text, category_name text, category_slug text, neighborhood_name text,
  area_label text, price_label text, found boolean, available_today boolean, media jsonb,
  reactions bigint, comments bigint, reacted boolean, saved boolean, last_comment jsonb,
  my_reaction text, reaction_counts jsonb, proof jsonb
)
language sql stable set search_path = '' as $$
  select po.id, po.kind, po.body, po.created_at, po.edited_at,
         po.author_id, x.pro, case when x.pro then pr.slug end,
         public.public_name(po.author_id), case when x.pro then pr.photo_path end,
         s.name, s.slug, sc.name, sc.slug, nb.name,
         case when po.kind in ('trabalho', 'divulgacao') then public.provider_area_label(pr.id)
              when po.kind = 'dia_a_dia' then coalesce(nb.name || ', ' || ci.name, ci.name)
              else coalesce(nb.name || ', ' || ci.name, ci.name || ' (cidade toda)') end,
         po.price_label, po.found,
         po.kind in ('trabalho', 'divulgacao') and po.service_id is not null and coalesce(public.urgent_match_area(pr.id, po.service_id, pr.city_id, p_neighborhood), false),
         coalesce((select jsonb_agg(jsonb_build_object('kind', m.kind, 'path', m.path, 'label', m.label) order by m.sort, m.id)
                     from public.post_media m where m.post_id = po.id), '[]'::jsonb),
         (select count(*) from public.post_reactions r where r.post_id = po.id),
         (select count(*) from public.post_comments c where c.post_id = po.id and c.status = 'visivel'),
         exists (select 1 from public.post_reactions r where r.post_id = po.id and r.user_id = auth.uid()),
         exists (select 1 from public.post_saves sv where sv.post_id = po.id and sv.user_id = auth.uid()),
         (select jsonb_build_object('name', c.author_name, 'body', c.body)
            from public.post_comments c where c.post_id = po.id and c.status = 'visivel'
           order by c.created_at desc limit 1),
         (select r.reaction from public.post_reactions r where r.post_id = po.id and r.user_id = auth.uid()),
         coalesce((select jsonb_object_agg(y.reaction, y.n) from (
                     select r.reaction, count(*) as n from public.post_reactions r where r.post_id = po.id group by r.reaction) y), '{}'::jsonb),
         case when po.booking_id is not null then public.post_proof(po.booking_id) end
    from public.posts po
    left join public.provider_profiles pr on pr.id = po.author_id
    cross join lateral (select po.kind in ('trabalho', 'divulgacao')
                               or (po.kind = 'dia_a_dia' and public.provider_in_community(po.author_id)) as pro) x
    left join public.services s on s.id = po.service_id
    left join public.service_categories sc on sc.id = po.category_id
    left join public.neighborhoods nb on nb.id = po.neighborhood_id
    left join public.cities ci on ci.id = po.city_id
   where po.status = 'publicado'
     and (po.kind in ('pedido', 'dia_a_dia') or (pr.status = 'published' and public.provider_coverage(pr.id) <> 'pendente'))
     and (p_city_slug is null or po.city_id is null or po.city_id = (select c.id from public.cities c where c.slug = p_city_slug)
          or (po.kind in ('trabalho', 'divulgacao') and pr.serves_online))
     -- Publicações de comunidade só aparecem na própria comunidade (e na página do post).
     and (case when p_community is not null then po.community_id = p_community
               when p_post is not null then true
               else po.community_id is null end)
     and (p_author is null or po.author_id = p_author)
     and (p_post is null or po.id = p_post)
     and (p_kind is null or po.kind = p_kind)
     and (p_category is null or sc.slug = p_category)
     and (p_neighborhood is null or (
           case when po.kind in ('pedido', 'dia_a_dia') then po.neighborhood_id is null or po.neighborhood_id = p_neighborhood
                else pr.serves_whole_city or exists (select 1 from public.provider_areas pa where pa.provider_id = pr.id and pa.neighborhood_id = p_neighborhood)
           end))
     and (not coalesce(p_saved, false) or exists (select 1 from public.post_saves sv where sv.post_id = po.id and sv.user_id = auth.uid()))
     and (not coalesce(p_following, false) or exists (select 1 from public.provider_follows f where f.provider_id = po.author_id and f.follower_id = auth.uid()))
     and (p_before is null
          or (p_before_id is null and po.created_at < p_before)
          or (p_before_id is not null and (po.created_at, po.id) < (p_before, p_before_id)))
   order by po.created_at desc, po.id desc
   limit least(coalesce(p_limit, 20), 50)
$$;

-- Comunidade do bairro e da profissão nascem quando a primeira pessoa entra.
create or replace function public.ensure_community(p_kind text, p_ref integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare c uuid; nm text; sl text;
begin
  if auth.uid() is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_kind = 'bairro' then
    select id into c from public.communities where neighborhood_id = p_ref;
    if c is not null then return c; end if;
    select name, slug into nm, sl from public.neighborhoods where id = p_ref;
    if nm is null then raise exception 'not_found' using errcode = '22023'; end if;
    insert into public.communities (slug, name, kind, neighborhood_id, about)
    values (left('bairro-' || sl, 70), left('Vizinhos do ' || nm, 60), 'bairro', p_ref,
            'Recados, indicações e o dia a dia de quem mora no ' || nm || '.')
    on conflict do nothing returning id into c;
    if c is null then select id into c from public.communities where neighborhood_id = p_ref; end if;
  elsif p_kind = 'profissao' then
    select id into c from public.communities where category_id = p_ref;
    if c is not null then return c; end if;
    select name, slug into nm, sl from public.service_categories where id = p_ref and active;
    if nm is null then raise exception 'not_found' using errcode = '22023'; end if;
    insert into public.communities (slug, name, kind, category_id, about)
    values (left('profissao-' || sl, 70), left(nm || ' em Campo Grande', 60), 'profissao', p_ref,
            'Troca de experiência, dicas e indicações entre quem trabalha com ' || lower(nm) || '.')
    on conflict do nothing returning id into c;
    if c is null then select id into c from public.communities where category_id = p_ref; end if;
  else
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  return c;
end $$;

create or replace function public.join_community(p_community uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); c record;
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  select id, open, status into c from public.communities where id = p_community;
  if c.id is null or c.status <> 'ativa' then raise exception 'not_found' using errcode = '22023'; end if;
  if exists (select 1 from public.community_members where community_id = p_community and user_id = me) then
    return (select status from public.community_members where community_id = p_community and user_id = me);
  end if;
  if (select count(*) from public.community_members where user_id = me and joined_at > now() - interval '1 day') >= 30 then
    raise exception 'too_many' using errcode = '22023';
  end if;
  insert into public.community_members (community_id, user_id, status) values (p_community, me, case when c.open then 'ativo' else 'pendente' end);
  return case when c.open then 'ativo' else 'pendente' end;
end $$;

-- Sai da comunidade. O último moderador de um grupo não sai sem passar a moderação adiante.
create or replace function public.leave_community(p_community uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if exists (select 1 from public.community_members where community_id = p_community and user_id = me and role = 'moderador')
     and (select count(*) from public.community_members where community_id = p_community and role = 'moderador' and status = 'ativo') = 1
     and (select count(*) from public.community_members where community_id = p_community and status = 'ativo') > 1 then
    raise exception 'last_moderator' using errcode = '22023';
  end if;
  delete from public.community_members where community_id = p_community and user_id = me;
end $$;

-- Grupo de interesse: qualquer conta cria; quem cria é moderador.
create or replace function public.create_community(p_name text, p_about text, p_open boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); n text := trim(coalesce(p_name, '')); a text := nullif(trim(coalesce(p_about, '')), '');
        base text; sl text; c uuid; i int := 0;
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if char_length(n) not between 3 and 60 then raise exception 'invalid_name' using errcode = '22023'; end if;
  if a is not null and char_length(a) > 400 then raise exception 'too_long' using errcode = '22023'; end if;
  if public.text_offense(n || ' ' || coalesce(a, '')) is not null then raise exception 'blocked_word' using errcode = '22023'; end if;
  if (select count(*) from public.communities where created_by = me and created_at > now() - interval '1 day') >= 3 then
    raise exception 'too_many' using errcode = '22023';
  end if;
  base := trim(both '-' from regexp_replace(public.plain_text(n), '[^a-z0-9]+', '-', 'g'));
  if char_length(base) < 3 then base := 'grupo-' || base; end if;
  base := left(base, 60); sl := base;
  while exists (select 1 from public.communities where slug = sl) loop i := i + 1; sl := base || '-' || i; end loop;
  insert into public.communities (slug, name, kind, about, open, created_by) values (sl, n, 'interesse', a, coalesce(p_open, true), me) returning id into c;
  insert into public.community_members (community_id, user_id, role) values (c, me, 'moderador');
  return sl;
end $$;

-- Moderação do grupo: aprovar pedidos, tirar alguém, passar a moderação, ocultar publicação.
create or replace function public.moderate_member(p_community uuid, p_user uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.community_moderator(p_community) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_action = 'aprovar' then
    update public.community_members set status = 'ativo', joined_at = now() where community_id = p_community and user_id = p_user and status = 'pendente';
  elsif p_action = 'recusar' or p_action = 'remover' then
    if p_user = auth.uid() then raise exception 'not_allowed' using errcode = '42501'; end if;
    delete from public.community_members where community_id = p_community and user_id = p_user and role <> 'moderador';
  elsif p_action = 'moderador' then
    update public.community_members set role = 'moderador' where community_id = p_community and user_id = p_user and status = 'ativo';
  else
    raise exception 'invalid_action' using errcode = '22023';
  end if;
  if not found then raise exception 'not_found' using errcode = '22023'; end if;
end $$;

create or replace function public.moderate_community_post(p_post uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  select community_id into c from public.posts where id = p_post;
  if c is null or not public.community_moderator(c) then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.posts set status = 'removido' where id = p_post;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'ocultar_post_comunidade', 'publicacao', p_post::text, null);
end $$;

-- Lista de comunidades: as minhas, as sugeridas (meu bairro, minha profissão) e as abertas mais movimentadas.
create or replace function public.community_list(p_q text default null)
returns table (id uuid, slug text, name text, kind text, about text, open boolean, members bigint, posts_week bigint, my_status text, my_role text)
language sql stable security definer set search_path = '' as $$
  with q as (select nullif(trim(public.plain_text(left(coalesce(p_q, ''), 60))), '') as term)
  select c.id, c.slug, c.name, c.kind, c.about, c.open,
         (select count(*) from public.community_members m where m.community_id = c.id and m.status = 'ativo'),
         (select count(*) from public.posts p where p.community_id = c.id and p.status = 'publicado' and p.created_at > now() - interval '7 days'),
         mm.status, mm.role
    from public.communities c
    left join public.community_members mm on mm.community_id = c.id and mm.user_id = auth.uid()
    cross join q
   where c.status = 'ativa' and (q.term is null or public.plain_text(c.name) like '%' || q.term || '%')
   order by (mm.status is not null) desc, 7 desc, 8 desc, c.name
   limit 60
$$;

-- Cabeçalho da comunidade.
create or replace function public.community_page(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'kind', c.kind, 'about', c.about, 'open', c.open,
           'members', (select count(*) from public.community_members m where m.community_id = c.id and m.status = 'ativo'),
           'my_status', mm.status, 'my_role', mm.role, 'can_moderate', public.community_moderator(c.id),
           'visible', c.open or mm.status = 'ativo' or public.is_admin(),
           'pending', case when public.community_moderator(c.id) then
             coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', coalesce(public.public_name(m.user_id), 'Pessoa da comunidade')) order by m.joined_at)
                         from public.community_members m where m.community_id = c.id and m.status = 'pendente'), '[]') end,
           'moderators', coalesce((select jsonb_agg(coalesce(public.public_name(m.user_id), 'Pessoa da comunidade'))
                                     from public.community_members m where m.community_id = c.id and m.role = 'moderador' and m.status = 'ativo'), '[]'))
    from public.communities c
    left join public.community_members mm on mm.community_id = c.id and mm.user_id = auth.uid()
   where c.slug = p_slug and (c.status = 'ativa' or public.is_admin())
$$;

-- Avisos novos.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita'));

-- ---------------------------------------------------------------------------
-- 5. Permissões das funções
-- ---------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('are_connected', 'connection_state', 'connection_count', 'connect_request', 'answer_connection', 'remove_connection',
                         'my_connections', 'member_card', 'set_block', 'in_conversation', 'can_message', 'start_conversation', 'money_alert',
                         'send_message', 'inbox', 'unread_messages', 'conversation_messages', 'mark_conversation_read', 'report_message',
                         'admin_message_reports', 'admin_resolve_message_report', 'community_member', 'community_moderator',
                         'community_visible', 'ensure_community', 'join_community', 'leave_community', 'create_community',
                         'moderate_member', 'moderate_community_post', 'community_list', 'community_page', 'feed_posts')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
