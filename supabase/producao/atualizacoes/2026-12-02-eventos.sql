-- Atualização do banco que JÁ está em produção: Próximo, Fase 5 (palestras e eventos).
-- Aplicar DEPOIS de 2026-12-01-encontros.sql. Cole no SQL Editor e clique em Run (uma vez só).
-- Não apaga dados. Acrescenta eventos, inscrições com ingresso, denúncias de evento, check-in, avaliação e certificado.
-- Troca a função due_reminders (passa a lembrar também dos eventos) e acrescenta o aviso "evento".
begin;
-- Próximo · Fase 5: Palestras e eventos (migração aditiva, não apaga dados).
--   1. Organizadores verificados (identidade ou CNPJ/CPF conferidos) criam palestras, cursos, oficinas e encontros
--      da comunidade. A equipe aprova antes de ir ao ar.
--   2. Inscrição em um toque, com ingresso (código e QR). Lotação respeitada. O link da transmissão (online) só
--      aparece para quem se inscreveu.
--   3. Check-in no local: o organizador lê o QR com a câmera do celular (o QR abre a tela de check-in) ou digita o código.
--   4. Depois do evento: avaliação (1 a 5) de quem esteve presente e certificado de participação em PDF (opcional),
--      com página pública para validar o certificado.
--   5. Denúncia de evento, lembrete 24 h antes e avisos de aprovação e cancelamento.

-- ---------------------------------------------------------------------------
-- 1. Eventos
-- ---------------------------------------------------------------------------
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('palestra', 'curso', 'oficina', 'encontro')),
  title text not null check (char_length(trim(title)) between 5 and 120),
  about text not null check (char_length(trim(about)) between 20 and 2000),
  speaker text check (speaker is null or char_length(speaker) <= 120),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  mode text not null check (mode in ('presencial', 'online')),
  place text check (place is null or char_length(place) between 5 and 200),
  neighborhood_id integer references public.neighborhoods (id),
  online_url text check (online_url is null or (online_url ~ '^https://' and char_length(online_url) <= 300)),
  capacity integer not null check (capacity between 1 and 5000),
  price_cents integer not null default 0 check (price_cents between 0 and 10000000),
  certificate boolean not null default false,
  status text not null default 'pendente' check (status in ('pendente', 'publicado', 'recusado', 'cancelado')),
  review_note text check (review_note is null or char_length(review_note) <= 500),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at and ends_at <= starts_at + interval '3 days'),
  check ((mode = 'presencial' and place is not null) or (mode = 'online' and online_url is not null))
);
create index if not exists events_starts_idx on public.events (status, starts_at);
create index if not exists events_organizer_idx on public.events (organizer_id, starts_at);
alter table public.events enable row level security;
drop policy if exists "publicados, organizador ou equipe" on public.events;
create policy "publicados, organizador ou equipe" on public.events for select to authenticated
  using (status in ('publicado', 'cancelado') or organizer_id = auth.uid() or public.is_admin());
revoke all on public.events from anon;
revoke insert, update, delete on public.events from authenticated;
-- O link da transmissão não sai pela tabela (só pela função, para quem se inscreveu).
revoke select on public.events from authenticated;
grant select (id, organizer_id, kind, title, about, speaker, starts_at, ends_at, mode, place, neighborhood_id, capacity, price_cents,
              certificate, status, created_at, updated_at) on public.events to authenticated;

create table if not exists public.event_registrations (
  event_id uuid not null references public.events (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  code text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  status text not null default 'inscrito' check (status in ('inscrito', 'cancelado')),
  checked_in_at timestamptz,
  checked_in_by uuid references auth.users (id) on delete set null,
  rating smallint check (rating between 1 and 5),
  rating_comment text check (rating_comment is null or char_length(rating_comment) <= 500),
  rated_at timestamptz,
  reminded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create index if not exists event_registrations_user_idx on public.event_registrations (user_id, status);
alter table public.event_registrations enable row level security;
revoke all on public.event_registrations from anon, authenticated;

create table if not exists public.event_reports (
  id bigint generated always as identity primary key,
  event_id uuid not null references public.events (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason text not null check (reason in ('golpe', 'falso', 'ofensivo', 'cobranca', 'outro')),
  note text check (note is null or char_length(note) <= 500),
  status text not null default 'aberta' check (status in ('aberta', 'resolvida')),
  created_at timestamptz not null default now(),
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  unique (event_id, reporter_id)
);
alter table public.event_reports enable row level security;
revoke all on public.event_reports from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Ajudantes
-- ---------------------------------------------------------------------------
-- Código do ingresso: 8 letras e números sem os que confundem (0, O, 1, I).
create or replace function public.ticket_code()
returns text language plpgsql volatile set search_path = '' as $$
declare a text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; c text; i int;
begin
  loop
    c := '';
    for i in 1..8 loop c := c || substr(a, 1 + floor(random() * 32)::int, 1); end loop;
    exit when not exists (select 1 from public.event_registrations r where r.code = c);
  end loop;
  return c;
end $$;

create or replace function public.event_taken(p_event uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.event_registrations r where r.event_id = p_event and r.status = 'inscrito'
$$;

create or replace function public.event_notify(e public.events, p_to uuid, p_actor uuid, p_event text, p_extra jsonb default '{}')
returns void language sql security definer set search_path = '' as $$
  select public.notify(p_to, 'evento', p_actor, null, null,
    jsonb_build_object('event_id', e.id, 'event', p_event, 'title', e.title, 'when', public.meeting_when(e.starts_at)) || coalesce(p_extra, '{}'))
$$;

-- ---------------------------------------------------------------------------
-- 3. Criar, editar, cancelar e aprovar
-- ---------------------------------------------------------------------------
create or replace function public.save_event(
  p_id uuid, p_kind text, p_title text, p_about text, p_speaker text, p_starts_at timestamptz, p_ends_at timestamptz,
  p_mode text, p_place text, p_neighborhood integer, p_online_url text, p_capacity integer, p_price_cents integer, p_certificate boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); e public.events; v uuid;
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if not public.shop_verified(me) then raise exception 'not_verified'; end if;
  if p_kind not in ('palestra', 'curso', 'oficina', 'encontro') then raise exception 'invalid_kind'; end if;
  if char_length(trim(coalesce(p_title, ''))) not between 5 and 120 then raise exception 'invalid_title'; end if;
  if char_length(trim(coalesce(p_about, ''))) not between 20 and 2000 then raise exception 'invalid_about'; end if;
  if public.text_offense(p_title || ' ' || p_about || ' ' || coalesce(p_speaker, '')) is not null then raise exception 'blocked_word'; end if;
  if p_starts_at is null or p_starts_at < now() + interval '2 hours' or p_starts_at > now() + interval '180 days' then raise exception 'invalid_time'; end if;
  if p_ends_at is null or p_ends_at <= p_starts_at or p_ends_at > p_starts_at + interval '3 days' then raise exception 'invalid_end'; end if;
  if p_mode not in ('presencial', 'online') then raise exception 'invalid_mode'; end if;
  if p_mode = 'presencial' and char_length(trim(coalesce(p_place, ''))) not between 5 and 200 then raise exception 'invalid_place'; end if;
  if p_mode = 'online' and (coalesce(p_online_url, '') !~ '^https://[^ ]+$' or char_length(p_online_url) > 300) then raise exception 'invalid_url'; end if;
  if coalesce(p_capacity, 0) not between 1 and 5000 then raise exception 'invalid_capacity'; end if;
  if coalesce(p_price_cents, 0) not between 0 and 10000000 then raise exception 'invalid_price'; end if;
  if p_id is null then
    if (select count(*) from public.events x where x.organizer_id = me and x.created_at > now() - interval '1 day') >= 5 then
      raise exception 'rate_limited';
    end if;
    insert into public.events (organizer_id, kind, title, about, speaker, starts_at, ends_at, mode, place, neighborhood_id, online_url,
                               capacity, price_cents, certificate)
    values (me, p_kind, trim(p_title), trim(p_about), nullif(trim(coalesce(p_speaker, '')), ''), p_starts_at, p_ends_at, p_mode,
            case when p_mode = 'presencial' then trim(p_place) end, case when p_mode = 'presencial' then p_neighborhood end,
            case when p_mode = 'online' then p_online_url end, p_capacity, coalesce(p_price_cents, 0), coalesce(p_certificate, false))
    returning id into v;
    return v;
  end if;
  select * into e from public.events where id = p_id for update;
  if e.id is null or e.organizer_id <> me then raise exception 'not_allowed' using errcode = '42501'; end if;
  if e.status not in ('pendente', 'recusado') then raise exception 'invalid_status'; end if;
  update public.events set kind = p_kind, title = trim(p_title), about = trim(p_about), speaker = nullif(trim(coalesce(p_speaker, '')), ''),
         starts_at = p_starts_at, ends_at = p_ends_at, mode = p_mode,
         place = case when p_mode = 'presencial' then trim(p_place) end, neighborhood_id = case when p_mode = 'presencial' then p_neighborhood end,
         online_url = case when p_mode = 'online' then p_online_url end, capacity = p_capacity, price_cents = coalesce(p_price_cents, 0),
         certificate = coalesce(p_certificate, false), status = 'pendente', review_note = null, updated_at = now()
   where id = e.id;
  return e.id;
end $$;

create or replace function public.cancel_event(p_event uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); e public.events; r record; why text := trim(coalesce(p_reason, ''));
begin
  select * into e from public.events where id = p_event for update;
  if e.id is null or e.organizer_id is distinct from me then raise exception 'not_allowed' using errcode = '42501'; end if;
  if e.status not in ('pendente', 'publicado') or e.ends_at < now() then raise exception 'invalid_status'; end if;
  if char_length(why) not between 3 and 300 then raise exception 'invalid_reason'; end if;
  if public.text_offense(why) is not null then raise exception 'blocked_word'; end if;
  update public.events set status = 'cancelado', cancel_reason = why, updated_at = now() where id = e.id returning * into e;
  for r in select user_id from public.event_registrations where event_id = e.id and status = 'inscrito' loop
    perform public.event_notify(e, r.user_id, me, 'cancelado', jsonb_build_object('reason', why));
  end loop;
end $$;

create or replace function public.admin_review_event(p_event uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.events; n text := nullif(left(trim(coalesce(p_note, '')), 500), '');
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  select * into e from public.events where id = p_event for update;
  if e.id is null or e.status <> 'pendente' then raise exception 'invalid_status'; end if;
  if not p_approve and n is null then raise exception 'invalid_reason'; end if;
  update public.events set status = case when p_approve then 'publicado' else 'recusado' end, review_note = n,
         reviewed_by = auth.uid(), reviewed_at = now(), updated_at = now()
   where id = e.id returning * into e;
  perform public.event_notify(e, e.organizer_id, auth.uid(), case when p_approve then 'aprovado' else 'recusado' end, jsonb_build_object('note', n));
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), case when p_approve then 'aprovar_evento' else 'recusar_evento' end, 'event', e.id::text, n);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Lista, página, inscrição e ingresso
-- ---------------------------------------------------------------------------
create or replace function public.event_list(p_days integer default null, p_q text default null, p_limit integer default 30)
returns table (id uuid, kind text, title text, speaker text, starts_at timestamptz, ends_at timestamptz, mode text, place text,
               neighborhood text, capacity integer, taken integer, price_cents integer, certificate boolean,
               organizer_name text, organizer_verified boolean, registered boolean)
language sql stable security definer set search_path = '' as $$
  select e.id, e.kind, e.title, e.speaker, e.starts_at, e.ends_at, e.mode, e.place, n.name, e.capacity, public.event_taken(e.id),
         e.price_cents, e.certificate, coalesce(public.public_name(e.organizer_id), 'Organizador'), public.shop_verified(e.organizer_id),
         exists (select 1 from public.event_registrations r where r.event_id = e.id and r.user_id = auth.uid() and r.status = 'inscrito')
    from public.events e left join public.neighborhoods n on n.id = e.neighborhood_id
   where auth.uid() is not null and e.status = 'publicado' and e.ends_at > now()
     and (p_days is null or e.starts_at < now() + make_interval(days => p_days))
     and (coalesce(trim(p_q), '') = '' or public.plain_text(e.title || ' ' || e.about || ' ' || coalesce(e.speaker, '')) like '%' || public.plain_text(trim(p_q)) || '%')
   order by e.starts_at
   limit least(greatest(coalesce(p_limit, 30), 1), 100)
$$;

create or replace function public.event_page(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); e public.events; r public.event_registrations; org boolean; nb text;
begin
  select * into e from public.events where id = p_event;
  if e.id is null or me is null then return null; end if;
  org := e.organizer_id = me;
  if e.status not in ('publicado', 'cancelado') and not org and not public.is_admin() then return null; end if;
  select * into r from public.event_registrations where event_id = e.id and user_id = me;
  select name into nb from public.neighborhoods where id = e.neighborhood_id;
  return jsonb_build_object(
    'id', e.id, 'kind', e.kind, 'title', e.title, 'about', e.about, 'speaker', e.speaker, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
    'mode', e.mode, 'place', e.place, 'neighborhood', nb, 'capacity', e.capacity, 'taken', public.event_taken(e.id),
    'price_cents', e.price_cents, 'certificate', e.certificate, 'status', e.status, 'review_note', case when org then e.review_note end,
    'cancel_reason', e.cancel_reason, 'organizer', org,
    'organizer_id', e.organizer_id, 'organizer_name', coalesce(public.public_name(e.organizer_id), 'Organizador'),
    'organizer_verified', public.shop_verified(e.organizer_id),
    'online_url', case when org or (r.status = 'inscrito' and e.status = 'publicado') then e.online_url end,
    'registration', case when r.user_id is not null then jsonb_build_object(
        'status', r.status, 'code', case when r.status = 'inscrito' then r.code end, 'checked_in_at', r.checked_in_at,
        'rating', r.rating, 'rating_comment', r.rating_comment) end,
    'started', e.starts_at <= now(), 'ended', e.ends_at <= now(),
    'can_rate', r.checked_in_at is not null and e.starts_at <= now() and r.rating is null,
    'certificate_ready', e.certificate and r.checked_in_at is not null and e.ends_at <= now(),
    'rating_avg', (select round(avg(x.rating)::numeric, 1) from public.event_registrations x where x.event_id = e.id and x.rating is not null),
    'rating_count', (select count(*) from public.event_registrations x where x.event_id = e.id and x.rating is not null),
    'reported', exists (select 1 from public.event_reports x where x.event_id = e.id and x.reporter_id = me)
  );
end $$;

create or replace function public.register_event(p_event uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); e public.events; c text;
begin
  select * into e from public.events where id = p_event for update; -- trava a lotação
  if e.id is null or me is null then raise exception 'not_found'; end if;
  if e.status <> 'publicado' or e.ends_at < now() then raise exception 'invalid_status'; end if;
  if e.organizer_id = me then raise exception 'own_event'; end if;
  select code into c from public.event_registrations where event_id = e.id and user_id = me and status = 'inscrito';
  if c is not null then return c; end if;
  if public.event_taken(e.id) >= e.capacity then raise exception 'sold_out'; end if;
  insert into public.event_registrations (event_id, user_id, code) values (e.id, me, public.ticket_code())
  on conflict (event_id, user_id) do update set status = 'inscrito', code = public.ticket_code(), updated_at = now()
  returning code into c;
  return c;
end $$;

create or replace function public.cancel_registration(p_event uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.event_registrations r set status = 'cancelado', updated_at = now()
    from public.events e
   where r.event_id = p_event and r.user_id = auth.uid() and r.status = 'inscrito' and r.checked_in_at is null
     and e.id = r.event_id and e.starts_at > now();
  if not found then raise exception 'invalid_status'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Check-in, lista de presença, avaliação e certificado
-- ---------------------------------------------------------------------------
create or replace function public.event_attendees(p_event uuid)
returns table (user_id uuid, name text, code text, status text, checked_in_at timestamptz, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.user_id, coalesce(public.public_name(r.user_id), 'Participante'), r.code, r.status, r.checked_in_at, r.created_at
    from public.event_registrations r join public.events e on e.id = r.event_id
   where r.event_id = p_event and (e.organizer_id = auth.uid() or public.is_admin()) and r.status = 'inscrito'
   order by r.checked_in_at nulls last, r.created_at
$$;

-- Quem fica com o QR na mão: dados da inscrição para o organizador confirmar a entrada.
create or replace function public.ticket_lookup(p_event uuid, p_code text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', coalesce(public.public_name(r.user_id), 'Participante'), 'code', r.code, 'status', r.status,
                            'checked_in_at', r.checked_in_at)
    from public.event_registrations r join public.events e on e.id = r.event_id
   where r.event_id = p_event and e.organizer_id = auth.uid()
     and r.code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
$$;

create or replace function public.checkin_ticket(p_event uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.events; r public.event_registrations; c text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  select * into e from public.events where id = p_event;
  if e.id is null or e.organizer_id is distinct from auth.uid() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if e.status <> 'publicado' or now() not between e.starts_at - interval '2 hours' and e.ends_at + interval '2 hours' then
    raise exception 'invalid_time';
  end if;
  select * into r from public.event_registrations where event_id = e.id and code = c for update;
  if r.user_id is null or r.status <> 'inscrito' then raise exception 'invalid_ticket'; end if;
  if r.checked_in_at is not null then
    return jsonb_build_object('name', coalesce(public.public_name(r.user_id), 'Participante'), 'already', true, 'at', r.checked_in_at);
  end if;
  update public.event_registrations set checked_in_at = now(), checked_in_by = auth.uid(), updated_at = now()
   where event_id = e.id and user_id = r.user_id;
  return jsonb_build_object('name', coalesce(public.public_name(r.user_id), 'Participante'), 'already', false, 'at', now());
end $$;

create or replace function public.rate_event(p_event uuid, p_rating integer, p_comment text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare c text := nullif(left(trim(coalesce(p_comment, '')), 500), '');
begin
  if coalesce(p_rating, 0) not between 1 and 5 then raise exception 'invalid_rating'; end if;
  if c is not null and public.text_offense(c) is not null then raise exception 'blocked_word'; end if;
  update public.event_registrations r set rating = p_rating, rating_comment = c, rated_at = now(), updated_at = now()
    from public.events e
   where r.event_id = p_event and r.user_id = auth.uid() and r.checked_in_at is not null and r.rating is null
     and e.id = r.event_id and e.starts_at <= now();
  if not found then raise exception 'invalid_status'; end if;
end $$;

-- Dados do certificado de quem esteve presente (o PDF é montado pelo app).
create or replace function public.certificate_data(p_event uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', coalesce(ma.full_name, public.public_name(r.user_id)), 'code', r.code, 'title', e.title,
         'kind', e.kind, 'speaker', e.speaker, 'organizer', coalesce(public.public_name(e.organizer_id), 'Organizador'),
         'starts_at', e.starts_at, 'ends_at', e.ends_at, 'checked_in_at', r.checked_in_at)
    from public.event_registrations r join public.events e on e.id = r.event_id
    left join public.member_accounts ma on ma.user_id = r.user_id
   where r.event_id = p_event and r.user_id = auth.uid() and r.checked_in_at is not null and e.certificate and e.ends_at <= now()
$$;

-- Validação pública do certificado pelo código (sem conta).
create or replace function public.verify_certificate(p_code text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', coalesce(public.public_name(r.user_id), 'Participante'), 'title', e.title, 'kind', e.kind,
         'organizer', coalesce(public.public_name(e.organizer_id), 'Organizador'), 'starts_at', e.starts_at, 'ends_at', e.ends_at)
    from public.event_registrations r join public.events e on e.id = r.event_id
   where r.code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')) and r.checked_in_at is not null
     and e.certificate and e.ends_at <= now()
$$;

-- Agenda: eventos em que a conta se inscreveu ou que organiza.
create or replace function public.my_events(p_past boolean default false, p_limit integer default 30)
returns table (id uuid, kind text, title text, starts_at timestamptz, ends_at timestamptz, mode text, place text, status text,
               organizer boolean, checked_in boolean)
language sql stable security definer set search_path = '' as $$
  select e.id, e.kind, e.title, e.starts_at, e.ends_at, e.mode, e.place, e.status, e.organizer_id = auth.uid(), r.checked_in_at is not null
    from public.events e
    left join public.event_registrations r on r.event_id = e.id and r.user_id = auth.uid() and r.status = 'inscrito'
   where (r.user_id is not null or e.organizer_id = auth.uid())
     and case when coalesce(p_past, false) then e.ends_at < now() else e.ends_at >= now() and e.status in ('pendente', 'publicado') end
   order by case when coalesce(p_past, false) then -extract(epoch from e.starts_at) else extract(epoch from e.starts_at) end
   limit least(greatest(coalesce(p_limit, 30), 1), 100)
$$;

-- ---------------------------------------------------------------------------
-- 6. Denúncia e equipe
-- ---------------------------------------------------------------------------
create or replace function public.report_event(p_event uuid, p_reason text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.events e where e.id = p_event and e.status = 'publicado' and e.organizer_id <> auth.uid()) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_reason not in ('golpe', 'falso', 'ofensivo', 'cobranca', 'outro') then raise exception 'invalid_reason'; end if;
  insert into public.event_reports (event_id, reporter_id, reason, note)
  values (p_event, auth.uid(), p_reason, nullif(left(trim(coalesce(p_note, '')), 500), ''))
  on conflict (event_id, reporter_id) do nothing;
end $$;

create or replace function public.admin_events()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then return '{}'; end if;
  return jsonb_build_object(
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'kind', e.kind, 'about', e.about,
        'speaker', e.speaker, 'starts_at', e.starts_at, 'mode', e.mode, 'place', coalesce(e.place, e.online_url), 'capacity', e.capacity,
        'price_cents', e.price_cents, 'organizer', coalesce(public.public_name(e.organizer_id), 'Organizador'),
        'verified', public.shop_verified(e.organizer_id)) order by e.created_at)
      from public.events e where e.status = 'pendente'), '[]'),
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'event', e.id, 'title', e.title, 'reason', x.reason, 'note', x.note,
        'reporter', public.public_name(x.reporter_id), 'created_at', x.created_at, 'status', e.status) order by x.created_at)
      from public.event_reports x join public.events e on e.id = x.event_id where x.status = 'aberta'), '[]'));
end $$;

create or replace function public.admin_resolve_event_report(p_report bigint, p_remove boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare x public.event_reports; e public.events; n text := nullif(left(trim(coalesce(p_note, '')), 300), ''); r record;
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  select * into x from public.event_reports where id = p_report and status = 'aberta' for update;
  if x.id is null then raise exception 'not_found'; end if;
  update public.event_reports set status = 'resolvida', resolved_by = auth.uid(), resolved_at = now() where event_id = x.event_id and status = 'aberta';
  if p_remove then
    update public.events set status = 'cancelado', cancel_reason = coalesce(n, 'Retirado pela equipe do Próximo'), updated_at = now()
     where id = x.event_id and status = 'publicado' returning * into e;
    if e.id is not null then
      for r in select user_id from public.event_registrations where event_id = e.id and status = 'inscrito' loop
        perform public.event_notify(e, r.user_id, auth.uid(), 'cancelado', jsonb_build_object('reason', e.cancel_reason));
      end loop;
    end if;
  end if;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), case when p_remove then 'remover_evento' else 'manter_evento' end, 'event', x.event_id::text, n);
end $$;

-- ---------------------------------------------------------------------------
-- 7. Lembretes: encontros (24 h e 1 h) e eventos (24 h antes)
-- ---------------------------------------------------------------------------
create or replace function public.due_reminders()
returns integer language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); r record; n integer := 0; other uuid;
begin
  if me is null then return 0; end if;
  for r in
    select m.*, p.reminded_24h_at, p.reminded_1h_at
      from public.meeting_participants p join public.meetings m on m.id = p.meeting_id
     where p.user_id = me and m.status = 'confirmada' and m.starts_at > now() and m.starts_at <= now() + interval '24 hours'
       and (p.reminded_1h_at is null and (p.reminded_24h_at is null or m.starts_at <= now() + interval '1 hour'))
  loop
    other := case when r.organizer_id = me then r.guest_id else r.organizer_id end;
    if r.starts_at <= now() + interval '1 hour' then
      update public.meeting_participants set reminded_1h_at = now(), reminded_24h_at = coalesce(reminded_24h_at, now())
       where meeting_id = r.id and user_id = me;
      perform public.notify(me, 'encontro', other, null, null,
        jsonb_build_object('meeting', r.id, 'event', 'lembrete_1h', 'title', r.title, 'when', public.meeting_when(r.starts_at)));
    else
      update public.meeting_participants set reminded_24h_at = now() where meeting_id = r.id and user_id = me;
      perform public.notify(me, 'encontro', other, null, null,
        jsonb_build_object('meeting', r.id, 'event', 'lembrete_24h', 'title', r.title, 'when', public.meeting_when(r.starts_at)));
    end if;
    n := n + 1;
  end loop;
  for r in
    select e.* from public.event_registrations x join public.events e on e.id = x.event_id
     where x.user_id = me and x.status = 'inscrito' and x.reminded_at is null and e.status = 'publicado'
       and e.starts_at > now() and e.starts_at <= now() + interval '24 hours'
  loop
    update public.event_registrations set reminded_at = now() where event_id = r.id and user_id = me;
    perform public.notify(me, 'evento', r.organizer_id, null, null,
      jsonb_build_object('event_id', r.id, 'event', 'lembrete', 'title', r.title, 'when', public.meeting_when(r.starts_at)));
    n := n + 1;
  end loop;
  return n;
end $$;

-- Avisos novos.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita',
                  'encontro', 'evento'));

-- ---------------------------------------------------------------------------
-- 8. Permissões das funções
-- ---------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('ticket_code', 'event_taken', 'event_notify', 'save_event', 'cancel_event', 'admin_review_event', 'event_list',
                         'event_page', 'register_event', 'cancel_registration', 'event_attendees', 'ticket_lookup', 'checkin_ticket',
                         'rate_event', 'certificate_data', 'verify_certificate', 'my_events', 'report_event', 'admin_events',
                         'admin_resolve_event_report', 'due_reminders')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    if f.proname in ('ticket_code', 'event_notify') then
      execute format('grant execute on function %s to service_role', f.sig);
    else
      execute format('grant execute on function %s to authenticated, service_role', f.sig);
    end if;
  end loop;
  -- A validação do certificado abre sem conta.
  execute 'grant execute on function public.verify_certificate(text) to anon';
end $$;

notify pgrst, 'reload schema';
commit;
