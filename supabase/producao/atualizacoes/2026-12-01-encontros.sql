-- Atualização do banco que JÁ está em produção: Próximo, Fase 4 (encontros com recursos de segurança e agenda unificada).
-- Aplicar DEPOIS de 2026-11-30-conexoes-mensagens-comunidades.sql. Cole no SQL Editor e clique em Run (uma vez só).
-- Não apaga dados. Acrescenta encontros, participantes, locais públicos sugeridos, pedidos de ajuda e avisos de falta.
-- As entrevistas que já existem passam a aparecer também como encontros (cópia automática, a tabela de entrevistas não muda).
-- Atualiza a função member_card (passa a mostrar faltas recentes) e acrescenta o aviso "encontro".
begin;
-- Próximo · Fase 4: Encontros com recursos de segurança + Agenda unificada (migração aditiva, não apaga dados).
--   1. Encontros entre duas contas: reunião ou visita para orçamento. Só marca quem já pode conversar no app
--      (conexão, prestador publicado, conversa, pedido de serviço ou interesse aceito).
--      As entrevistas de emprego viram encontros também (espelho automático), para ganhar os mesmos recursos.
--   2. Local: endereço comercial conferido (contratante verificado), um local público sugerido ou um endereço combinado.
--   3. Segurança: compartilhar com alguém de confiança (página com link secreto, sem conta), check-in e check-out,
--      botão de ajuda (avisa a equipe), telefone mascarado até os dois aceitarem mostrar.
--   4. Lembretes 24 h e 1 h antes (avisos no app), remarcar e cancelar com motivo.
--   5. Faltas: quem chegou (check-in) pode avisar que a outra pessoa não veio. Faltas e cancelamentos em cima da hora
--      nos últimos 6 meses aparecem no cartão da pessoa.

-- ---------------------------------------------------------------------------
-- 1. Locais públicos sugeridos (a equipe cuida da lista)
-- ---------------------------------------------------------------------------
create table if not exists public.safe_places (
  id integer generated always as identity primary key,
  name text not null unique check (char_length(trim(name)) between 3 and 120),
  hint text check (hint is null or char_length(hint) <= 160),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.safe_places enable row level security;
drop policy if exists "locais publicos ativos" on public.safe_places;
create policy "locais publicos ativos" on public.safe_places for select to authenticated using (active or public.is_admin());
revoke all on public.safe_places from anon;
revoke insert, update, delete on public.safe_places from authenticated;
grant select on public.safe_places to authenticated;

insert into public.safe_places (name, hint) values
  ('Shopping Campo Grande, praça de alimentação', 'Movimentado, com segurança e estacionamento.'),
  ('Shopping Norte Sul Plaza, praça de alimentação', 'Movimentado, com segurança e estacionamento.'),
  ('Shopping Bosque dos Ipês, praça de alimentação', 'Movimentado, com segurança e estacionamento.'),
  ('Praça Ary Coelho, no Centro', 'Durante o dia, perto do comércio.'),
  ('Mercadão Municipal, no Centro', 'Durante o horário de funcionamento.'),
  ('Parque das Nações Indígenas, entrada principal', 'Durante o dia, com bastante gente por perto.')
on conflict (name) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Encontros e participantes
-- ---------------------------------------------------------------------------
create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('reuniao', 'visita', 'entrevista')),
  interview_id uuid unique references public.interviews (id) on delete cascade,
  organizer_id uuid not null references auth.users (id) on delete cascade,
  guest_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(trim(title)) between 3 and 120),
  starts_at timestamptz not null,
  duration_min integer not null default 60 check (duration_min between 15 and 480),
  mode text not null check (mode in ('presencial', 'video')),
  place text check (place is null or char_length(place) between 3 and 200),
  place_kind text check (place_kind in ('publico', 'comercial', 'combinado')),
  safe_place_id integer references public.safe_places (id) on delete set null,
  video_url text check (video_url is null or (video_url ~ '^https://' and char_length(video_url) <= 300)),
  note text check (note is null or char_length(note) <= 500),
  status text not null default 'proposta' check (status in ('proposta', 'confirmada', 'recusada', 'cancelada')),
  pending_from uuid references auth.users (id) on delete set null,
  reschedules integer not null default 0,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) <= 300),
  cancelled_by uuid references auth.users (id) on delete set null,
  cancelled_late boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (organizer_id <> guest_id),
  check ((mode = 'presencial' and place is not null) or (mode = 'video' and video_url is not null))
);
create index if not exists meetings_organizer_idx on public.meetings (organizer_id, starts_at);
create index if not exists meetings_guest_idx on public.meetings (guest_id, starts_at);
alter table public.meetings enable row level security;
drop policy if exists "participantes ou equipe" on public.meetings;
create policy "participantes ou equipe" on public.meetings for select to authenticated
  using (organizer_id = auth.uid() or guest_id = auth.uid() or public.is_admin());
revoke all on public.meetings from anon;
revoke insert, update, delete on public.meetings from authenticated;

-- Parte de cada pessoa no encontro. Lida só pelas funções (o link secreto não pode vazar para o outro).
create table if not exists public.meeting_participants (
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  share_phone boolean not null default false,
  checkin_at timestamptz,
  checkout_at timestamptz,
  share_token text unique,
  reminded_24h_at timestamptz,
  reminded_1h_at timestamptz,
  primary key (meeting_id, user_id)
);
create index if not exists meeting_participants_user_idx on public.meeting_participants (user_id);
alter table public.meeting_participants enable row level security;
revoke all on public.meeting_participants from anon, authenticated;

-- Pedidos de ajuda durante um encontro (a equipe vê no admin).
create table if not exists public.meeting_alerts (
  id bigint generated always as identity primary key,
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users (id) on delete set null,
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 500)
);
create index if not exists meeting_alerts_open_idx on public.meeting_alerts (created_at) where resolved_at is null;
alter table public.meeting_alerts enable row level security;
revoke all on public.meeting_alerts from anon, authenticated;

-- Avisos de falta: quem chegou avisa que a outra pessoa não veio.
create table if not exists public.meeting_no_shows (
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  absent_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references auth.users (id) on delete set null,
  primary key (meeting_id, reporter_id)
);
create index if not exists meeting_no_shows_absent_idx on public.meeting_no_shows (absent_id, created_at);
alter table public.meeting_no_shows enable row level security;
revoke all on public.meeting_no_shows from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Ajudantes
-- ---------------------------------------------------------------------------
create or replace function public.meeting_other(m public.meetings, p_me uuid)
returns uuid language sql immutable set search_path = '' as $$
  select case when m.organizer_id = p_me then m.guest_id else m.organizer_id end
$$;

create or replace function public.meeting_ends(m public.meetings)
returns timestamptz language sql immutable set search_path = '' as $$
  select m.starts_at + make_interval(mins => m.duration_min)
$$;

-- Faltas e cancelamentos em cima da hora de uma conta, nos últimos 6 meses.
create or replace function public.member_absences(p_user uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select ((select count(*) from public.meeting_no_shows n
            where n.absent_id = p_user and n.voided_at is null and n.created_at > now() - interval '180 days')
        + (select count(*) from public.meetings m
            where m.cancelled_by = p_user and m.cancelled_late and m.updated_at > now() - interval '180 days'))::integer
$$;

-- Texto curto de data e hora, em Campo Grande: "sex., 05/12 às 14:00".
create or replace function public.meeting_when(p_at timestamptz)
returns text language sql stable set search_path = '' as $$
  select (array['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'])[extract(dow from p_at at time zone 'America/Campo_Grande')::int + 1]
         || ', ' || to_char(p_at at time zone 'America/Campo_Grande', 'DD/MM "às" HH24:MI')
$$;

-- Avisa a outra pessoa de algo no encontro.
create or replace function public.meeting_notify(m public.meetings, p_to uuid, p_actor uuid, p_event text, p_extra jsonb default '{}')
returns void language sql security definer set search_path = '' as $$
  select public.notify(p_to, 'encontro', p_actor, null, null,
    jsonb_build_object('meeting', m.id, 'event', p_event, 'title', m.title, 'when', public.meeting_when(m.starts_at)) || coalesce(p_extra, '{}'))
$$;

-- ---------------------------------------------------------------------------
-- 4. Entrevistas viram encontros (espelho automático)
-- ---------------------------------------------------------------------------
create or replace function public.sync_interview_meeting(p_interview uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare i public.interviews; jt text; addr text; mid uuid;
begin
  select * into i from public.interviews where id = p_interview;
  if i.id is null then return; end if;
  select title into jt from public.jobs where id = i.job_id;
  select v.address_line into addr from public.employer_verifications v where v.user_id = i.employer_id and v.status = 'verificado';
  insert into public.meetings (kind, interview_id, organizer_id, guest_id, title, starts_at, mode, place, place_kind, video_url, note,
                               status, pending_from, cancel_reason, created_at, updated_at)
  values ('entrevista', i.id, i.employer_id, i.candidate_id, left('Entrevista: ' || coalesce(jt, 'vaga'), 120), i.starts_at, i.mode,
          i.place, case when i.mode = 'presencial' then case when addr is not null and trim(i.place) = trim(addr) then 'comercial' else 'combinado' end end,
          i.video_url, i.note, i.status, case when i.status = 'proposta' then i.candidate_id end, i.cancel_reason, i.created_at, i.updated_at)
  on conflict (interview_id) do update
     set starts_at = excluded.starts_at, mode = excluded.mode, place = excluded.place, place_kind = excluded.place_kind,
         video_url = excluded.video_url, note = excluded.note, status = excluded.status, pending_from = excluded.pending_from,
         cancel_reason = excluded.cancel_reason, updated_at = now()
  returning id into mid;
  insert into public.meeting_participants (meeting_id, user_id) values (mid, i.employer_id), (mid, i.candidate_id)
  on conflict do nothing;
end $$;

create or replace function public.interviews_to_meetings() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.sync_interview_meeting(new.id);
  return new;
end $$;
drop trigger if exists interviews_meeting_sync on public.interviews;
create trigger interviews_meeting_sync after insert or update on public.interviews
  for each row execute function public.interviews_to_meetings();

-- Entrevistas que já existem.
do $$
declare r record;
begin
  for r in select i.id from public.interviews i where not exists (select 1 from public.meetings m where m.interview_id = i.id) loop
    perform public.sync_interview_meeting(r.id);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Marcar, responder, remarcar e cancelar
-- ---------------------------------------------------------------------------
-- Onde dá para marcar: o endereço comercial conferido de quem marca (se houver) e os locais públicos.
create or replace function public.meeting_places()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'commercial', (select v.address_line from public.employer_verifications v where v.user_id = auth.uid() and v.status = 'verificado'),
    'public', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'hint', s.hint) order by s.id)
                          from public.safe_places s where s.active), '[]'))
$$;

create or replace function public.create_meeting(
  p_guest uuid, p_kind text, p_title text, p_starts_at timestamptz, p_duration integer, p_mode text,
  p_place_kind text default null, p_safe_place integer default null, p_place text default null,
  p_video_url text default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v_place text; m public.meetings;
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_guest is null or not public.can_message(p_guest) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_kind not in ('reuniao', 'visita') then raise exception 'invalid_kind'; end if;
  if char_length(trim(coalesce(p_title, ''))) not between 3 and 120 then raise exception 'invalid_title'; end if;
  if public.text_offense(p_title) is not null or public.text_offense(coalesce(p_note, '')) is not null then raise exception 'blocked_word'; end if;
  if p_starts_at is null or p_starts_at < now() + interval '30 minutes' or p_starts_at > now() + interval '90 days' then raise exception 'invalid_time'; end if;
  if coalesce(p_duration, 0) not between 15 and 480 then raise exception 'invalid_duration'; end if;
  if p_mode not in ('presencial', 'video') then raise exception 'invalid_mode'; end if;
  if char_length(coalesce(p_note, '')) > 500 then raise exception 'too_long'; end if;
  if (select count(*) from public.meetings x where x.organizer_id = me and x.created_at > now() - interval '1 day') >= 10 then
    raise exception 'rate_limited';
  end if;
  if p_mode = 'presencial' then
    if p_place_kind = 'publico' then
      select s.name into v_place from public.safe_places s where s.id = p_safe_place and s.active;
    elsif p_place_kind = 'comercial' then
      select v.address_line into v_place from public.employer_verifications v where v.user_id = me and v.status = 'verificado';
    elsif p_place_kind = 'combinado' then
      v_place := nullif(trim(coalesce(p_place, '')), '');
      if v_place is not null and (char_length(v_place) < 5 or public.text_offense(v_place) is not null) then v_place := null; end if;
    end if;
    if v_place is null then raise exception 'invalid_place'; end if;
  elsif coalesce(p_video_url, '') !~ '^https://[^ ]+$' or char_length(p_video_url) > 300 then
    raise exception 'invalid_video';
  end if;
  insert into public.meetings (kind, organizer_id, guest_id, title, starts_at, duration_min, mode, place, place_kind, safe_place_id,
                               video_url, note, pending_from)
  values (p_kind, me, p_guest, trim(p_title), p_starts_at, p_duration, p_mode,
          case when p_mode = 'presencial' then v_place end, case when p_mode = 'presencial' then p_place_kind end,
          case when p_mode = 'presencial' and p_place_kind = 'publico' then p_safe_place end,
          case when p_mode = 'video' then p_video_url end, nullif(trim(coalesce(p_note, '')), ''), p_guest)
  returning * into m;
  insert into public.meeting_participants (meeting_id, user_id) values (m.id, me), (m.id, p_guest);
  perform public.meeting_notify(m, p_guest, me, 'convite');
  return m.id;
end $$;

create or replace function public.respond_meeting(p_meeting uuid, p_accept boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); m public.meetings;
begin
  select * into m from public.meetings where id = p_meeting for update;
  if m.id is null or me not in (m.organizer_id, m.guest_id) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if m.status <> 'proposta' or m.pending_from is distinct from me then raise exception 'invalid_status'; end if;
  if m.kind = 'entrevista' then
    return public.respond_interview(m.interview_id, p_accept);
  end if;
  update public.meetings set status = case when p_accept then 'confirmada' else 'recusada' end, pending_from = null, updated_at = now()
   where id = m.id returning * into m;
  perform public.meeting_notify(m, public.meeting_other(m, me), me, case when p_accept then 'aceito' else 'recusado' end);
  return m.status;
end $$;

-- Remarcar: propõe outro horário; a outra pessoa precisa aceitar de novo.
create or replace function public.reschedule_meeting(p_meeting uuid, p_starts_at timestamptz, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); m public.meetings;
begin
  select * into m from public.meetings where id = p_meeting for update;
  if m.id is null or me not in (m.organizer_id, m.guest_id) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if m.kind = 'entrevista' then raise exception 'use_interview'; end if;
  if m.status not in ('proposta', 'confirmada') or public.meeting_ends(m) < now() then raise exception 'invalid_status'; end if;
  if m.reschedules >= 5 then raise exception 'too_many_reschedules'; end if;
  if p_starts_at is null or p_starts_at < now() + interval '30 minutes' or p_starts_at > now() + interval '90 days' then raise exception 'invalid_time'; end if;
  if public.text_offense(coalesce(p_reason, '')) is not null then raise exception 'blocked_word'; end if;
  update public.meetings set starts_at = p_starts_at, status = 'proposta', pending_from = public.meeting_other(m, me),
         reschedules = reschedules + 1, updated_at = now()
   where id = m.id returning * into m;
  update public.meeting_participants set checkin_at = null, checkout_at = null, reminded_24h_at = null, reminded_1h_at = null
   where meeting_id = m.id;
  perform public.meeting_notify(m, public.meeting_other(m, me), me, 'remarcado',
                                jsonb_build_object('reason', nullif(left(trim(coalesce(p_reason, '')), 300), '')));
end $$;

-- Cancelar com motivo. Cancelar um encontro confirmado a menos de 2 horas conta como cancelamento em cima da hora.
create or replace function public.cancel_meeting(p_meeting uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); m public.meetings; r text := trim(coalesce(p_reason, ''));
begin
  select * into m from public.meetings where id = p_meeting for update;
  if m.id is null or me not in (m.organizer_id, m.guest_id) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if m.status not in ('proposta', 'confirmada') or public.meeting_ends(m) < now() then raise exception 'invalid_status'; end if;
  if char_length(r) not between 3 and 300 then raise exception 'invalid_reason'; end if;
  if public.text_offense(r) is not null then raise exception 'blocked_word'; end if;
  if m.kind = 'entrevista' then
    perform public.cancel_interview(m.interview_id, r);
    update public.meetings set cancelled_by = me where id = m.id;
    return;
  end if;
  update public.meetings set status = 'cancelada', cancel_reason = r, cancelled_by = me, pending_from = null,
         cancelled_late = (m.status = 'confirmada' and m.starts_at < now() + interval '2 hours'), updated_at = now()
   where id = m.id returning * into m;
  perform public.meeting_notify(m, public.meeting_other(m, me), me, 'cancelado', jsonb_build_object('reason', r));
end $$;

-- ---------------------------------------------------------------------------
-- 6. Tela do encontro e recursos de segurança
-- ---------------------------------------------------------------------------
create or replace function public.meeting_page(p_meeting uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); m public.meetings; other uuid; mine public.meeting_participants; theirs public.meeting_participants;
        ph text; i public.interviews;
begin
  select * into m from public.meetings where id = p_meeting;
  if m.id is null or me is null or me not in (m.organizer_id, m.guest_id) then return null; end if;
  other := public.meeting_other(m, me);
  select * into mine from public.meeting_participants where meeting_id = m.id and user_id = me;
  select * into theirs from public.meeting_participants where meeting_id = m.id and user_id = other;
  select a.phone into ph from public.member_accounts a where a.user_id = other;
  if m.interview_id is not null then select * into i from public.interviews where id = m.interview_id; end if;
  return jsonb_build_object(
    'id', m.id, 'kind', m.kind, 'title', m.title, 'starts_at', m.starts_at, 'ends_at', public.meeting_ends(m),
    'duration', m.duration_min, 'mode', m.mode, 'place', m.place, 'place_kind', m.place_kind,
    'place_verified', m.place_kind = 'comercial', 'video_url', m.video_url, 'note', m.note, 'status', m.status,
    'awaiting_me', m.status = 'proposta' and m.pending_from = me,
    'cancel_reason', m.cancel_reason, 'cancelled_by_me', m.cancelled_by = me,
    'organizer', m.organizer_id = me,
    'other', jsonb_build_object('id', other, 'name', coalesce(public.public_name(other), 'Pessoa da comunidade'),
                                'verified', public.shop_verified(other), 'absences', public.member_absences(other),
                                'checkin_at', theirs.checkin_at, 'checkout_at', theirs.checkout_at),
    'phone', case when mine.share_phone and theirs.share_phone then ph end,
    'phone_last2', right(ph, 2),
    'my_share_phone', coalesce(mine.share_phone, false), 'other_share_phone', coalesce(theirs.share_phone, false),
    'checkin_at', mine.checkin_at, 'checkout_at', mine.checkout_at,
    'can_checkin', m.status = 'confirmada' and mine.checkin_at is null
                   and now() between m.starts_at - interval '1 hour' and public.meeting_ends(m) + interval '2 hours',
    'can_checkout', mine.checkin_at is not null and mine.checkout_at is null,
    'share_token', mine.share_token,
    'can_report_no_show', m.status = 'confirmada' and mine.checkin_at is not null and theirs.checkin_at is null
                          and now() > m.starts_at + interval '15 minutes'
                          and not exists (select 1 from public.meeting_no_shows n where n.meeting_id = m.id and n.reporter_id = me),
    'reported_no_show', exists (select 1 from public.meeting_no_shows n where n.meeting_id = m.id and n.reporter_id = me),
    'help_open', exists (select 1 from public.meeting_alerts a where a.meeting_id = m.id and a.user_id = me and a.resolved_at is null),
    'interview', case when i.id is not null then jsonb_build_object('job', i.job_id, 'application', i.application_id) end
  );
end $$;

create or replace function public.set_meeting_phone(p_meeting uuid, p_share boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.meeting_participants set share_phone = coalesce(p_share, false)
   where meeting_id = p_meeting and user_id = auth.uid()
     and exists (select 1 from public.meetings m where m.id = p_meeting and m.status in ('proposta', 'confirmada'));
  if not found then raise exception 'not_allowed' using errcode = '42501'; end if;
end $$;

create or replace function public.meeting_checkin(p_meeting uuid, p_out boolean default false)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); m public.meetings; p public.meeting_participants;
begin
  select * into m from public.meetings where id = p_meeting;
  select * into p from public.meeting_participants where meeting_id = p_meeting and user_id = me for update;
  if m.id is null or p.user_id is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if coalesce(p_out, false) then
    if p.checkin_at is null or p.checkout_at is not null then raise exception 'invalid_status'; end if;
    update public.meeting_participants set checkout_at = now() where meeting_id = m.id and user_id = me;
    return now();
  end if;
  if m.status <> 'confirmada' or p.checkin_at is not null
     or now() not between m.starts_at - interval '1 hour' and public.meeting_ends(m) + interval '2 hours' then
    raise exception 'invalid_time';
  end if;
  update public.meeting_participants set checkin_at = now() where meeting_id = m.id and user_id = me;
  perform public.meeting_notify(m, public.meeting_other(m, me), me, 'chegou');
  return now();
end $$;

-- Link secreto para alguém de confiança acompanhar (sem conta). Vale até 24 h depois do fim do encontro.
create or replace function public.meeting_share(p_meeting uuid, p_on boolean default true)
returns text language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  if not exists (select 1 from public.meeting_participants where meeting_id = p_meeting and user_id = auth.uid()) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if not coalesce(p_on, true) then
    update public.meeting_participants set share_token = null where meeting_id = p_meeting and user_id = auth.uid();
    return null;
  end if;
  select share_token into t from public.meeting_participants where meeting_id = p_meeting and user_id = auth.uid();
  if t is null then
    t := replace(gen_random_uuid()::text, '-', '') || left(replace(gen_random_uuid()::text, '-', ''), 4);
    update public.meeting_participants set share_token = t where meeting_id = p_meeting and user_id = auth.uid();
  end if;
  return t;
end $$;

create or replace function public.shared_meeting(p_token text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'person', coalesce(public.public_name(p.user_id), 'Pessoa da comunidade'),
    'other', coalesce(public.public_name(public.meeting_other(m, p.user_id)), 'Pessoa da comunidade'),
    'other_verified', public.shop_verified(public.meeting_other(m, p.user_id)),
    'title', m.title, 'kind', m.kind, 'starts_at', m.starts_at, 'ends_at', public.meeting_ends(m),
    'mode', m.mode, 'place', m.place, 'place_kind', m.place_kind, 'status', m.status,
    'checkin_at', p.checkin_at, 'checkout_at', p.checkout_at,
    'help_at', (select max(a.created_at) from public.meeting_alerts a where a.meeting_id = m.id and a.user_id = p.user_id and a.resolved_at is null))
    from public.meeting_participants p join public.meetings m on m.id = p.meeting_id
   where p_token ~ '^[0-9a-f]{36}$' and p.share_token = p_token
     and now() < public.meeting_ends(m) + interval '24 hours'
$$;

-- Botão de ajuda: avisa a equipe (e aparece para quem acompanha pelo link).
create or replace function public.meeting_help(p_meeting uuid, p_note text default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); aid bigint;
begin
  if not exists (select 1 from public.meeting_participants where meeting_id = p_meeting and user_id = me) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if (select count(*) from public.meeting_alerts a where a.user_id = me and a.created_at > now() - interval '1 hour') >= 5 then
    raise exception 'rate_limited';
  end if;
  insert into public.meeting_alerts (meeting_id, user_id, note)
  values (p_meeting, me, nullif(left(trim(coalesce(p_note, '')), 500), ''))
  returning id into aid;
  return aid;
end $$;

create or replace function public.report_no_show(p_meeting uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); m public.meetings; mine public.meeting_participants; theirs public.meeting_participants;
begin
  select * into m from public.meetings where id = p_meeting;
  if m.id is null or me is null or me not in (m.organizer_id, m.guest_id) then raise exception 'not_allowed' using errcode = '42501'; end if;
  select * into mine from public.meeting_participants where meeting_id = m.id and user_id = me;
  select * into theirs from public.meeting_participants where meeting_id = m.id and user_id = public.meeting_other(m, me);
  if m.status <> 'confirmada' or mine.checkin_at is null or theirs.checkin_at is not null
     or now() < m.starts_at + interval '15 minutes' then raise exception 'invalid_status'; end if;
  insert into public.meeting_no_shows (meeting_id, reporter_id, absent_id) values (m.id, me, public.meeting_other(m, me))
  on conflict do nothing;
end $$;

-- Lembretes 24 h e 1 h antes (avisos no app). Roda quando a pessoa abre o app.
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
  return n;
end $$;

-- Agenda: encontros da conta (próximos ou anteriores).
create or replace function public.my_meetings(p_past boolean default false, p_limit integer default 30)
returns table (id uuid, kind text, title text, starts_at timestamptz, mode text, place text, status text, awaiting_me boolean,
               other_name text, organizer boolean, interview_id uuid)
language sql stable security definer set search_path = '' as $$
  select m.id, m.kind, m.title, m.starts_at, m.mode, m.place, m.status, (m.status = 'proposta' and m.pending_from = auth.uid()),
         coalesce(public.public_name(public.meeting_other(m, auth.uid())), 'Pessoa da comunidade'), m.organizer_id = auth.uid(), m.interview_id
    from public.meetings m
   where auth.uid() in (m.organizer_id, m.guest_id)
     and case when coalesce(p_past, false) then public.meeting_ends(m) < now()
              else public.meeting_ends(m) >= now() and m.status in ('proposta', 'confirmada') end
   order by case when coalesce(p_past, false) then extract(epoch from m.starts_at) * -1 else extract(epoch from m.starts_at) end
   limit least(greatest(coalesce(p_limit, 30), 1), 100)
$$;

-- Cartão da pessoa: inclui faltas recentes.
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
      'can_message', public.can_message(ma.user_id),
      'absences', public.member_absences(ma.user_id)
    ) end
    from public.member_accounts ma
    left join public.neighborhoods n on n.id = ma.neighborhood_id
   where ma.user_id = p_user
$$;

-- ---------------------------------------------------------------------------
-- 7. Equipe: pedidos de ajuda, faltas e locais públicos
-- ---------------------------------------------------------------------------
create or replace function public.admin_meeting_alerts()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then return '[]'; end if;
  return coalesce((
    select jsonb_agg(x order by x->>'created_at' desc) from (
      select jsonb_build_object(
        'id', a.id, 'created_at', a.created_at, 'note', a.note, 'meeting', m.id, 'title', m.title, 'starts_at', m.starts_at,
        'place', coalesce(m.place, 'Chamada de vídeo'), 'status', m.status,
        'person', coalesce(ma.full_name, public.public_name(a.user_id)), 'phone', ma.phone,
        'other', coalesce(oa.full_name, public.public_name(public.meeting_other(m, a.user_id))), 'other_phone', oa.phone) x
        from public.meeting_alerts a join public.meetings m on m.id = a.meeting_id
        left join public.member_accounts ma on ma.user_id = a.user_id
        left join public.member_accounts oa on oa.user_id = public.meeting_other(m, a.user_id)
       where a.resolved_at is null
       order by a.created_at desc limit 100) s), '[]');
end $$;

create or replace function public.admin_resolve_meeting_alert(p_alert bigint, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.meeting_alerts set resolved_at = now(), resolved_by = auth.uid(), resolution_note = nullif(left(trim(coalesce(p_note, '')), 500), '')
   where id = p_alert and resolved_at is null;
  if not found then raise exception 'not_found'; end if;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'ajuda_encontro_resolvida', 'meeting_alert', p_alert::text, nullif(left(trim(coalesce(p_note, '')), 500), ''));
end $$;

create or replace function public.admin_no_shows()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then return '[]'; end if;
  return coalesce((
    select jsonb_agg(x order by x->>'created_at' desc) from (
      select jsonb_build_object('meeting', n.meeting_id, 'reporter', n.reporter_id, 'created_at', n.created_at, 'title', m.title,
        'starts_at', m.starts_at, 'reporter_name', public.public_name(n.reporter_id), 'absent_name', public.public_name(n.absent_id),
        'absences', public.member_absences(n.absent_id)) x
        from public.meeting_no_shows n join public.meetings m on m.id = n.meeting_id
       where n.voided_at is null and n.created_at > now() - interval '180 days'
       order by n.created_at desc limit 100) s), '[]');
end $$;

create or replace function public.admin_void_no_show(p_meeting uuid, p_reporter uuid, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.meeting_no_shows set voided_at = now(), voided_by = auth.uid()
   where meeting_id = p_meeting and reporter_id = p_reporter and voided_at is null;
  if not found then raise exception 'not_found'; end if;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'falta_anulada', 'meeting', p_meeting::text, nullif(left(trim(coalesce(p_note, '')), 500), ''));
end $$;

create or replace function public.admin_save_safe_place(p_id integer, p_name text, p_hint text, p_active boolean)
returns integer language plpgsql security definer set search_path = '' as $$
declare v integer;
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_id is null then
    if char_length(trim(coalesce(p_name, ''))) not between 3 and 120 then raise exception 'invalid_name'; end if;
    insert into public.safe_places (name, hint) values (trim(p_name), nullif(left(trim(coalesce(p_hint, '')), 160), ''))
    on conflict (name) do update set active = true returning id into v;
  else
    update public.safe_places set active = coalesce(p_active, active) where id = p_id returning id into v;
    if v is null then raise exception 'not_found'; end if;
  end if;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), case when p_id is null then 'local_publico_criado' else 'local_publico_alterado' end, 'safe_place', v::text, p_name);
  return v;
end $$;

-- Avisos novos.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita',
                  'encontro'));

-- ---------------------------------------------------------------------------
-- 8. Permissões das funções
-- ---------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('meeting_other', 'meeting_ends', 'member_absences', 'meeting_when', 'meeting_notify', 'sync_interview_meeting',
                         'interviews_to_meetings', 'meeting_places', 'create_meeting', 'respond_meeting', 'reschedule_meeting',
                         'cancel_meeting', 'meeting_page', 'set_meeting_phone', 'meeting_checkin', 'meeting_share', 'shared_meeting',
                         'meeting_help', 'report_no_show', 'due_reminders', 'my_meetings', 'member_card', 'admin_meeting_alerts',
                         'admin_resolve_meeting_alert', 'admin_no_shows', 'admin_void_no_show', 'admin_save_safe_place')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    if f.proname in ('meeting_notify', 'sync_interview_meeting', 'interviews_to_meetings') then
      execute format('grant execute on function %s to service_role', f.sig);
    else
      execute format('grant execute on function %s to authenticated, service_role', f.sig);
    end if;
  end loop;
  -- A página de quem acompanha abre sem conta.
  execute 'grant execute on function public.shared_meeting(text) to anon';
end $$;

notify pgrst, 'reload schema';
commit;
