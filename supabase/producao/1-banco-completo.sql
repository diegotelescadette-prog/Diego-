-- Resolve Aqui: banco completo para produção (gerado por scripts/gerar-sql-producao.sh).
-- Cole tudo no SQL Editor de um projeto Supabase NOVO e clique em Run. Sem dados de demonstração.
begin;

-- ===== 20261125000100_schema.sql =====
-- Resolve Aqui · esquema principal
-- Dados públicos (perfil, serviços, área atendida) ficam separados dos dados
-- privados (telefone, CPF cifrado, endereço de referência) — ver provider_private.

create schema if not exists extensions;
create extension if not exists unaccent with schema extensions;
create extension if not exists pg_trgm with schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;

-- Normalização para busca: minúsculas e sem acento. Wrapper IMMUTABLE para
-- poder ser usado em colunas geradas e índices.
create or replace function public.normalize_text(t text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select trim(regexp_replace(
    lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(t, ''))),
    '[^a-z0-9]+', ' ', 'g'))
$$;

-- ---------------------------------------------------------------------------
-- Localidades
-- ---------------------------------------------------------------------------
create table public.cities (
  id smallint generated always as identity primary key,
  name text not null,
  uf char(2) not null,
  slug text not null unique,
  timezone text not null,            -- usado na expiração do "Atendo hoje"
  is_pilot boolean not null default false,
  active boolean not null default true,
  name_norm text generated always as (public.normalize_text(name)) stored
);

create table public.neighborhoods (
  id integer generated always as identity primary key,
  city_id smallint not null references public.cities(id),
  name text not null,
  slug text not null,
  active boolean not null default true,
  name_norm text generated always as (public.normalize_text(name)) stored,
  unique (city_id, slug)
);

-- ---------------------------------------------------------------------------
-- Catálogo
-- ---------------------------------------------------------------------------
create table public.service_categories (
  id integer generated always as identity primary key,
  name text not null,
  slug text not null unique,
  sort integer not null default 0,
  active boolean not null default true
);

create table public.services (
  id integer generated always as identity primary key,
  category_id integer not null references public.service_categories(id),
  name text not null,
  slug text not null unique,
  -- presencial | online | ambos
  mode text not null default 'presencial' check (mode in ('presencial', 'online', 'ambos')),
  urgent_pilot boolean not null default false, -- especialidades do "Preciso para hoje"
  active boolean not null default true,        -- desativar preserva vínculos
  sort integer not null default 0,
  name_norm text generated always as (public.normalize_text(name)) stored
);
create index services_category_idx on public.services(category_id);

create table public.service_synonyms (
  id integer generated always as identity primary key,
  service_id integer not null references public.services(id) on delete cascade,
  term text not null,
  term_norm text generated always as (public.normalize_text(term)) stored,
  unique (service_id, term_norm)
);
create index service_synonyms_term_idx on public.service_synonyms using gin (term_norm extensions.gin_trgm_ops);

create table public.service_suggestions (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  name text not null check (char_length(name) between 2 and 80),
  note text check (char_length(note) <= 300),
  status text not null default 'pendente' check (status in ('pendente', 'incorporada', 'associada', 'recusada')),
  service_id integer references public.services(id),
  created_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz
);

-- ---------------------------------------------------------------------------
-- Prestadores
-- ---------------------------------------------------------------------------
create type public.provider_status as enum ('draft', 'published', 'paused', 'suspended');

-- Perfil PÚBLICO. id = auth.users.id (uma conta, um perfil profissional).
create table public.provider_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  slug text not null unique,
  display_name text not null default '' check (char_length(display_name) <= 80),
  photo_path text,
  bio text check (char_length(bio) <= 600),
  main_service_id integer references public.services(id),
  city_id smallint references public.cities(id),     -- cidade de atendimento
  serves_whole_city boolean not null default false,
  serves_online boolean not null default false,
  status public.provider_status not null default 'draft',
  draft_step smallint not null default 1,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  name_norm text generated always as (public.normalize_text(display_name)) stored
);
create index provider_profiles_status_city_idx on public.provider_profiles(status, city_id);
create index provider_profiles_name_trgm on public.provider_profiles using gin (name_norm extensions.gin_trgm_ops);

create table public.provider_services (
  provider_id uuid not null references public.provider_profiles(id) on delete cascade,
  service_id integer not null references public.services(id),
  primary key (provider_id, service_id)
);
create index provider_services_service_idx on public.provider_services(service_id);

-- Área atendida (diferente do endereço de referência).
create table public.provider_areas (
  provider_id uuid not null references public.provider_profiles(id) on delete cascade,
  neighborhood_id integer not null references public.neighborhoods(id),
  primary key (provider_id, neighborhood_id)
);
create index provider_areas_neighborhood_idx on public.provider_areas(neighborhood_id);

create table public.provider_work_photos (
  id bigint generated always as identity primary key,
  provider_id uuid not null references public.provider_profiles(id) on delete cascade,
  path text not null,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);

-- Dados PRIVADOS do prestador: só o próprio dono lê/escreve (RLS).
-- Telefone/WhatsApp nunca vão para a busca nem para a página do perfil;
-- o link do WhatsApp é gerado no servidor.
create table public.provider_private (
  provider_id uuid primary key references public.provider_profiles(id) on delete cascade,
  phone text,                  -- só dígitos, com DDD
  whatsapp text,               -- só dígitos, com DDD
  cpf_ciphertext text,         -- CPF cifrado no servidor (AES-256-GCM); nunca em claro
  cpf_last2 text,              -- para o próprio prestador conferir o que enviou
  ref_cep text,
  ref_street text,
  ref_number text,
  ref_complement text,
  ref_neighborhood text,
  ref_city text,
  ref_uf char(2),
  updated_at timestamptz not null default now()
);

-- "Atendo hoje": expira à meia-noite do fuso da cidade de atendimento.
create table public.availability_today (
  provider_id uuid primary key references public.provider_profiles(id) on delete cascade,
  city_id smallint not null references public.cities(id),
  whole_city boolean not null default false,
  service_ids integer[] not null,
  neighborhood_ids integer[] not null default '{}',
  started_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index availability_today_expires_idx on public.availability_today(expires_at);

-- ---------------------------------------------------------------------------
-- Uso / moderação
-- ---------------------------------------------------------------------------
create table public.favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_id uuid not null references public.provider_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, provider_id)
);

create table public.reports (
  id bigint generated always as identity primary key,
  reporter_id uuid references auth.users(id) on delete set null,
  provider_id uuid not null references public.provider_profiles(id) on delete cascade,
  reason text not null check (reason in ('informacoes_falsas', 'golpe_ou_cobranca', 'comportamento_inadequado', 'conteudo_improprio', 'outro')),
  details text check (char_length(details) <= 1000),
  status text not null default 'aberta' check (status in ('aberta', 'procedente', 'improcedente')),
  created_at timestamptz not null default now(),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  resolution_note text
);

-- Histórico das ações administrativas.
create table public.moderation_log (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text not null,
  note text,
  created_at timestamptz not null default now()
);

-- Função de administrador: definida somente pelo servidor/SQL (sem política de escrita).
create table public.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin')),
  created_at timestamptz not null default now()
);

-- Limites de frequência (contato, denúncias, sugestões, uploads).
-- subject = id do usuário ou hash do IP (nunca o IP em claro).
create table public.rate_events (
  id bigint generated always as identity primary key,
  kind text not null,
  subject text not null,
  created_at timestamptz not null default now()
);
create index rate_events_lookup_idx on public.rate_events(kind, subject, created_at desc);

-- Configurações operacionais (ex.: coleta de CPF).
create table public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create trigger provider_profiles_touch before update on public.provider_profiles
  for each row execute function public.touch_updated_at();
create trigger provider_private_touch before update on public.provider_private
  for each row execute function public.touch_updated_at();


-- ===== 20261125000200_functions_rls.sql =====
-- Resolve Aqui · funções, regras de negócio no banco e políticas RLS

-- ---------------------------------------------------------------------------
-- Papéis
-- ---------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_roles r where r.user_id = auth.uid() and r.role = 'admin')
$$;

-- ---------------------------------------------------------------------------
-- Disponibilidade: expiração à meia-noite do fuso da cidade
-- ---------------------------------------------------------------------------
create or replace function public.availability_expiry(p_timezone text, p_at timestamptz default now())
returns timestamptz language sql immutable set search_path = '' as $$
  select (((p_at at time zone p_timezone)::date + 1)::timestamp) at time zone p_timezone
$$;

-- ---------------------------------------------------------------------------
-- Busca: termos → serviços (nome, sem acento, sinônimos)
-- ---------------------------------------------------------------------------
create or replace function public.query_service_ids(p_q text)
returns table (service_id integer)
language sql stable set search_path = '' as $$
  with q as (select public.normalize_text(p_q) as qn)
  select s.id
    from public.services s, q
   where s.active and length(q.qn) >= 2
     and (s.name_norm like '%' || q.qn || '%'                                     -- "encana" → Encanador
          or (' ' || q.qn || ' ') like ('% ' || s.name_norm || '%'))               -- "encanadores no centro"
  union
  select ss.service_id
    from public.service_synonyms ss
    join public.services s on s.id = ss.service_id and s.active, q
   where length(q.qn) >= 2
     and ((' ' || q.qn || ' ') like ('% ' || ss.term_norm || '%')                  -- termo dentro da frase
          or (length(q.qn) >= 3 and ss.term_norm like q.qn || '%'))                -- começo do termo
$$;

-- Rótulo da área atendida (apenas região — nunca endereço).
create or replace function public.provider_area_label(p_provider uuid)
returns text language sql stable set search_path = '' as $$
  select concat_ws(' · ',
    case
      when p.serves_whole_city then 'Toda ' || c.name
      else (
        select case when count(*) = 0 then null
                    when count(*) <= 3 then string_agg(n.name, ', ' order by n.name)
                    else (array_agg(n.name order by n.name))[1] || ', ' || (array_agg(n.name order by n.name))[2]
                         || ' e mais ' || (count(*) - 2) || ' bairros'
               end
          from public.provider_areas pa join public.neighborhoods n on n.id = pa.neighborhood_id
         where pa.provider_id = p.id)
    end,
    case when p.serves_online then 'Atendimento online' end)
  from public.provider_profiles p left join public.cities c on c.id = p.city_id
  where p.id = p_provider
$$;

-- Busca geral (SECURITY INVOKER: obedece à RLS, só enxerga perfis publicados).
create or replace function public.search_providers(
  p_q text default null,
  p_service_slug text default null,
  p_city_slug text default null,
  p_neighborhood_slug text default null,
  p_online boolean default false,
  p_today boolean default false,
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  id uuid, slug text, display_name text, photo_path text, main_service text,
  area_label text, serves_online boolean, available_today boolean, total_count bigint
)
language sql stable set search_path = '' as $$
  with q as (select nullif(public.normalize_text(p_q), '') as qn),
  matched as (select m.service_id from public.query_service_ids(p_q) m),
  city as (select c.id from public.cities c where c.slug = p_city_slug),
  nb as (
    select n.id, n.city_id from public.neighborhoods n join public.cities c on c.id = n.city_id
     where n.slug = p_neighborhood_slug and (p_city_slug is null or c.slug = p_city_slug)
  ),
  svc as (select s.id from public.services s where s.slug = p_service_slug),
  base as (
    select p.*,
      exists (select 1 from public.availability_today a
               where a.provider_id = p.id and a.expires_at > now()) as avail
      from public.provider_profiles p
     where p.status = 'published'
       and (p_service_slug is null
            or exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id = (select id from svc)))
       and ((select qn from q) is null
            or p.name_norm like '%' || (select qn from q) || '%'
            or exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id in (select service_id from matched)))
       and (not coalesce(p_online, false) or p.serves_online)
       and (coalesce(p_online, false) or p_city_slug is null or p.city_id = (select id from city))
       and (coalesce(p_online, false) or p_neighborhood_slug is null
            or (p.serves_whole_city and p.city_id = (select city_id from nb))
            or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = (select id from nb)))
       and (not coalesce(p_today, false) or exists (
              select 1 from public.availability_today a
               where a.provider_id = p.id and a.expires_at > now()
                 and (p_service_slug is null or (select id from svc) = any (a.service_ids))
                 and (p_neighborhood_slug is null or a.whole_city or (select id from nb) = any (a.neighborhood_ids))))
  )
  select b.id, b.slug, b.display_name, b.photo_path, ms.name,
         public.provider_area_label(b.id), b.serves_online, b.avail, count(*) over ()
    from base b left join public.services ms on ms.id = b.main_service_id
   order by b.avail desc, b.published_at desc nulls last, b.id
   limit least(coalesce(p_limit, 20), 50) offset greatest(coalesce(p_offset, 0), 0)
$$;

-- Rótulo da área do "Atendo hoje".
create or replace function public.availability_area_label(p_provider uuid)
returns text language sql stable set search_path = '' as $$
  select case when a.whole_city then 'Toda ' || c.name
         else (select case when count(*) <= 3 then string_agg(n.name, ', ' order by n.name)
                      else (array_agg(n.name order by n.name))[1] || ', ' || (array_agg(n.name order by n.name))[2]
                           || ' e mais ' || (count(*) - 2) || ' bairros' end
                 from public.neighborhoods n where n.id = any (a.neighborhood_ids)) end
    from public.availability_today a join public.cities c on c.id = a.city_id
   where a.provider_id = p_provider
$$;

-- Núcleo da regra "Preciso para hoje": publicado + disponibilidade vigente
-- para o serviço (do piloto) e para o bairro (ou cidade inteira).
create or replace function public.urgent_match(p_provider uuid, p_service_id integer, p_neighborhood_id integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.provider_profiles p
      join public.availability_today a on a.provider_id = p.id
      join public.services s on s.id = p_service_id and s.urgent_pilot and s.active
      join public.neighborhoods n on n.id = p_neighborhood_id
      join public.cities c on c.id = n.city_id and c.is_pilot
     where p.id = p_provider
       and p.status = 'published'
       and a.expires_at > now()
       and p_service_id = any (a.service_ids)
       and exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id = p_service_id)
       and a.city_id = n.city_id and p.city_id = n.city_id
       and (a.whole_city or n.id = any (a.neighborhood_ids))
       and (p.serves_whole_city or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = n.id))
  )
$$;

create or replace function public.urgent_search(p_service_slug text, p_neighborhood_id integer)
returns table (id uuid, slug text, display_name text, photo_path text, service_name text, area_label text)
language sql stable set search_path = '' as $$
  select p.id, p.slug, p.display_name, p.photo_path, s.name, public.availability_area_label(p.id)
    from public.provider_profiles p
    join public.availability_today a on a.provider_id = p.id
    join public.services s on s.slug = p_service_slug
   where public.urgent_match(p.id, s.id, p_neighborhood_id)
   order by a.started_at desc, p.id
   limit 50
$$;

-- Dados de contato: SOMENTE service_role (rota do servidor, com limite de frequência).
create or replace function public.contact_target_urgent(p_provider uuid, p_service_id integer, p_neighborhood_id integer)
returns table (whatsapp text, service_name text, neighborhood_name text, city_name text)
language sql stable security definer set search_path = '' as $$
  select pp.whatsapp, s.name, n.name, c.name
    from public.provider_private pp
    join public.services s on s.id = p_service_id
    join public.neighborhoods n on n.id = p_neighborhood_id
    join public.cities c on c.id = n.city_id
   where pp.provider_id = p_provider and pp.whatsapp is not null
     and public.urgent_match(p_provider, p_service_id, p_neighborhood_id)
$$;

create or replace function public.contact_target_general(p_provider uuid)
returns table (whatsapp text, display_name text)
language sql stable security definer set search_path = '' as $$
  select pp.whatsapp, p.display_name
    from public.provider_profiles p join public.provider_private pp on pp.provider_id = p.id
   where p.id = p_provider and p.status = 'published' and pp.whatsapp is not null
$$;

-- Limite de frequência genérico (true = permitido e registrado).
create or replace function public.rate_limit_hit(p_kind text, p_subject text, p_max integer, p_window_seconds integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  select count(*) into n from public.rate_events
   where kind = p_kind and subject = p_subject and created_at > now() - make_interval(secs => p_window_seconds);
  if n >= p_max then return false; end if;
  insert into public.rate_events(kind, subject) values (p_kind, p_subject);
  delete from public.rate_events where created_at < now() - interval '2 days' and random() < 0.01;
  return true;
end $$;

-- ---------------------------------------------------------------------------
-- Publicação e estados do perfil
-- ---------------------------------------------------------------------------
create or replace function public.profile_missing_fields(p_provider uuid)
returns text[] language plpgsql stable security definer set search_path = '' as $$
declare
  p public.provider_profiles;
  pv public.provider_private;
  missing text[] := '{}';
  cpf_on boolean;
begin
  if p_provider is distinct from auth.uid() and not public.is_admin() and auth.role() is distinct from 'service_role' then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  select * into p from public.provider_profiles where id = p_provider;
  if not found then return array['perfil']; end if;
  select * into pv from public.provider_private where provider_id = p_provider;
  select coalesce((value->>'enabled')::boolean, false) into cpf_on from public.app_settings where key = 'cpf_collection';

  if coalesce(trim(p.display_name), '') = '' then missing := missing || 'display_name'; end if;
  if p.photo_path is null then missing := missing || 'photo'; end if;
  if pv.phone is null then missing := missing || 'phone'; end if;
  if pv.whatsapp is null then missing := missing || 'whatsapp'; end if;
  if coalesce(cpf_on, false) and pv.cpf_ciphertext is null then missing := missing || 'cpf'; end if;
  if not exists (select 1 from public.provider_services where provider_id = p.id) then missing := missing || 'services'; end if;
  if p.main_service_id is null or not exists (select 1 from public.provider_services where provider_id = p.id and service_id = p.main_service_id) then
    missing := missing || 'main_service'; end if;
  if pv.ref_cep is null or pv.ref_street is null or pv.ref_number is null or pv.ref_neighborhood is null or pv.ref_city is null or pv.ref_uf is null then
    missing := missing || 'address'; end if;
  if p.city_id is null then missing := missing || 'city'; end if;
  if not (p.serves_whole_city
          or exists (select 1 from public.provider_areas where provider_id = p.id)
          or (p.serves_online and exists (select 1 from public.provider_services ps join public.services s on s.id = ps.service_id
                                           where ps.provider_id = p.id and s.mode in ('online', 'ambos')))) then
    missing := missing || 'area'; end if;
  return missing;
end $$;

create or replace function public.publish_my_profile()
returns public.provider_status language plpgsql security definer set search_path = '' as $$
declare st public.provider_status; missing text[];
begin
  select status into st from public.provider_profiles where id = auth.uid() for update;
  if not found then raise exception 'Perfil não encontrado' using errcode = 'P0002'; end if;
  if st = 'suspended' then raise exception 'Perfil suspenso pela moderação' using errcode = '42501'; end if;
  missing := public.profile_missing_fields(auth.uid());
  if cardinality(missing) > 0 then
    raise exception 'Perfil incompleto: %', array_to_string(missing, ',') using errcode = '23514';
  end if;
  update public.provider_profiles set status = 'published', published_at = coalesce(published_at, now()), draft_step = 3
   where id = auth.uid();
  return 'published';
end $$;

create or replace function public.set_my_profile_status(p_status public.provider_status)
returns public.provider_status language plpgsql security definer set search_path = '' as $$
declare st public.provider_status;
begin
  select status into st from public.provider_profiles where id = auth.uid() for update;
  if not found then raise exception 'Perfil não encontrado' using errcode = 'P0002'; end if;
  if st = 'suspended' then raise exception 'Perfil suspenso pela moderação' using errcode = '42501'; end if;
  if p_status = 'paused' and st = 'published' then
    update public.provider_profiles set status = 'paused' where id = auth.uid();
  elsif p_status = 'published' and st in ('paused', 'draft') then
    return public.publish_my_profile();
  elsif p_status = st then
    null;
  else
    raise exception 'Mudança de estado não permitida' using errcode = '42501';
  end if;
  return p_status;
end $$;

-- Sai de "publicado" → remove o "Atendo hoje".
create or replace function public.clear_availability_on_unpublish() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status <> 'published' then delete from public.availability_today where provider_id = new.id; end if;
  return new;
end $$;
create trigger provider_profiles_status_change after update of status on public.provider_profiles
  for each row when (old.status is distinct from new.status) execute function public.clear_availability_on_unpublish();

-- ---------------------------------------------------------------------------
-- "Atendo hoje"
-- ---------------------------------------------------------------------------
create or replace function public.set_available_today(
  p_service_ids integer[] default null,
  p_neighborhood_ids integer[] default null,
  p_whole_city boolean default null
)
returns public.availability_today language plpgsql security definer set search_path = '' as $$
declare
  p public.provider_profiles;
  tz text;
  eligible integer[];
  allowed_nb integer[];
  svc integer[];
  nbs integer[];
  whole boolean;
  result public.availability_today;
begin
  select * into p from public.provider_profiles where id = auth.uid();
  if not found then raise exception 'Perfil não encontrado' using errcode = 'P0002'; end if;
  if p.status <> 'published' then
    raise exception 'Publique seu perfil para ativar o Atendo hoje' using errcode = '42501';
  end if;
  select timezone into tz from public.cities where id = p.city_id;

  -- serviços presenciais cadastrados (padrão) ou subconjunto
  select coalesce(array_agg(s.id order by s.id), '{}') into eligible
    from public.provider_services ps join public.services s on s.id = ps.service_id
   where ps.provider_id = p.id and s.active and s.mode in ('presencial', 'ambos');
  if cardinality(eligible) = 0 then
    raise exception 'Nenhum serviço presencial cadastrado' using errcode = '23514';
  end if;
  if p_service_ids is null or cardinality(p_service_ids) = 0 then svc := eligible;
  elsif p_service_ids <@ eligible then svc := p_service_ids;
  else raise exception 'Serviço fora do seu perfil' using errcode = '23514';
  end if;

  -- área cadastrada (padrão) ou subconjunto
  if p.serves_whole_city then
    select coalesce(array_agg(id), '{}') into allowed_nb from public.neighborhoods where city_id = p.city_id;
  else
    select coalesce(array_agg(neighborhood_id), '{}') into allowed_nb from public.provider_areas where provider_id = p.id;
  end if;

  if coalesce(p_whole_city, false) then
    if not p.serves_whole_city then raise exception 'Seu perfil não atende a cidade inteira' using errcode = '23514'; end if;
    whole := true; nbs := '{}';
  elsif p_neighborhood_ids is null or cardinality(p_neighborhood_ids) = 0 then
    whole := p.serves_whole_city;
    nbs := case when p.serves_whole_city then '{}'::integer[] else allowed_nb end;
  elsif p_neighborhood_ids <@ allowed_nb then
    whole := false; nbs := p_neighborhood_ids;
  else
    raise exception 'Bairro fora da sua área de atendimento' using errcode = '23514';
  end if;
  if not whole and cardinality(nbs) = 0 then
    raise exception 'Cadastre bairros atendidos para ativar o Atendo hoje' using errcode = '23514';
  end if;

  insert into public.availability_today as a (provider_id, city_id, whole_city, service_ids, neighborhood_ids, started_at, expires_at)
  values (p.id, p.city_id, whole, svc, nbs, now(), public.availability_expiry(tz))
  on conflict (provider_id) do update
     set city_id = excluded.city_id, whole_city = excluded.whole_city, service_ids = excluded.service_ids,
         neighborhood_ids = excluded.neighborhood_ids, started_at = excluded.started_at, expires_at = excluded.expires_at
  returning * into result;
  return result;
end $$;

create or replace function public.clear_available_today()
returns void language sql security definer set search_path = '' as $$
  delete from public.availability_today where provider_id = auth.uid()
$$;

-- ---------------------------------------------------------------------------
-- Moderação
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_provider_status(p_provider uuid, p_status public.provider_status, p_note text)
returns public.provider_status language plpgsql security definer set search_path = '' as $$
declare st public.provider_status; target public.provider_status := p_status;
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Informe o motivo' using errcode = '23514'; end if;
  select status into st from public.provider_profiles where id = p_provider for update;
  if not found then raise exception 'Perfil não encontrado' using errcode = 'P0002'; end if;
  if p_status not in ('suspended', 'published', 'paused') then raise exception 'Estado inválido' using errcode = '23514'; end if;
  -- reativar perfil incompleto volta para rascunho
  if p_status = 'published' and cardinality(public.profile_missing_fields(p_provider)) > 0 then target := 'draft'; end if;
  update public.provider_profiles set status = target where id = p_provider;
  insert into public.moderation_log(actor_id, action, target_type, target_id, note)
  values (auth.uid(), case when target = 'suspended' then 'suspender_perfil' else 'reativar_perfil' end, 'provider', p_provider::text,
          p_note || ' (de ' || st || ' para ' || target || ')');
  return target;
end $$;

create or replace function public.admin_resolve_report(p_report bigint, p_status text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  if p_status not in ('procedente', 'improcedente', 'aberta') then raise exception 'Estado inválido' using errcode = '23514'; end if;
  update public.reports set status = p_status, resolution_note = p_note, resolved_by = auth.uid(),
         resolved_at = case when p_status = 'aberta' then null else now() end
   where id = p_report;
  insert into public.moderation_log(actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'avaliar_denuncia', 'report', p_report::text, p_status || coalesce(': ' || p_note, ''));
end $$;

-- Histórico automático de mudanças no catálogo.
create or replace function public.log_catalog_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare rec jsonb := to_jsonb(coalesce(new, old));
begin
  if auth.uid() is not null then
    insert into public.moderation_log(actor_id, action, target_type, target_id, note)
    values (auth.uid(), lower(tg_op), tg_table_name, rec->>'id',
            coalesce(rec->>'name', rec->>'term', rec->>'key', '') ||
            case when tg_op = 'UPDATE' and (to_jsonb(old)->>'active') is distinct from (to_jsonb(new)->>'active')
                 then ' (ativo: ' || (to_jsonb(new)->>'active') || ')' else '' end);
  end if;
  return coalesce(new, old);
end $$;
create trigger log_categories after insert or update or delete on public.service_categories for each row execute function public.log_catalog_change();
create trigger log_services after insert or update or delete on public.services for each row execute function public.log_catalog_change();
create trigger log_synonyms after insert or update or delete on public.service_synonyms for each row execute function public.log_catalog_change();
create trigger log_settings after insert or update on public.app_settings for each row execute function public.log_catalog_change();
create trigger log_suggestions after update on public.service_suggestions for each row execute function public.log_catalog_change();

-- Limites para denúncias e sugestões (no banco, independem do app).
create or replace function public.limit_reports() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.reports where reporter_id = new.reporter_id and provider_id = new.provider_id and status = 'aberta') then
    raise exception 'Você já denunciou este perfil; a moderação vai avaliar.' using errcode = '23505';
  end if;
  if (select count(*) from public.reports where reporter_id = new.reporter_id and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Limite diário de denúncias atingido' using errcode = '54000';
  end if;
  return new;
end $$;
create trigger reports_limit before insert on public.reports for each row execute function public.limit_reports();

create or replace function public.limit_suggestions() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.service_suggestions where user_id = new.user_id and created_at > now() - interval '1 day') >= 10 then
    raise exception 'Limite diário de sugestões atingido' using errcode = '54000';
  end if;
  return new;
end $$;
create trigger suggestions_limit before insert on public.service_suggestions for each row execute function public.limit_suggestions();

-- ---------------------------------------------------------------------------
-- Permissões (GRANTs) — além da RLS
-- ---------------------------------------------------------------------------
-- Funções privilegiadas: somente o servidor (service_role).
revoke execute on function public.contact_target_urgent(uuid, integer, integer) from public, anon, authenticated;
revoke execute on function public.contact_target_general(uuid) from public, anon, authenticated;
revoke execute on function public.rate_limit_hit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.contact_target_urgent(uuid, integer, integer) to service_role;
grant execute on function public.contact_target_general(uuid) to service_role;
grant execute on function public.rate_limit_hit(text, text, integer, integer) to service_role;
-- Ações do próprio prestador: exigem login.
revoke execute on function public.publish_my_profile() from public, anon;
revoke execute on function public.set_my_profile_status(public.provider_status) from public, anon;
revoke execute on function public.set_available_today(integer[], integer[], boolean) from public, anon;
revoke execute on function public.clear_available_today() from public, anon;
revoke execute on function public.admin_set_provider_status(uuid, public.provider_status, text) from public, anon;
revoke execute on function public.admin_resolve_report(bigint, text, text) from public, anon;
revoke execute on function public.profile_missing_fields(uuid) from public, anon;

-- Tabelas sem acesso direto de clientes.
revoke all on public.rate_events from anon, authenticated;
revoke all on public.provider_private from anon;
revoke insert, update, delete on public.availability_today from anon, authenticated;
revoke insert, update, delete on public.user_roles from anon, authenticated;
revoke insert, update, delete on public.moderation_log from anon, authenticated;

-- Perfil: status/slug/publicação só mudam pelas funções acima.
revoke insert, update on public.provider_profiles from anon, authenticated;
grant insert (id, slug, display_name, photo_path, bio, main_service_id, city_id, serves_whole_city, serves_online, draft_step)
  on public.provider_profiles to authenticated;
grant update (display_name, photo_path, bio, main_service_id, city_id, serves_whole_city, serves_online, draft_step)
  on public.provider_profiles to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.cities enable row level security;
alter table public.neighborhoods enable row level security;
alter table public.service_categories enable row level security;
alter table public.services enable row level security;
alter table public.service_synonyms enable row level security;
alter table public.service_suggestions enable row level security;
alter table public.provider_profiles enable row level security;
alter table public.provider_services enable row level security;
alter table public.provider_areas enable row level security;
alter table public.provider_work_photos enable row level security;
alter table public.provider_private enable row level security;
alter table public.availability_today enable row level security;
alter table public.favorites enable row level security;
alter table public.reports enable row level security;
alter table public.moderation_log enable row level security;
alter table public.user_roles enable row level security;
alter table public.rate_events enable row level security;
alter table public.app_settings enable row level security;

-- Catálogo e localidades: leitura pública; escrita só admin.
create policy "leitura publica" on public.cities for select to anon, authenticated using (true);
create policy "admin escreve" on public.cities for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "leitura publica" on public.neighborhoods for select to anon, authenticated using (true);
create policy "admin escreve" on public.neighborhoods for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "leitura publica" on public.service_categories for select to anon, authenticated using (true);
create policy "admin escreve" on public.service_categories for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "leitura publica" on public.services for select to anon, authenticated using (true);
create policy "admin escreve" on public.services for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "leitura publica" on public.service_synonyms for select to anon, authenticated using (true);
create policy "admin escreve" on public.service_synonyms for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "leitura publica" on public.app_settings for select to anon, authenticated using (true);
create policy "admin escreve" on public.app_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Sugestões de serviço
create policy "usuario sugere" on public.service_suggestions for insert to authenticated
  with check (user_id = auth.uid() and status = 'pendente' and service_id is null and reviewed_by is null);
create policy "ve as proprias ou admin" on public.service_suggestions for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy "admin avalia" on public.service_suggestions for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Perfil público: visitantes leem só publicados; dono lê o próprio em qualquer estado.
create policy "publicados ou proprio" on public.provider_profiles for select to anon, authenticated
  using (status = 'published' or id = auth.uid() or public.is_admin());
create policy "cria o proprio" on public.provider_profiles for insert to authenticated
  with check (id = auth.uid());
create policy "edita o proprio" on public.provider_profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Tabelas filhas do perfil
create policy "leitura conforme perfil" on public.provider_services for select to anon, authenticated
  using (exists (select 1 from public.provider_profiles p where p.id = provider_id));
create policy "dono insere" on public.provider_services for insert to authenticated with check (provider_id = auth.uid());
create policy "dono remove" on public.provider_services for delete to authenticated using (provider_id = auth.uid());

create policy "leitura conforme perfil" on public.provider_areas for select to anon, authenticated
  using (exists (select 1 from public.provider_profiles p where p.id = provider_id));
create policy "dono insere" on public.provider_areas for insert to authenticated with check (provider_id = auth.uid());
create policy "dono remove" on public.provider_areas for delete to authenticated using (provider_id = auth.uid());

create policy "leitura conforme perfil" on public.provider_work_photos for select to anon, authenticated
  using (exists (select 1 from public.provider_profiles p where p.id = provider_id));
create policy "dono insere" on public.provider_work_photos for insert to authenticated with check (provider_id = auth.uid());
create policy "dono atualiza" on public.provider_work_photos for update to authenticated using (provider_id = auth.uid()) with check (provider_id = auth.uid());
create policy "dono remove" on public.provider_work_photos for delete to authenticated using (provider_id = auth.uid());

-- Dados privados: somente o dono.
create policy "somente o dono" on public.provider_private for all to authenticated
  using (provider_id = auth.uid()) with check (provider_id = auth.uid());

-- Disponibilidade: leitura de perfis visíveis; escrita só via funções.
create policy "leitura conforme perfil" on public.availability_today for select to anon, authenticated
  using (exists (select 1 from public.provider_profiles p where p.id = provider_id));

-- Favoritos
create policy "proprios favoritos" on public.favorites for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Denúncias
create policy "usuario denuncia" on public.reports for insert to authenticated
  with check (reporter_id = auth.uid() and status = 'aberta' and resolved_by is null);
create policy "ve as proprias ou admin" on public.reports for select to authenticated
  using (reporter_id = auth.uid() or public.is_admin());

-- Histórico e papéis
create policy "admin le historico" on public.moderation_log for select to authenticated using (public.is_admin());
create policy "le o proprio papel" on public.user_roles for select to authenticated using (user_id = auth.uid());


-- ===== 20261125000300_storage.sql =====
-- Resolve Aqui · armazenamento de fotos
-- Fotos são reprocessadas no servidor (sharp → WebP, sem EXIF/GPS) antes do envio.
-- Cada usuário só escreve na própria pasta: {user_id}/...

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-photos', 'profile-photos', true, 2097152, array['image/webp'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "fotos publicas" on storage.objects for select to anon, authenticated
  using (bucket_id = 'profile-photos');
create policy "dono envia na propria pasta" on storage.objects for insert to authenticated
  with check (bucket_id = 'profile-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "dono atualiza na propria pasta" on storage.objects for update to authenticated
  using (bucket_id = 'profile-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "dono remove na propria pasta" on storage.objects for delete to authenticated
  using (bucket_id = 'profile-photos' and (storage.foldername(name))[1] = auth.uid()::text);


-- ===== 20261125000400_catalog_seed.sql =====
-- Resolve Aqui · dados iniciais de lançamento (editáveis pelo painel administrativo).
-- Gerado por dev/gen_catalog.py. Bairros de Campo Grande: lista inicial, revisar com a operação.

insert into public.app_settings(key, value) values ('cpf_collection', '{"enabled": false, "purpose": null, "necessity_confirmed": false}') on conflict do nothing;
insert into public.cities (name, uf, slug, timezone, is_pilot) values ('Campo Grande', 'MS', 'campo-grande-ms', 'America/Campo_Grande', true);
insert into public.neighborhoods (city_id, name, slug) select c.id, v.name, v.slug from public.cities c, (values
  ('Aero Rancho', 'aero-rancho'),
  ('Alves Pereira', 'alves-pereira'),
  ('Amambaí', 'amambai'),
  ('América', 'america'),
  ('Autonomista', 'autonomista'),
  ('Bandeira', 'bandeira'),
  ('Batistão', 'batistao'),
  ('Bela Vista', 'bela-vista'),
  ('Cabreúva', 'cabreuva'),
  ('Caiçara', 'caicara'),
  ('Carandá', 'caranda'),
  ('Carandá Bosque', 'caranda-bosque'),
  ('Carlota', 'carlota'),
  ('Centenário', 'centenario'),
  ('Centro', 'centro'),
  ('Chácara Cachoeira', 'chacara-cachoeira'),
  ('Chácara dos Poderes', 'chacara-dos-poderes'),
  ('Coophavila II', 'coophavila-ii'),
  ('Coronel Antonino', 'coronel-antonino'),
  ('Cruzeiro', 'cruzeiro'),
  ('Dr. Albuquerque', 'dr-albuquerque'),
  ('Estrela Dalva', 'estrela-dalva'),
  ('Glória', 'gloria'),
  ('Guanandi', 'guanandi'),
  ('Itanhangá', 'itanhanga'),
  ('Jacy', 'jacy'),
  ('Jardim dos Estados', 'jardim-dos-estados'),
  ('Jardim Paulista', 'jardim-paulista'),
  ('Jockey Club', 'jockey-club'),
  ('José Abrão', 'jose-abrao'),
  ('Lageado', 'lageado'),
  ('Leblon', 'leblon'),
  ('Los Angeles', 'los-angeles'),
  ('Margarida', 'margarida'),
  ('Maria Aparecida Pedrossian', 'maria-aparecida-pedrossian'),
  ('Mata do Jacinto', 'mata-do-jacinto'),
  ('Mata do Segredo', 'mata-do-segredo'),
  ('Monte Castelo', 'monte-castelo'),
  ('Monte Carlo', 'monte-carlo'),
  ('Moreninha', 'moreninha'),
  ('Nasser', 'nasser'),
  ('Noroeste', 'noroeste'),
  ('Nova Campo Grande', 'nova-campo-grande'),
  ('Nova Lima', 'nova-lima'),
  ('Novos Estados', 'novos-estados'),
  ('Panamá', 'panama'),
  ('Parati', 'parati'),
  ('Pioneiros', 'pioneiros'),
  ('Piratininga', 'piratininga'),
  ('Planalto', 'planalto'),
  ('Popular', 'popular'),
  ('Rita Vieira', 'rita-vieira'),
  ('Santa Fé', 'santa-fe'),
  ('Santo Amaro', 'santo-amaro'),
  ('Santo Antônio', 'santo-antonio'),
  ('São Bento', 'sao-bento'),
  ('São Conrado', 'sao-conrado'),
  ('São Francisco', 'sao-francisco'),
  ('São Lourenço', 'sao-lourenco'),
  ('Seminário', 'seminario'),
  ('Sobrinho', 'sobrinho'),
  ('Taquarussu', 'taquarussu'),
  ('Taveirópolis', 'taveiropolis'),
  ('Tijuca', 'tijuca'),
  ('Tiradentes', 'tiradentes'),
  ('TV Morena', 'tv-morena'),
  ('Universitário', 'universitario'),
  ('Vilasboas', 'vilasboas')) as v(name, slug) where c.slug = 'campo-grande-ms';

insert into public.service_categories (name, slug, sort) values ('Construção e reformas', 'construcao-e-reformas', 1);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Pedreiro', 'pedreiro', 'presencial', false, 1),
  ('Servente', 'servente', 'presencial', false, 2),
  ('Empreiteiro', 'empreiteiro', 'presencial', false, 3),
  ('Mestre de obras', 'mestre-de-obras', 'presencial', false, 4),
  ('Gesseiro', 'gesseiro', 'presencial', false, 5),
  ('Instalador de drywall', 'instalador-de-drywall', 'presencial', false, 6),
  ('Azulejista', 'azulejista', 'presencial', false, 7),
  ('Assentador de piso e porcelanato', 'assentador-de-piso-e-porcelanato', 'presencial', false, 8),
  ('Impermeabilizador', 'impermeabilizador', 'presencial', false, 9),
  ('Telhadista', 'telhadista', 'presencial', false, 10),
  ('Instalador de calhas', 'instalador-de-calhas', 'presencial', false, 11),
  ('Instalador de forro', 'instalador-de-forro', 'presencial', false, 12)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'construcao-e-reformas';
insert into public.service_categories (name, slug, sort) values ('Marcenaria, carpintaria e mobiliário', 'marcenaria-carpintaria-e-mobiliario', 2);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Marceneiro', 'marceneiro', 'presencial', false, 1),
  ('Carpinteiro', 'carpinteiro', 'presencial', false, 2),
  ('Montador de móveis', 'montador-de-moveis', 'presencial', false, 3),
  ('Instalador de móveis planejados', 'instalador-de-moveis-planejados', 'presencial', false, 4),
  ('Restaurador de móveis', 'restaurador-de-moveis', 'presencial', false, 5),
  ('Estofador', 'estofador', 'presencial', false, 6),
  ('Tapeceiro', 'tapeceiro', 'presencial', false, 7)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'marcenaria-carpintaria-e-mobiliario';
insert into public.service_categories (name, slug, sort) values ('Pintura e acabamentos', 'pintura-e-acabamentos', 3);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Pintor residencial', 'pintor-residencial', 'presencial', false, 1),
  ('Pintor comercial', 'pintor-comercial', 'presencial', false, 2),
  ('Aplicador de textura', 'aplicador-de-textura', 'presencial', false, 3),
  ('Instalador de papel de parede', 'instalador-de-papel-de-parede', 'presencial', false, 4),
  ('Instalador de cortinas e persianas', 'instalador-de-cortinas-e-persianas', 'presencial', false, 5),
  ('Marmorista', 'marmorista', 'presencial', false, 6)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'pintura-e-acabamentos';
insert into public.service_categories (name, slug, sort) values ('Hidráulica e manutenção', 'hidraulica-e-manutencao', 4);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Encanador', 'encanador', 'presencial', true, 1),
  ('Bombeiro hidráulico', 'bombeiro-hidraulico', 'presencial', false, 2),
  ('Caça-vazamentos', 'caca-vazamentos', 'presencial', false, 3),
  ('Desentupidor', 'desentupidor', 'presencial', false, 4),
  ('Limpador de caixa d’água', 'limpador-de-caixa-dagua', 'presencial', false, 5),
  ('Instalador de filtros', 'instalador-de-filtros', 'presencial', false, 6),
  ('Marido de aluguel', 'marido-de-aluguel', 'presencial', false, 7)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'hidraulica-e-manutencao';
insert into public.service_categories (name, slug, sort) values ('Elétrica e climatização', 'eletrica-e-climatizacao', 5);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Eletricista', 'eletricista', 'presencial', true, 1),
  ('Técnico de ar-condicionado', 'tecnico-de-ar-condicionado', 'presencial', true, 2),
  ('Técnico de refrigeração', 'tecnico-de-refrigeracao', 'presencial', false, 3),
  ('Instalador de energia solar', 'instalador-de-energia-solar', 'presencial', false, 4),
  ('Instalador de ventilador', 'instalador-de-ventilador', 'presencial', false, 5)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'eletrica-e-climatizacao';
insert into public.service_categories (name, slug, sort) values ('Portas, janelas e segurança', 'portas-janelas-e-seguranca', 6);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Serralheiro', 'serralheiro', 'presencial', false, 1),
  ('Soldador', 'soldador', 'presencial', false, 2),
  ('Vidraceiro', 'vidraceiro', 'presencial', false, 3),
  ('Chaveiro', 'chaveiro', 'presencial', true, 4),
  ('Instalador de esquadrias', 'instalador-de-esquadrias', 'presencial', false, 5),
  ('Técnico de portão eletrônico', 'tecnico-de-portao-eletronico', 'presencial', false, 6),
  ('Instalador de câmeras, alarmes e interfone', 'instalador-de-cameras-alarmes-e-interfone', 'presencial', false, 7)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'portas-janelas-e-seguranca';
insert into public.service_categories (name, slug, sort) values ('Piscina, jardim e área externa', 'piscina-jardim-e-area-externa', 7);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Piscineiro', 'piscineiro', 'presencial', false, 1),
  ('Instalador de piscinas', 'instalador-de-piscinas', 'presencial', false, 2),
  ('Jardineiro', 'jardineiro', 'presencial', false, 3),
  ('Paisagista', 'paisagista', 'presencial', false, 4),
  ('Podador de árvores', 'podador-de-arvores', 'presencial', false, 5),
  ('Roçador', 'rocador', 'presencial', false, 6),
  ('Operador de lavagem de alta pressão', 'operador-de-lavagem-de-alta-pressao', 'presencial', false, 7)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'piscina-jardim-e-area-externa';
insert into public.service_categories (name, slug, sort) values ('Limpeza e conservação', 'limpeza-e-conservacao', 8);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Diarista', 'diarista', 'presencial', false, 1),
  ('Faxineiro', 'faxineiro', 'presencial', false, 2),
  ('Limpador pós-obra', 'limpador-pos-obra', 'presencial', false, 3),
  ('Limpador de vidros', 'limpador-de-vidros', 'presencial', false, 4),
  ('Higienizador de sofás e colchões', 'higienizador-de-sofas-e-colchoes', 'presencial', false, 5),
  ('Dedetizador', 'dedetizador', 'presencial', false, 6),
  ('Passadeira', 'passadeira', 'presencial', false, 7),
  ('Organizador residencial', 'organizador-residencial', 'presencial', false, 8)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'limpeza-e-conservacao';
insert into public.service_categories (name, slug, sort) values ('Tecnologia e eletrônicos', 'tecnologia-e-eletronicos', 9);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Técnico de TI', 'tecnico-de-ti', 'ambos', false, 1),
  ('Técnico de computadores', 'tecnico-de-computadores', 'presencial', false, 2),
  ('Técnico de celulares', 'tecnico-de-celulares', 'presencial', false, 3),
  ('Técnico de impressoras', 'tecnico-de-impressoras', 'presencial', false, 4),
  ('Instalador de Wi-Fi e redes', 'instalador-de-wi-fi-e-redes', 'presencial', false, 5),
  ('Técnico de TV', 'tecnico-de-tv', 'presencial', false, 6),
  ('Suporte remoto', 'suporte-remoto', 'online', false, 7),
  ('Desenvolvedor', 'desenvolvedor', 'online', false, 8),
  ('Web designer', 'web-designer', 'online', false, 9)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'tecnologia-e-eletronicos';
insert into public.service_categories (name, slug, sort) values ('Eletrodomésticos', 'eletrodomesticos', 10);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Técnico de geladeira e freezer', 'tecnico-de-geladeira-e-freezer', 'presencial', false, 1),
  ('Técnico de máquina de lavar', 'tecnico-de-maquina-de-lavar', 'presencial', false, 2),
  ('Técnico de fogão e forno', 'tecnico-de-fogao-e-forno', 'presencial', false, 3),
  ('Técnico de micro-ondas', 'tecnico-de-micro-ondas', 'presencial', false, 4),
  ('Técnico de pequenos eletrodomésticos', 'tecnico-de-pequenos-eletrodomesticos', 'presencial', false, 5)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'eletrodomesticos';
insert into public.service_categories (name, slug, sort) values ('Automotivo', 'automotivo', 11);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Mecânico', 'mecanico', 'presencial', false, 1),
  ('Eletricista automotivo', 'eletricista-automotivo', 'presencial', false, 2),
  ('Borracharia móvel', 'borracharia-movel', 'presencial', false, 3),
  ('Guincho', 'guincho', 'presencial', false, 4),
  ('Chaveiro automotivo', 'chaveiro-automotivo', 'presencial', false, 5),
  ('Funileiro', 'funileiro', 'presencial', false, 6),
  ('Pintor automotivo', 'pintor-automotivo', 'presencial', false, 7),
  ('Instalador de som automotivo', 'instalador-de-som-automotivo', 'presencial', false, 8),
  ('Detalhador automotivo', 'detalhador-automotivo', 'presencial', false, 9)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'automotivo';
insert into public.service_categories (name, slug, sort) values ('Transporte e entregas', 'transporte-e-entregas', 12);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Frete', 'frete', 'presencial', false, 1),
  ('Carreto', 'carreto', 'presencial', false, 2),
  ('Mudança residencial', 'mudanca-residencial', 'presencial', false, 3),
  ('Ajudante de mudança', 'ajudante-de-mudanca', 'presencial', false, 4),
  ('Motoboy', 'motoboy', 'presencial', false, 5),
  ('Entregador', 'entregador', 'presencial', false, 6)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'transporte-e-entregas';
insert into public.service_categories (name, slug, sort) values ('Beleza e cuidados pessoais', 'beleza-e-cuidados-pessoais', 13);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Cabeleireiro', 'cabeleireiro', 'presencial', false, 1),
  ('Barbeiro', 'barbeiro', 'presencial', false, 2),
  ('Manicure', 'manicure', 'presencial', false, 3),
  ('Pedicure', 'pedicure', 'presencial', false, 4),
  ('Maquiador', 'maquiador', 'presencial', false, 5),
  ('Designer de sobrancelhas', 'designer-de-sobrancelhas', 'presencial', false, 6),
  ('Depilador', 'depilador', 'presencial', false, 7)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'beleza-e-cuidados-pessoais';
insert into public.service_categories (name, slug, sort) values ('Pets', 'pets', 14);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Banho e tosa', 'banho-e-tosa', 'presencial', false, 1),
  ('Passeador de cães', 'passeador-de-caes', 'presencial', false, 2),
  ('Cuidador de animais', 'cuidador-de-animais', 'presencial', false, 3),
  ('Adestrador', 'adestrador', 'presencial', false, 4),
  ('Transporte pet', 'transporte-pet', 'presencial', false, 5)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'pets';
insert into public.service_categories (name, slug, sort) values ('Eventos e alimentação', 'eventos-e-alimentacao', 15);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Fotógrafo', 'fotografo', 'presencial', false, 1),
  ('Videomaker', 'videomaker', 'presencial', false, 2),
  ('DJ', 'dj', 'presencial', false, 3),
  ('Decorador de festas', 'decorador-de-festas', 'presencial', false, 4),
  ('Garçom', 'garcom', 'presencial', false, 5),
  ('Churrasqueiro', 'churrasqueiro', 'presencial', false, 6),
  ('Cozinheiro', 'cozinheiro', 'presencial', false, 7),
  ('Confeiteiro', 'confeiteiro', 'presencial', false, 8),
  ('Buffet', 'buffet', 'presencial', false, 9),
  ('Locador de mesas e cadeiras', 'locador-de-mesas-e-cadeiras', 'presencial', false, 10),
  ('Técnico de som e iluminação', 'tecnico-de-som-e-iluminacao', 'presencial', false, 11)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'eventos-e-alimentacao';
insert into public.service_categories (name, slug, sort) values ('Aulas e serviços profissionais', 'aulas-e-servicos-profissionais', 16);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Professor particular', 'professor-particular', 'ambos', false, 1),
  ('Professor de idiomas', 'professor-de-idiomas', 'ambos', false, 2),
  ('Instrutor de música', 'instrutor-de-musica', 'ambos', false, 3),
  ('Tradutor', 'tradutor', 'online', false, 4),
  ('Revisor', 'revisor', 'online', false, 5),
  ('Designer gráfico', 'designer-grafico', 'online', false, 6),
  ('Social media', 'social-media', 'online', false, 7),
  ('Assistente virtual', 'assistente-virtual', 'online', false, 8),
  ('Contador', 'contador', 'ambos', false, 9)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'aulas-e-servicos-profissionais';
insert into public.service_categories (name, slug, sort) values ('Confecção e consertos', 'confeccao-e-consertos', 17);
insert into public.services (category_id, name, slug, mode, urgent_pilot, sort) select c.id, v.* from public.service_categories c, (values
  ('Costureira', 'costureira', 'presencial', false, 1),
  ('Alfaiate', 'alfaiate', 'presencial', false, 2),
  ('Ajuste de roupas', 'ajuste-de-roupas', 'presencial', false, 3),
  ('Sapateiro', 'sapateiro', 'presencial', false, 4),
  ('Bordadeira', 'bordadeira', 'presencial', false, 5)) as v(name, slug, mode, urgent_pilot, sort) where c.slug = 'confeccao-e-consertos';

insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['vazamento', 'cano', 'encanamento', 'torneira', 'registro', 'descarga', 'hidraulica', 'cano furado', 'agua vazando', 'conserto de cano']) t where s.slug = 'encanador' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['vazamento', 'infiltracao', 'caca vazamento', 'vazamento oculto', 'conta de agua alta']) t where s.slug = 'caca-vazamentos' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['entupimento', 'pia entupida', 'vaso entupido', 'esgoto', 'ralo entupido', 'desentupir']) t where s.slug = 'desentupidor' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['tomada', 'disjuntor', 'curto', 'curto circuito', 'fiacao', 'chuveiro queimado', 'queda de energia', 'instalacao eletrica', 'quadro de luz', 'luz']) t where s.slug = 'eletricista' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['chave', 'fechadura', 'porta trancada', 'trancado', 'copia de chave', 'abrir porta', 'perdi a chave']) t where s.slug = 'chaveiro' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['chave de carro', 'chave codificada', 'carro trancado']) t where s.slug = 'chaveiro-automotivo' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['ar condicionado', 'ar-condicionado', 'split', 'instalar ar', 'limpeza de ar', 'ar pingando', 'climatizacao', 'manutencao de ar']) t where s.slug = 'tecnico-de-ar-condicionado' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['refrigeracao', 'camara fria']) t where s.slug = 'tecnico-de-refrigeracao' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['limpeza de piscina', 'limpar piscina', 'piscina verde', 'tratamento de piscina', 'piscina']) t where s.slug = 'piscineiro' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['t.i.', 'ti', 'informatica', 'suporte tecnico']) t where s.slug = 'tecnico-de-ti' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['formatar computador', 'formatacao', 'formatar', 'computador', 'pc', 'notebook', 'computador lento', 'conserto de notebook']) t where s.slug = 'tecnico-de-computadores' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['celular', 'tela quebrada', 'troca de tela', 'smartphone']) t where s.slug = 'tecnico-de-celulares' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['wifi', 'internet', 'roteador', 'rede']) t where s.slug = 'instalador-de-wi-fi-e-redes' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['suporte online', 'ajuda no computador']) t where s.slug = 'suporte-remoto' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['faxina', 'limpeza de casa', 'limpeza']) t where s.slug = 'diarista' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['faxina', 'limpeza']) t where s.slug = 'faxineiro' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['obra', 'reforma', 'construcao', 'muro']) t where s.slug = 'pedreiro' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['pintura', 'pintar parede', 'pintar casa']) t where s.slug = 'pintor-residencial' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['pequenos reparos', 'faz tudo', 'reparos']) t where s.slug = 'marido-de-aluguel' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['montar movel', 'montagem de moveis', 'montar guarda roupa']) t where s.slug = 'montador-de-moveis' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['jardim', 'cortar grama', 'grama']) t where s.slug = 'jardineiro' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['rocada', 'terreno sujo', 'limpar terreno']) t where s.slug = 'rocador' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['dedetizacao', 'barata', 'cupim', 'pragas']) t where s.slug = 'dedetizador' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['carro', 'oficina', 'motor']) t where s.slug = 'mecanico' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['reboque', 'carro quebrado']) t where s.slug = 'guincho' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['pneu furado', 'pneu', 'borracheiro']) t where s.slug = 'borracharia-movel' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['transporte', 'carreto']) t where s.slug = 'frete' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['mudanca']) t where s.slug = 'mudanca-residencial' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['geladeira', 'freezer', 'geladeira nao gela']) t where s.slug = 'tecnico-de-geladeira-e-freezer' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['maquina de lavar', 'lavadora']) t where s.slug = 'tecnico-de-maquina-de-lavar' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['caixa dagua', 'caixa d agua', 'limpeza de caixa']) t where s.slug = 'limpador-de-caixa-dagua' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['pet shop', 'tosa', 'banho em cachorro']) t where s.slug = 'banho-e-tosa' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['aula particular', 'reforco escolar', 'aulas']) t where s.slug = 'professor-particular' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['contabilidade', 'imposto de renda', 'mei']) t where s.slug = 'contador' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['costura', 'barra de calca']) t where s.slug = 'costureira' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['portao', 'portao eletronico', 'motor de portao']) t where s.slug = 'tecnico-de-portao-eletronico' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['camera', 'cftv', 'alarme', 'interfone']) t where s.slug = 'instalador-de-cameras-alarmes-e-interfone' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['vidro', 'box de banheiro', 'vidro quebrado']) t where s.slug = 'vidraceiro' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['grade', 'portao de ferro', 'serralheria']) t where s.slug = 'serralheiro' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['gesso', 'sanca']) t where s.slug = 'gesseiro' on conflict do nothing;
insert into public.service_synonyms (service_id, term) select s.id, t from public.services s, unnest(array['placa solar', 'energia solar', 'painel solar']) t where s.slug = 'instalador-de-energia-solar' on conflict do nothing;


-- ===== 20261125000500_hoje_todos_servicos.sql =====
-- Resolve Aqui · "Preciso para hoje" passa a valer para todos os serviços
-- feitos no local (presencial ou ambos). Serviços só online ficam de fora,
-- porque não faz sentido falar em bairro para eles.
-- A coluna mantém o nome urgent_pilot por compatibilidade.

alter table public.services alter column urgent_pilot set default true;
update public.services set urgent_pilot = (mode <> 'online') where urgent_pilot is distinct from (mode <> 'online');

-- Serviço só online nunca entra no "Preciso para hoje". Os demais entram por
-- padrão, e o administrador ainda pode tirar algum (urgent_pilot = false).
create or replace function public.services_urgent_by_mode() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.mode = 'online' then new.urgent_pilot := false; end if;
  return new;
end $$;

create trigger services_urgent_by_mode before insert or update of mode, urgent_pilot on public.services
  for each row execute function public.services_urgent_by_mode();

-- Busca geral por categoria (cards de categoria da página inicial).
drop function if exists public.search_providers(text, text, text, text, boolean, boolean, integer, integer);
create or replace function public.search_providers(
  p_q text default null,
  p_service_slug text default null,
  p_city_slug text default null,
  p_neighborhood_slug text default null,
  p_online boolean default false,
  p_today boolean default false,
  p_limit integer default 20,
  p_offset integer default 0,
  p_category_slug text default null
)
returns table (
  id uuid, slug text, display_name text, photo_path text, main_service text,
  area_label text, serves_online boolean, available_today boolean, total_count bigint,
  main_category text
)
language sql stable set search_path = '' as $$
  with q as (select nullif(public.normalize_text(p_q), '') as qn),
  matched as (select m.service_id from public.query_service_ids(p_q) m),
  city as (select c.id from public.cities c where c.slug = p_city_slug),
  nb as (
    select n.id, n.city_id from public.neighborhoods n join public.cities c on c.id = n.city_id
     where n.slug = p_neighborhood_slug and (p_city_slug is null or c.slug = p_city_slug)
  ),
  svc as (select s.id from public.services s where s.slug = p_service_slug),
  cat as (select s.id from public.services s join public.service_categories sc on sc.id = s.category_id where sc.slug = p_category_slug),
  base as (
    select p.*,
      exists (select 1 from public.availability_today a
               where a.provider_id = p.id and a.expires_at > now()) as avail
      from public.provider_profiles p
     where p.status = 'published'
       and (p_service_slug is null
            or exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id = (select id from svc)))
       and (p_category_slug is null
            or exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id in (select id from cat)))
       and ((select qn from q) is null
            or p.name_norm like '%' || (select qn from q) || '%'
            or exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id in (select service_id from matched)))
       and (not coalesce(p_online, false) or p.serves_online)
       -- a área escolhida define onde o perfil aparece (endereço não conta)
       and (p.serves_online or p.serves_whole_city
            or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id))
       and (coalesce(p_online, false) or p_city_slug is null or p.city_id = (select id from city))
       and (coalesce(p_online, false) or p_neighborhood_slug is null
            or (p.serves_whole_city and p.city_id = (select city_id from nb))
            or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = (select id from nb)))
       and (not coalesce(p_today, false) or exists (
              select 1 from public.availability_today a
               where a.provider_id = p.id and a.expires_at > now()
                 and (p_service_slug is null or (select id from svc) = any (a.service_ids))
                 and (p_neighborhood_slug is null or a.whole_city or (select id from nb) = any (a.neighborhood_ids))))
  )
  select b.id, b.slug, b.display_name, b.photo_path, ms.name,
         public.provider_area_label(b.id), b.serves_online, b.avail, count(*) over (),
         mc.slug
    from base b
    left join public.services ms on ms.id = b.main_service_id
    left join public.service_categories mc on mc.id = ms.category_id
   order by b.avail desc, b.published_at desc nulls last, b.id
   limit least(coalesce(p_limit, 20), 50) offset greatest(coalesce(p_offset, 0), 0)
$$;
grant execute on function public.search_providers(text, text, text, text, boolean, boolean, integer, integer, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Bairro opcional no "Preciso para hoje" (padrão: Todos os bairros).
-- Sem bairro, vale a cidade: entra quem confirmou para a cidade inteira e
-- quem confirmou bairros dessa cidade. Com bairro, vale a área do dia.
-- ---------------------------------------------------------------------------
create or replace function public.urgent_match_area(p_provider uuid, p_service_id integer, p_city_id smallint, p_neighborhood_id integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.provider_profiles p
      join public.availability_today a on a.provider_id = p.id
      join public.services s on s.id = p_service_id and s.urgent_pilot and s.active
      join public.cities c on c.id = p_city_id and c.is_pilot
      left join public.neighborhoods n on n.id = p_neighborhood_id
     where p.id = p_provider
       and p.status = 'published'
       and a.expires_at > now()
       and p_service_id = any (a.service_ids)
       and exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id = p_service_id)
       and a.city_id = c.id and p.city_id = c.id
       and (p_neighborhood_id is null
            or (n.city_id = c.id
                and (a.whole_city or n.id = any (a.neighborhood_ids))
                and (p.serves_whole_city or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = n.id))))
  )
$$;

-- Mantém a assinatura antiga (com bairro obrigatório) apontando para a nova regra.
create or replace function public.urgent_match(p_provider uuid, p_service_id integer, p_neighborhood_id integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.urgent_match_area(p_provider, p_service_id, n.city_id, p_neighborhood_id)
    from public.neighborhoods n where n.id = p_neighborhood_id
$$;

-- Cidade do piloto (para quando a busca não informa cidade nem bairro).
create or replace function public.pilot_city_id() returns smallint
language sql stable set search_path = '' as $$
  select id from public.cities where is_pilot and active order by id limit 1
$$;

drop function if exists public.urgent_search(text, integer);
create or replace function public.urgent_search(p_service_slug text, p_neighborhood_id integer default null, p_city_slug text default null)
returns table (id uuid, slug text, display_name text, photo_path text, service_name text, area_label text)
language sql stable set search_path = '' as $$
  with c as (
    select coalesce((select n.city_id from public.neighborhoods n where n.id = p_neighborhood_id),
                    (select ci.id from public.cities ci where ci.slug = p_city_slug),
                    public.pilot_city_id()) as id
  )
  select p.id, p.slug, p.display_name, p.photo_path, s.name, public.availability_area_label(p.id)
    from public.provider_profiles p
    join public.availability_today a on a.provider_id = p.id
    join public.services s on s.slug = p_service_slug
   where public.urgent_match_area(p.id, s.id, (select id from c), p_neighborhood_id)
   order by a.whole_city desc, a.started_at desc, p.id
   limit 50
$$;
grant execute on function public.urgent_search(text, integer, text) to anon, authenticated;

drop function if exists public.contact_target_urgent(uuid, integer, integer);
create or replace function public.contact_target_urgent(p_provider uuid, p_service_id integer, p_neighborhood_id integer default null, p_city_id smallint default null)
returns table (whatsapp text, service_name text, neighborhood_name text, city_name text)
language sql stable security definer set search_path = '' as $$
  with c as (
    select coalesce((select n.city_id from public.neighborhoods n where n.id = p_neighborhood_id), p_city_id, public.pilot_city_id()) as id
  )
  select pp.whatsapp, s.name, (select n.name from public.neighborhoods n where n.id = p_neighborhood_id), ci.name
    from public.provider_private pp
    join public.services s on s.id = p_service_id
    join public.cities ci on ci.id = (select id from c)
   where pp.provider_id = p_provider and pp.whatsapp is not null
     and public.urgent_match_area(p_provider, p_service_id, ci.id, p_neighborhood_id)
$$;
revoke execute on function public.contact_target_urgent(uuid, integer, integer, smallint) from public, anon, authenticated;
grant execute on function public.contact_target_urgent(uuid, integer, integer, smallint) to service_role;


-- ===== 20261125000600_paineis.sql =====
-- Resolve Aqui · painéis do prestador e da administração (migração aditiva)
-- Não altera nem apaga registros existentes. Acrescenta:
--   1. estado da cobertura de cada perfil (cidade inteira, bairros, online ou pendente);
--   2. revalidação do "Atendo hoje" quando a cobertura habitual ou os serviços mudam;
--   3. regra do "Preciso para hoje" exigindo cobertura confirmada também na busca pela cidade inteira;
--   4. consultas da administração com os mesmos critérios para indicadores e listas;
--   5. histórico de moderação com o responsável.

-- ---------------------------------------------------------------------------
-- 1. Cobertura declarada
-- ---------------------------------------------------------------------------
create or replace function public.provider_coverage(p_provider uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
           when p.serves_whole_city then 'cidade'
           when exists (select 1 from public.provider_areas pa where pa.provider_id = p.id) then 'bairros'
           when p.serves_online and exists (select 1 from public.provider_services ps join public.services s on s.id = ps.service_id
                                             where ps.provider_id = p.id and s.mode in ('online', 'ambos')) then 'online'
           else 'pendente'
         end
    from public.provider_profiles p where p.id = p_provider
$$;
grant execute on function public.provider_coverage(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. "Atendo hoje" acompanha a cobertura habitual e os serviços
--    Mantém o que continua válido; remove a disponibilidade se nada sobrar.
-- ---------------------------------------------------------------------------
create or replace function public.revalidate_my_available_today()
returns text language plpgsql security definer set search_path = '' as $$
declare
  p public.provider_profiles;
  a public.availability_today;
  svc integer[];
  nbs integer[];
  whole boolean;
begin
  select * into p from public.provider_profiles where id = auth.uid();
  if not found then return 'sem_perfil'; end if;
  select * into a from public.availability_today where provider_id = p.id and expires_at > now();
  if not found then
    delete from public.availability_today where provider_id = p.id;  -- limpa registro vencido
    return 'inativa';
  end if;
  if p.status <> 'published' or p.city_id is distinct from a.city_id then
    delete from public.availability_today where provider_id = p.id;
    return 'removida';
  end if;

  select coalesce(array_agg(x order by x), '{}') into svc
    from unnest(a.service_ids) x
   where exists (select 1 from public.provider_services ps join public.services s on s.id = ps.service_id
                  where ps.provider_id = p.id and ps.service_id = x and s.active and s.mode in ('presencial', 'ambos'));

  if p.serves_whole_city then
    whole := a.whole_city;
    select coalesce(array_agg(x order by x), '{}') into nbs
      from unnest(a.neighborhood_ids) x
     where exists (select 1 from public.neighborhoods n where n.id = x and n.city_id = p.city_id);
  else
    whole := false;
    select coalesce(array_agg(pa.neighborhood_id order by pa.neighborhood_id), '{}') into nbs
      from public.provider_areas pa
     where pa.provider_id = p.id and (a.whole_city or pa.neighborhood_id = any (a.neighborhood_ids));
  end if;

  if cardinality(svc) = 0 or (not whole and cardinality(nbs) = 0) then
    delete from public.availability_today where provider_id = p.id;
    return 'removida';
  end if;
  if svc = a.service_ids and whole = a.whole_city and nbs = (select coalesce(array_agg(x order by x), '{}') from unnest(a.neighborhood_ids) x) then
    return 'mantida';
  end if;
  update public.availability_today set service_ids = svc, whole_city = whole, neighborhood_ids = nbs where provider_id = p.id;
  return 'ajustada';
end $$;
revoke execute on function public.revalidate_my_available_today() from public, anon;
grant execute on function public.revalidate_my_available_today() to authenticated;

-- ---------------------------------------------------------------------------
-- 3. "Preciso para hoje": a área do dia precisa caber na cobertura confirmada,
--    inclusive quando a busca é pela cidade inteira (sem bairro).
-- ---------------------------------------------------------------------------
create or replace function public.urgent_match_area(p_provider uuid, p_service_id integer, p_city_id smallint, p_neighborhood_id integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.provider_profiles p
      join public.availability_today a on a.provider_id = p.id
      join public.services s on s.id = p_service_id and s.urgent_pilot and s.active
      join public.cities c on c.id = p_city_id and c.is_pilot
      left join public.neighborhoods n on n.id = p_neighborhood_id
     where p.id = p_provider
       and p.status = 'published'
       and a.expires_at > now()
       and p_service_id = any (a.service_ids)
       and exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id = p_service_id)
       and a.city_id = c.id and p.city_id = c.id
       and (p.serves_whole_city
            or exists (select 1 from public.provider_areas pa
                        where pa.provider_id = p.id and (a.whole_city or pa.neighborhood_id = any (a.neighborhood_ids))))
       and (p_neighborhood_id is null
            or (n.city_id = c.id
                and (a.whole_city or n.id = any (a.neighborhood_ids))
                and (p.serves_whole_city or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = n.id))))
  )
$$;

-- ---------------------------------------------------------------------------
-- 4. Administração: uma base única para indicadores, listas e cobertura
-- ---------------------------------------------------------------------------
create or replace function public.admin_provider_base(p_city_id smallint default null)
returns table (
  id uuid, slug text, display_name text, status public.provider_status, city_id smallint,
  coverage text, area_pending boolean, available_today boolean,
  category_ids integer[], today_category_ids integer[], updated_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  return query
  with prof as (
    select p.*, public.provider_coverage(p.id) as cov,
           (pv.ref_street is not null or pv.ref_cep is not null) as has_ref
      from public.provider_profiles p
      left join public.provider_private pv on pv.provider_id = p.id
      left join public.cities ci on ci.id = p_city_id
     where p_city_id is null
        or p.city_id = p_city_id
        or (p.city_id is null and public.normalize_text(pv.ref_city) = ci.name_norm)
  ),
  today as (
    -- serviços com disponibilidade vigente e ainda válidos para o perfil
    select pr.id as provider_id, s.id as service_id, s.category_id
      from prof pr
      join public.availability_today a on a.provider_id = pr.id
      join public.services s on s.id = any (a.service_ids)
     where pr.status = 'published'
       and pr.cov in ('cidade', 'bairros')
       and a.expires_at > now()
       and a.city_id = pr.city_id
       and s.active and s.mode in ('presencial', 'ambos')
       and exists (select 1 from public.provider_services ps where ps.provider_id = pr.id and ps.service_id = s.id)
       and (pr.serves_whole_city
            or exists (select 1 from public.provider_areas pa
                        where pa.provider_id = pr.id and (a.whole_city or pa.neighborhood_id = any (a.neighborhood_ids))))
  )
  select pr.id, pr.slug, pr.display_name, pr.status, pr.city_id,
         pr.cov,
         (pr.cov = 'pendente' and pr.has_ref and pr.status <> 'draft'),
         exists (select 1 from today t where t.provider_id = pr.id),
         coalesce((select array_agg(distinct s.category_id) from public.provider_services ps
                    join public.services s on s.id = ps.service_id
                   where ps.provider_id = pr.id and s.active), '{}'),
         coalesce((select array_agg(distinct t.category_id) from today t where t.provider_id = pr.id), '{}'),
         pr.updated_at
    from prof pr;
end $$;

create or replace function public.admin_city_id(p_city_slug text)
returns smallint language sql stable set search_path = '' as $$
  select id from public.cities where slug = p_city_slug
$$;

create or replace function public.admin_providers(
  p_city_slug text default null,
  p_q text default null,
  p_status text default null,
  p_category_slug text default null,
  p_coverage text default null,
  p_today boolean default false,
  p_area_pending boolean default false,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid, slug text, display_name text, status public.provider_status, coverage text,
  area_pending boolean, available_today boolean, area_label text, categories text, updated_at timestamptz, total_count bigint
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare cat_id integer; qn text := nullif(public.normalize_text(p_q), '');
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  select c.id into cat_id from public.service_categories c where c.slug = p_category_slug;
  if p_category_slug is not null and cat_id is null then cat_id := -1; end if;
  return query
  select b.id, b.slug, b.display_name, b.status, b.coverage, b.area_pending, b.available_today,
         public.provider_area_label(b.id),
         (select string_agg(c.name, ', ' order by c.sort) from public.service_categories c where c.id = any (b.category_ids)),
         b.updated_at, count(*) over ()
    from public.admin_provider_base(public.admin_city_id(p_city_slug)) b
   where (p_city_slug is null or public.admin_city_id(p_city_slug) is not null)
     and (p_status is null or b.status::text = p_status)
     and (qn is null or public.normalize_text(b.display_name) like '%' || qn || '%')
     and (cat_id is null or cat_id = any (b.category_ids))
     and (p_coverage is null or b.coverage = p_coverage)
     and (not coalesce(p_area_pending, false) or b.area_pending)
     -- "Atende hoje" com categoria: disponível hoje em um serviço dessa categoria
     and (not coalesce(p_today, false) or (b.available_today and (cat_id is null or cat_id = any (b.today_category_ids))))
   order by b.updated_at desc, b.id
   limit least(coalesce(p_limit, 50), 200) offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.admin_category_coverage(p_city_slug text default null)
returns table (category_id integer, name text, slug text, active boolean, published bigint, available_today bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  return query
  with b as (select * from public.admin_provider_base(public.admin_city_id(p_city_slug))
              where p_city_slug is null or public.admin_city_id(p_city_slug) is not null)
  select c.id, c.name, c.slug, c.active,
         (select count(*) from b where b.status = 'published' and c.id = any (b.category_ids)),
         (select count(*) from b where b.available_today and c.id = any (b.today_category_ids))
    from public.service_categories c
   order by c.sort, c.id;
end $$;

create or replace function public.admin_open_reports(p_city_slug text default null)
returns bigint language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  return (select count(*) from public.reports r join public.provider_profiles p on p.id = r.provider_id
           where r.status = 'aberta' and (p_city_slug is null or p.city_id = public.admin_city_id(p_city_slug)));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Histórico com responsável e alvo legível
-- ---------------------------------------------------------------------------
create or replace function public.admin_moderation_log(p_limit integer default 150, p_target text default null)
returns table (id bigint, action text, target_type text, target_id text, target_name text, note text, actor_email text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  return query
  select l.id, l.action, l.target_type, l.target_id,
         case l.target_type
           when 'provider' then (select nullif(p.display_name, '') from public.provider_profiles p where p.id::text = l.target_id)
           when 'services' then (select s.name from public.services s where s.id::text = l.target_id)
           when 'service_categories' then (select c.name from public.service_categories c where c.id::text = l.target_id)
           else null end,
         l.note, (select u.email::text from auth.users u where u.id = l.actor_id), l.created_at
    from public.moderation_log l
   where p_target is null or l.target_id = p_target
   order by l.id desc
   limit least(coalesce(p_limit, 150), 500);
end $$;

revoke execute on function public.admin_provider_base(smallint) from public, anon;
revoke execute on function public.admin_providers(text, text, text, text, text, boolean, boolean, integer, integer) from public, anon;
revoke execute on function public.admin_category_coverage(text) from public, anon;
revoke execute on function public.admin_open_reports(text) from public, anon;
revoke execute on function public.admin_moderation_log(integer, text) from public, anon;
grant execute on function public.admin_provider_base(smallint) to authenticated;
grant execute on function public.admin_providers(text, text, text, text, text, boolean, boolean, integer, integer) to authenticated;
grant execute on function public.admin_category_coverage(text) to authenticated;
grant execute on function public.admin_open_reports(text) to authenticated;
grant execute on function public.admin_moderation_log(integer, text) to authenticated;

-- Histórico do catálogo também registra a elegibilidade para "Preciso para hoje".
create or replace function public.log_catalog_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare rec jsonb := to_jsonb(coalesce(new, old));
begin
  if auth.uid() is not null then
    insert into public.moderation_log(actor_id, action, target_type, target_id, note)
    values (auth.uid(), lower(tg_op), tg_table_name, rec->>'id',
            coalesce(rec->>'name', rec->>'term', rec->>'key', '') ||
            case when tg_op = 'UPDATE' and (to_jsonb(old)->>'active') is distinct from (to_jsonb(new)->>'active')
                 then ' (ativo: ' || (to_jsonb(new)->>'active') || ')' else '' end ||
            case when tg_op = 'UPDATE' and (to_jsonb(old)->>'urgent_pilot') is distinct from (to_jsonb(new)->>'urgent_pilot')
                 then ' (Preciso para hoje: ' || (to_jsonb(new)->>'urgent_pilot') || ')' else '' end);
  end if;
  return coalesce(new, old);
end $$;


-- ===== 20261125000700_vagas.sql =====
-- Resolve Aqui · vagas de emprego e currículos (migração aditiva)
-- Não altera dados existentes. Acrescenta:
--   1. vagas publicadas por qualquer conta (empresa ou pessoa), com prazo de 30 dias;
--   2. candidaturas com currículo em PDF num bucket PRIVADO;
--   3. denúncias de vagas e remoção pela moderação;
--   4. limpeza dos currículos 90 dias depois que a vaga encerra (LGPD: guardar só o necessário).
-- Quem vê o currículo: somente o candidato e quem publicou a vaga. Nem a administração tem acesso.

-- ---------------------------------------------------------------------------
-- 1. Vagas
-- ---------------------------------------------------------------------------
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  poster_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 100),
  company_name text not null check (char_length(company_name) between 2 and 100),
  description text not null check (char_length(description) between 20 and 4000),
  requirements text check (char_length(requirements) <= 2000),
  employment_type text not null check (employment_type in ('clt', 'pj', 'temporario', 'estagio', 'freelance', 'diaria')),
  work_mode text not null check (work_mode in ('presencial', 'hibrido', 'remoto')),
  city_id smallint not null references public.cities(id),
  neighborhood_id integer references public.neighborhoods(id),
  salary_text text check (char_length(salary_text) <= 80),
  openings smallint not null default 1 check (openings between 1 and 99),
  status text not null default 'aberta' check (status in ('aberta', 'encerrada', 'removida')),
  expires_at timestamptz not null default now() + interval '30 days',
  closed_at timestamptz,
  removed_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search_norm text generated always as (public.normalize_text(title || ' ' || company_name)) stored
);
create index jobs_open_idx on public.jobs(status, expires_at desc);
create index jobs_poster_idx on public.jobs(poster_id);
create index jobs_search_trgm on public.jobs using gin (search_norm extensions.gin_trgm_ops);
create trigger jobs_touch before update on public.jobs for each row execute function public.touch_updated_at();

-- Bairro precisa ser da cidade da vaga.
create or replace function public.jobs_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.neighborhood_id is not null
     and not exists (select 1 from public.neighborhoods n where n.id = new.neighborhood_id and n.city_id = new.city_id) then
    raise exception 'Bairro fora da cidade da vaga' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' then
    if (select count(*) from public.jobs where poster_id = new.poster_id and created_at > now() - interval '1 day') >= 5 then
      raise exception 'Limite diário de vagas atingido' using errcode = '54000';
    end if;
    if (select count(*) from public.jobs where poster_id = new.poster_id and status = 'aberta' and expires_at > now()) >= 20 then
      raise exception 'Você já tem 20 vagas abertas. Encerre alguma para publicar outra.' using errcode = '54000';
    end if;
  end if;
  return new;
end $$;
create trigger jobs_check before insert or update on public.jobs for each row execute function public.jobs_check();

-- ---------------------------------------------------------------------------
-- 2. Candidaturas
-- ---------------------------------------------------------------------------
create table public.job_applications (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id) on delete cascade,
  applicant_id uuid not null references auth.users(id) on delete cascade,
  full_name text not null check (char_length(full_name) between 3 and 100),
  email text not null check (char_length(email) between 5 and 160),
  phone text check (phone ~ '^[0-9]{10,11}$'),
  message text check (char_length(message) <= 1500),
  resume_path text not null unique,
  resume_filename text not null check (char_length(resume_filename) <= 120),
  resume_size integer not null check (resume_size between 1 and 4194304),
  consent_at timestamptz not null,
  status text not null default 'recebida' check (status in ('recebida', 'vista', 'em_contato', 'nao_selecionada')),
  status_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (job_id, applicant_id)
);
create index job_applications_applicant_idx on public.job_applications(applicant_id);

create or replace function public.job_applications_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare j public.jobs;
begin
  if tg_op = 'INSERT' then
    select * into j from public.jobs where id = new.job_id;
    if not found or j.status <> 'aberta' or j.expires_at <= now() then
      raise exception 'Esta vaga não está mais recebendo currículos' using errcode = '23514';
    end if;
    if j.poster_id = new.applicant_id then
      raise exception 'Você não pode se candidatar à própria vaga' using errcode = '23514';
    end if;
    if split_part(new.resume_path, '/', 1) <> new.applicant_id::text then
      raise exception 'Arquivo de currículo inválido' using errcode = '42501';
    end if;
    if (select count(*) from public.job_applications where applicant_id = new.applicant_id and created_at > now() - interval '1 day') >= 20 then
      raise exception 'Limite diário de candidaturas atingido' using errcode = '54000';
    end if;
    new.status := 'recebida';
    new.status_at := now();
  elsif new.status is distinct from old.status then
    new.status_at := now();
  end if;
  return new;
end $$;
create trigger job_applications_check before insert or update on public.job_applications
  for each row execute function public.job_applications_check();

-- ---------------------------------------------------------------------------
-- 3. Denúncias de vagas
-- ---------------------------------------------------------------------------
create table public.job_reports (
  id bigint generated always as identity primary key,
  reporter_id uuid references auth.users(id) on delete set null,
  job_id uuid not null references public.jobs(id) on delete cascade,
  reason text not null check (reason in ('cobra_taxa', 'vaga_falsa', 'conteudo_improprio', 'discriminacao', 'outro')),
  details text check (char_length(details) <= 1000),
  status text not null default 'aberta' check (status in ('aberta', 'procedente', 'improcedente')),
  created_at timestamptz not null default now(),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz
);

create or replace function public.limit_job_reports() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.job_reports where reporter_id = new.reporter_id and job_id = new.job_id and status = 'aberta') then
    raise exception 'Você já denunciou esta vaga; a moderação vai avaliar.' using errcode = '23505';
  end if;
  if (select count(*) from public.job_reports where reporter_id = new.reporter_id and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Limite diário de denúncias atingido' using errcode = '54000';
  end if;
  return new;
end $$;
create trigger job_reports_limit before insert on public.job_reports for each row execute function public.limit_job_reports();

-- ---------------------------------------------------------------------------
-- 4. Funções
-- ---------------------------------------------------------------------------
-- Quem publicou encerra ou reabre (reabrir renova o prazo por 30 dias).
create or replace function public.set_my_job_status(p_job uuid, p_status text)
returns text language plpgsql security definer set search_path = '' as $$
declare st text;
begin
  select status into st from public.jobs where id = p_job and poster_id = auth.uid() for update;
  if not found then raise exception 'Vaga não encontrada' using errcode = 'P0002'; end if;
  if st = 'removida' then raise exception 'Vaga removida pela moderação' using errcode = '42501'; end if;
  if p_status = 'encerrada' then
    update public.jobs set status = 'encerrada', closed_at = now() where id = p_job;
  elsif p_status = 'aberta' then
    update public.jobs set status = 'aberta', closed_at = null, expires_at = now() + interval '30 days' where id = p_job;
  else
    raise exception 'Estado inválido' using errcode = '23514';
  end if;
  return p_status;
end $$;

-- Quem publicou acompanha as candidaturas (só o status).
create or replace function public.set_application_status(p_application uuid, p_status text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('recebida', 'vista', 'em_contato', 'nao_selecionada') then
    raise exception 'Estado inválido' using errcode = '23514';
  end if;
  update public.job_applications a set status = p_status
    from public.jobs j
   where a.id = p_application and j.id = a.job_id and j.poster_id = auth.uid();
  if not found then raise exception 'Candidatura não encontrada' using errcode = 'P0002'; end if;
  return p_status;
end $$;

-- Moderação: remove a vaga do ar (as candidaturas continuam só com o candidato e quem publicou).
create or replace function public.admin_set_job_status(p_job uuid, p_status text, p_note text)
returns text language plpgsql security definer set search_path = '' as $$
declare st text; t text;
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Informe o motivo' using errcode = '23514'; end if;
  if p_status not in ('removida', 'encerrada') then raise exception 'Estado inválido' using errcode = '23514'; end if;
  select status, title into st, t from public.jobs where id = p_job for update;
  if not found then raise exception 'Vaga não encontrada' using errcode = 'P0002'; end if;
  update public.jobs set status = p_status, closed_at = coalesce(closed_at, now()),
         removed_note = case when p_status = 'removida' then p_note else removed_note end
   where id = p_job;
  insert into public.moderation_log(actor_id, action, target_type, target_id, note)
  values (auth.uid(), case when p_status = 'removida' then 'remover_vaga' else 'encerrar_vaga' end, 'job', p_job::text,
          '“' || t || '”: ' || p_note || ' (de ' || st || ' para ' || p_status || ')');
  return p_status;
end $$;

create or replace function public.admin_resolve_job_report(p_report bigint, p_status text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  if p_status not in ('procedente', 'improcedente') then raise exception 'Estado inválido' using errcode = '23514'; end if;
  update public.job_reports set status = p_status, resolved_by = auth.uid(), resolved_at = now() where id = p_report;
  insert into public.moderation_log(actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'avaliar_denuncia_vaga', 'job_report', p_report::text, p_status || coalesce(': ' || nullif(trim(p_note), ''), ''));
end $$;

-- Retenção: candidaturas de vagas encerradas/vencidas há mais de 90 dias.
-- Devolve os arquivos para o servidor apagar no storage e então apaga as linhas.
create or replace function public.purge_old_applications()
returns table (resume_path text) language sql security definer set search_path = '' as $$
  delete from public.job_applications a
   using public.jobs j
   where j.id = a.job_id
     and (case when j.status = 'aberta' then j.expires_at else coalesce(j.closed_at, j.expires_at) end) < now() - interval '90 days'
  returning a.resume_path
$$;

-- Contagem de candidaturas por vaga para quem publicou.
create or replace function public.my_jobs_overview()
returns table (job_id uuid, total bigint, novas bigint)
language sql stable security definer set search_path = '' as $$
  select j.id, count(a.id), count(a.id) filter (where a.status = 'recebida')
    from public.jobs j left join public.job_applications a on a.job_id = j.id
   where j.poster_id = auth.uid()
   group by j.id
$$;

-- ---------------------------------------------------------------------------
-- 5. Permissões
-- ---------------------------------------------------------------------------
revoke execute on function public.set_my_job_status(uuid, text) from public, anon;
revoke execute on function public.set_application_status(uuid, text) from public, anon;
revoke execute on function public.admin_set_job_status(uuid, text, text) from public, anon;
revoke execute on function public.admin_resolve_job_report(bigint, text, text) from public, anon;
revoke execute on function public.my_jobs_overview() from public, anon;
revoke execute on function public.purge_old_applications() from public, anon, authenticated;
grant execute on function public.purge_old_applications() to service_role;

revoke all on public.jobs from anon, authenticated;
grant select on public.jobs to anon, authenticated;
grant insert (poster_id, title, company_name, description, requirements, employment_type, work_mode, city_id, neighborhood_id, salary_text, openings)
  on public.jobs to authenticated;
grant update (title, company_name, description, requirements, employment_type, work_mode, neighborhood_id, salary_text, openings)
  on public.jobs to authenticated;
grant delete on public.jobs to authenticated;

revoke all on public.job_applications from anon, authenticated;
grant select, delete on public.job_applications to authenticated;
grant insert (job_id, applicant_id, full_name, email, phone, message, resume_path, resume_filename, resume_size, consent_at)
  on public.job_applications to authenticated;

revoke all on public.job_reports from anon, authenticated;
grant select on public.job_reports to authenticated;
grant insert (reporter_id, job_id, reason, details) on public.job_reports to authenticated;

alter table public.jobs enable row level security;
alter table public.job_applications enable row level security;
alter table public.job_reports enable row level security;

-- Funções auxiliares das políticas (SECURITY DEFINER evita recursão entre as políticas das duas tabelas).
create or replace function public.is_job_poster(p_job uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.jobs j where j.id = p_job and j.poster_id = auth.uid())
$$;
create or replace function public.applied_to_job(p_job uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.job_applications a where a.job_id = p_job and a.applicant_id = auth.uid())
$$;
revoke execute on function public.is_job_poster(uuid) from public, anon;
revoke execute on function public.applied_to_job(uuid) from public, anon;
grant execute on function public.is_job_poster(uuid) to authenticated;
grant execute on function public.applied_to_job(uuid) to authenticated;

-- Vagas: o público vê as abertas; quem publicou vê todas as suas; o candidato continua vendo
-- a vaga em que se candidatou (mesmo encerrada); a administração vê todas.
create policy "vagas abertas publicas" on public.jobs for select to anon, authenticated
  using (status = 'aberta' and expires_at > now());
create policy "dono candidato ou admin ve" on public.jobs for select to authenticated
  using (poster_id = auth.uid() or public.applied_to_job(id) or public.is_admin());
create policy "usuario publica" on public.jobs for insert to authenticated
  with check (poster_id = auth.uid());
create policy "dono edita" on public.jobs for update to authenticated
  using (poster_id = auth.uid() and status <> 'removida') with check (poster_id = auth.uid());
create policy "dono exclui" on public.jobs for delete to authenticated
  using (poster_id = auth.uid());

-- Candidatura: o candidato e quem publicou a vaga. A administração NÃO lê currículos.
create policy "candidato ou anunciante le" on public.job_applications for select to authenticated
  using (applicant_id = auth.uid() or public.is_job_poster(job_id));
create policy "candidato envia" on public.job_applications for insert to authenticated
  with check (applicant_id = auth.uid());
create policy "candidato desiste" on public.job_applications for delete to authenticated
  using (applicant_id = auth.uid());

create policy "usuario denuncia vaga" on public.job_reports for insert to authenticated
  with check (reporter_id = auth.uid());
create policy "ve as proprias ou admin" on public.job_reports for select to authenticated
  using (reporter_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------------------
-- 6. Armazenamento dos currículos: bucket PRIVADO, só PDF, até 4 MB.
--    Caminho: {id do candidato}/{id aleatório}.pdf
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('curriculos', 'curriculos', false, 4194304, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "candidato envia curriculo" on storage.objects for insert to authenticated
  with check (bucket_id = 'curriculos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "candidato remove curriculo" on storage.objects for delete to authenticated
  using (bucket_id = 'curriculos' and (storage.foldername(name))[1] = auth.uid()::text);
-- Leitura: o próprio candidato ou quem publicou a vaga da candidatura.
create policy "candidato ou anunciante le curriculo" on storage.objects for select to authenticated
  using (bucket_id = 'curriculos' and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (select 1 from public.job_applications a
                where a.resume_path = objects.name and public.is_job_poster(a.job_id))));


-- ===== 20261125000800_banco_curriculos.sql =====
-- Resolve Aqui · banco de currículos (migração aditiva)
-- A pessoa deixa o currículo sem escolher uma vaga. Quem pode consultar: somente contas com
-- pelo menos uma vaga aberta (quem está contratando). A administração não consulta.
-- O candidato autoriza, pode ocultar ou apagar quando quiser, e o currículo vence em 6 meses
-- (salvar de novo renova). Vencido há mais de 30 dias, é apagado.

create table public.talent_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null check (char_length(full_name) between 3 and 100),
  desired_role text not null check (char_length(desired_role) between 3 and 100),
  summary text check (char_length(summary) <= 1500),
  neighborhood_id integer references public.neighborhoods(id),
  email text not null check (char_length(email) between 5 and 160),
  phone text check (phone ~ '^[0-9]{10,11}$'),
  resume_path text not null unique,
  resume_filename text not null check (char_length(resume_filename) <= 120),
  resume_size integer not null check (resume_size between 1 and 4194304),
  consent_at timestamptz not null,
  visible boolean not null default true,
  expires_at timestamptz not null default now() + interval '180 days',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search_norm text generated always as (public.normalize_text(desired_role || ' ' || coalesce(summary, ''))) stored
);
create index talent_profiles_listing_idx on public.talent_profiles(visible, expires_at, updated_at desc);
create index talent_profiles_search_trgm on public.talent_profiles using gin (search_norm extensions.gin_trgm_ops);

-- Arquivo na pasta do próprio usuário; cada salvamento renova o prazo de 6 meses.
create or replace function public.talent_profiles_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if split_part(new.resume_path, '/', 1) <> new.user_id::text then
    raise exception 'Arquivo de currículo inválido' using errcode = '42501';
  end if;
  new.updated_at := now();
  new.expires_at := now() + interval '180 days';
  return new;
end $$;
create trigger talent_profiles_check before insert or update on public.talent_profiles
  for each row execute function public.talent_profiles_check();

-- Quem está contratando: tem ao menos uma vaga aberta e no prazo.
create or replace function public.can_browse_talent()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.jobs j where j.poster_id = auth.uid() and j.status = 'aberta' and j.expires_at > now())
$$;
revoke execute on function public.can_browse_talent() from public, anon;
grant execute on function public.can_browse_talent() to authenticated;

-- Retenção: vencidos há mais de 30 dias. Devolve os arquivos para o servidor apagar.
create or replace function public.purge_old_talent()
returns table (resume_path text) language sql security definer set search_path = '' as $$
  delete from public.talent_profiles t where t.expires_at < now() - interval '30 days' returning t.resume_path
$$;
revoke execute on function public.purge_old_talent() from public, anon, authenticated;
grant execute on function public.purge_old_talent() to service_role;

revoke all on public.talent_profiles from anon, authenticated;
grant select, delete on public.talent_profiles to authenticated;
grant insert (user_id, full_name, desired_role, summary, neighborhood_id, email, phone, resume_path, resume_filename, resume_size, consent_at, visible)
  on public.talent_profiles to authenticated;
grant update (full_name, desired_role, summary, neighborhood_id, email, phone, resume_path, resume_filename, resume_size, consent_at, visible)
  on public.talent_profiles to authenticated;

alter table public.talent_profiles enable row level security;
create policy "dono ve o proprio" on public.talent_profiles for select to authenticated
  using (user_id = auth.uid());
create policy "quem contrata consulta" on public.talent_profiles for select to authenticated
  using (visible and expires_at > now() and public.can_browse_talent());
create policy "dono cria" on public.talent_profiles for insert to authenticated with check (user_id = auth.uid());
create policy "dono edita" on public.talent_profiles for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "dono apaga" on public.talent_profiles for delete to authenticated using (user_id = auth.uid());

-- Leitura do arquivo no storage por quem está contratando (o dono já lê pela regra da pasta).
create policy "quem contrata le curriculo do banco" on storage.objects for select to authenticated
  using (bucket_id = 'curriculos' and exists (
    select 1 from public.talent_profiles t
     where t.resume_path = objects.name and t.visible and t.expires_at > now() and public.can_browse_talent()));


-- ===== 20261125000900_publicacoes.sql =====
-- Resolve Aqui · publicações dos prestadores (feed no estilo Facebook), comentários, "Útil" e denúncias.
-- Migração aditiva: não altera dados existentes. Acrescenta:
--   posts, post_media, post_comments, post_reactions, post_reports, member_names,
--   bucket público post-media (fotos WebP reprocessadas no servidor e vídeos curtos de até 50 MB),
--   funções feed_posts, hide_comment e as de moderação.

-- ---------------------------------------------------------------------------
-- 1. Tabelas
-- ---------------------------------------------------------------------------
create table public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.provider_profiles(id) on delete cascade,
  body text not null default '' check (char_length(body) <= 2000),
  status text not null default 'publicado' check (status in ('publicado', 'removido')),
  removed_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index posts_feed_idx on public.posts(created_at desc) where status = 'publicado';
create index posts_author_idx on public.posts(author_id, created_at desc);

create table public.post_media (
  id bigint generated always as identity primary key,
  post_id uuid not null references public.posts(id) on delete cascade,
  kind text not null check (kind in ('foto', 'video')),
  path text not null unique check (path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$'),
  sort smallint not null default 0
);
create index post_media_post_idx on public.post_media(post_id, sort);

-- Nome mostrado nos comentários de quem não é prestador (o e-mail nunca aparece).
create table public.member_names (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 2 and 60),
  updated_at timestamptz not null default now()
);

create table public.post_comments (
  id bigint generated always as identity primary key,
  post_id uuid not null references public.posts(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null,
  body text not null check (char_length(trim(body)) between 1 and 1000),
  status text not null default 'visivel' check (status in ('visivel', 'oculto', 'removido')),
  created_at timestamptz not null default now()
);
create index post_comments_post_idx on public.post_comments(post_id, created_at);

create table public.post_reactions (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table public.post_reports (
  id bigint generated always as identity primary key,
  reporter_id uuid references auth.users(id) on delete set null,
  post_id uuid not null references public.posts(id) on delete cascade,
  comment_id bigint references public.post_comments(id) on delete cascade,
  reason text not null check (reason in ('golpe_ou_cobranca', 'conteudo_improprio', 'ofensa_ou_assedio', 'spam', 'outro')),
  details text check (char_length(details) <= 1000),
  status text not null default 'aberta' check (status in ('aberta', 'procedente', 'improcedente')),
  created_at timestamptz not null default now(),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz
);

-- ---------------------------------------------------------------------------
-- 2. Regras (gatilhos)
-- ---------------------------------------------------------------------------
-- auth.uid() nulo = servidor (service_role) ou SQL direto: liberado.
create or replace function public.posts_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null and new.author_id <> auth.uid() then
      raise exception 'Publique só no seu perfil' using errcode = '42501';
    end if;
    if not exists (select 1 from public.provider_profiles p where p.id = new.author_id and p.status = 'published') then
      raise exception 'Publique seu perfil de prestador antes de postar' using errcode = '42501';
    end if;
    if auth.uid() is not null and (select count(*) from public.posts where author_id = new.author_id and created_at > now() - interval '1 day') >= 10 then
      raise exception 'Limite de 10 publicações por dia' using errcode = '54000';
    end if;
    new.status := 'publicado'; new.removed_note := null; new.created_at := now();
  else
    if auth.uid() is not null and not public.is_admin() then
      new.author_id := old.author_id; new.status := old.status; new.removed_note := old.removed_note; new.created_at := old.created_at;
      if old.status = 'removido' then raise exception 'Publicação removida pela moderação' using errcode = '42501'; end if;
    end if;
  end if;
  new.body := trim(new.body);
  new.updated_at := now();
  return new;
end $$;
create trigger posts_check before insert or update on public.posts for each row execute function public.posts_check();

create or replace function public.post_media_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a uuid; fotos int; videos int;
begin
  select author_id into a from public.posts where id = new.post_id;
  if auth.uid() is not null and a is distinct from auth.uid() then
    raise exception 'Publicação não encontrada' using errcode = '42501';
  end if;
  if split_part(new.path, '/', 1) <> a::text then
    raise exception 'Arquivo fora da sua pasta' using errcode = '42501';
  end if;
  select count(*) filter (where kind = 'foto'), count(*) filter (where kind = 'video') into fotos, videos
    from public.post_media where post_id = new.post_id;
  if new.kind = 'video' and (videos > 0 or fotos > 0) then
    raise exception 'Use um vídeo OU até 6 fotos por publicação' using errcode = '23514';
  end if;
  if new.kind = 'foto' and (videos > 0 or fotos >= 6) then
    raise exception 'Use um vídeo OU até 6 fotos por publicação' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger post_media_check before insert on public.post_media for each row execute function public.post_media_check();

create or replace function public.post_comments_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare nm text;
begin
  if auth.uid() is not null and new.author_id <> auth.uid() then
    raise exception 'Comente com a sua conta' using errcode = '42501';
  end if;
  if not exists (select 1 from public.posts where id = new.post_id and status = 'publicado') then
    raise exception 'Publicação não encontrada' using errcode = 'P0002';
  end if;
  select coalesce(
    (select nullif(trim(p.display_name), '') from public.provider_profiles p where p.id = new.author_id and p.status = 'published'),
    (select m.name from public.member_names m where m.user_id = new.author_id)) into nm;
  if nm is null then raise exception 'Informe seu nome para comentar' using errcode = '23514'; end if;
  if auth.uid() is not null and (select count(*) from public.post_comments where author_id = new.author_id and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Muitos comentários em pouco tempo. Aguarde um pouco.' using errcode = '54000';
  end if;
  new.author_name := nm; new.status := 'visivel'; new.created_at := now(); new.body := trim(new.body);
  return new;
end $$;
create trigger post_comments_check before insert on public.post_comments for each row execute function public.post_comments_check();

create or replace function public.limit_post_reports() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.post_reports where reporter_id = new.reporter_id and post_id = new.post_id
              and comment_id is not distinct from new.comment_id and status = 'aberta') then
    raise exception 'Você já denunciou isto; a moderação vai avaliar.' using errcode = '23505';
  end if;
  if (select count(*) from public.post_reports where reporter_id = new.reporter_id and created_at > now() - interval '1 day') >= 10 then
    raise exception 'Limite diário de denúncias atingido' using errcode = '54000';
  end if;
  if new.comment_id is not null and not exists (select 1 from public.post_comments c where c.id = new.comment_id and c.post_id = new.post_id) then
    raise exception 'Comentário não encontrado' using errcode = 'P0002';
  end if;
  new.status := 'aberta'; new.resolved_by := null; new.resolved_at := null;
  return new;
end $$;
create trigger post_reports_limit before insert on public.post_reports for each row execute function public.limit_post_reports();

-- ---------------------------------------------------------------------------
-- 3. RLS
-- ---------------------------------------------------------------------------
alter table public.posts enable row level security;
alter table public.post_media enable row level security;
alter table public.member_names enable row level security;
alter table public.post_comments enable row level security;
alter table public.post_reactions enable row level security;
alter table public.post_reports enable row level security;

-- Publicação visível: publicada e de perfil publicado (a RLS de provider_profiles esconde os demais).
create policy "publicadas, proprias ou admin" on public.posts for select to anon, authenticated
  using ((status = 'publicado' and exists (select 1 from public.provider_profiles p where p.id = author_id and p.status = 'published'))
         or author_id = auth.uid() or public.is_admin());
create policy "prestador publica" on public.posts for insert to authenticated with check (author_id = auth.uid());
create policy "dono edita" on public.posts for update to authenticated using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy "dono apaga" on public.posts for delete to authenticated using (author_id = auth.uid());

create policy "conforme publicacao" on public.post_media for select to anon, authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
create policy "dono anexa" on public.post_media for insert to authenticated
  with check (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));
create policy "dono remove" on public.post_media for delete to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));

create policy "proprio nome" on public.member_names for select to authenticated using (user_id = auth.uid());
create policy "define o proprio nome" on public.member_names for insert to authenticated with check (user_id = auth.uid());
create policy "atualiza o proprio nome" on public.member_names for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "visiveis, proprios, do autor ou admin" on public.post_comments for select to anon, authenticated
  using ((status = 'visivel' and exists (select 1 from public.posts p where p.id = post_id))
         or author_id = auth.uid()
         or exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid())
         or public.is_admin());
create policy "comenta com a propria conta" on public.post_comments for insert to authenticated with check (author_id = auth.uid());
create policy "apaga o proprio comentario" on public.post_comments for delete to authenticated using (author_id = auth.uid());

create policy "contagem publica" on public.post_reactions for select to anon, authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
create policy "marca util" on public.post_reactions for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id and p.status = 'publicado'));
create policy "desmarca util" on public.post_reactions for delete to authenticated using (user_id = auth.uid());

create policy "denuncia logado" on public.post_reports for insert to authenticated with check (reporter_id = auth.uid());
create policy "admin ou quem denunciou" on public.post_reports for select to authenticated using (public.is_admin() or reporter_id = auth.uid());

revoke all on public.posts, public.post_media, public.member_names, public.post_comments, public.post_reactions, public.post_reports from anon, authenticated;
grant select on public.posts, public.post_media, public.post_comments, public.post_reactions to anon, authenticated;
grant insert (author_id, body) on public.posts to authenticated;
grant update (body) on public.posts to authenticated;
grant delete on public.posts to authenticated;
grant insert (post_id, kind, path, sort) on public.post_media to authenticated;
grant delete on public.post_media to authenticated;
grant select, insert (user_id, name, updated_at), update (user_id, name, updated_at) on public.member_names to authenticated;
grant insert (post_id, author_id, body) on public.post_comments to authenticated;
grant delete on public.post_comments to authenticated;
grant insert (post_id, user_id), delete on public.post_reactions to authenticated;
grant select, insert (reporter_id, post_id, comment_id, reason, details) on public.post_reports to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Funções
-- ---------------------------------------------------------------------------
-- Feed (SECURITY INVOKER: obedece à RLS). Ordem: mais recentes; paginação por data.
create or replace function public.feed_posts(
  p_city_slug text default null, p_author uuid default null, p_post uuid default null,
  p_before timestamptz default null, p_limit integer default 20
)
returns table (
  id uuid, body text, created_at timestamptz, author_id uuid, slug text, display_name text, photo_path text,
  main_service text, area_label text, available_today boolean, media jsonb,
  reactions bigint, comments bigint, reacted boolean, last_comment jsonb
)
language sql stable set search_path = '' as $$
  select po.id, po.body, po.created_at, pr.id, pr.slug, pr.display_name, pr.photo_path, s.name,
         public.provider_area_label(pr.id),
         exists (select 1 from public.availability_today a where a.provider_id = pr.id and a.expires_at > now()),
         coalesce((select jsonb_agg(jsonb_build_object('kind', m.kind, 'path', m.path) order by m.sort, m.id)
                     from public.post_media m where m.post_id = po.id), '[]'::jsonb),
         (select count(*) from public.post_reactions r where r.post_id = po.id),
         (select count(*) from public.post_comments c where c.post_id = po.id and c.status = 'visivel'),
         exists (select 1 from public.post_reactions r where r.post_id = po.id and r.user_id = auth.uid()),
         (select jsonb_build_object('name', c.author_name, 'body', c.body)
            from public.post_comments c where c.post_id = po.id and c.status = 'visivel'
           order by c.created_at desc limit 1)
    from public.posts po
    join public.provider_profiles pr on pr.id = po.author_id
    left join public.services s on s.id = pr.main_service_id
   where po.status = 'publicado' and pr.status = 'published'
     and (p_city_slug is null or pr.serves_online or pr.city_id = (select c.id from public.cities c where c.slug = p_city_slug))
     and (p_author is null or po.author_id = p_author)
     and (p_post is null or po.id = p_post)
     and (p_before is null or po.created_at < p_before)
   order by po.created_at desc
   limit least(coalesce(p_limit, 20), 50)
$$;

-- Autor da publicação oculta ou mostra um comentário (não mexe no que a moderação removeu).
create or replace function public.hide_comment(p_comment bigint, p_hide boolean)
returns text language plpgsql security definer set search_path = '' as $$
begin
  update public.post_comments c set status = case when p_hide then 'oculto' else 'visivel' end
    from public.posts p
   where c.id = p_comment and p.id = c.post_id and p.author_id = auth.uid() and c.status <> 'removido';
  if not found then raise exception 'Comentário não encontrado' using errcode = 'P0002'; end if;
  return case when p_hide then 'oculto' else 'visivel' end;
end $$;

create or replace function public.admin_remove_post(p_post uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Informe o motivo' using errcode = '23514'; end if;
  update public.posts set status = 'removido', removed_note = p_note where id = p_post;
  if not found then raise exception 'Publicação não encontrada' using errcode = 'P0002'; end if;
  update public.post_reports set status = 'procedente', resolved_by = auth.uid(), resolved_at = now()
   where post_id = p_post and comment_id is null and status = 'aberta';
  insert into public.moderation_log(actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'remover_publicacao', 'post', p_post::text, p_note);
end $$;

create or replace function public.admin_remove_comment(p_comment bigint, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Informe o motivo' using errcode = '23514'; end if;
  update public.post_comments set status = 'removido' where id = p_comment;
  if not found then raise exception 'Comentário não encontrado' using errcode = 'P0002'; end if;
  update public.post_reports set status = 'procedente', resolved_by = auth.uid(), resolved_at = now()
   where comment_id = p_comment and status = 'aberta';
  insert into public.moderation_log(actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'remover_comentario', 'comment', p_comment::text, p_note);
end $$;

create or replace function public.admin_resolve_post_report(p_report bigint, p_status text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  if p_status not in ('procedente', 'improcedente') then raise exception 'Estado inválido' using errcode = '23514'; end if;
  update public.post_reports set status = p_status, resolved_by = auth.uid(), resolved_at = now() where id = p_report;
  insert into public.moderation_log(actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'avaliar_denuncia_publicacao', 'post_report', p_report::text, p_status || coalesce(': ' || nullif(trim(p_note), ''), ''));
end $$;

revoke execute on function public.hide_comment(bigint, boolean) from public, anon;
revoke execute on function public.admin_remove_post(uuid, text) from public, anon;
revoke execute on function public.admin_remove_comment(bigint, text) from public, anon;
revoke execute on function public.admin_resolve_post_report(bigint, text, text) from public, anon;

-- ---------------------------------------------------------------------------
-- 5. Arquivos: bucket público post-media (cada um grava só na própria pasta)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('post-media', 'post-media', true, 52428800, array['image/webp', 'video/mp4', 'video/quicktime', 'video/webm'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "midia publica" on storage.objects for select to anon, authenticated
  using (bucket_id = 'post-media');
create policy "midia: dono envia na propria pasta" on storage.objects for insert to authenticated
  with check (bucket_id = 'post-media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "midia: dono remove na propria pasta" on storage.objects for delete to authenticated
  using (bucket_id = 'post-media' and (storage.foldername(name))[1] = auth.uid()::text);


-- ===== 20261125001000_comunidade.sql =====
-- Resolve Aqui · Comunidade de Campo Grande (amplia as publicações da migração 000900).
-- Migração aditiva: preserva posts, mídias, comentários e reações existentes. Acrescenta:
--   1. tipos de publicação: trabalho (prestador), divulgação (prestador, preço opcional) e pedido de indicação (qualquer conta com nome público);
--   2. serviço/categoria, bairro, "Indicação encontrada", envio idempotente (client_token) e marca de edição;
--   3. ordem, capa (primeira) e rótulos Antes/Depois nas fotos;
--   4. publicações salvas; respostas, edição e indicação de prestador nos comentários;
--   5. feed com filtros (tipo, categoria, bairro pela área de atendimento) e paginação estável;
--   6. bucket post-media passa a privado: o servidor entrega links assinados só de publicações visíveis.

-- ---------------------------------------------------------------------------
-- 1. Publicações: autor passa a ser a conta (pedidos de indicação não exigem perfil profissional)
-- ---------------------------------------------------------------------------
alter table public.posts drop constraint posts_author_id_fkey;
alter table public.posts add constraint posts_author_id_fkey foreign key (author_id) references auth.users(id) on delete cascade;

alter table public.posts
  add column kind text not null default 'trabalho' check (kind in ('trabalho', 'divulgacao', 'pedido')),
  add column service_id integer references public.services(id),
  add column category_id integer references public.service_categories(id),
  add column city_id smallint references public.cities(id),
  add column neighborhood_id integer references public.neighborhoods(id),
  add column price_label text check (char_length(price_label) <= 60),
  add column found boolean not null default false,
  add column client_token uuid,
  add column edited_at timestamptz;
alter table public.posts add constraint posts_client_token_key unique (author_id, client_token);
create index posts_feed_kind_idx on public.posts(kind, created_at desc, id desc) where status = 'publicado';
create index posts_category_idx on public.posts(category_id) where status = 'publicado';

alter table public.post_media add column label text check (label in ('antes', 'depois'));

-- Nome público de qualquer conta: perfil profissional publicado ou o nome informado na comunidade.
create or replace function public.public_name(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select nullif(trim(p.display_name), '') from public.provider_profiles p where p.id = p_user and p.status = 'published'),
    (select m.name from public.member_names m where m.user_id = p_user))
$$;
grant execute on function public.public_name(uuid) to anon, authenticated;

-- Perfil profissional apto a aparecer na comunidade: publicado e com cobertura declarada.
create or replace function public.provider_in_community(p_provider uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.provider_profiles p
                  where p.id = p_provider and p.status = 'published' and public.provider_coverage(p.id) <> 'pendente')
$$;
grant execute on function public.provider_in_community(uuid) to anon, authenticated;

create or replace function public.posts_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare cat integer; prof_city smallint;
begin
  if tg_op = 'UPDATE' and auth.uid() is not null and not public.is_admin() then
    if old.status = 'removido' then raise exception 'Publicação removida pela moderação' using errcode = '42501'; end if;
    new.author_id := old.author_id; new.status := old.status; new.removed_note := old.removed_note; new.created_at := old.created_at;
    new.kind := old.kind; new.client_token := old.client_token; new.city_id := old.city_id;
  end if;

  if tg_op = 'INSERT' then
    if auth.uid() is not null and new.author_id <> auth.uid() then
      raise exception 'Publique só com a sua conta' using errcode = '42501';
    end if;
    if auth.uid() is not null and (select count(*) from public.posts where author_id = new.author_id and created_at > now() - interval '1 day') >= 10 then
      raise exception 'Limite de 10 publicações por dia' using errcode = '54000';
    end if;
    new.status := 'publicado'; new.removed_note := null; new.created_at := now(); new.found := false; new.edited_at := null;
  end if;

  new.body := trim(new.body);
  new.price_label := nullif(trim(coalesce(new.price_label, '')), '');

  if new.kind in ('trabalho', 'divulgacao') then
    if tg_op = 'INSERT' and not public.provider_in_community(new.author_id) then
      raise exception 'Publique seu perfil de prestador e confirme a área de atendimento antes de postar' using errcode = '42501';
    end if;
    if new.service_id is null or not exists (select 1 from public.provider_services ps where ps.provider_id = new.author_id and ps.service_id = new.service_id) then
      raise exception 'Escolha um serviço oferecido no seu perfil' using errcode = '23514';
    end if;
    select p.city_id into prof_city from public.provider_profiles p where p.id = new.author_id;
    if tg_op = 'INSERT' then new.city_id := prof_city; end if;
    new.found := false;
    if new.kind = 'trabalho' then new.price_label := null; end if;
    if new.kind = 'divulgacao' and new.body = '' then raise exception 'Escreva o texto da divulgação' using errcode = '23514'; end if;
  else
    if public.public_name(new.author_id) is null then
      raise exception 'Informe seu nome público para publicar' using errcode = '23514';
    end if;
    if new.service_id is null and new.category_id is null then
      raise exception 'Escolha o serviço ou a categoria' using errcode = '23514';
    end if;
    if new.body = '' then raise exception 'Descreva o que você precisa' using errcode = '23514'; end if;
    if tg_op = 'INSERT' then new.city_id := coalesce(new.city_id, public.pilot_city_id()); end if;
    new.price_label := null;
  end if;

  if new.service_id is not null then
    select s.category_id into cat from public.services s where s.id = new.service_id and s.active;
    if cat is null then raise exception 'Serviço não encontrado' using errcode = '23514'; end if;
    new.category_id := cat;
  end if;
  if new.neighborhood_id is not null and not exists (
       select 1 from public.neighborhoods n where n.id = new.neighborhood_id and n.city_id = new.city_id and n.active) then
    raise exception 'Bairro fora da cidade' using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and (new.body is distinct from old.body or new.service_id is distinct from old.service_id
      or new.neighborhood_id is distinct from old.neighborhood_id or new.price_label is distinct from old.price_label) then
    new.edited_at := now();
  end if;
  new.updated_at := now();
  return new;
end $$;

-- Fotos: até 6 (ou 1 vídeo); a ordem e os rótulos podem ser trocados pelo autor.
create or replace function public.post_media_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a uuid; fotos int; videos int;
begin
  select author_id into a from public.posts where id = new.post_id;
  if tg_op = 'UPDATE' then
    new.post_id := old.post_id; new.path := old.path; new.kind := old.kind;
    if new.kind = 'video' then new.label := null; end if;
    return new;
  end if;
  if auth.uid() is not null and a is distinct from auth.uid() then
    raise exception 'Publicação não encontrada' using errcode = '42501';
  end if;
  if split_part(new.path, '/', 1) <> a::text then
    raise exception 'Arquivo fora da sua pasta' using errcode = '42501';
  end if;
  select count(*) filter (where kind = 'foto'), count(*) filter (where kind = 'video') into fotos, videos
    from public.post_media where post_id = new.post_id;
  if new.kind = 'video' and (videos > 0 or fotos > 0) then
    raise exception 'Use um vídeo OU até 6 fotos por publicação' using errcode = '23514';
  end if;
  if new.kind = 'foto' and (videos > 0 or fotos >= 6) then
    raise exception 'Use um vídeo OU até 6 fotos por publicação' using errcode = '23514';
  end if;
  if new.kind = 'video' then new.label := null; end if;
  return new;
end $$;
drop trigger post_media_check on public.post_media;
create trigger post_media_check before insert or update on public.post_media for each row execute function public.post_media_check();

-- Visibilidade: pedidos de qualquer conta; trabalhos e divulgações só de perfis publicados com cobertura.
drop policy "publicadas, proprias ou admin" on public.posts;
create policy "publicadas, proprias ou admin" on public.posts for select to anon, authenticated
  using ((status = 'publicado' and (kind = 'pedido' or public.provider_in_community(author_id)))
         or author_id = auth.uid() or public.is_admin());
drop policy "prestador publica" on public.posts;
create policy "conta publica" on public.posts for insert to authenticated with check (author_id = auth.uid());

create policy "dono reordena" on public.post_media for update to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()))
  with check (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));

revoke insert, update on public.posts from authenticated;
grant insert (author_id, body, kind, service_id, category_id, neighborhood_id, price_label, client_token) on public.posts to authenticated;
grant update (body, service_id, category_id, neighborhood_id, price_label, found) on public.posts to authenticated;
revoke insert on public.post_media from authenticated;
grant insert (post_id, kind, path, sort, label) on public.post_media to authenticated;
grant update (sort, label) on public.post_media to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Publicações salvas
-- ---------------------------------------------------------------------------
create table public.post_saves (
  user_id uuid not null references auth.users(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index post_saves_post_idx on public.post_saves(post_id);
alter table public.post_saves enable row level security;
create policy "proprios salvos" on public.post_saves for select to authenticated using (user_id = auth.uid());
create policy "salva visivel" on public.post_saves for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id and p.status = 'publicado'));
create policy "tira dos salvos" on public.post_saves for delete to authenticated using (user_id = auth.uid());
revoke all on public.post_saves from anon, authenticated;
grant select, insert (user_id, post_id), delete on public.post_saves to authenticated;
grant select on public.post_saves to anon; -- o feed consulta "salvo?"; sem política para anon, não retorna linhas

-- ---------------------------------------------------------------------------
-- 3. Comentários: respostas (um nível), edição pelo autor e indicação de um perfil público
-- ---------------------------------------------------------------------------
alter table public.post_comments
  add column parent_id bigint references public.post_comments(id) on delete cascade,
  add column provider_id uuid references public.provider_profiles(id) on delete set null,
  add column edited_at timestamptz;
create index post_comments_parent_idx on public.post_comments(parent_id);

create or replace function public.post_comments_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare nm text;
begin
  if tg_op = 'UPDATE' then
    if auth.uid() is not null and not public.is_admin() then
      if old.status = 'removido' then raise exception 'Comentário não encontrado' using errcode = '42501'; end if;
      if old.author_id = auth.uid() then
        -- quem escreveu corrige texto e indicação; o estado não muda
        new.status := old.status;
      elsif exists (select 1 from public.posts p where p.id = old.post_id and p.author_id = auth.uid()) then
        -- autor da publicação (via hide_comment): só oculta ou mostra
        if new.status not in ('visivel', 'oculto') then raise exception 'Estado inválido' using errcode = '42501'; end if;
        new.body := old.body; new.provider_id := old.provider_id;
      else
        raise exception 'Comentário não encontrado' using errcode = '42501';
      end if;
      new.post_id := old.post_id; new.author_id := old.author_id; new.author_name := old.author_name;
      new.created_at := old.created_at; new.parent_id := old.parent_id;
    end if;
    new.body := trim(new.body);
    if new.provider_id is not null and new.provider_id is distinct from old.provider_id and not public.provider_in_community(new.provider_id) then
      raise exception 'Perfil indicado não encontrado' using errcode = '23514';
    end if;
    if new.body is distinct from old.body or new.provider_id is distinct from old.provider_id then new.edited_at := now(); end if;
    return new;
  end if;
  if auth.uid() is not null and new.author_id <> auth.uid() then
    raise exception 'Comente com a sua conta' using errcode = '42501';
  end if;
  if not exists (select 1 from public.posts where id = new.post_id and status = 'publicado') then
    raise exception 'Publicação não encontrada' using errcode = 'P0002';
  end if;
  if new.parent_id is not null and not exists (
       select 1 from public.post_comments c where c.id = new.parent_id and c.post_id = new.post_id and c.parent_id is null and c.status <> 'removido') then
    raise exception 'Comentário respondido não encontrado' using errcode = 'P0002';
  end if;
  if new.provider_id is not null and not public.provider_in_community(new.provider_id) then
    raise exception 'Perfil indicado não encontrado' using errcode = '23514';
  end if;
  nm := public.public_name(new.author_id);
  if nm is null then raise exception 'Informe seu nome para comentar' using errcode = '23514'; end if;
  if auth.uid() is not null and (select count(*) from public.post_comments where author_id = new.author_id and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Muitos comentários em pouco tempo. Aguarde um pouco.' using errcode = '54000';
  end if;
  new.author_name := nm; new.status := 'visivel'; new.created_at := now(); new.body := trim(new.body); new.edited_at := null;
  return new;
end $$;
drop trigger post_comments_check on public.post_comments;
create trigger post_comments_check before insert or update on public.post_comments for each row execute function public.post_comments_check();

create policy "edita o proprio comentario" on public.post_comments for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());
revoke insert on public.post_comments from authenticated;
grant insert (post_id, author_id, body, parent_id, provider_id) on public.post_comments to authenticated;
grant update (body, provider_id) on public.post_comments to authenticated;

-- O autor da publicação oculta ou mostra um comentário, com registro no histórico.
create or replace function public.hide_comment(p_comment bigint, p_hide boolean)
returns text language plpgsql security definer set search_path = '' as $$
begin
  update public.post_comments c set status = case when p_hide then 'oculto' else 'visivel' end
    from public.posts p
   where c.id = p_comment and p.id = c.post_id and p.author_id = auth.uid() and c.status <> 'removido';
  if not found then raise exception 'Comentário não encontrado' using errcode = 'P0002'; end if;
  insert into public.moderation_log(actor_id, action, target_type, target_id, note)
  values (auth.uid(), case when p_hide then 'autor_ocultou_comentario' else 'autor_mostrou_comentario' end, 'comment', p_comment::text, null);
  return case when p_hide then 'oculto' else 'visivel' end;
end $$;
revoke execute on function public.hide_comment(bigint, boolean) from public, anon;

-- ---------------------------------------------------------------------------
-- 4. Feed com filtros
--    Bairro: trabalhos/divulgações pela área de atendimento do prestador (cidade inteira entra em qualquer bairro);
--    pedidos pela região informada (pedido para a cidade toda entra em qualquer bairro).
--    "Atende hoje": mesma regra do "Preciso para hoje", para o serviço do post e o bairro filtrado.
-- ---------------------------------------------------------------------------
drop function public.feed_posts(text, uuid, uuid, timestamptz, integer);
create or replace function public.feed_posts(
  p_city_slug text default null, p_author uuid default null, p_post uuid default null,
  p_before timestamptz default null, p_limit integer default 20,
  p_kind text default null, p_category text default null, p_neighborhood integer default null,
  p_saved boolean default false, p_before_id uuid default null
)
returns table (
  id uuid, kind text, body text, created_at timestamptz, edited_at timestamptz,
  author_id uuid, is_provider boolean, slug text, display_name text, photo_path text,
  service_name text, service_slug text, category_name text, category_slug text, neighborhood_name text,
  area_label text, price_label text, found boolean, available_today boolean, media jsonb,
  reactions bigint, comments bigint, reacted boolean, saved boolean, last_comment jsonb
)
language sql stable set search_path = '' as $$
  select po.id, po.kind, po.body, po.created_at, po.edited_at,
         po.author_id, po.kind <> 'pedido', case when po.kind <> 'pedido' then pr.slug end,
         public.public_name(po.author_id), case when po.kind <> 'pedido' then pr.photo_path end,
         s.name, s.slug, sc.name, sc.slug, nb.name,
         case when po.kind <> 'pedido' then public.provider_area_label(pr.id)
              else coalesce(nb.name || ', ' || ci.name, ci.name || ' (cidade toda)') end,
         po.price_label, po.found,
         po.kind <> 'pedido' and po.service_id is not null and coalesce(public.urgent_match_area(pr.id, po.service_id, pr.city_id, p_neighborhood), false),
         coalesce((select jsonb_agg(jsonb_build_object('kind', m.kind, 'path', m.path, 'label', m.label) order by m.sort, m.id)
                     from public.post_media m where m.post_id = po.id), '[]'::jsonb),
         (select count(*) from public.post_reactions r where r.post_id = po.id),
         (select count(*) from public.post_comments c where c.post_id = po.id and c.status = 'visivel'),
         exists (select 1 from public.post_reactions r where r.post_id = po.id and r.user_id = auth.uid()),
         exists (select 1 from public.post_saves sv where sv.post_id = po.id and sv.user_id = auth.uid()),
         (select jsonb_build_object('name', c.author_name, 'body', c.body)
            from public.post_comments c where c.post_id = po.id and c.status = 'visivel'
           order by c.created_at desc limit 1)
    from public.posts po
    left join public.provider_profiles pr on pr.id = po.author_id
    left join public.services s on s.id = po.service_id
    left join public.service_categories sc on sc.id = po.category_id
    left join public.neighborhoods nb on nb.id = po.neighborhood_id
    left join public.cities ci on ci.id = po.city_id
   where po.status = 'publicado'
     and (po.kind = 'pedido' or (pr.status = 'published' and public.provider_coverage(pr.id) <> 'pendente'))
     and (p_city_slug is null or po.city_id is null or po.city_id = (select c.id from public.cities c where c.slug = p_city_slug)
          or (po.kind <> 'pedido' and pr.serves_online))
     and (p_author is null or po.author_id = p_author)
     and (p_post is null or po.id = p_post)
     and (p_kind is null or po.kind = p_kind)
     and (p_category is null or sc.slug = p_category)
     and (p_neighborhood is null or (
           case when po.kind = 'pedido' then po.neighborhood_id is null or po.neighborhood_id = p_neighborhood
                else pr.serves_whole_city or exists (select 1 from public.provider_areas pa where pa.provider_id = pr.id and pa.neighborhood_id = p_neighborhood)
           end))
     and (not coalesce(p_saved, false) or exists (select 1 from public.post_saves sv where sv.post_id = po.id and sv.user_id = auth.uid()))
     and (p_before is null
          or (p_before_id is null and po.created_at < p_before)
          or (p_before_id is not null and (po.created_at, po.id) < (p_before, p_before_id)))
   order by po.created_at desc, po.id desc
   limit least(coalesce(p_limit, 20), 50)
$$;

-- ---------------------------------------------------------------------------
-- 5. Mídias privadas: o servidor gera links assinados só para publicações visíveis.
--    Ocultação pela moderação ou perfil suspenso/pausado tiram o post e os arquivos do ar.
-- ---------------------------------------------------------------------------
update storage.buckets set public = false where id = 'post-media';
drop policy if exists "midia publica" on storage.objects;
create policy "midia: dono le a propria pasta" on storage.objects for select to authenticated
  using (bucket_id = 'post-media' and (storage.foldername(name))[1] = auth.uid()::text);

-- Nome público do autor como campo calculado (usado na administração: select=...,author_name).
create or replace function public.author_name(p public.posts)
returns text language sql stable set search_path = '' as $$ select public.public_name(p.author_id) $$;
grant execute on function public.author_name(public.posts) to authenticated;


-- ===== 20261126000100_lancamento.sql =====
-- Resolve Aqui · preparação do lançamento (migração aditiva)
-- Não apaga registros. Acrescenta:
--   1. categoria "Crédito imobiliário" (desligada até aprovação) e canal oficial por perfil;
--   2. verificação do perfil (identidade, contato e até três referências), com fila na administração;
--   3. selos públicos só para checagens feitas;
--   4. regra do piloto (desligada por padrão): só perfis aprovados aparecem na busca, no feed e no contato;
--   5. painel "Preparar lançamento" (cobertura por serviço);
--   6. medição simples de uso (buscas e cliques de contato), sem dados pessoais.
-- Documentos não são armazenados: a equipe registra apenas o resultado da conferência.

-- ---------------------------------------------------------------------------
-- 1. Catálogo: categorias com canal oficial
-- ---------------------------------------------------------------------------
alter table public.service_categories add column if not exists official_channel boolean not null default false;

-- Serviço só online ou de categoria com canal oficial nunca entra no "Preciso para hoje".
create or replace function public.services_urgent_by_mode() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.mode = 'online'
     or exists (select 1 from public.service_categories c where c.id = new.category_id and c.official_channel) then
    new.urgent_pilot := false;
  end if;
  return new;
end $$;
drop trigger if exists services_urgent_by_mode on public.services;
create trigger services_urgent_by_mode before insert or update of mode, urgent_pilot, category_id on public.services
  for each row execute function public.services_urgent_by_mode();

insert into public.service_categories (name, slug, sort, active, official_channel)
values ('Crédito imobiliário', 'credito-imobiliario', 900, false, true)
on conflict (slug) do nothing;
insert into public.services (category_id, name, slug, mode, urgent_pilot, active, sort)
select c.id, v.name, v.slug, 'ambos', false, true, v.sort
  from public.service_categories c,
       (values ('Financiamento imobiliário', 'financiamento-imobiliario', 1),
               ('Empréstimo com garantia de imóvel', 'emprestimo-com-garantia-de-imovel', 2)) as v(name, slug, sort)
 where c.slug = 'credito-imobiliario'
on conflict (slug) do nothing;

-- Busca por termos: só serviços ativos de categorias ativas.
create or replace function public.query_service_ids(p_q text)
returns table (service_id integer)
language sql stable set search_path = '' as $$
  with q as (select public.normalize_text(p_q) as qn)
  select s.id
    from public.services s
    join public.service_categories c on c.id = s.category_id and c.active, q
   where s.active and length(q.qn) >= 2
     and (s.name_norm like '%' || q.qn || '%'
          or (' ' || q.qn || ' ') like ('% ' || s.name_norm || '%'))
  union
  select ss.service_id
    from public.service_synonyms ss
    join public.services s on s.id = ss.service_id and s.active
    join public.service_categories c on c.id = s.category_id and c.active, q
   where length(q.qn) >= 2
     and ((' ' || q.qn || ' ') like ('% ' || ss.term_norm || '%')
          or (length(q.qn) >= 3 and ss.term_norm like q.qn || '%'))
$$;

-- Canal oficial (instituição ou correspondente). Só o resultado da conferência é guardado.
create table public.provider_official_channel (
  provider_id uuid primary key references public.provider_profiles(id) on delete cascade,
  institution_name text not null check (char_length(institution_name) between 2 and 120),
  role text not null check (role in ('instituicao', 'correspondente')),
  linked_institution text check (char_length(linked_institution) <= 120),
  official_url text not null check (char_length(official_url) <= 300 and official_url ~ '^https://[^[:space:]]+$'),
  checked_at timestamptz,
  checked_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (role = 'instituicao' or char_length(coalesce(linked_institution, '')) >= 2)
);

-- ---------------------------------------------------------------------------
-- 2. Verificação do perfil
-- ---------------------------------------------------------------------------
create table public.provider_verification (
  provider_id uuid primary key references public.provider_profiles(id) on delete cascade,
  status text not null default 'rascunho' check (status in ('rascunho', 'em_analise', 'pendencia', 'aprovado')),
  legal_name text check (char_length(legal_name) <= 120),            -- privado
  is_company boolean not null default false,
  company_name text check (char_length(company_name) <= 120),        -- privado
  responsible_name text check (char_length(responsible_name) <= 120),-- privado
  experience_years smallint check (experience_years between 0 and 70),
  refs_consent boolean not null default false,
  privacy_ack boolean not null default false,
  identity_checked_at timestamptz,
  identity_checked_by uuid references auth.users(id) on delete set null,
  contact_checked_at timestamptz,
  contact_checked_by uuid references auth.users(id) on delete set null,
  pending_reason text check (char_length(pending_reason) <= 500),
  submitted_at timestamptz,
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index provider_verification_status_idx on public.provider_verification(status);
create trigger provider_verification_touch before update on public.provider_verification
  for each row execute function public.touch_updated_at();

create table public.provider_references (
  id bigint generated always as identity primary key,
  provider_id uuid not null references public.provider_profiles(id) on delete cascade,
  position smallint not null check (position between 1 and 3),
  name text not null check (char_length(name) between 2 and 80),
  contact text not null check (contact ~ '^[0-9]{10,11}$'),
  service text not null check (char_length(service) between 2 and 120),
  period text check (char_length(period) <= 60),
  result text not null default 'a_conferir' check (result in ('a_conferir', 'confirmada', 'nao_confirmada')),
  checked_at timestamptz,
  checked_by uuid references auth.users(id) on delete set null,
  internal_note text check (char_length(internal_note) <= 500),     -- só a equipe
  created_at timestamptz not null default now(),
  unique (provider_id, position)
);

-- Todo perfil novo começa em rascunho.
create or replace function public.provider_verification_init() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.provider_verification (provider_id) values (new.id) on conflict do nothing;
  return new;
end $$;
create trigger provider_verification_init after insert on public.provider_profiles
  for each row execute function public.provider_verification_init();

-- Cadastros antigos entram na fila com os dados atuais e instrução para completar.
insert into public.provider_verification (provider_id, status, pending_reason)
select p.id,
       case when p.status = 'draft' then 'rascunho' else 'pendencia' end,
       case when p.status <> 'draft' then 'Complete a verificação do perfil: confirme seu nome completo e informe três referências de clientes.' end
  from public.provider_profiles p
on conflict (provider_id) do nothing;

-- Condições de aprovação: identidade e contato conferidos e ao menos uma referência confirmada.
create or replace function public.verification_ready(p_provider uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.provider_verification v
     where v.provider_id = p_provider
       and v.identity_checked_at is not null and v.contact_checked_at is not null
       and exists (select 1 from public.provider_references r where r.provider_id = v.provider_id and r.result = 'confirmada'))
$$;

-- Aprovado que perdeu alguma condição volta para análise.
create or replace function public.verification_recheck(p_provider uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.provider_verification set status = 'em_analise', decided_at = null, decided_by = null
   where provider_id = p_provider and status = 'aprovado' and not public.verification_ready(p_provider);
end $$;
revoke execute on function public.verification_recheck(uuid) from public, anon, authenticated;

-- Troca do WhatsApp exige nova conferência do contato.
create or replace function public.provider_private_contact_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.whatsapp is distinct from old.whatsapp then
    update public.provider_verification set contact_checked_at = null, contact_checked_by = null where provider_id = new.provider_id;
    perform public.verification_recheck(new.provider_id);
  end if;
  return new;
end $$;
create trigger provider_private_contact_changed after update of whatsapp on public.provider_private
  for each row execute function public.provider_private_contact_changed();

-- O prestador salva ou envia a verificação. Campos de conferência só a equipe altera.
create or replace function public.save_my_verification(
  p_legal_name text, p_is_company boolean, p_company_name text, p_responsible_name text,
  p_experience_years integer, p_refs jsonb, p_refs_consent boolean, p_privacy_ack boolean,
  p_channel jsonb default null, p_submit boolean default false
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  v public.provider_verification;
  r jsonb; pos integer; old_ref public.provider_references;
  n_refs integer; needs_channel boolean; ch public.provider_official_channel;
  nm text; ct text; sv text; pd text;
  identity_changed boolean;
begin
  if uid is null then raise exception 'Entre na sua conta' using errcode = '42501'; end if;
  if not exists (select 1 from public.provider_profiles where id = uid) then
    raise exception 'Crie seu perfil de prestador primeiro' using errcode = '42501';
  end if;
  insert into public.provider_verification (provider_id) values (uid) on conflict do nothing;
  select * into v from public.provider_verification where provider_id = uid for update;

  p_legal_name := nullif(trim(p_legal_name), '');
  p_company_name := case when p_is_company then nullif(trim(p_company_name), '') end;
  p_responsible_name := case when p_is_company then nullif(trim(p_responsible_name), '') end;
  if p_experience_years is not null and (p_experience_years < 0 or p_experience_years > 70) then
    raise exception 'Tempo de experiência inválido' using errcode = '23514';
  end if;

  identity_changed := v.legal_name is distinct from p_legal_name
                   or v.is_company is distinct from coalesce(p_is_company, false)
                   or v.company_name is distinct from p_company_name
                   or v.responsible_name is distinct from p_responsible_name;

  update public.provider_verification set
    legal_name = p_legal_name, is_company = coalesce(p_is_company, false),
    company_name = p_company_name, responsible_name = p_responsible_name,
    experience_years = p_experience_years,
    refs_consent = coalesce(p_refs_consent, false), privacy_ack = coalesce(p_privacy_ack, false),
    identity_checked_at = case when identity_changed then null else identity_checked_at end,
    identity_checked_by = case when identity_changed then null else identity_checked_by end
   where provider_id = uid;

  -- Referências: posições 1 a 3. Alterar uma referência já conferida pede nova conferência.
  for pos in 1..3 loop
    r := (select e from jsonb_array_elements(coalesce(p_refs, '[]'::jsonb)) e where (e->>'position')::int = pos limit 1);
    nm := nullif(trim(r->>'name'), ''); ct := regexp_replace(coalesce(r->>'contact', ''), '\D', '', 'g');
    sv := nullif(trim(r->>'service'), ''); pd := nullif(trim(r->>'period'), '');
    select * into old_ref from public.provider_references where provider_id = uid and position = pos;
    if nm is null and ct = '' and sv is null then
      delete from public.provider_references where provider_id = uid and position = pos;
    else
      if nm is null or sv is null or ct !~ '^[0-9]{10,11}$' then
        raise exception 'Referência %: informe nome, WhatsApp com DDD e o serviço realizado', pos using errcode = '23514';
      end if;
      if old_ref.id is null then
        insert into public.provider_references (provider_id, position, name, contact, service, period)
        values (uid, pos, nm, ct, sv, pd);
      elsif (old_ref.name, old_ref.contact, old_ref.service, coalesce(old_ref.period, '')) is distinct from (nm, ct, sv, coalesce(pd, '')) then
        update public.provider_references set name = nm, contact = ct, service = sv, period = pd,
               result = 'a_conferir', checked_at = null, checked_by = null, internal_note = null
         where id = old_ref.id;
      end if;
    end if;
  end loop;

  -- Canal oficial (para quem oferece serviço de crédito).
  if p_channel is not null and nullif(trim(p_channel->>'institution_name'), '') is not null then
    select * into ch from public.provider_official_channel where provider_id = uid;
    insert into public.provider_official_channel (provider_id, institution_name, role, linked_institution, official_url)
    values (uid, trim(p_channel->>'institution_name'), coalesce(p_channel->>'role', 'instituicao'),
            nullif(trim(p_channel->>'linked_institution'), ''), trim(p_channel->>'official_url'))
    on conflict (provider_id) do update set
      institution_name = excluded.institution_name, role = excluded.role,
      linked_institution = excluded.linked_institution, official_url = excluded.official_url, updated_at = now(),
      checked_at = case when (ch.institution_name, ch.role, coalesce(ch.linked_institution, ''), ch.official_url)
                             is distinct from (excluded.institution_name, excluded.role, coalesce(excluded.linked_institution, ''), excluded.official_url)
                        then null else public.provider_official_channel.checked_at end,
      checked_by = case when (ch.institution_name, ch.role, coalesce(ch.linked_institution, ''), ch.official_url)
                             is distinct from (excluded.institution_name, excluded.role, coalesce(excluded.linked_institution, ''), excluded.official_url)
                        then null else public.provider_official_channel.checked_by end;
  end if;

  perform public.verification_recheck(uid);

  if coalesce(p_submit, false) then
    select count(*) into n_refs from public.provider_references where provider_id = uid;
    needs_channel := exists (select 1 from public.provider_services ps join public.services s on s.id = ps.service_id
                               join public.service_categories c on c.id = s.category_id
                              where ps.provider_id = uid and c.official_channel);
    if p_legal_name is null or char_length(p_legal_name) < 5 then
      raise exception 'Informe seu nome completo' using errcode = '23514';
    end if;
    if coalesce(p_is_company, false) and (p_company_name is null or p_responsible_name is null) then
      raise exception 'Informe o nome da empresa e do responsável' using errcode = '23514';
    end if;
    if not exists (select 1 from public.provider_private where provider_id = uid and whatsapp is not null) then
      raise exception 'Informe o WhatsApp profissional em Meu perfil' using errcode = '23514';
    end if;
    if n_refs < 1 then raise exception 'Informe pelo menos uma referência' using errcode = '23514'; end if;
    if not coalesce(p_refs_consent, false) then
      raise exception 'Confirme que avisou as referências e que elas concordaram em ser contatadas' using errcode = '23514';
    end if;
    if not coalesce(p_privacy_ack, false) then
      raise exception 'Confirme que leu o aviso de privacidade' using errcode = '23514';
    end if;
    if needs_channel and not exists (select 1 from public.provider_official_channel where provider_id = uid) then
      raise exception 'Informe a instituição e o canal oficial do atendimento de crédito' using errcode = '23514';
    end if;
    update public.provider_verification
       set status = case when status = 'aprovado' then 'aprovado' else 'em_analise' end,
           submitted_at = now(), pending_reason = case when status = 'aprovado' then pending_reason end
     where provider_id = uid;
  end if;

  return (select status from public.provider_verification where provider_id = uid);
end $$;

-- ---------------------------------------------------------------------------
-- 3. Regra do piloto e visibilidade
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value) values ('verificacao_obrigatoria', '{"enabled": false}'::jsonb)
on conflict (key) do nothing;

create or replace function public.verification_required()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select (value->>'enabled')::boolean from public.app_settings where key = 'verificacao_obrigatoria'), false)
$$;

-- Com a regra ligada, só perfis aprovados aparecem e recebem contato.
create or replace function public.provider_cleared(p_provider uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select not public.verification_required()
      or exists (select 1 from public.provider_verification v where v.provider_id = p_provider and v.status = 'aprovado')
$$;

-- Serviço de categoria com canal oficial só vale para o perfil com canal conferido.
-- "Pronto" ignora se a categoria está ligada (o painel de lançamento mostra o que já pode ser habilitado);
-- "público" exige também a categoria ligada.
create or replace function public.provider_service_ready(p_provider uuid, p_service integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.services s join public.service_categories c on c.id = s.category_id
     where s.id = p_service and s.active
       and (not c.official_channel
            or exists (select 1 from public.provider_official_channel o where o.provider_id = p_provider and o.checked_at is not null)))
$$;
create or replace function public.provider_service_public(p_provider uuid, p_service integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.provider_service_ready(p_provider, p_service)
     and exists (select 1 from public.services s join public.service_categories c on c.id = s.category_id
                  where s.id = p_service and c.active)
$$;

-- Apto para o lançamento: visível na busca, contato conferido e verificação aprovada.
create or replace function public.provider_apt(p_provider uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.provider_profiles p
      join public.provider_private pp on pp.provider_id = p.id and pp.whatsapp is not null
      join public.provider_verification v on v.provider_id = p.id and v.status = 'aprovado'
     where p.id = p_provider and p.status = 'published' and public.provider_coverage(p.id) <> 'pendente')
$$;

drop policy if exists "publicados ou proprio" on public.provider_profiles;
create policy "publicados ou proprio" on public.provider_profiles for select to anon, authenticated
  using ((status = 'published' and public.provider_cleared(id)) or id = auth.uid() or public.is_admin());

create or replace function public.provider_in_community(p_provider uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.provider_profiles p
                  where p.id = p_provider and p.status = 'published' and public.provider_coverage(p.id) <> 'pendente'
                    and public.provider_cleared(p.id))
$$;

create or replace function public.contact_target_general(p_provider uuid)
returns table (whatsapp text, display_name text)
language sql stable security definer set search_path = '' as $$
  select pp.whatsapp, p.display_name
    from public.provider_profiles p join public.provider_private pp on pp.provider_id = p.id
   where p.id = p_provider and p.status = 'published' and pp.whatsapp is not null and public.provider_cleared(p.id)
$$;

create or replace function public.urgent_match_area(p_provider uuid, p_service_id integer, p_city_id smallint, p_neighborhood_id integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.provider_profiles p
      join public.availability_today a on a.provider_id = p.id
      join public.services s on s.id = p_service_id and s.urgent_pilot and s.active
      join public.cities c on c.id = p_city_id and c.is_pilot
      left join public.neighborhoods n on n.id = p_neighborhood_id
     where p.id = p_provider
       and p.status = 'published'
       and public.provider_cleared(p.id)
       and a.expires_at > now()
       and p_service_id = any (a.service_ids)
       and exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id = p_service_id)
       and a.city_id = c.id and p.city_id = c.id
       and (p.serves_whole_city
            or exists (select 1 from public.provider_areas pa
                        where pa.provider_id = p.id and (a.whole_city or pa.neighborhood_id = any (a.neighborhood_ids))))
       and (p_neighborhood_id is null
            or (n.city_id = c.id
                and (a.whole_city or n.id = any (a.neighborhood_ids))
                and (p.serves_whole_city or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = n.id))))
  )
$$;

create or replace function public.search_providers(
  p_q text default null,
  p_service_slug text default null,
  p_city_slug text default null,
  p_neighborhood_slug text default null,
  p_online boolean default false,
  p_today boolean default false,
  p_limit integer default 20,
  p_offset integer default 0,
  p_category_slug text default null
)
returns table (
  id uuid, slug text, display_name text, photo_path text, main_service text,
  area_label text, serves_online boolean, available_today boolean, total_count bigint,
  main_category text
)
language sql stable set search_path = '' as $$
  with q as (select nullif(public.normalize_text(p_q), '') as qn),
  matched as (select m.service_id from public.query_service_ids(p_q) m),
  city as (select c.id from public.cities c where c.slug = p_city_slug),
  nb as (
    select n.id, n.city_id from public.neighborhoods n join public.cities c on c.id = n.city_id
     where n.slug = p_neighborhood_slug and (p_city_slug is null or c.slug = p_city_slug)
  ),
  svc as (select s.id from public.services s join public.service_categories sc on sc.id = s.category_id and sc.active
           where s.slug = p_service_slug and s.active),
  cat as (select s.id from public.services s join public.service_categories sc on sc.id = s.category_id
           where sc.slug = p_category_slug and sc.active and s.active),
  base as (
    select p.*,
      exists (select 1 from public.availability_today a
               where a.provider_id = p.id and a.expires_at > now()) as avail
      from public.provider_profiles p
     where p.status = 'published'
       and public.provider_cleared(p.id)
       -- perfil sem nenhum serviço visível (ex.: só crédito, ainda desligado) fica fora
       and exists (select 1 from public.provider_services ps where ps.provider_id = p.id and public.provider_service_public(p.id, ps.service_id))
       and (p_service_slug is null
            or exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id = (select id from svc)
                         and public.provider_service_public(p.id, ps.service_id)))
       and (p_category_slug is null
            or exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id in (select id from cat)
                         and public.provider_service_public(p.id, ps.service_id)))
       and ((select qn from q) is null
            or p.name_norm like '%' || (select qn from q) || '%'
            or exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id in (select service_id from matched)
                         and public.provider_service_public(p.id, ps.service_id)))
       and (not coalesce(p_online, false) or p.serves_online)
       and (p.serves_online or p.serves_whole_city
            or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id))
       and (coalesce(p_online, false) or p_city_slug is null or p.city_id = (select id from city))
       and (coalesce(p_online, false) or p_neighborhood_slug is null
            or (p.serves_whole_city and p.city_id = (select city_id from nb))
            or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = (select id from nb)))
       and (not coalesce(p_today, false) or exists (
              select 1 from public.availability_today a
               where a.provider_id = p.id and a.expires_at > now()
                 and (p_service_slug is null or (select id from svc) = any (a.service_ids))
                 and (p_neighborhood_slug is null or a.whole_city or (select id from nb) = any (a.neighborhood_ids))))
  )
  select b.id, b.slug, b.display_name, b.photo_path, ms.name,
         public.provider_area_label(b.id), b.serves_online, b.avail, count(*) over (),
         mc.slug
    from base b
    left join public.services ms on ms.id = b.main_service_id and public.provider_service_public(b.id, ms.id)
    left join public.service_categories mc on mc.id = ms.category_id
   order by b.avail desc, b.published_at desc nulls last, b.id
   limit least(coalesce(p_limit, 20), 50) offset greatest(coalesce(p_offset, 0), 0)
$$;
grant execute on function public.search_providers(text, text, text, text, boolean, boolean, integer, integer, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Selos e canal oficial públicos (só perfis visíveis, só checagens feitas)
-- ---------------------------------------------------------------------------
create or replace function public.provider_badges(p_ids uuid[])
returns table (provider_id uuid, identity_checked boolean, refs_confirmed integer, experience_years smallint)
language sql stable security definer set search_path = '' as $$
  select v.provider_id,
         v.identity_checked_at is not null,
         (select count(*)::int from public.provider_references r where r.provider_id = v.provider_id and r.result = 'confirmada'),
         case when v.status <> 'rascunho' then v.experience_years end
    from public.provider_verification v
    join public.provider_profiles p on p.id = v.provider_id
   where v.provider_id = any (p_ids)
     and ((p.status = 'published' and public.provider_cleared(p.id)) or p.id = auth.uid() or public.is_admin())
$$;

create or replace function public.provider_public_channel(p_provider uuid)
returns table (institution_name text, role text, linked_institution text, official_url text)
language sql stable security definer set search_path = '' as $$
  select o.institution_name, o.role, o.linked_institution, o.official_url
    from public.provider_official_channel o
    join public.provider_profiles p on p.id = o.provider_id
   where o.provider_id = p_provider and o.checked_at is not null
     -- só com a categoria de crédito ligada pela equipe
     and exists (select 1 from public.provider_services ps join public.services s on s.id = ps.service_id and s.active
                   join public.service_categories c on c.id = s.category_id and c.active and c.official_channel
                  where ps.provider_id = o.provider_id)
     and ((p.status = 'published' and public.provider_cleared(p.id)) or p.id = auth.uid() or public.is_admin())
$$;

-- ---------------------------------------------------------------------------
-- 5. Administração: fila de verificação e cobertura do lançamento
-- ---------------------------------------------------------------------------
drop function if exists public.admin_providers(text, text, text, text, text, boolean, boolean, integer, integer);
drop function if exists public.admin_category_coverage(text);
drop function if exists public.admin_provider_base(smallint);

create or replace function public.admin_provider_base(p_city_id smallint default null)
returns table (
  id uuid, slug text, display_name text, status public.provider_status, city_id smallint,
  coverage text, area_pending boolean, available_today boolean,
  category_ids integer[], today_category_ids integer[], updated_at timestamptz,
  verification text, apt boolean, service_ids integer[], apt_service_ids integer[], submitted_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  return query
  with prof as (
    select p.*, public.provider_coverage(p.id) as cov,
           (pv.ref_street is not null or pv.ref_cep is not null) as has_ref,
           coalesce(v.status, 'rascunho') as ver, v.submitted_at as sub,
           public.provider_apt(p.id) as is_apt
      from public.provider_profiles p
      left join public.provider_private pv on pv.provider_id = p.id
      left join public.provider_verification v on v.provider_id = p.id
      left join public.cities ci on ci.id = p_city_id
     where p_city_id is null
        or p.city_id = p_city_id
        or (p.city_id is null and public.normalize_text(pv.ref_city) = ci.name_norm)
  ),
  today as (
    select pr.id as provider_id, s.id as service_id, s.category_id
      from prof pr
      join public.availability_today a on a.provider_id = pr.id
      join public.services s on s.id = any (a.service_ids)
     where pr.status = 'published'
       and pr.cov in ('cidade', 'bairros')
       and a.expires_at > now()
       and a.city_id = pr.city_id
       and s.active and s.mode in ('presencial', 'ambos')
       and exists (select 1 from public.provider_services ps where ps.provider_id = pr.id and ps.service_id = s.id)
       and (pr.serves_whole_city
            or exists (select 1 from public.provider_areas pa
                        where pa.provider_id = pr.id and (a.whole_city or pa.neighborhood_id = any (a.neighborhood_ids))))
  )
  select pr.id, pr.slug, pr.display_name, pr.status, pr.city_id,
         pr.cov,
         (pr.cov = 'pendente' and pr.has_ref and pr.status <> 'draft'),
         exists (select 1 from today t where t.provider_id = pr.id),
         coalesce((select array_agg(distinct s.category_id) from public.provider_services ps
                    join public.services s on s.id = ps.service_id
                   where ps.provider_id = pr.id and s.active), '{}'),
         coalesce((select array_agg(distinct t.category_id) from today t where t.provider_id = pr.id), '{}'),
         pr.updated_at,
         pr.ver, pr.is_apt,
         coalesce((select array_agg(ps.service_id) from public.provider_services ps
                    join public.services s on s.id = ps.service_id where ps.provider_id = pr.id and s.active), '{}'),
         case when pr.is_apt then
           coalesce((select array_agg(ps.service_id) from public.provider_services ps
                      where ps.provider_id = pr.id and public.provider_service_ready(pr.id, ps.service_id)), '{}')
         else '{}'::integer[] end,
         pr.sub
    from prof pr;
end $$;

-- p_launch: 'apto' (conta na oferta) ou 'analise' (verificação em análise ou com pendência, fora da oferta).
create or replace function public.admin_providers(
  p_city_slug text default null,
  p_q text default null,
  p_status text default null,
  p_category_slug text default null,
  p_coverage text default null,
  p_today boolean default false,
  p_area_pending boolean default false,
  p_limit integer default 50,
  p_offset integer default 0,
  p_service_slug text default null,
  p_launch text default null,
  p_verification text default null
)
returns table (
  id uuid, slug text, display_name text, status public.provider_status, coverage text,
  area_pending boolean, available_today boolean, area_label text, categories text, updated_at timestamptz,
  verification text, apt boolean, total_count bigint
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare cat_id integer; svc_id integer; qn text := nullif(public.normalize_text(p_q), '');
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  select c.id into cat_id from public.service_categories c where c.slug = p_category_slug;
  if p_category_slug is not null and cat_id is null then cat_id := -1; end if;
  select s.id into svc_id from public.services s where s.slug = p_service_slug;
  if p_service_slug is not null and svc_id is null then svc_id := -1; end if;
  return query
  select b.id, b.slug, b.display_name, b.status, b.coverage, b.area_pending, b.available_today,
         public.provider_area_label(b.id),
         (select string_agg(c.name, ', ' order by c.sort) from public.service_categories c where c.id = any (b.category_ids)),
         b.updated_at, b.verification, b.apt, count(*) over ()
    from public.admin_provider_base(public.admin_city_id(p_city_slug)) b
   where (p_city_slug is null or public.admin_city_id(p_city_slug) is not null)
     and (p_status is null or b.status::text = p_status)
     and (qn is null or public.normalize_text(b.display_name) like '%' || qn || '%')
     and (cat_id is null or cat_id = any (b.category_ids))
     and (p_coverage is null or b.coverage = p_coverage)
     and (not coalesce(p_area_pending, false) or b.area_pending)
     and (not coalesce(p_today, false) or (b.available_today and (cat_id is null or cat_id = any (b.today_category_ids))))
     and (p_verification is null
          or (p_verification = 'fila' and b.verification in ('em_analise', 'pendencia'))
          or b.verification = p_verification)
     and (p_launch is null
          or (p_launch = 'apto' and b.apt and (svc_id is null or svc_id = any (b.apt_service_ids)))
          or (p_launch = 'analise' and not b.apt and b.status <> 'suspended'
              and b.verification in ('em_analise', 'pendencia') and (svc_id is null or svc_id = any (b.service_ids))))
     and (p_launch is not null or svc_id is null or svc_id = any (b.service_ids))
   order by case when p_verification is not null then b.submitted_at end asc nulls last, b.updated_at desc, b.id
   limit least(coalesce(p_limit, 50), 200) offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.admin_category_coverage(p_city_slug text default null)
returns table (category_id integer, name text, slug text, active boolean, published bigint, available_today bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  return query
  with b as (select * from public.admin_provider_base(public.admin_city_id(p_city_slug))
              where p_city_slug is null or public.admin_city_id(p_city_slug) is not null)
  select c.id, c.name, c.slug, c.active,
         (select count(*) from b where b.status = 'published' and c.id = any (b.category_ids)),
         (select count(*) from b where b.available_today and c.id = any (b.today_category_ids))
    from public.service_categories c
   order by c.sort, c.id;
end $$;

-- Uma linha por serviço do catálogo. Um perfil com quatro serviços conta em cada uma das quatro linhas.
create or replace function public.admin_launch_coverage(p_city_slug text default null)
returns table (
  service_id integer, service_name text, service_slug text, service_active boolean,
  category_name text, category_slug text, category_active boolean, official_channel boolean,
  apt bigint, analysis bigint
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  return query
  with b as (select * from public.admin_provider_base(public.admin_city_id(p_city_slug))
              where p_city_slug is null or public.admin_city_id(p_city_slug) is not null)
  select s.id, s.name, s.slug, s.active, c.name, c.slug, c.active, c.official_channel,
         (select count(*) from b where s.id = any (b.apt_service_ids)),
         (select count(*) from b where not b.apt and b.status <> 'suspended'
                                   and b.verification in ('em_analise', 'pendencia') and s.id = any (b.service_ids))
    from public.services s
    join public.service_categories c on c.id = s.category_id
   order by c.sort, c.id, s.sort, s.id;
end $$;

-- Detalhe do cadastro para quem trata a verificação (dados restritos).
create or replace function public.admin_verification_detail(p_provider uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  return (
    select jsonb_build_object(
      'provider', jsonb_build_object('id', p.id, 'slug', p.slug, 'display_name', p.display_name, 'status', p.status,
                                     'coverage', public.provider_coverage(p.id), 'area_label', public.provider_area_label(p.id),
                                     'apt', public.provider_apt(p.id)),
      'whatsapp', pp.whatsapp,
      'services', coalesce((select jsonb_agg(jsonb_build_object('name', s.name, 'official_channel', c.official_channel) order by c.sort, s.sort)
                              from public.provider_services ps join public.services s on s.id = ps.service_id
                              join public.service_categories c on c.id = s.category_id where ps.provider_id = p.id), '[]'::jsonb),
      'verification', to_jsonb(v) - 'identity_checked_by' - 'contact_checked_by' - 'decided_by'
                      || jsonb_build_object(
                           'identity_checked_by', (select u.email::text from auth.users u where u.id = v.identity_checked_by),
                           'contact_checked_by', (select u.email::text from auth.users u where u.id = v.contact_checked_by),
                           'decided_by', (select u.email::text from auth.users u where u.id = v.decided_by)),
      'references', coalesce((select jsonb_agg(to_jsonb(r) - 'checked_by'
                                               || jsonb_build_object('checked_by', (select u.email::text from auth.users u where u.id = r.checked_by))
                                               order by r.position)
                                from public.provider_references r where r.provider_id = p.id), '[]'::jsonb),
      'channel', (select to_jsonb(o) - 'checked_by' from public.provider_official_channel o where o.provider_id = p.id),
      'ready', public.verification_ready(p.id)
    )
      from public.provider_profiles p
      left join public.provider_private pp on pp.provider_id = p.id
      left join public.provider_verification v on v.provider_id = p.id
     where p.id = p_provider
  );
end $$;

-- Conferências e decisão. O histórico registra a ação, nunca contatos ou documentos.
create or replace function public.admin_verification_action(p_provider uuid, p_action text, p_ref bigint default null, p_note text default null)
returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); n integer;
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  p_note := nullif(trim(p_note), '');
  insert into public.provider_verification (provider_id) values (p_provider) on conflict do nothing;
  case p_action
    when 'identidade_ok' then
      update public.provider_verification set identity_checked_at = now(), identity_checked_by = uid where provider_id = p_provider;
    when 'identidade_desfazer' then
      update public.provider_verification set identity_checked_at = null, identity_checked_by = null where provider_id = p_provider;
    when 'contato_ok' then
      if not exists (select 1 from public.provider_private where provider_id = p_provider and whatsapp is not null) then
        raise exception 'O perfil ainda não tem WhatsApp' using errcode = '23514';
      end if;
      update public.provider_verification set contact_checked_at = now(), contact_checked_by = uid where provider_id = p_provider;
    when 'contato_desfazer' then
      update public.provider_verification set contact_checked_at = null, contact_checked_by = null where provider_id = p_provider;
    when 'referencia_confirmada', 'referencia_nao_confirmada', 'referencia_desfazer' then
      update public.provider_references
         set result = case p_action when 'referencia_confirmada' then 'confirmada' when 'referencia_nao_confirmada' then 'nao_confirmada' else 'a_conferir' end,
             checked_at = case when p_action = 'referencia_desfazer' then null else now() end,
             checked_by = case when p_action = 'referencia_desfazer' then null else uid end,
             internal_note = p_note
       where id = p_ref and provider_id = p_provider;
      get diagnostics n = row_count;
      if n = 0 then raise exception 'Referência não encontrada' using errcode = 'P0002'; end if;
    when 'canal_ok' then
      update public.provider_official_channel set checked_at = now(), checked_by = uid where provider_id = p_provider;
      get diagnostics n = row_count;
      if n = 0 then raise exception 'Canal oficial não informado' using errcode = 'P0002'; end if;
    when 'canal_desfazer' then
      update public.provider_official_channel set checked_at = null, checked_by = null where provider_id = p_provider;
    when 'aprovar' then
      if not public.verification_ready(p_provider) then
        raise exception 'Para aprovar: identidade e contato conferidos e ao menos uma referência confirmada' using errcode = '23514';
      end if;
      update public.provider_verification set status = 'aprovado', pending_reason = null, decided_at = now(), decided_by = uid
       where provider_id = p_provider;
    when 'pendencia' then
      if p_note is null then raise exception 'Explique a pendência para o prestador' using errcode = '23514'; end if;
      update public.provider_verification set status = 'pendencia', pending_reason = p_note, decided_at = now(), decided_by = uid
       where provider_id = p_provider;
    else
      raise exception 'Ação inválida' using errcode = '22023';
  end case;
  perform public.verification_recheck(p_provider);
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (uid, 'verificacao_' || p_action, 'provider', p_provider::text,
          case when p_action in ('pendencia', 'aprovar') then p_note end);
  return (select status from public.provider_verification where provider_id = p_provider);
end $$;

-- ---------------------------------------------------------------------------
-- 6. Medição do piloto (sem dados pessoais: nem conta, nem IP, nem texto digitado)
-- ---------------------------------------------------------------------------
create table public.usage_events (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('busca', 'busca_hoje', 'contato_geral', 'contato_hoje', 'canal_oficial')),
  service_id integer references public.services(id) on delete set null,
  category_id integer references public.service_categories(id) on delete set null,
  city_id smallint references public.cities(id),
  results integer,
  created_at timestamptz not null default now()
);
create index usage_events_created_idx on public.usage_events(created_at desc);

create or replace function public.admin_usage_summary(p_days integer default 30)
returns table (category_id integer, category_name text, searches bigint, searches_found bigint, contacts bigint, official bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  return query
  select e.category_id, coalesce(c.name, 'Sem categoria (busca por nome ou termo livre)'),
         count(*) filter (where e.kind in ('busca', 'busca_hoje')),
         count(*) filter (where e.kind in ('busca', 'busca_hoje') and e.results > 0),
         count(*) filter (where e.kind in ('contato_geral', 'contato_hoje')),
         count(*) filter (where e.kind = 'canal_oficial')
    from public.usage_events e
    left join public.service_categories c on c.id = e.category_id
   where e.created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365))
   group by e.category_id, c.name, c.sort
   order by count(*) desc, c.sort nulls last;
end $$;

-- ---------------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------------
alter table public.provider_verification enable row level security;
alter table public.provider_references enable row level security;
alter table public.provider_official_channel enable row level security;
alter table public.usage_events enable row level security;

revoke all on public.provider_verification, public.provider_references, public.provider_official_channel, public.usage_events from anon, authenticated;
grant select on public.provider_verification to authenticated;
grant select (id, provider_id, position, name, contact, service, period, result, checked_at, created_at) on public.provider_references to authenticated;
grant select (provider_id, institution_name, role, linked_institution, official_url, checked_at, updated_at) on public.provider_official_channel to authenticated;

create policy "dono ou admin" on public.provider_verification for select to authenticated
  using (provider_id = auth.uid() or public.is_admin());
create policy "dono ou admin" on public.provider_references for select to authenticated
  using (provider_id = auth.uid() or public.is_admin());
create policy "dono ou admin" on public.provider_official_channel for select to authenticated
  using (provider_id = auth.uid() or public.is_admin());
-- usage_events: sem políticas; só o servidor (service_role) grava, e a equipe lê pelo resumo.

revoke execute on function public.save_my_verification(text, boolean, text, text, integer, jsonb, boolean, boolean, jsonb, boolean) from public, anon;
grant execute on function public.save_my_verification(text, boolean, text, text, integer, jsonb, boolean, boolean, jsonb, boolean) to authenticated;
revoke execute on function public.verification_ready(uuid) from public, anon;
grant execute on function public.verification_ready(uuid) to authenticated;
grant execute on function public.verification_required() to anon, authenticated;
grant execute on function public.provider_cleared(uuid) to anon, authenticated;
grant execute on function public.provider_service_ready(uuid, integer) to anon, authenticated;
grant execute on function public.provider_service_public(uuid, integer) to anon, authenticated;
revoke execute on function public.provider_apt(uuid) from public, anon;
grant execute on function public.provider_apt(uuid) to authenticated;
grant execute on function public.provider_badges(uuid[]) to anon, authenticated;
grant execute on function public.provider_public_channel(uuid) to anon, authenticated;
revoke execute on function public.admin_provider_base(smallint) from public, anon;
revoke execute on function public.admin_providers(text, text, text, text, text, boolean, boolean, integer, integer, text, text, text) from public, anon;
revoke execute on function public.admin_category_coverage(text) from public, anon;
revoke execute on function public.admin_launch_coverage(text) from public, anon;
revoke execute on function public.admin_verification_detail(uuid) from public, anon;
revoke execute on function public.admin_verification_action(uuid, text, bigint, text) from public, anon;
revoke execute on function public.admin_usage_summary(integer) from public, anon;
grant execute on function public.admin_provider_base(smallint) to authenticated;
grant execute on function public.admin_providers(text, text, text, text, text, boolean, boolean, integer, integer, text, text, text) to authenticated;
grant execute on function public.admin_category_coverage(text) to authenticated;
grant execute on function public.admin_launch_coverage(text) to authenticated;
grant execute on function public.admin_verification_detail(uuid) to authenticated;
grant execute on function public.admin_verification_action(uuid, text, bigint, text) to authenticated;
grant execute on function public.admin_usage_summary(integer) to authenticated;

-- Histórico: configurações (chave em vez de id) também ficam registradas, com o valor salvo.
-- Corrige o salvamento de configurações pela administração (antes o histórico ficava sem alvo e a gravação falhava).
create or replace function public.log_catalog_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare rec jsonb := to_jsonb(coalesce(new, old));
begin
  if auth.uid() is not null then
    insert into public.moderation_log(actor_id, action, target_type, target_id, note)
    values (auth.uid(), lower(tg_op), tg_table_name, coalesce(rec->>'id', rec->>'key'),
            coalesce(rec->>'name', rec->>'term', rec->>'key', '') ||
            case when tg_table_name = 'app_settings' then ' ' || coalesce(rec->>'value', '') else '' end ||
            case when tg_op = 'UPDATE' and (to_jsonb(old)->>'active') is distinct from (to_jsonb(new)->>'active')
                 then ' (ativo: ' || (to_jsonb(new)->>'active') || ')' else '' end ||
            case when tg_op = 'UPDATE' and (to_jsonb(old)->>'urgent_pilot') is distinct from (to_jsonb(new)->>'urgent_pilot')
                 then ' (Preciso para hoje: ' || (to_jsonb(new)->>'urgent_pilot') || ')' else '' end);
  end if;
  return coalesce(new, old);
end $$;


-- ===== 20261126000200_agendamento.sql =====
-- Fase 1 do modelo "serviço com preço fixo": pacotes padronizados, agendamento, escolha do profissional,
-- acompanhamento por status e registro do pagamento na entrega. Tudo aditivo: nada existente é apagado.

-- ---------------------------------------------------------------------------
-- Pacotes (serviço padronizado com preço) e adicionais
-- ---------------------------------------------------------------------------
create table public.service_packages (
  id integer generated always as identity primary key,
  service_id integer not null references public.services(id),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 3 and 80),
  name text not null check (char_length(trim(name)) between 3 and 80),
  description text not null default '' check (char_length(description) <= 400),
  includes text[] not null default '{}' check (cardinality(includes) <= 10),
  excludes text[] not null default '{}' check (cardinality(excludes) <= 10),
  duration_min integer not null check (duration_min between 10 and 720),
  price_cents integer not null check (price_cents between 100 and 10000000),
  price_from boolean not null default false,
  featured boolean not null default false,
  active boolean not null default true,
  sort integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index service_packages_service_idx on public.service_packages(service_id);
create trigger service_packages_touch before update on public.service_packages for each row execute function public.touch_updated_at();
create trigger log_packages after insert or update or delete on public.service_packages for each row execute function public.log_catalog_change();

create table public.package_addons (
  id integer generated always as identity primary key,
  package_id integer not null references public.service_packages(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 3 and 80),
  price_cents integer not null check (price_cents between 0 and 10000000),
  active boolean not null default true,
  sort integer not null default 100
);
create index package_addons_package_idx on public.package_addons(package_id);

alter table public.service_packages enable row level security;
alter table public.package_addons enable row level security;
create policy "leitura publica" on public.service_packages for select to anon, authenticated using (active or public.is_admin());
create policy "admin escreve" on public.service_packages for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "leitura publica" on public.package_addons for select to anon, authenticated using (active or public.is_admin());
create policy "admin escreve" on public.package_addons for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Pacote que pode ser agendado agora: ele, o serviço e a categoria ativos.
create or replace function public.package_bookable(p_package integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.service_packages k
                   join public.services s on s.id = k.service_id
                   join public.service_categories c on c.id = s.category_id
                  where k.id = p_package and k.active and s.active and c.active)
$$;

-- ---------------------------------------------------------------------------
-- Pedidos (agendamentos)
-- ---------------------------------------------------------------------------
create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)),
  client_id uuid not null references auth.users(id) on delete cascade,
  city_id smallint not null references public.cities(id),
  neighborhood_id integer not null references public.neighborhoods(id),
  service_id integer not null references public.services(id),
  scheduled_date date not null,
  time_slot text not null check (time_slot in ('manha', 'tarde', 'noite')),
  notes text check (char_length(notes) <= 600),
  status text not null default 'solicitado'
    check (status in ('solicitado', 'confirmado', 'a_caminho', 'em_andamento', 'concluido', 'cancelado')),
  provider_id uuid references public.provider_profiles(id) on delete set null,
  total_cents integer not null check (total_cents >= 0),
  price_from boolean not null default false,
  payment_method text not null check (payment_method in ('pix_na_entrega', 'dinheiro_na_entrega')),
  commission_pct numeric(5, 2),
  commission_cents integer,
  cancel_kind text check (cancel_kind in ('cliente', 'profissional', 'nao_compareceu', 'equipe')),
  cancel_reason text check (char_length(cancel_reason) <= 300),
  confirmed_at timestamptz,
  completed_at timestamptz,
  canceled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index bookings_client_idx on public.bookings(client_id, created_at desc);
create index bookings_provider_idx on public.bookings(provider_id, scheduled_date);
create index bookings_date_idx on public.bookings(scheduled_date, status);
create trigger bookings_touch before update on public.bookings for each row execute function public.touch_updated_at();

-- Endereço e telefone do cliente: o profissional só vê depois de confirmar o pedido.
create table public.booking_private (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  address_line text not null check (char_length(trim(address_line)) between 5 and 200),
  contact_phone text not null check (contact_phone ~ '^[0-9]{10,11}$')
);

create table public.booking_items (
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.bookings(id) on delete cascade,
  package_id integer references public.service_packages(id) on delete set null,
  name text not null,
  qty integer not null check (qty between 1 and 10),
  unit_cents integer not null,
  addons jsonb not null default '[]',
  subtotal_cents integer not null
);
create index booking_items_booking_idx on public.booking_items(booking_id);

create table public.booking_events (
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.bookings(id) on delete cascade,
  status text not null,
  actor_role text not null check (actor_role in ('cliente', 'profissional', 'equipe', 'sistema')),
  actor_id uuid references auth.users(id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);
create index booking_events_booking_idx on public.booking_events(booking_id, created_at);

-- Pagamento: na fase 1 só "na entrega" (Pix ou dinheiro), registrado por quem recebeu.
-- `gateway` e `gateway_ref` ficam prontos para o "Pix garantido" (valor retido até o cliente confirmar).
create table public.payments (
  id bigint generated always as identity primary key,
  booking_id uuid not null unique references public.bookings(id) on delete cascade,
  method text not null check (method in ('pix_na_entrega', 'dinheiro_na_entrega', 'pix_garantido')),
  gateway text not null default 'na_entrega',
  gateway_ref text,
  status text not null default 'pendente' check (status in ('pendente', 'retido', 'pago', 'estornado')),
  amount_cents integer not null,
  paid_at timestamptz,
  recorded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.bookings enable row level security;
alter table public.booking_private enable row level security;
alter table public.booking_items enable row level security;
alter table public.booking_events enable row level security;
alter table public.payments enable row level security;

create or replace function public.booking_visible(p_booking uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.bookings b
                  where b.id = p_booking and (b.client_id = auth.uid() or b.provider_id = auth.uid() or public.is_admin()))
$$;

create policy "cliente, profissional ou equipe" on public.bookings for select to authenticated
  using (client_id = auth.uid() or provider_id = auth.uid() or public.is_admin());
create policy "cliente, profissional confirmado ou equipe" on public.booking_private for select to authenticated
  using (exists (select 1 from public.bookings b where b.id = booking_id
                  and (b.client_id = auth.uid() or public.is_admin()
                       or (b.provider_id = auth.uid() and b.status in ('confirmado', 'a_caminho', 'em_andamento', 'concluido')))));
create policy "quem ve o pedido" on public.booking_items for select to authenticated using (public.booking_visible(booking_id));
create policy "quem ve o pedido" on public.booking_events for select to authenticated using (public.booking_visible(booking_id));
create policy "quem ve o pedido" on public.payments for select to authenticated using (public.booking_visible(booking_id));

-- Avaliação do cliente depois do serviço concluído (uma por pedido). Entra na nota usada para sugerir profissionais.
create table public.booking_reviews (
  booking_id uuid primary key references public.bookings (id) on delete cascade,
  provider_id uuid not null references public.provider_profiles (id) on delete cascade,
  client_id uuid not null references auth.users (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 500),
  created_at timestamptz not null default now()
);
create index booking_reviews_provider_idx on public.booking_reviews (provider_id);
alter table public.booking_reviews enable row level security;
create policy "quem ve o pedido" on public.booking_reviews for select to authenticated using (public.booking_visible(booking_id));
-- Nenhuma política de escrita: tudo passa pelas funções abaixo.

insert into public.app_settings (key, value) values
  ('comissao', '{"percent": 12}'),
  ('prazo_aceite', '{"minutes": 10}')
on conflict (key) do nothing;

-- Data de hoje e hora em Campo Grande.
create or replace function public.cg_now()
returns timestamp language sql stable set search_path = '' as $$
  select (now() at time zone 'America/Campo_Grande')
$$;

-- Faixa ainda dá para hoje: até 1 hora antes do fim (manhã 8h–12h, tarde 12h–18h, noite 18h–21h).
create or replace function public.slot_open(p_date date, p_slot text)
returns boolean language sql stable set search_path = '' as $$
  select case
           when p_date > public.cg_now()::date then p_date <= public.cg_now()::date + 14
           when p_date < public.cg_now()::date then false
           else public.cg_now()::time < case p_slot when 'manha' then time '11:00' when 'tarde' then time '17:00' else time '20:00' end
         end
$$;

-- Alguém confirmou "Atendo hoje" para o serviço do pacote (para destacar "Hoje").
create or replace function public.package_today(p_package integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.service_packages k
                   join public.availability_today a on k.service_id = any (a.service_ids) and a.expires_at > now()
                   join public.provider_profiles p on p.id = a.provider_id and p.status = 'published'
                  where k.id = p_package and public.provider_cleared(p.id))
$$;

-- Profissionais que podem atender o pedido, já ordenados (os 3 melhores).
-- Sem notas na fase 1, a ordem usa: atende hoje, comparecimento, serviços concluídos, selos e se atende o bairro
-- pela lista de bairros (mais perto) em vez da cidade toda.
create or replace function public.booking_candidates(p_booking uuid)
returns table (provider_id uuid, slug text, display_name text, photo_path text, available_today boolean,
               completed integer, show_rate integer, identity_checked boolean, refs_confirmed integer, near boolean,
               rating numeric, reviews integer)
language sql stable security definer set search_path = '' as $$
  with b as (select * from public.bookings where id = p_booking
               and (client_id = auth.uid() or public.is_admin() or auth.role() = 'service_role')),
  base as (
    select p.id, p.slug, p.display_name, p.photo_path,
           exists (select 1 from public.availability_today a
                    where a.provider_id = p.id and a.expires_at > now() and b.service_id = any (a.service_ids)
                      and (a.whole_city or b.neighborhood_id = any (a.neighborhood_ids))) as today,
           exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = b.neighborhood_id) as near,
           (select count(*)::int from public.bookings x where x.provider_id = p.id and x.status = 'concluido') as done,
           (select count(*)::int from public.bookings x where x.provider_id = p.id and x.cancel_kind = 'nao_compareceu') as noshow,
           coalesce((select v.identity_checked_at is not null from public.provider_verification v where v.provider_id = p.id), false) as idok,
           (select count(*)::int from public.provider_references r where r.provider_id = p.id and r.result = 'confirmada') as refs,
           (select round(avg(rv.rating), 1) from public.booking_reviews rv where rv.provider_id = p.id) as stars,
           (select count(*)::int from public.booking_reviews rv where rv.provider_id = p.id) as nrev,
           b.scheduled_date = public.cg_now()::date as for_today
      from b
      join public.provider_profiles p on p.city_id = b.city_id and p.status = 'published'
      join public.provider_private pp on pp.provider_id = p.id and pp.whatsapp is not null
     where public.provider_cleared(p.id)
       and public.provider_coverage(p.id) <> 'pendente'
       and exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id = b.service_id)
       and public.provider_service_public(p.id, b.service_id)
       and (p.serves_whole_city or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = b.neighborhood_id))
       and not exists (select 1 from public.bookings o where o.provider_id = p.id and o.id <> b.id
                        and o.scheduled_date = b.scheduled_date and o.time_slot = b.time_slot
                        and o.status in ('confirmado', 'a_caminho', 'em_andamento'))
  )
  select id, slug, display_name, photo_path, today and for_today, done,
         case when done + noshow = 0 then null else round(100.0 * done / (done + noshow))::int end,
         idok, refs, near, stars, nrev
    from base
   where not for_today or today
   order by (today and for_today) desc, coalesce(stars, 4.5) desc, coalesce(case when done + noshow = 0 then null else 100.0 * done / (done + noshow) end, 90) desc,
            done desc, idok desc, refs desc, near desc, display_name
   limit 3
$$;

create or replace function public.booking_log(p_booking uuid, p_status text, p_role text, p_note text default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.booking_events (booking_id, status, actor_role, actor_id, note)
  values (p_booking, p_status, p_role, auth.uid(), p_note)
$$;

-- Cria o pedido com o preço calculado no banco. Se só houver um profissional possível, ele já é escolhido.
create or replace function public.create_booking(
  p_package integer, p_qty integer, p_addons integer[], p_date date, p_slot text, p_neighborhood integer,
  p_address text, p_phone text, p_notes text, p_payment text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  k public.service_packages;
  nb public.neighborhoods;
  addon_rows jsonb;
  addon_sum integer;
  unit integer;
  bid uuid;
  only_one uuid;
  n integer;
  phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if uid is null then raise exception 'login_required'; end if;
  if not public.rate_limit_hit('booking', uid::text, 6, 3600) then raise exception 'rate_limited'; end if;
  select * into k from public.service_packages where id = p_package;
  if k.id is null or not public.package_bookable(k.id) then raise exception 'package_unavailable'; end if;
  if p_qty is null or p_qty < 1 or p_qty > 10 then raise exception 'invalid_qty'; end if;
  if p_slot not in ('manha', 'tarde', 'noite') or p_date is null or not public.slot_open(p_date, p_slot) then raise exception 'invalid_slot'; end if;
  select n2.* into nb from public.neighborhoods n2 join public.cities c on c.id = n2.city_id and c.is_pilot where n2.id = p_neighborhood;
  if nb.id is null then raise exception 'invalid_neighborhood'; end if;
  if char_length(trim(coalesce(p_address, ''))) not between 5 and 200 then raise exception 'invalid_address'; end if;
  if phone !~ '^[0-9]{10,11}$' then raise exception 'invalid_phone'; end if;
  if char_length(coalesce(p_notes, '')) > 600 then raise exception 'invalid_notes'; end if;
  if p_payment not in ('pix_na_entrega', 'dinheiro_na_entrega') then raise exception 'invalid_payment'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'price_cents', a.price_cents) order by a.sort, a.id), '[]'),
         coalesce(sum(a.price_cents), 0)::int, count(*)::int
    into addon_rows, addon_sum, n
    from public.package_addons a
   where a.package_id = k.id and a.active and a.id = any (coalesce(p_addons, '{}'));
  if n <> cardinality(array(select distinct x from unnest(coalesce(p_addons, '{}')) x)) then raise exception 'invalid_addons'; end if;
  unit := k.price_cents + addon_sum;

  insert into public.bookings (client_id, city_id, neighborhood_id, service_id, scheduled_date, time_slot, notes,
                               total_cents, price_from, payment_method)
  values (uid, nb.city_id, nb.id, k.service_id, p_date, p_slot, nullif(trim(coalesce(p_notes, '')), ''),
          unit * p_qty, k.price_from, p_payment)
  returning id into bid;
  insert into public.booking_private (booking_id, address_line, contact_phone) values (bid, trim(p_address), phone);
  insert into public.booking_items (booking_id, package_id, name, qty, unit_cents, addons, subtotal_cents)
  values (bid, k.id, k.name, p_qty, unit, addon_rows, unit * p_qty);
  insert into public.payments (booking_id, method, amount_cents) values (bid, p_payment, unit * p_qty);
  perform public.booking_log(bid, 'solicitado', 'cliente');

  select count(*)::int, (array_agg(c.provider_id))[1] into n, only_one from public.booking_candidates(bid) c;
  if n = 1 then
    update public.bookings set provider_id = only_one where id = bid;
    perform public.booking_log(bid, 'profissional_escolhido', 'sistema', 'Único profissional disponível');
  end if;
  return bid;
end $$;

-- Cliente escolhe um dos profissionais sugeridos (enquanto o pedido não foi confirmado).
create or replace function public.choose_booking_provider(p_booking uuid, p_provider uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id = p_booking for update;
  if b.id is null or b.client_id is distinct from auth.uid() then raise exception 'not_allowed'; end if;
  if b.status <> 'solicitado' then raise exception 'invalid_status'; end if;
  if not exists (select 1 from public.booking_candidates(p_booking) c where c.provider_id = p_provider) then raise exception 'invalid_provider'; end if;
  update public.bookings set provider_id = p_provider where id = p_booking;
  perform public.booking_log(p_booking, 'profissional_escolhido', 'cliente');
end $$;

-- Mudança de status por quem pode:
--   profissional escolhido: confirmar/recusar (solicitado), a_caminho, em_andamento, concluido, pago;
--   cliente: cancelar enquanto solicitado ou confirmado;
--   equipe: qualquer passo, cancelar (com o tipo) e marcar pago.
create or replace function public.booking_action(p_booking uuid, p_action text, p_note text default null, p_cancel_kind text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  uid uuid := auth.uid();
  role text;
  next_status text;
  pct numeric;
  note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into b from public.bookings where id = p_booking for update;
  if b.id is null then raise exception 'not_found'; end if;
  role := case when public.is_admin() then 'equipe' when b.provider_id = uid then 'profissional'
               when b.client_id = uid then 'cliente' end;
  if role is null then raise exception 'not_allowed'; end if;
  if char_length(coalesce(note, '')) > 300 then raise exception 'invalid_note'; end if;

  if p_action = 'cancelar' then
    if b.status in ('concluido', 'cancelado') then raise exception 'invalid_status'; end if;
    if role = 'cliente' and b.status not in ('solicitado', 'confirmado') then raise exception 'invalid_status'; end if;
    if role = 'profissional' then raise exception 'not_allowed'; end if;
    update public.bookings set status = 'cancelado', canceled_at = now(),
           cancel_kind = case when role = 'cliente' then 'cliente'
                              when p_cancel_kind in ('profissional', 'nao_compareceu', 'equipe', 'cliente') then p_cancel_kind else 'equipe' end,
           cancel_reason = note
     where id = b.id;
    update public.payments set status = 'estornado' where booking_id = b.id and status = 'retido';
    perform public.booking_log(b.id, 'cancelado', role, note);
    return 'cancelado';
  end if;

  if p_action = 'recusar' then
    if role not in ('profissional', 'equipe') or b.status <> 'solicitado' or b.provider_id is null then raise exception 'invalid_status'; end if;
    update public.bookings set provider_id = null where id = b.id;
    perform public.booking_log(b.id, 'recusado', role, note);
    return 'solicitado';
  end if;

  if p_action = 'pago' then
    if role not in ('profissional', 'equipe') or b.status <> 'concluido' then raise exception 'invalid_status'; end if;
    update public.payments set status = 'pago', paid_at = now(), recorded_by = uid where booking_id = b.id and status in ('pendente', 'retido');
    perform public.booking_log(b.id, 'pago', role, note);
    return 'pago';
  end if;

  if role = 'cliente' then raise exception 'not_allowed'; end if;
  next_status := case b.status when 'solicitado' then 'confirmado' when 'confirmado' then 'a_caminho'
                               when 'a_caminho' then 'em_andamento' when 'em_andamento' then 'concluido' end;
  if next_status is null or p_action <> next_status then raise exception 'invalid_status'; end if;
  if b.provider_id is null then raise exception 'no_provider'; end if;
  if next_status = 'concluido' then
    pct := coalesce((select (value->>'percent')::numeric from public.app_settings where key = 'comissao'), 12);
    update public.bookings set status = 'concluido', completed_at = now(), commission_pct = pct,
           commission_cents = round(b.total_cents * pct / 100) where id = b.id;
  else
    update public.bookings set status = next_status,
           confirmed_at = case when next_status = 'confirmado' then now() else confirmed_at end
     where id = b.id;
  end if;
  perform public.booking_log(b.id, next_status, role, note);
  return next_status;
end $$;

-- Equipe atribui ou troca o profissional (qualquer um publicado que faça o serviço).
create or replace function public.admin_assign_booking(p_booking uuid, p_provider uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.bookings;
begin
  if not public.is_admin() then raise exception 'not_allowed'; end if;
  select * into b from public.bookings where id = p_booking for update;
  if b.id is null or b.status in ('concluido', 'cancelado') then raise exception 'invalid_status'; end if;
  if p_provider is not null and not exists (
    select 1 from public.provider_profiles p join public.provider_services ps on ps.provider_id = p.id and ps.service_id = b.service_id
     where p.id = p_provider and p.status = 'published') then raise exception 'invalid_provider'; end if;
  update public.bookings set provider_id = p_provider,
         status = 'solicitado',
         confirmed_at = null
   where id = b.id;
  perform public.booking_log(b.id, 'profissional_trocado', 'equipe', null);
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'pedido_atribuir', 'booking', b.id::text, coalesce(p_provider::text, 'sem profissional'));
end $$;

-- Contato do outro lado, só depois da confirmação (o telefone fica mascarado antes disso).
create or replace function public.booking_contacts(p_booking uuid)
returns table (provider_whatsapp text, provider_name text, provider_slug text, client_phone text, address_line text)
language sql stable security definer set search_path = '' as $$
  select case when b.status in ('confirmado', 'a_caminho', 'em_andamento', 'concluido') and (b.client_id = auth.uid() or public.is_admin()) then pp.whatsapp end,
         p.display_name, p.slug,
         case when b.status in ('confirmado', 'a_caminho', 'em_andamento', 'concluido') or public.is_admin() then bp.contact_phone end,
         case when b.status in ('confirmado', 'a_caminho', 'em_andamento', 'concluido') or b.client_id = auth.uid() or public.is_admin() then bp.address_line end
    from public.bookings b
    left join public.provider_profiles p on p.id = b.provider_id
    left join public.provider_private pp on pp.provider_id = b.provider_id
    left join public.booking_private bp on bp.booking_id = b.id
   where b.id = p_booking and (b.client_id = auth.uid() or b.provider_id = auth.uid() or public.is_admin())
$$;

-- Cliente avalia o serviço concluído (1 a 5 estrelas e comentário opcional).
create or replace function public.review_booking(p_booking uuid, p_rating integer, p_comment text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.bookings; c text := nullif(trim(coalesce(p_comment, '')), '');
begin
  select * into b from public.bookings where id = p_booking for update;
  if b.id is null or b.client_id is distinct from auth.uid() then raise exception 'not_allowed'; end if;
  if b.status <> 'concluido' or b.provider_id is null then raise exception 'invalid_status'; end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'invalid_rating'; end if;
  if c is not null and char_length(c) > 500 then raise exception 'invalid_comment'; end if;
  if exists (select 1 from public.booking_reviews where booking_id = p_booking) then raise exception 'already_reviewed'; end if;
  insert into public.booking_reviews (booking_id, provider_id, client_id, rating, comment) values (p_booking, b.provider_id, b.client_id, p_rating, c);
  perform public.booking_log(p_booking, 'avaliado', 'cliente', p_rating || ' de 5');
end $$;

revoke all on public.bookings, public.booking_private, public.booking_items, public.booking_events, public.payments from anon;
revoke all on public.booking_reviews from anon;
revoke insert, update, delete on public.booking_reviews from authenticated;
revoke execute on function public.review_booking(uuid, integer, text) from public, anon;
grant execute on function public.review_booking(uuid, integer, text) to authenticated;
revoke insert, update, delete on public.bookings, public.booking_private, public.booking_items, public.booking_events, public.payments from authenticated;
revoke execute on function public.booking_log(uuid, text, text, text) from public, anon, authenticated;
revoke execute on function public.create_booking(integer, integer, integer[], date, text, integer, text, text, text, text) from public, anon;
grant execute on function public.create_booking(integer, integer, integer[], date, text, integer, text, text, text, text) to authenticated;
revoke execute on function public.booking_candidates(uuid) from public, anon;
grant execute on function public.booking_candidates(uuid) to authenticated, service_role;
revoke execute on function public.choose_booking_provider(uuid, uuid) from public, anon;
grant execute on function public.choose_booking_provider(uuid, uuid) to authenticated;
revoke execute on function public.booking_action(uuid, text, text, text) from public, anon;
grant execute on function public.booking_action(uuid, text, text, text) to authenticated;
revoke execute on function public.admin_assign_booking(uuid, uuid) from public, anon;
grant execute on function public.admin_assign_booking(uuid, uuid) to authenticated;
revoke execute on function public.booking_contacts(uuid) from public, anon;
grant execute on function public.booking_contacts(uuid) to authenticated;
grant execute on function public.package_bookable(integer) to anon, authenticated;
grant execute on function public.package_today(integer) to anon, authenticated;
grant execute on function public.slot_open(date, text) to anon, authenticated;
grant execute on function public.cg_now() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Catálogo inicial (valores de referência, editáveis no admin)
-- ---------------------------------------------------------------------------
insert into public.service_packages (service_id, slug, name, description, includes, excludes, duration_min, price_cents, price_from, featured, sort)
select s.id, v.slug, v.name, v.description, v.includes, v.excludes, v.duration_min, v.price_cents, v.price_from, v.featured, v.sort
  from (values
    ('eletricista', 'trocar-chuveiro', 'Trocar chuveiro', 'Troca do chuveiro elétrico por um novo que você já comprou.',
      array['Retirada do chuveiro antigo', 'Instalação e teste do novo', 'Vedação da conexão de água'],
      array['Chuveiro novo', 'Troca de fiação ou disjuntor', 'Quebra de parede'], 60, 9000, false, true, 10),
    ('eletricista', 'instalar-tomada-interruptor', 'Instalar tomada ou interruptor', 'Instalação ou troca de uma tomada ou interruptor em ponto que já existe.',
      array['Instalação de 1 tomada ou interruptor', 'Teste do ponto'],
      array['Material (tomada, espelho)', 'Puxar fiação nova', 'Abrir parede'], 40, 6000, false, false, 20),
    ('eletricista', 'instalar-ventilador-de-teto', 'Instalar ventilador de teto', 'Montagem e instalação de ventilador de teto em ponto com fiação pronta.',
      array['Montagem do ventilador', 'Fixação no teto', 'Ligação e teste'],
      array['Ventilador', 'Suporte especial para forro de gesso', 'Fiação nova'], 90, 15000, false, true, 30),
    ('encanador', 'desentupir-pia', 'Desentupir pia', 'Desentupimento de pia de cozinha ou banheiro.',
      array['Desentupimento do sifão e do cano', 'Teste de escoamento'],
      array['Troca de cano quebrado', 'Caixa de gordura', 'Esgoto da rua'], 60, 12000, false, true, 10),
    ('encanador', 'trocar-torneira', 'Trocar torneira', 'Troca de torneira de pia ou tanque por uma nova que você já comprou.',
      array['Retirada da torneira antiga', 'Instalação e vedação da nova'],
      array['Torneira nova', 'Troca de registro'], 40, 7000, false, true, 20),
    ('encanador', 'consertar-vazamento-simples', 'Consertar vazamento simples', 'Conserto de vazamento aparente em torneira, sifão, flexível ou registro.',
      array['Localização do vazamento aparente', 'Troca de vedação, flexível ou reparo simples'],
      array['Vazamento dentro da parede ou do piso', 'Peças maiores'], 60, 10000, true, false, 30),
    ('diarista', 'diaria-4-horas', 'Diária de 4 horas', 'Limpeza da casa por 4 horas, com as tarefas que você combinar.',
      array['Limpeza de cômodos, banheiro e cozinha', 'Tirar pó e passar pano'],
      array['Produtos de limpeza (pode incluir como adicional)', 'Limpeza pós-obra', 'Passar roupa'], 240, 12000, false, true, 10),
    ('diarista', 'diaria-8-horas', 'Diária de 8 horas', 'Limpeza completa da casa por 8 horas.',
      array['Limpeza completa de cômodos, banheiros e cozinha', 'Organização leve'],
      array['Produtos de limpeza (pode incluir como adicional)', 'Limpeza pós-obra'], 480, 20000, false, false, 20),
    ('diarista', 'faxina-pos-obra', 'Faxina pós-obra', 'Limpeza pesada depois de obra ou reforma. O valor final depende do tamanho do imóvel.',
      array['Retirada de pó de obra', 'Limpeza de pisos, janelas e banheiros'],
      array['Retirada de entulho', 'Produtos especiais para remover cimento'], 480, 30000, true, false, 30),
    ('montador-de-moveis', 'montar-guarda-roupa', 'Montar guarda-roupa', 'Montagem de guarda-roupa novo. O valor final depende do número de portas.',
      array['Montagem completa', 'Regulagem de portas e gavetas'],
      array['Desmontagem de móvel antigo', 'Fixação na parede com furação em azulejo'], 180, 15000, true, false, 10),
    ('montador-de-moveis', 'montar-cama-ou-comoda', 'Montar cama ou cômoda', 'Montagem de uma cama ou uma cômoda nova.',
      array['Montagem completa', 'Conferência das peças'],
      array['Desmontagem de móvel antigo'], 90, 9000, false, false, 20),
    ('chaveiro', 'abertura-de-porta', 'Abertura de porta', 'Abertura de porta residencial trancada, sem danificar a fechadura sempre que possível.',
      array['Ida até o endereço', 'Abertura da porta'],
      array['Troca de fechadura', 'Cópia de chave', 'Portas de carro e cofres'], 40, 10000, false, true, 10),
    ('chaveiro', 'copia-de-chave', 'Cópia de chave', 'Cópia de chave comum, feita no local.',
      array['1 cópia de chave comum'],
      array['Chave tetra, codificada ou de carro'], 20, 1500, false, false, 20)
  ) as v(service_slug, slug, name, description, includes, excludes, duration_min, price_cents, price_from, featured, sort)
  join public.services s on s.slug = v.service_slug
on conflict (slug) do nothing;

insert into public.package_addons (package_id, name, price_cents, sort)
select k.id, v.name, v.price_cents, v.sort
  from (values
    ('diaria-4-horas', 'Levar produtos de limpeza', 3000, 10),
    ('diaria-8-horas', 'Levar produtos de limpeza', 4000, 10),
    ('trocar-chuveiro', 'Trocar a resistência do chuveiro antigo também', 2000, 10),
    ('montar-guarda-roupa', 'Fixar o móvel na parede', 3000, 10)
  ) as v(package_slug, name, price_cents, sort)
  join public.service_packages k on k.slug = v.package_slug
 where not exists (select 1 from public.package_addons a where a.package_id = k.id and a.name = v.name);


-- ===== 20261126000300_trabalho.sql =====
-- Próximo · fase 2: Trabalho e Oferecer trabalho (migração aditiva)
-- Não apaga registros. Acrescenta:
--   1. vagas com área, faixa salarial e horário;
--   2. verificação de quem contrata (CNPJ ou CPF e endereço): a primeira vaga fica guardada até a equipe conferir;
--   3. currículo dentro do app (dados, experiências, formação, habilidades, referências e foto opcional);
--   4. candidatura com o currículo do app, telefone só se o candidato aceitar mostrar e novos status;
--   5. convite para entrevista (aparece na agenda das duas pessoas);
--   6. pacotes que cada profissional faz (os outros não chegam para ele).

-- 1. Vagas ---------------------------------------------------------------------------------------
alter table public.jobs
  add column area text check (area is null or area in (
    'administrativo', 'atendimento-vendas', 'cozinha-alimentacao', 'limpeza-conservacao', 'construcao-manutencao',
    'logistica-transporte', 'saude-cuidados', 'educacao', 'tecnologia', 'beleza', 'outros')),
  add column salary_min integer check (salary_min is null or salary_min between 1 and 1000000),
  add column salary_max integer check (salary_max is null or salary_max between 1 and 1000000),
  add column schedule_text text check (schedule_text is null or char_length(schedule_text) <= 80),
  add column held boolean not null default false,
  add constraint jobs_salary_range check (salary_min is null or salary_max is null or salary_min <= salary_max);
create index jobs_area_idx on public.jobs (area) where status = 'aberta';

grant insert (area, salary_min, salary_max, schedule_text), update (area, salary_min, salary_max, schedule_text)
  on public.jobs to authenticated;

insert into public.app_settings (key, value) values ('vagas_exigem_verificacao', '{"enabled": true}') on conflict (key) do nothing;

-- 2. Verificação de quem contrata ------------------------------------------------------------------
create table public.employer_verifications (
  user_id uuid primary key references auth.users (id) on delete cascade,
  kind text not null check (kind in ('cnpj', 'cpf')),
  cnpj text check (cnpj is null or cnpj ~ '^[0-9]{14}$'),
  cpf_ciphertext text,
  cpf_last2 text check (cpf_last2 is null or cpf_last2 ~ '^[0-9]{2}$'),
  legal_name text not null check (char_length(legal_name) between 2 and 120),
  address_line text not null check (char_length(address_line) between 5 and 200),
  neighborhood_id integer references public.neighborhoods (id),
  status text not null default 'pendente' check (status in ('pendente', 'verificado', 'recusado')),
  note text check (note is null or char_length(note) <= 500),
  checked_by uuid references auth.users (id) on delete set null,
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'cnpj' and cnpj is not null) or (kind = 'cpf' and cpf_ciphertext is not null and cpf_last2 is not null))
);
alter table public.employer_verifications enable row level security;
create policy "dono ou equipe" on public.employer_verifications for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
revoke all on public.employer_verifications from anon;
revoke insert, update, delete on public.employer_verifications from authenticated;

create or replace function public.employer_verified(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employer_verifications v where v.user_id = p_user and v.status = 'verificado')
$$;

-- Campo calculado: /jobs?select=*,poster_verified
create or replace function public.poster_verified(j public.jobs)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.employer_verified(j.poster_id)
$$;

-- A vaga de quem ainda não foi conferido fica guardada (a regra pode ser desligada em app_settings).
create or replace function public.jobs_hold() returns trigger
language plpgsql security definer set search_path = '' as $$
declare on_ boolean;
begin
  select coalesce((value->>'enabled')::boolean, true) into on_ from public.app_settings where key = 'vagas_exigem_verificacao';
  new.held := coalesce(on_, true) and not public.employer_verified(new.poster_id)
              and not exists (select 1 from public.user_roles r where r.user_id = new.poster_id and r.role = 'admin');
  return new;
end $$;
create trigger jobs_hold before insert on public.jobs for each row execute function public.jobs_hold();

drop policy "vagas abertas publicas" on public.jobs;
create policy "vagas abertas publicas" on public.jobs for select to anon, authenticated
  using (status = 'aberta' and expires_at > now() and not held);

create or replace function public.can_browse_talent()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.jobs j where j.poster_id = auth.uid() and j.status = 'aberta' and j.expires_at > now() and not j.held)
$$;

-- Envio (o servidor valida o documento e cifra o CPF antes de chamar).
create or replace function public.submit_employer_verification(
  p_kind text, p_cnpj text, p_cpf_ciphertext text, p_cpf_last2 text, p_legal_name text, p_address text, p_neighborhood integer)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); cur public.employer_verifications;
begin
  if uid is null then raise exception 'login_required'; end if;
  select * into cur from public.employer_verifications where user_id = uid;
  if cur.status = 'verificado' then raise exception 'already_verified'; end if;
  if p_kind not in ('cnpj', 'cpf') then raise exception 'invalid_kind'; end if;
  insert into public.employer_verifications (user_id, kind, cnpj, cpf_ciphertext, cpf_last2, legal_name, address_line, neighborhood_id, status)
  values (uid, p_kind, case when p_kind = 'cnpj' then p_cnpj end, case when p_kind = 'cpf' then p_cpf_ciphertext end,
          case when p_kind = 'cpf' then p_cpf_last2 end, trim(p_legal_name), trim(p_address), p_neighborhood, 'pendente')
  on conflict (user_id) do update set kind = excluded.kind, cnpj = excluded.cnpj, cpf_ciphertext = excluded.cpf_ciphertext,
    cpf_last2 = excluded.cpf_last2, legal_name = excluded.legal_name, address_line = excluded.address_line,
    neighborhood_id = excluded.neighborhood_id, status = 'pendente', note = null, checked_by = null, checked_at = null, updated_at = now();
end $$;

-- Equipe confere. Ao verificar, as vagas guardadas vão ao ar com 30 dias de prazo a partir de agora.
create or replace function public.admin_review_employer(p_user uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed'; end if;
  if p_status not in ('verificado', 'recusado') then raise exception 'invalid_status'; end if;
  update public.employer_verifications set status = p_status, note = nullif(trim(coalesce(p_note, '')), ''),
         checked_by = auth.uid(), checked_at = now(), updated_at = now()
   where user_id = p_user;
  if not found then raise exception 'not_found'; end if;
  if p_status = 'verificado' then
    update public.jobs set held = false, expires_at = greatest(expires_at, now() + interval '30 days')
     where poster_id = p_user and held;
  end if;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'contratante_' || p_status, 'employer', p_user::text, p_note);
end $$;

-- 3. Currículo no app ---------------------------------------------------------------------------------
create table public.resumes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(full_name) between 3 and 100),
  headline text check (headline is null or char_length(headline) <= 100),
  summary text check (summary is null or char_length(summary) <= 1500),
  email text check (email is null or char_length(email) between 5 and 160),
  phone text check (phone is null or phone ~ '^[0-9]{10,11}$'),
  neighborhood_id integer references public.neighborhoods (id),
  photo_path text check (photo_path is null or char_length(photo_path) <= 200),
  experiences jsonb not null default '[]' check (jsonb_typeof(experiences) = 'array' and jsonb_array_length(experiences) <= 15),
  education jsonb not null default '[]' check (jsonb_typeof(education) = 'array' and jsonb_array_length(education) <= 10),
  skills text[] not null default '{}' check (cardinality(skills) <= 30),
  references_list jsonb not null default '[]' check (jsonb_typeof(references_list) = 'array' and jsonb_array_length(references_list) <= 5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (photo_path is null or split_part(photo_path, '/', 1) = user_id::text)
);
alter table public.resumes enable row level security;
create policy "dono le" on public.resumes for select to authenticated using (user_id = auth.uid());
create policy "dono cria" on public.resumes for insert to authenticated with check (user_id = auth.uid());
create policy "dono edita" on public.resumes for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "dono apaga" on public.resumes for delete to authenticated using (user_id = auth.uid());
revoke all on public.resumes from anon;
create trigger resumes_touch before update on public.resumes for each row execute function public.touch_updated_at();

-- Foto do currículo no mesmo bucket privado (pasta do usuário).
update storage.buckets set allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] where id = 'curriculos';

-- 4. Candidatura com o currículo do app ------------------------------------------------------------
alter table public.job_applications
  alter column resume_path drop not null,
  alter column resume_filename drop not null,
  alter column resume_size drop not null,
  add column resume_snapshot jsonb,
  add column share_phone boolean not null default false,
  add constraint job_applications_resume_present check (resume_path is not null or resume_snapshot is not null);
alter table public.job_applications drop constraint job_applications_status_check;
alter table public.job_applications add constraint job_applications_status_check
  check (status in ('recebida', 'vista', 'em_contato', 'entrevista', 'aprovada', 'nao_selecionada'));

-- Vaga guardada (aguardando a conferência de quem publicou) não recebe candidaturas.
create or replace function public.job_applications_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare j public.jobs;
begin
  if tg_op = 'INSERT' then
    select * into j from public.jobs where id = new.job_id;
    if not found or j.status <> 'aberta' or j.expires_at <= now() or j.held then
      raise exception 'Esta vaga não está mais recebendo currículos' using errcode = '23514';
    end if;
    if j.poster_id = new.applicant_id then
      raise exception 'Você não pode se candidatar à própria vaga' using errcode = '23514';
    end if;
    if new.resume_path is not null and split_part(new.resume_path, '/', 1) <> new.applicant_id::text then
      raise exception 'Arquivo de currículo inválido' using errcode = '42501';
    end if;
    if (select count(*) from public.job_applications where applicant_id = new.applicant_id and created_at > now() - interval '1 day') >= 20 then
      raise exception 'Limite diário de candidaturas atingido' using errcode = '54000';
    end if;
    new.status := 'recebida';
    new.status_at := now();
  elsif new.status is distinct from old.status then
    new.status_at := now();
  end if;
  return new;
end $$;

-- Candidata-se com o currículo do app: copia o currículo (sem telefone, a menos que a pessoa aceite mostrar).
create or replace function public.apply_with_resume(p_job uuid, p_message text default null, p_share_phone boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.resumes; aid uuid; em text;
begin
  if uid is null then raise exception 'login_required'; end if;
  select * into r from public.resumes where user_id = uid;
  if r.user_id is null then raise exception 'resume_missing'; end if;
  if coalesce(r.headline, '') = '' then raise exception 'resume_incomplete'; end if;
  if exists (select 1 from public.job_applications where job_id = p_job and applicant_id = uid) then raise exception 'already_applied'; end if;
  if char_length(coalesce(p_message, '')) > 1500 then raise exception 'invalid_message'; end if;
  em := coalesce(r.email, (select u.email from auth.users u where u.id = uid));
  insert into public.job_applications (job_id, applicant_id, full_name, email, phone, message, consent_at, resume_snapshot, share_phone)
  values (p_job, uid, r.full_name, em, case when p_share_phone then r.phone end, nullif(trim(coalesce(p_message, '')), ''), now(),
          jsonb_build_object('full_name', r.full_name, 'headline', r.headline, 'summary', r.summary,
            'neighborhood', (select n.name from public.neighborhoods n where n.id = r.neighborhood_id),
            'photo_path', r.photo_path, 'experiences', r.experiences, 'education', r.education,
            'skills', to_jsonb(r.skills), 'references', r.references_list, 'updated_at', r.updated_at),
          coalesce(p_share_phone, false))
  returning id into aid;
  return aid;
end $$;

create or replace function public.set_application_status(p_application uuid, p_status text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('recebida', 'vista', 'em_contato', 'entrevista', 'aprovada', 'nao_selecionada') then
    raise exception 'Estado inválido' using errcode = '23514';
  end if;
  update public.job_applications a set status = p_status
    from public.jobs j
   where a.id = p_application and j.id = a.job_id and j.poster_id = auth.uid();
  if not found then raise exception 'Candidatura não encontrada' using errcode = 'P0002'; end if;
  return p_status;
end $$;

-- Quem publicou abriu o currículo: "Enviado" passa a "Visualizado".
create or replace function public.mark_application_seen(p_application uuid)
returns void language sql security definer set search_path = '' as $$
  update public.job_applications a set status = 'vista'
    from public.jobs j
   where a.id = p_application and j.id = a.job_id and j.poster_id = auth.uid() and a.status = 'recebida'
$$;

-- 5. Entrevistas ------------------------------------------------------------------------------------
create table public.interviews (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.job_applications (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  employer_id uuid not null references auth.users (id) on delete cascade,
  candidate_id uuid not null references auth.users (id) on delete cascade,
  starts_at timestamptz not null,
  mode text not null check (mode in ('presencial', 'video')),
  place text check (place is null or char_length(place) between 5 and 200),
  video_url text check (video_url is null or (video_url ~ '^https://' and char_length(video_url) <= 300)),
  note text check (note is null or char_length(note) <= 500),
  status text not null default 'proposta' check (status in ('proposta', 'confirmada', 'recusada', 'cancelada')),
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) <= 300),
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((mode = 'presencial' and place is not null) or (mode = 'video' and video_url is not null))
);
create index interviews_employer_idx on public.interviews (employer_id, starts_at);
create index interviews_candidate_idx on public.interviews (candidate_id, starts_at);
alter table public.interviews enable row level security;
create policy "participantes ou equipe" on public.interviews for select to authenticated
  using (employer_id = auth.uid() or candidate_id = auth.uid() or public.is_admin());
revoke all on public.interviews from anon;
revoke insert, update, delete on public.interviews from authenticated;

create or replace function public.invite_interview(
  p_application uuid, p_starts_at timestamptz, p_mode text, p_place text, p_video_url text, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare a public.job_applications; j public.jobs; iid uuid;
begin
  select * into a from public.job_applications where id = p_application for update;
  if a.id is null then raise exception 'not_found'; end if;
  select * into j from public.jobs where id = a.job_id;
  if j.poster_id is distinct from auth.uid() then raise exception 'not_allowed'; end if;
  if a.status = 'nao_selecionada' then raise exception 'invalid_status'; end if;
  if p_starts_at is null or p_starts_at < now() + interval '1 hour' or p_starts_at > now() + interval '60 days' then raise exception 'invalid_time'; end if;
  if p_mode not in ('presencial', 'video') then raise exception 'invalid_mode'; end if;
  if p_mode = 'presencial' and char_length(trim(coalesce(p_place, ''))) < 5 then raise exception 'invalid_place'; end if;
  if p_mode = 'video' and coalesce(p_video_url, '') !~ '^https://' then raise exception 'invalid_video'; end if;
  update public.interviews set status = 'cancelada', cancel_reason = 'Remarcada', updated_at = now()
   where application_id = a.id and status in ('proposta', 'confirmada');
  insert into public.interviews (application_id, job_id, employer_id, candidate_id, starts_at, mode, place, video_url, note)
  values (a.id, j.id, j.poster_id, a.applicant_id, p_starts_at, p_mode,
          case when p_mode = 'presencial' then trim(p_place) end, case when p_mode = 'video' then p_video_url end,
          nullif(trim(coalesce(p_note, '')), ''))
  returning id into iid;
  update public.job_applications set status = 'entrevista' where id = a.id;
  return iid;
end $$;

create or replace function public.respond_interview(p_interview uuid, p_accept boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare i public.interviews; st text := case when p_accept then 'confirmada' else 'recusada' end;
begin
  select * into i from public.interviews where id = p_interview for update;
  if i.id is null or i.candidate_id is distinct from auth.uid() then raise exception 'not_allowed'; end if;
  if i.status <> 'proposta' then raise exception 'invalid_status'; end if;
  update public.interviews set status = st, responded_at = now(), updated_at = now() where id = i.id;
  return st;
end $$;

create or replace function public.cancel_interview(p_interview uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare i public.interviews;
begin
  select * into i from public.interviews where id = p_interview for update;
  if i.id is null or (i.employer_id is distinct from auth.uid() and i.candidate_id is distinct from auth.uid()) then raise exception 'not_allowed'; end if;
  if i.status not in ('proposta', 'confirmada') then raise exception 'invalid_status'; end if;
  update public.interviews set status = 'cancelada', cancel_reason = nullif(trim(coalesce(p_reason, '')), ''), updated_at = now() where id = i.id;
end $$;

-- 6. Pacotes que o profissional NÃO faz (por padrão, faz todos os pacotes dos serviços que oferece) -------
create table public.provider_packages_off (
  provider_id uuid not null references public.provider_profiles (id) on delete cascade,
  package_id integer not null references public.service_packages (id) on delete cascade,
  primary key (provider_id, package_id)
);
alter table public.provider_packages_off enable row level security;
create policy "dono ou equipe" on public.provider_packages_off for select to authenticated
  using (provider_id = auth.uid() or public.is_admin());
revoke all on public.provider_packages_off from anon;
revoke insert, update, delete on public.provider_packages_off from authenticated;

create or replace function public.set_my_packages(p_off integer[])
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or not exists (select 1 from public.provider_profiles where id = uid) then raise exception 'not_allowed'; end if;
  delete from public.provider_packages_off where provider_id = uid;
  insert into public.provider_packages_off (provider_id, package_id)
  select uid, k.id from public.service_packages k
   where k.id = any (coalesce(p_off, '{}'))
     and exists (select 1 from public.provider_services ps where ps.provider_id = uid and ps.service_id = k.service_id);
end $$;

create or replace function public.booking_candidates(p_booking uuid)
returns table (provider_id uuid, slug text, display_name text, photo_path text, available_today boolean,
               completed integer, show_rate integer, identity_checked boolean, refs_confirmed integer, near boolean,
               rating numeric, reviews integer)
language sql stable security definer set search_path = '' as $$
  with b as (select * from public.bookings where id = p_booking
               and (client_id = auth.uid() or public.is_admin() or auth.role() = 'service_role')),
  base as (
    select p.id, p.slug, p.display_name, p.photo_path,
           exists (select 1 from public.availability_today a
                    where a.provider_id = p.id and a.expires_at > now() and b.service_id = any (a.service_ids)
                      and (a.whole_city or b.neighborhood_id = any (a.neighborhood_ids))) as today,
           exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = b.neighborhood_id) as near,
           (select count(*)::int from public.bookings x where x.provider_id = p.id and x.status = 'concluido') as done,
           (select count(*)::int from public.bookings x where x.provider_id = p.id and x.cancel_kind = 'nao_compareceu') as noshow,
           coalesce((select v.identity_checked_at is not null from public.provider_verification v where v.provider_id = p.id), false) as idok,
           (select count(*)::int from public.provider_references r where r.provider_id = p.id and r.result = 'confirmada') as refs,
           (select round(avg(rv.rating), 1) from public.booking_reviews rv where rv.provider_id = p.id) as stars,
           (select count(*)::int from public.booking_reviews rv where rv.provider_id = p.id) as nrev,
           b.scheduled_date = public.cg_now()::date as for_today
      from b
      join public.provider_profiles p on p.city_id = b.city_id and p.status = 'published'
      join public.provider_private pp on pp.provider_id = p.id and pp.whatsapp is not null
     where public.provider_cleared(p.id)
       and public.provider_coverage(p.id) <> 'pendente'
       and exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id = b.service_id)
       and public.provider_service_public(p.id, b.service_id)
       and (p.serves_whole_city or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = b.neighborhood_id))
       and not exists (select 1 from public.provider_packages_off o
                        join public.booking_items bi on bi.package_id = o.package_id and bi.booking_id = b.id
                       where o.provider_id = p.id)
       and not exists (select 1 from public.bookings o where o.provider_id = p.id and o.id <> b.id
                        and o.scheduled_date = b.scheduled_date and o.time_slot = b.time_slot
                        and o.status in ('confirmado', 'a_caminho', 'em_andamento'))
  )
  select id, slug, display_name, photo_path, today and for_today, done,
         case when done + noshow = 0 then null else round(100.0 * done / (done + noshow))::int end,
         idok, refs, near, stars, nrev
    from base
   where not for_today or today
   order by (today and for_today) desc, coalesce(stars, 4.5) desc, coalesce(case when done + noshow = 0 then null else 100.0 * done / (done + noshow) end, 90) desc,
            done desc, idok desc, refs desc, near desc, display_name
   limit 3
$$;

-- Permissões ---------------------------------------------------------------------------------------
revoke execute on function public.jobs_hold() from public, anon, authenticated;
grant execute on function public.employer_verified(uuid) to anon, authenticated;
grant execute on function public.poster_verified(public.jobs) to anon, authenticated;
revoke execute on function public.submit_employer_verification(text, text, text, text, text, text, integer) from public, anon;
grant execute on function public.submit_employer_verification(text, text, text, text, text, text, integer) to authenticated;
revoke execute on function public.admin_review_employer(uuid, text, text) from public, anon;
grant execute on function public.admin_review_employer(uuid, text, text) to authenticated;
revoke execute on function public.apply_with_resume(uuid, text, boolean) from public, anon;
grant execute on function public.apply_with_resume(uuid, text, boolean) to authenticated;
revoke execute on function public.mark_application_seen(uuid) from public, anon;
grant execute on function public.mark_application_seen(uuid) to authenticated;
revoke execute on function public.invite_interview(uuid, timestamptz, text, text, text, text) from public, anon;
grant execute on function public.invite_interview(uuid, timestamptz, text, text, text, text) to authenticated;
revoke execute on function public.respond_interview(uuid, boolean) from public, anon;
grant execute on function public.respond_interview(uuid, boolean) to authenticated;
revoke execute on function public.cancel_interview(uuid, text) from public, anon;
grant execute on function public.cancel_interview(uuid, text) to authenticated;
revoke execute on function public.set_my_packages(integer[]) from public, anon;
grant execute on function public.set_my_packages(integer[]) to authenticated;


-- ===== 20261126000400_rede_social.sql =====
-- Próximo · Fase 3 (parte 1): rede social de confiança.
-- Migração aditiva: nada existente é apagado.
--   1. Reações com tipo: Valeu, Inspirou, Tô junto e Indico (o "Útil" que já existia vira "Valeu").
--   2. "Feito pelo Próximo": publicação de trabalho ligada a um pedido concluído pelo app.
--   3. Seguir prestadores e filtro "Quem eu sigo" no feed.

-- ---------------------------------------------------------------------------
-- 1. Reações com tipo (uma por pessoa por publicação; trocar o tipo é um update)
-- ---------------------------------------------------------------------------
alter table public.post_reactions
  add column reaction text not null default 'valeu' check (reaction in ('valeu', 'inspirou', 'to_junto', 'indico'));

create policy "troca a propria reacao" on public.post_reactions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke insert on public.post_reactions from authenticated;
grant insert (post_id, user_id, reaction), update (reaction) on public.post_reactions to authenticated;

-- ---------------------------------------------------------------------------
-- 2. "Feito pelo Próximo": o trabalho mostrado no feed foi um pedido concluído pelo app
-- ---------------------------------------------------------------------------
alter table public.posts add column booking_id uuid unique references public.bookings(id) on delete set null;

-- Dispara antes de posts_check (ordem alfabética): confere o pedido e usa o serviço dele.
create or replace function public.posts_booking_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare b record;
begin
  if tg_op = 'UPDATE' then
    -- Depois de publicado, o vínculo com o pedido não muda (só some se o pedido for apagado).
    if auth.uid() is not null and not public.is_admin() and new.booking_id is distinct from old.booking_id then
      new.booking_id := old.booking_id;
    end if;
    return new;
  end if;
  if new.booking_id is null then return new; end if;
  if new.kind <> 'trabalho' then
    raise exception 'Só trabalhos podem ser ligados a um pedido' using errcode = '23514';
  end if;
  select bk.provider_id, bk.status, bk.service_id into b from public.bookings bk where bk.id = new.booking_id;
  if not found or b.provider_id is distinct from new.author_id or b.status <> 'concluido' then
    raise exception 'Escolha um pedido concluído por você' using errcode = '23514';
  end if;
  new.service_id := b.service_id;
  return new;
end $$;
create trigger posts_booking_check before insert or update on public.posts for each row execute function public.posts_booking_check();

grant insert (booking_id) on public.posts to authenticated;

-- Prova pública do trabalho: data de conclusão e a nota que o cliente deu (sem nome nem comentário do cliente).
create or replace function public.post_proof(p_booking uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('done_at', bk.completed_at, 'rating', r.rating)
    from public.bookings bk
    left join public.booking_reviews r on r.booking_id = bk.id
   where bk.id = p_booking and bk.status = 'concluido'
$$;
revoke execute on function public.post_proof(uuid) from public;
grant execute on function public.post_proof(uuid) to anon, authenticated;

-- Pedidos concluídos do prestador que ainda não viraram publicação (para o formulário "Mostrar um trabalho").
create or replace function public.my_bookings_to_show()
returns table (id uuid, service_id integer, service_name text, neighborhood_name text, completed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select bk.id, bk.service_id, s.name, n.name, bk.completed_at
    from public.bookings bk
    join public.services s on s.id = bk.service_id
    join public.neighborhoods n on n.id = bk.neighborhood_id
   where bk.provider_id = auth.uid() and bk.status = 'concluido'
     and not exists (select 1 from public.posts p where p.booking_id = bk.id)
   order by bk.completed_at desc nulls last
   limit 30
$$;
revoke execute on function public.my_bookings_to_show() from public, anon;
grant execute on function public.my_bookings_to_show() to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Seguir prestadores
-- ---------------------------------------------------------------------------
create table public.provider_follows (
  follower_id uuid not null references auth.users(id) on delete cascade,
  provider_id uuid not null references public.provider_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, provider_id),
  check (follower_id <> provider_id)
);
create index provider_follows_provider_idx on public.provider_follows(provider_id);

create or replace function public.provider_follows_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not public.provider_in_community(new.provider_id) then
    raise exception 'Perfil não encontrado' using errcode = 'P0002';
  end if;
  if auth.uid() is not null and (select count(*) from public.provider_follows
        where follower_id = new.follower_id and created_at > now() - interval '1 day') >= 200 then
    raise exception 'Limite diário de perfis seguidos atingido' using errcode = '54000';
  end if;
  new.created_at := now();
  return new;
end $$;
create trigger provider_follows_check before insert on public.provider_follows for each row execute function public.provider_follows_check();

alter table public.provider_follows enable row level security;
-- Cada pessoa vê só quem ela segue; o total de seguidores sai pela função abaixo.
create policy "quem eu sigo" on public.provider_follows for select to authenticated using (follower_id = auth.uid());
create policy "sigo com a minha conta" on public.provider_follows for insert to authenticated with check (follower_id = auth.uid());
create policy "deixo de seguir" on public.provider_follows for delete to authenticated using (follower_id = auth.uid());
revoke all on public.provider_follows from anon, authenticated;
grant select, insert (follower_id, provider_id), delete on public.provider_follows to authenticated;
grant select on public.provider_follows to anon; -- o feed consulta "sigo?"; sem política para anon, não retorna linhas

create or replace function public.follower_count(p_provider uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.provider_follows where provider_id = p_provider
$$;
grant execute on function public.follower_count(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Feed: tipo da reação, contagem por tipo, prova do pedido e filtro "Quem eu sigo"
-- ---------------------------------------------------------------------------
drop function public.feed_posts(text, uuid, uuid, timestamptz, integer, text, text, integer, boolean, uuid);
create or replace function public.feed_posts(
  p_city_slug text default null, p_author uuid default null, p_post uuid default null,
  p_before timestamptz default null, p_limit integer default 20,
  p_kind text default null, p_category text default null, p_neighborhood integer default null,
  p_saved boolean default false, p_before_id uuid default null, p_following boolean default false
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
         po.author_id, po.kind <> 'pedido', case when po.kind <> 'pedido' then pr.slug end,
         public.public_name(po.author_id), case when po.kind <> 'pedido' then pr.photo_path end,
         s.name, s.slug, sc.name, sc.slug, nb.name,
         case when po.kind <> 'pedido' then public.provider_area_label(pr.id)
              else coalesce(nb.name || ', ' || ci.name, ci.name || ' (cidade toda)') end,
         po.price_label, po.found,
         po.kind <> 'pedido' and po.service_id is not null and coalesce(public.urgent_match_area(pr.id, po.service_id, pr.city_id, p_neighborhood), false),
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
         coalesce((select jsonb_object_agg(x.reaction, x.n) from (
                     select r.reaction, count(*) as n from public.post_reactions r where r.post_id = po.id group by r.reaction) x), '{}'::jsonb),
         case when po.booking_id is not null then public.post_proof(po.booking_id) end
    from public.posts po
    left join public.provider_profiles pr on pr.id = po.author_id
    left join public.services s on s.id = po.service_id
    left join public.service_categories sc on sc.id = po.category_id
    left join public.neighborhoods nb on nb.id = po.neighborhood_id
    left join public.cities ci on ci.id = po.city_id
   where po.status = 'publicado'
     and (po.kind = 'pedido' or (pr.status = 'published' and public.provider_coverage(pr.id) <> 'pendente'))
     and (p_city_slug is null or po.city_id is null or po.city_id = (select c.id from public.cities c where c.slug = p_city_slug)
          or (po.kind <> 'pedido' and pr.serves_online))
     and (p_author is null or po.author_id = p_author)
     and (p_post is null or po.id = p_post)
     and (p_kind is null or po.kind = p_kind)
     and (p_category is null or sc.slug = p_category)
     and (p_neighborhood is null or (
           case when po.kind = 'pedido' then po.neighborhood_id is null or po.neighborhood_id = p_neighborhood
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


-- ===== 20261126000500_dia_a_dia_momentos.sql =====
-- Próximo · Fase 3 (parte 2): posts do dia a dia e Momentos de 24 horas.
-- Migração aditiva: nada existente é apagado.
--   1. Novo tipo de publicação "dia_a_dia": qualquer conta com nome público conta do seu dia (texto, fotos ou vídeo).
--   2. Momentos: foto ou vídeo curto que some do app em 24 horas, com "visto", denúncia e remoção pela moderação.

-- ---------------------------------------------------------------------------
-- 1. Dia a dia
-- ---------------------------------------------------------------------------
alter table public.posts drop constraint posts_kind_check;
alter table public.posts add constraint posts_kind_check check (kind in ('trabalho', 'divulgacao', 'pedido', 'dia_a_dia'));

-- Mesmas regras da migração 001000, com o ramo do dia a dia.
create or replace function public.posts_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare cat integer; prof_city smallint;
begin
  if tg_op = 'UPDATE' and auth.uid() is not null and not public.is_admin() then
    if old.status = 'removido' then raise exception 'Publicação removida pela moderação' using errcode = '42501'; end if;
    new.author_id := old.author_id; new.status := old.status; new.removed_note := old.removed_note; new.created_at := old.created_at;
    new.kind := old.kind; new.client_token := old.client_token; new.city_id := old.city_id;
  end if;

  if tg_op = 'INSERT' then
    if auth.uid() is not null and new.author_id <> auth.uid() then
      raise exception 'Publique só com a sua conta' using errcode = '42501';
    end if;
    if auth.uid() is not null and (select count(*) from public.posts where author_id = new.author_id and created_at > now() - interval '1 day') >= 10 then
      raise exception 'Limite de 10 publicações por dia' using errcode = '54000';
    end if;
    new.status := 'publicado'; new.removed_note := null; new.created_at := now(); new.found := false; new.edited_at := null;
  end if;

  new.body := trim(new.body);
  new.price_label := nullif(trim(coalesce(new.price_label, '')), '');

  if new.kind in ('trabalho', 'divulgacao') then
    if tg_op = 'INSERT' and not public.provider_in_community(new.author_id) then
      raise exception 'Publique seu perfil de prestador e confirme a área de atendimento antes de postar' using errcode = '42501';
    end if;
    if new.service_id is null or not exists (select 1 from public.provider_services ps where ps.provider_id = new.author_id and ps.service_id = new.service_id) then
      raise exception 'Escolha um serviço oferecido no seu perfil' using errcode = '23514';
    end if;
    select p.city_id into prof_city from public.provider_profiles p where p.id = new.author_id;
    if tg_op = 'INSERT' then new.city_id := prof_city; end if;
    new.found := false;
    if new.kind = 'trabalho' then new.price_label := null; end if;
    if new.kind = 'divulgacao' and new.body = '' then raise exception 'Escreva o texto da divulgação' using errcode = '23514'; end if;
  elsif new.kind = 'dia_a_dia' then
    if public.public_name(new.author_id) is null then
      raise exception 'Informe seu nome público para publicar' using errcode = '23514';
    end if;
    -- Texto ou mídia: o texto vazio é aceito aqui e a mídia é conferida no app (fotos entram depois do post).
    new.service_id := null; new.category_id := null; new.price_label := null; new.found := false;
    if tg_op = 'INSERT' then new.city_id := coalesce(new.city_id, public.pilot_city_id()); end if;
  else
    if public.public_name(new.author_id) is null then
      raise exception 'Informe seu nome público para publicar' using errcode = '23514';
    end if;
    if new.service_id is null and new.category_id is null then
      raise exception 'Escolha o serviço ou a categoria' using errcode = '23514';
    end if;
    if new.body = '' then raise exception 'Descreva o que você precisa' using errcode = '23514'; end if;
    if tg_op = 'INSERT' then new.city_id := coalesce(new.city_id, public.pilot_city_id()); end if;
    new.price_label := null;
  end if;

  if new.service_id is not null then
    select s.category_id into cat from public.services s where s.id = new.service_id and s.active;
    if cat is null then raise exception 'Serviço não encontrado' using errcode = '23514'; end if;
    new.category_id := cat;
  end if;
  if new.neighborhood_id is not null and not exists (
       select 1 from public.neighborhoods n where n.id = new.neighborhood_id and n.city_id = new.city_id and n.active) then
    raise exception 'Bairro fora da cidade' using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and (new.body is distinct from old.body or new.service_id is distinct from old.service_id
      or new.neighborhood_id is distinct from old.neighborhood_id or new.price_label is distinct from old.price_label) then
    new.edited_at := now();
  end if;
  new.updated_at := now();
  return new;
end $$;

drop policy "publicadas, proprias ou admin" on public.posts;
create policy "publicadas, proprias ou admin" on public.posts for select to anon, authenticated
  using ((status = 'publicado' and (kind in ('pedido', 'dia_a_dia') or public.provider_in_community(author_id)))
         or author_id = auth.uid() or public.is_admin());

-- Feed: o dia a dia entra como os pedidos (qualquer membro); se o autor é prestador na comunidade, mostra o perfil dele.
drop function public.feed_posts(text, uuid, uuid, timestamptz, integer, text, text, integer, boolean, uuid, boolean);
create or replace function public.feed_posts(
  p_city_slug text default null, p_author uuid default null, p_post uuid default null,
  p_before timestamptz default null, p_limit integer default 20,
  p_kind text default null, p_category text default null, p_neighborhood integer default null,
  p_saved boolean default false, p_before_id uuid default null, p_following boolean default false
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

-- ---------------------------------------------------------------------------
-- 2. Momentos (24 horas)
--    Arquivos no bucket privado post-media, na pasta da própria conta; o servidor gera links assinados.
-- ---------------------------------------------------------------------------
create table public.stories (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('foto', 'video')),
  path text not null unique check (path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$'),
  caption text not null default '' check (char_length(caption) <= 200),
  status text not null default 'publicado' check (status in ('publicado', 'removido')),
  removed_note text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours'
);
create index stories_live_idx on public.stories(expires_at desc) where status = 'publicado';
create index stories_author_idx on public.stories(author_id, created_at desc);

create table public.story_views (
  story_id uuid not null references public.stories(id) on delete cascade,
  viewer_id uuid not null references auth.users(id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (story_id, viewer_id)
);

create table public.story_reports (
  id bigint generated always as identity primary key,
  reporter_id uuid references auth.users(id) on delete set null,
  story_id uuid not null references public.stories(id) on delete cascade,
  reason text not null check (reason in ('golpe_ou_cobranca', 'conteudo_improprio', 'ofensa_ou_assedio', 'spam', 'outro')),
  status text not null default 'aberta' check (status in ('aberta', 'procedente', 'improcedente')),
  created_at timestamptz not null default now(),
  unique (reporter_id, story_id)
);

create or replace function public.stories_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if auth.uid() is not null and not public.is_admin() then
      raise exception 'Momento não pode ser alterado' using errcode = '42501';
    end if;
    return new;
  end if;
  if auth.uid() is not null and new.author_id <> auth.uid() then
    raise exception 'Publique só com a sua conta' using errcode = '42501';
  end if;
  if public.public_name(new.author_id) is null then
    raise exception 'Informe seu nome público para publicar' using errcode = '23514';
  end if;
  if split_part(new.path, '/', 1) <> new.author_id::text then
    raise exception 'Arquivo fora da sua pasta' using errcode = '42501';
  end if;
  if auth.uid() is not null and (select count(*) from public.stories where author_id = new.author_id and created_at > now() - interval '1 day') >= 15 then
    raise exception 'Limite de 15 momentos por dia' using errcode = '54000';
  end if;
  new.caption := trim(new.caption); new.status := 'publicado'; new.removed_note := null;
  new.created_at := now(); new.expires_at := now() + interval '24 hours';
  return new;
end $$;
create trigger stories_check before insert or update on public.stories for each row execute function public.stories_check();

create or replace function public.story_reports_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.story_reports where reporter_id = new.reporter_id and created_at > now() - interval '1 day') >= 10 then
    raise exception 'Limite diário de denúncias atingido' using errcode = '54000';
  end if;
  new.status := 'aberta'; new.created_at := now();
  return new;
end $$;
create trigger story_reports_check before insert on public.story_reports for each row execute function public.story_reports_check();

alter table public.stories enable row level security;
alter table public.story_views enable row level security;
alter table public.story_reports enable row level security;

create policy "no ar, proprios ou admin" on public.stories for select to anon, authenticated
  using ((status = 'publicado' and expires_at > now()) or author_id = auth.uid() or public.is_admin());
create policy "publica com a propria conta" on public.stories for insert to authenticated with check (author_id = auth.uid());
create policy "apaga o proprio momento" on public.stories for delete to authenticated using (author_id = auth.uid());

-- Quem viu: cada pessoa marca e lê só o próprio; o autor vê quem viu os seus momentos.
create policy "marca visto" on public.story_views for insert to authenticated
  with check (viewer_id = auth.uid() and exists (select 1 from public.stories s where s.id = story_id and s.status = 'publicado' and s.expires_at > now()));
create policy "proprio visto ou do autor" on public.story_views for select to authenticated
  using (viewer_id = auth.uid() or exists (select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid()));

create policy "denuncia logado" on public.story_reports for insert to authenticated
  with check (reporter_id = auth.uid() and exists (select 1 from public.stories s where s.id = story_id));
create policy "admin ou quem denunciou" on public.story_reports for select to authenticated using (public.is_admin() or reporter_id = auth.uid());

revoke all on public.stories, public.story_views, public.story_reports from anon, authenticated;
grant select on public.stories to anon, authenticated;
grant insert (author_id, kind, path, caption), delete on public.stories to authenticated;
grant select, insert (story_id, viewer_id) on public.story_views to authenticated;
grant select on public.story_views to anon; -- a faixa consulta "visto?"; sem política para anon, não retorna linhas
grant select, insert (reporter_id, story_id, reason) on public.story_reports to authenticated;

-- Faixa de Momentos: uma linha por autor com momentos no ar (os próprios primeiro, depois os não vistos, depois os mais novos).
create or replace function public.stories_feed()
returns table (author_id uuid, name text, slug text, photo_path text, is_mine boolean, all_seen boolean, latest timestamptz, items jsonb)
language sql stable set search_path = '' as $$
  select s.author_id, public.public_name(s.author_id),
         case when public.provider_in_community(s.author_id) then max(pr.slug) end,
         case when public.provider_in_community(s.author_id) then max(pr.photo_path) end,
         s.author_id = auth.uid(),
         bool_and(s.author_id = auth.uid() or exists (select 1 from public.story_views v where v.story_id = s.id and v.viewer_id = auth.uid())),
         max(s.created_at),
         jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'path', s.path, 'caption', s.caption, 'created_at', s.created_at,
                     'seen', exists (select 1 from public.story_views v where v.story_id = s.id and v.viewer_id = auth.uid()))
                   order by s.created_at)
    from public.stories s
    left join public.provider_profiles pr on pr.id = s.author_id
   where s.status = 'publicado' and s.expires_at > now()
   group by s.author_id
   order by (s.author_id = auth.uid()) desc,
            bool_and(s.author_id = auth.uid() or exists (select 1 from public.story_views v where v.story_id = s.id and v.viewer_id = auth.uid())) asc,
            max(s.created_at) desc
   limit 60
$$;

create or replace function public.admin_remove_story(p_story uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Informe o motivo' using errcode = '23514'; end if;
  update public.stories set status = 'removido', removed_note = p_note where id = p_story;
  if not found then raise exception 'Momento não encontrado' using errcode = 'P0002'; end if;
  update public.story_reports set status = 'procedente' where story_id = p_story and status = 'aberta';
  insert into public.moderation_log(actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'remover_momento', 'story', p_story::text, p_note);
end $$;
revoke execute on function public.admin_remove_story(uuid, text) from public, anon;

create or replace function public.admin_resolve_story_report(p_report bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  update public.story_reports set status = 'improcedente' where id = p_report and status = 'aberta';
  insert into public.moderation_log(actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'avaliar_denuncia_momento', 'story_report', p_report::text, 'improcedente');
end $$;
revoke execute on function public.admin_resolve_story_report(bigint) from public, anon;

-- Nome público do autor como campo calculado (administração: select=...,author_name).
create or replace function public.author_name(s public.stories)
returns text language sql stable set search_path = '' as $$ select public.public_name(s.author_id) $$;
grant execute on function public.author_name(public.stories) to authenticated;


-- ===== 20261126000600_moderacao_notificacoes.sql =====
-- Próximo · fase 3 (complemento): filtro de ofensas e notificações (migração aditiva, não apaga dados).
--   1. Palavras bloqueadas: post, comentário, legenda de Momento e nome público com palavra da lista não são salvos
--      ("Quer reescrever com mais carinho?"). A equipe edita a lista na administração.
--   2. Notificações: reação, comentário, resposta e novo seguidor, com o sino no topo.

-- ---------------------------------------------------------------------------
-- 1. Palavras bloqueadas
-- ---------------------------------------------------------------------------
create table public.blocked_words (
  word text primary key check (word ~ '^[a-z0-9 ]{2,40}$'),
  created_at timestamptz not null default now()
);
alter table public.blocked_words enable row level security;
create policy "equipe le" on public.blocked_words for select to authenticated using (public.is_admin());
create policy "equipe cria" on public.blocked_words for insert to authenticated with check (public.is_admin());
create policy "equipe apaga" on public.blocked_words for delete to authenticated using (public.is_admin());
revoke all on public.blocked_words from anon, authenticated;
grant select, insert (word), delete on public.blocked_words to authenticated;
insert into public.blocked_words (word) values
  ('porra'), ('caralho'), ('merda'), ('puta'), ('puto'), ('fdp'), ('vagabunda'), ('vagabundo'), ('arrombado'), ('arrombada'),
  ('desgracado'), ('desgracada'), ('otario'), ('otaria'), ('imbecil'), ('idiota'), ('babaca'), ('cuzao'), ('viado'),
  ('piranha'), ('vadia'), ('corno'), ('buceta'), ('pau no cu'), ('filho da puta'), ('vai se foder'), ('foda se')
on conflict do nothing;

-- Texto sem acento, em minúsculas e com espaços simples, para comparar com a lista.
create or replace function public.plain_text(t text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(translate(lower(coalesce(t, '')), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), '\s+', ' ', 'g')
$$;

-- Primeira palavra bloqueada encontrada (palavra inteira) ou null.
create or replace function public.text_offense(t text) returns text
language sql stable security definer set search_path = '' as $$
  select w.word from public.blocked_words w
   where public.plain_text(t) ~ ('(^|[^a-z0-9])' || w.word || '([^a-z0-9]|$)')
   limit 1
$$;
revoke execute on function public.text_offense(text) from public, anon;
grant execute on function public.text_offense(text) to authenticated;

create or replace function public.reject_offense() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- A coluna a conferir vem como argumento do gatilho.
  if public.text_offense(to_jsonb(new) ->> tg_argv[0]) is not null then
    raise exception 'Quer reescrever com mais carinho? O texto tem palavras que não usamos aqui.' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger posts_offense before insert or update of body on public.posts for each row execute function public.reject_offense('body');
create trigger post_comments_offense before insert or update of body on public.post_comments for each row execute function public.reject_offense('body');
create trigger member_names_offense before insert or update of name on public.member_names for each row execute function public.reject_offense('name');
create trigger stories_offense before insert or update of caption on public.stories for each row execute function public.reject_offense('caption');

-- ---------------------------------------------------------------------------
-- 2. Notificações
-- ---------------------------------------------------------------------------
create table public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('reacao', 'comentario', 'resposta', 'seguiu')),
  actor_id uuid references auth.users (id) on delete cascade,
  post_id uuid references public.posts (id) on delete cascade,
  comment_id bigint references public.post_comments (id) on delete cascade,
  data jsonb not null default '{}',
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);
alter table public.notifications enable row level security;
create policy "proprias" on public.notifications for select to authenticated using (user_id = auth.uid());
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;

-- Cria o aviso (nunca para a própria pessoa). Reação repetida no mesmo post não gera outro aviso não lido.
create or replace function public.notify(p_user uuid, p_kind text, p_actor uuid, p_post uuid, p_comment bigint, p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null or p_user = p_actor then return; end if;
  if p_kind = 'reacao' and exists (select 1 from public.notifications n where n.user_id = p_user and n.kind = 'reacao'
       and n.actor_id = p_actor and n.post_id = p_post and n.read_at is null) then return; end if;
  insert into public.notifications (user_id, kind, actor_id, post_id, comment_id, data)
  values (p_user, p_kind, p_actor, p_post, p_comment, coalesce(p_data, '{}'));
end $$;
revoke execute on function public.notify(uuid, text, uuid, uuid, bigint, jsonb) from public, anon, authenticated;

create or replace function public.notify_reaction() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify((select author_id from public.posts where id = new.post_id), 'reacao', new.user_id, new.post_id, null,
                        jsonb_build_object('reacao', new.reaction));
  return new;
end $$;
create trigger post_reactions_notify after insert on public.post_reactions for each row execute function public.notify_reaction();

create or replace function public.notify_comment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare post_author uuid; parent_author uuid;
begin
  select author_id into post_author from public.posts where id = new.post_id;
  if new.parent_id is not null then
    select author_id into parent_author from public.post_comments where id = new.parent_id;
    perform public.notify(parent_author, 'resposta', new.author_id, new.post_id, new.id, '{}');
  end if;
  if parent_author is distinct from post_author then
    perform public.notify(post_author, 'comentario', new.author_id, new.post_id, new.id, '{}');
  end if;
  return new;
end $$;
create trigger post_comments_notify after insert on public.post_comments for each row execute function public.notify_comment();

create or replace function public.notify_follow() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify(new.provider_id, 'seguiu', new.follower_id, null, null, '{}');
  return new;
end $$;
create trigger provider_follows_notify after insert on public.provider_follows for each row execute function public.notify_follow();

create or replace function public.mark_notifications_read() returns void
language sql security definer set search_path = '' as $$
  update public.notifications set read_at = now() where user_id = auth.uid() and read_at is null
$$;
revoke execute on function public.mark_notifications_read() from public, anon;
grant execute on function public.mark_notifications_read() to authenticated;


-- ===== 20261126000700_cadastro_obrigatorio.sql =====
-- Próximo · v3 item 3: cadastro obrigatório (migração aditiva, não apaga dados).
--   1. Dados do cadastro: nome completo, celular com WhatsApp, bairro e os aceites (Termos e Aviso de Privacidade).
--      Ficam numa tabela só da própria pessoa (e da equipe). O celular nunca é público.
--   2. Cadastro feito no formulário: o servidor do app grava os dados logo depois de criar a conta,
--      mesmo antes da confirmação do e-mail. Contas antigas completam o cadastro com complete_signup().
--   3. Visitante sem conta deixa de ler o conteúdo do app (feed, perfis, vagas, Momentos, busca, "Preciso para hoje").
--      Continuam abertos só o catálogo, cidades e bairros, usados no cadastro e na página de entrada.

-- ---------------------------------------------------------------------------
-- 1. Dados do cadastro
-- ---------------------------------------------------------------------------
create table public.member_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(trim(full_name)) between 5 and 100),
  phone text not null check (phone ~ '^[1-9][0-9]{9,10}$'),
  neighborhood_id integer not null references public.neighborhoods (id),
  terms_accepted_at timestamptz not null,
  privacy_accepted_at timestamptz not null,
  -- Fase 7: confirmação do celular por código no WhatsApp.
  phone_verified_at timestamptz,
  first_goal text check (first_goal in ('servico', 'prestar', 'emprego', 'vaga', 'comercio', 'comunidade')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index member_accounts_neighborhood_idx on public.member_accounts (neighborhood_id);
alter table public.member_accounts enable row level security;
create policy "propria ou equipe" on public.member_accounts for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "propria atualiza" on public.member_accounts for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.member_accounts from anon, authenticated;
grant select, update (full_name, phone, neighborhood_id, first_goal) on public.member_accounts to authenticated;
create trigger member_accounts_touch before update on public.member_accounts for each row execute function public.touch_updated_at();
create trigger member_accounts_offense before insert or update of full_name on public.member_accounts for each row execute function public.reject_offense('full_name');

-- Grava (ou completa) o cadastro. Usada pelo servidor do app logo após criar a conta e por complete_signup().
create or replace function public.save_signup(p_user uuid, p_full_name text, p_public_name text, p_phone text,
                                              p_neighborhood integer, p_terms boolean, p_goal text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if v_phone ~ '^55[1-9][0-9]{9,10}$' then v_phone := substr(v_phone, 3); end if;
  if char_length(trim(coalesce(p_full_name, ''))) not between 5 and 100 then
    raise exception 'Informe o nome completo.' using errcode = '22023';
  end if;
  if char_length(trim(coalesce(p_public_name, ''))) not between 2 and 60 then
    raise exception 'Informe como você quer aparecer no app.' using errcode = '22023';
  end if;
  if v_phone !~ '^[1-9][0-9]{9,10}$' then
    raise exception 'Informe o celular com DDD.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.neighborhoods n where n.id = p_neighborhood and n.active) then
    raise exception 'Escolha o seu bairro.' using errcode = '22023';
  end if;
  if p_terms is not true then
    raise exception 'É preciso aceitar os Termos e o Aviso de Privacidade.' using errcode = '22023';
  end if;
  insert into public.member_accounts (user_id, full_name, phone, neighborhood_id, terms_accepted_at, privacy_accepted_at, first_goal)
  values (p_user, trim(p_full_name), v_phone, p_neighborhood, now(), now(), nullif(p_goal, ''))
  on conflict (user_id) do update set full_name = excluded.full_name, phone = excluded.phone,
    neighborhood_id = excluded.neighborhood_id, terms_accepted_at = excluded.terms_accepted_at,
    privacy_accepted_at = excluded.privacy_accepted_at;
  insert into public.member_names (user_id, name) values (p_user, trim(p_public_name))
  on conflict (user_id) do update set name = excluded.name, updated_at = now();
end $$;
revoke execute on function public.save_signup(uuid, text, text, text, integer, boolean, text) from public, anon, authenticated;
-- O servidor do app grava o cadastro logo depois de criar a conta (antes da confirmação do e-mail).
grant execute on function public.save_signup(uuid, text, text, text, integer, boolean, text) to service_role;
grant execute on function public.text_offense(text) to service_role;

-- Conta antiga (ou cadastro incompleto): a própria pessoa completa.
create or replace function public.complete_signup(p_full_name text, p_public_name text, p_phone text, p_neighborhood integer, p_terms boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.' using errcode = '42501'; end if;
  perform public.save_signup(auth.uid(), p_full_name, p_public_name, p_phone, p_neighborhood, p_terms, null);
end $$;
revoke execute on function public.complete_signup(text, text, text, integer, boolean) from public, anon;
grant execute on function public.complete_signup(text, text, text, integer, boolean) to authenticated;

-- "O que você quer fazer primeiro?" (opcional; só define o primeiro destino).
create or replace function public.set_first_goal(p_goal text) returns void
language sql security definer set search_path = '' as $$
  update public.member_accounts set first_goal = p_goal where user_id = auth.uid()
$$;
revoke execute on function public.set_first_goal(text) from public, anon;
grant execute on function public.set_first_goal(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Visitante sem conta não lê o conteúdo do app
-- ---------------------------------------------------------------------------
revoke all on public.posts, public.post_media, public.post_comments, public.post_reactions, public.post_saves,
  public.provider_follows, public.stories, public.story_views, public.jobs, public.provider_profiles,
  public.provider_services, public.provider_areas, public.provider_work_photos, public.availability_today,
  public.favorites, public.reports, public.service_suggestions, public.moderation_log, public.user_roles
  from anon;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig,
           has_function_privilege('authenticated', p.oid, 'execute') as auth_ok
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('feed_posts', 'search_providers', 'urgent_search', 'stories_feed', 'follower_count',
                         'public_name', 'author_name', 'post_proof', 'provider_public_channel', 'provider_badges',
                         'poster_verified', 'employer_verified')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    if f.auth_ok then execute format('grant execute on function %s to authenticated', f.sig); end if;
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;


-- ===== 20261126000800_pagina_entrada.sql =====
-- Próximo · v3 item 4: página de entrada (migração aditiva, não apaga dados).
--   1. Vitrine de vagas para quem ainda não tem conta: quantas vagas abertas combinam com a busca e até 5 delas,
--      só com cargo, bairro e tipo (nada de empresa, salário, descrição ou contato). A tabela de vagas continua fechada.
--   2. Números de confiança (profissionais verificados, vagas abertas, serviços concluídos), só contagens.

create or replace function public.entry_job_showcase(p_q text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with q as (select nullif(trim(public.normalize_text(left(coalesce(p_q, ''), 60))), '') as term),
  open_jobs as (
    select j.title, n.name as neighborhood, j.employment_type, j.created_at
      from public.jobs j
      left join public.neighborhoods n on n.id = j.neighborhood_id
      cross join q
     where j.status = 'aberta' and j.expires_at > now() and not j.held
       and (q.term is null or public.normalize_text(j.title) like '%' || q.term || '%')
  )
  select jsonb_build_object(
    'total', (select count(*) from open_jobs),
    'vagas', coalesce((select jsonb_agg(jsonb_build_object('cargo', o.title, 'bairro', o.neighborhood, 'tipo', o.employment_type) order by o.created_at desc)
                         from (select * from open_jobs order by created_at desc limit 5) o), '[]'::jsonb))
$$;
revoke execute on function public.entry_job_showcase(text) from public;
grant execute on function public.entry_job_showcase(text) to anon, authenticated, service_role;

create or replace function public.entry_trust_numbers()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'verificados', (select count(*) from public.provider_verification v join public.provider_profiles p on p.id = v.provider_id
                     where v.status = 'aprovado' and p.status = 'published'),
    'vagas', (select count(*) from public.jobs j where j.status = 'aberta' and j.expires_at > now() and not j.held),
    'concluidos', (select count(*) from public.bookings b where b.status = 'concluido'))
$$;
revoke execute on function public.entry_trust_numbers() from public;
grant execute on function public.entry_trust_numbers() to anon, authenticated, service_role;


-- ===== 20261126000900_valor_do_prestador.sql =====
-- Próximo · v3: o valor do serviço fica a critério do prestador (migração aditiva, não apaga dados).
--   Pedido de Diego (26/11/2026): tirar os preços fixos de todo o app.
--   1. O pedido nasce sem valor. Os pacotes continuam dizendo o que está incluso, mas o preço deles não é mais usado.
--   2. O profissional do pedido informa o valor (set_booking_quote) e pode corrigir até concluir o serviço.
--   3. Só dá para concluir depois de informado o valor; a comissão é calculada sobre ele.
--   Pedidos antigos mantêm o valor que já tinham.

alter table public.bookings add column if not exists quoted_at timestamptz;

create or replace function public.create_booking(
  p_package integer, p_qty integer, p_addons integer[], p_date date, p_slot text, p_neighborhood integer,
  p_address text, p_phone text, p_notes text, p_payment text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  k public.service_packages;
  nb public.neighborhoods;
  addon_rows jsonb;
  addon_sum integer;
  unit integer;
  bid uuid;
  only_one uuid;
  n integer;
  phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if uid is null then raise exception 'login_required'; end if;
  if not public.rate_limit_hit('booking', uid::text, 6, 3600) then raise exception 'rate_limited'; end if;
  select * into k from public.service_packages where id = p_package;
  if k.id is null or not public.package_bookable(k.id) then raise exception 'package_unavailable'; end if;
  if p_qty is null or p_qty < 1 or p_qty > 10 then raise exception 'invalid_qty'; end if;
  if p_slot not in ('manha', 'tarde', 'noite') or p_date is null or not public.slot_open(p_date, p_slot) then raise exception 'invalid_slot'; end if;
  select n2.* into nb from public.neighborhoods n2 join public.cities c on c.id = n2.city_id and c.is_pilot where n2.id = p_neighborhood;
  if nb.id is null then raise exception 'invalid_neighborhood'; end if;
  if char_length(trim(coalesce(p_address, ''))) not between 5 and 200 then raise exception 'invalid_address'; end if;
  if phone !~ '^[0-9]{10,11}$' then raise exception 'invalid_phone'; end if;
  if char_length(coalesce(p_notes, '')) > 600 then raise exception 'invalid_notes'; end if;
  if p_payment not in ('pix_na_entrega', 'dinheiro_na_entrega') then raise exception 'invalid_payment'; end if;

  -- Sem preço fixo: os adicionais entram só pelo nome; o valor é o que o profissional informar.
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'price_cents', 0) order by a.sort, a.id), '[]'),
         0, count(*)::int
    into addon_rows, addon_sum, n
    from public.package_addons a
   where a.package_id = k.id and a.active and a.id = any (coalesce(p_addons, '{}'));
  if n <> cardinality(array(select distinct x from unnest(coalesce(p_addons, '{}')) x)) then raise exception 'invalid_addons'; end if;
  unit := 0;

  insert into public.bookings (client_id, city_id, neighborhood_id, service_id, scheduled_date, time_slot, notes,
                               total_cents, price_from, payment_method)
  values (uid, nb.city_id, nb.id, k.service_id, p_date, p_slot, nullif(trim(coalesce(p_notes, '')), ''),
          0, false, p_payment)
  returning id into bid;
  insert into public.booking_private (booking_id, address_line, contact_phone) values (bid, trim(p_address), phone);
  insert into public.booking_items (booking_id, package_id, name, qty, unit_cents, addons, subtotal_cents)
  values (bid, k.id, k.name, p_qty, unit, addon_rows, unit * p_qty);
  insert into public.payments (booking_id, method, amount_cents) values (bid, p_payment, unit * p_qty);
  perform public.booking_log(bid, 'solicitado', 'cliente');

  select count(*)::int, (array_agg(c.provider_id))[1] into n, only_one from public.booking_candidates(bid) c;
  if n = 1 then
    update public.bookings set provider_id = only_one where id = bid;
    perform public.booking_log(bid, 'profissional_escolhido', 'sistema', 'Único profissional disponível');
  end if;
  return bid;
end $$;


create or replace function public.set_booking_quote(p_booking uuid, p_cents integer)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id = p_booking for update;
  if b.id is null then raise exception 'not_found'; end if;
  if b.provider_id is distinct from auth.uid() then raise exception 'not_allowed'; end if;
  if b.status not in ('solicitado', 'confirmado', 'a_caminho', 'em_andamento') then raise exception 'invalid_status'; end if;
  if p_cents is null or p_cents < 100 or p_cents > 10000000 then raise exception 'invalid_value'; end if;
  update public.bookings set total_cents = p_cents, price_from = false, quoted_at = now() where id = b.id;
  update public.booking_items set unit_cents = 0, subtotal_cents = 0 where booking_id = b.id;
  update public.payments set amount_cents = p_cents where booking_id = b.id and status = 'pendente';
end $$;
revoke execute on function public.set_booking_quote(uuid, integer) from public, anon;
grant execute on function public.set_booking_quote(uuid, integer) to authenticated;

-- Concluir exige o valor informado (pedidos antigos, com valor do pacote, seguem como estavam).
create or replace function public.booking_requires_quote() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'concluido' and old.status <> 'concluido' and coalesce(new.total_cents, 0) = 0 then
    raise exception 'quote_required' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists bookings_requires_quote on public.bookings;
create trigger bookings_requires_quote before update of status on public.bookings for each row execute function public.booking_requires_quote();


-- ===== 20261129000100_cliente_marcado.sql =====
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


-- ===== 20261129000200_comercio.sql =====
-- Próximo · v3 item 6: módulo Comércio (migração aditiva, não apaga dados).
--   1. Minha loja (uma por conta): nome, logo, bairro, entrega/retirada, horário, categoria. Selo Verificado quando a
--      identidade do dono (prestador) ou o CNPJ/CPF de contratante foi conferido pela equipe.
--   2. Produtos: até 6 fotos (bucket privado product-media, links assinados), título, preço ou "a combinar", descrição,
--      categoria, novo/usado, disponível. Limites configuráveis: 30 ativos por loja e 10 novos por dia.
--   3. Itens proibidos (remédio controlado, arma, bebida para menor, animal silvestre, pirataria, pagamento adiantado)
--      são recusados pela lista de termos do Comércio; a lista geral de palavras bloqueadas também vale.
--   4. "Tenho interesse": o comprador registra; o lojista aceita ou recusa. O WhatsApp de cada um só aparece depois do aceite.
--   5. Denúncia em um toque e moderação na aba Comércio do admin (remover produto, pausar loja), com histórico.
--   6. O anúncio pode virar publicação na Comunidade ("Novidade na loja"), ligada ao produto.

-- ---------------------------------------------------------------------------
-- 1. Lojas
-- ---------------------------------------------------------------------------
create table if not exists public.shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users (id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 3 and 60),
  name text not null check (char_length(trim(name)) between 2 and 60),
  category text not null check (category in ('comida', 'construcao', 'casa', 'moda', 'beleza', 'artesanato', 'eletronicos', 'usados', 'outros')),
  neighborhood_id integer references public.neighborhoods (id),
  delivery boolean not null default false,
  pickup boolean not null default true,
  hours text check (hours is null or char_length(hours) <= 120),
  about text check (about is null or char_length(about) <= 400),
  logo_path text,
  status text not null default 'ativa' check (status in ('ativa', 'pausada')),
  removed_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (delivery or pickup)
);
alter table public.shops enable row level security;

-- ---------------------------------------------------------------------------
-- 2. Produtos e fotos
-- ---------------------------------------------------------------------------
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  title text not null check (char_length(trim(title)) between 3 and 80),
  price_cents integer check (price_cents is null or price_cents between 1 and 100000000),
  description text not null default '' check (char_length(description) <= 1000),
  category text not null check (category in ('comida', 'construcao', 'casa', 'moda', 'beleza', 'artesanato', 'eletronicos', 'usados', 'outros')),
  condition text not null default 'novo' check (condition in ('novo', 'usado')),
  available boolean not null default true,
  status text not null default 'publicado' check (status in ('publicado', 'removido')),
  removed_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists products_shop_idx on public.products (shop_id, created_at desc);
create index if not exists products_feed_idx on public.products (created_at desc, id desc) where status = 'publicado';
alter table public.products enable row level security;

create table if not exists public.product_media (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products (id) on delete cascade,
  path text not null unique,
  sort smallint not null default 0
);
create index if not exists product_media_product_idx on public.product_media (product_id, sort);
alter table public.product_media enable row level security;

create table if not exists public.product_reports (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason text not null check (reason in ('proibido', 'golpe', 'falso', 'ofensivo', 'outro')),
  details text check (details is null or char_length(details) <= 500),
  status text not null default 'aberta' check (status in ('aberta', 'resolvida')),
  resolution text,
  created_at timestamptz not null default now(),
  unique (product_id, reporter_id)
);
alter table public.product_reports enable row level security;

create table if not exists public.product_interests (
  product_id uuid not null references public.products (id) on delete cascade,
  buyer_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pendente' check (status in ('pendente', 'aceito', 'recusado')),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  primary key (product_id, buyer_id)
);
create index if not exists product_interests_buyer_idx on public.product_interests (buyer_id);
alter table public.product_interests enable row level security;

-- Termos que não podem aparecer em anúncios (sem acento, minúsculas, palavra ou expressão inteira).
create table if not exists public.commerce_blocked_terms (
  term text primary key,
  reason text not null
);
alter table public.commerce_blocked_terms enable row level security;
insert into public.commerce_blocked_terms (term, reason) values
  ('rivotril', 'remédio controlado'), ('clonazepam', 'remédio controlado'), ('diazepam', 'remédio controlado'),
  ('alprazolam', 'remédio controlado'), ('ritalina', 'remédio controlado'), ('sibutramina', 'remédio controlado'),
  ('tarja preta', 'remédio controlado'), ('receita controlada', 'remédio controlado'), ('anabolizante', 'remédio controlado'),
  ('arma', 'arma'), ('armas', 'arma'), ('pistola', 'arma'), ('revolver', 'arma'), ('espingarda', 'arma'), ('municao', 'arma'),
  ('garrucha', 'arma'), ('simulacro', 'arma'),
  ('papagaio', 'animal silvestre'), ('arara', 'animal silvestre'), ('tucano', 'animal silvestre'), ('jabuti', 'animal silvestre'),
  ('mico', 'animal silvestre'), ('animal silvestre', 'animal silvestre'),
  ('replica', 'produto pirata'), ('pirata', 'produto pirata'), ('primeira linha', 'produto pirata'), ('falsificado', 'produto pirata'),
  ('pague antes', 'pagamento adiantado'), ('pix antecipado', 'pagamento adiantado'), ('deposito antecipado', 'pagamento adiantado'),
  ('venda para menor', 'bebida para menores')
on conflict (term) do nothing;

-- Primeiro termo proibido encontrado no texto, com o motivo, ou null.
create or replace function public.commerce_offense(t text) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select b.reason from public.commerce_blocked_terms b
      where public.plain_text(t) ~ ('(^|[^a-z0-9])' || b.term || '([^a-z0-9]|$)') limit 1),
    case when public.text_offense(t) is not null then 'palavra ofensiva' end)
$$;
revoke execute on function public.commerce_offense(text) from public, anon;
grant execute on function public.commerce_offense(text) to authenticated, service_role;

insert into public.app_settings (key, value) values ('comercio_limites', '{"ativos": 30, "por_dia": 10}')
on conflict (key) do nothing;

-- Selo da loja: identidade conferida (prestador) ou contratante conferido (CNPJ/CPF).
create or replace function public.shop_verified(p_owner uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.employer_verified(p_owner)
      or exists (select 1 from public.provider_verification v where v.provider_id = p_owner and v.identity_checked_at is not null)
$$;
revoke execute on function public.shop_verified(uuid) from public, anon;
grant execute on function public.shop_verified(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Regras de escrita
-- ---------------------------------------------------------------------------
create or replace function public.shops_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.owner_id := old.owner_id; new.created_at := old.created_at;
    if auth.uid() is not null and not public.is_admin() then new.status := old.status; new.removed_note := old.removed_note; end if;
  end if;
  if auth.uid() is not null and not public.is_admin() and new.owner_id <> auth.uid() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if public.commerce_offense(new.name || ' ' || coalesce(new.about, '')) is not null then
    raise exception 'Texto não permitido no Comércio: %', public.commerce_offense(new.name || ' ' || coalesce(new.about, '')) using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists shops_guard on public.shops;
create trigger shops_guard before insert or update on public.shops for each row execute function public.shops_guard();

create or replace function public.products_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s record; lim jsonb; active int; today int; why text;
begin
  select id, owner_id, status into s from public.shops where id = new.shop_id;
  if tg_op = 'UPDATE' then
    new.shop_id := old.shop_id; new.created_at := old.created_at;
    if auth.uid() is not null and not public.is_admin() then
      new.removed_note := old.removed_note;
      if old.status = 'removido' then new.status := 'removido'; end if;
    end if;
  end if;
  if auth.uid() is not null and not public.is_admin() then
    if s.owner_id is distinct from auth.uid() then raise exception 'not_allowed' using errcode = '42501'; end if;
    if s.status <> 'ativa' then raise exception 'Sua loja está pausada pela equipe.' using errcode = '23514'; end if;
  end if;
  why := public.commerce_offense(new.title || ' ' || new.description);
  if why is not null then raise exception 'Anúncio não permitido no Comércio: %', why using errcode = '23514'; end if;
  if tg_op = 'INSERT' and auth.uid() is not null then
    lim := coalesce((select value from public.app_settings where key = 'comercio_limites'), '{"ativos": 30, "por_dia": 10}');
    select count(*) into active from public.products where shop_id = new.shop_id and status = 'publicado';
    select count(*) into today from public.products where shop_id = new.shop_id and created_at > now() - interval '1 day';
    if active >= coalesce((lim->>'ativos')::int, 30) then
      raise exception 'Sua loja já tem % anúncios ativos. Tire algum do ar para anunciar outro.', (lim->>'ativos') using errcode = '23514';
    end if;
    if today >= coalesce((lim->>'por_dia')::int, 10) then
      raise exception 'Limite de % anúncios novos por dia. Tente de novo amanhã.', (lim->>'por_dia') using errcode = '23514';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists products_guard on public.products;
create trigger products_guard before insert or update on public.products for each row execute function public.products_guard();

create or replace function public.product_media_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare owner uuid;
begin
  select s.owner_id into owner from public.products p join public.shops s on s.id = p.shop_id where p.id = new.product_id;
  if auth.uid() is not null and not public.is_admin() then
    if owner is distinct from auth.uid() or split_part(new.path, '/', 1) <> auth.uid()::text then
      raise exception 'not_allowed' using errcode = '42501';
    end if;
  end if;
  if (select count(*) from public.product_media where product_id = new.product_id) >= 6 then
    raise exception 'Até 6 fotos por produto.' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists product_media_guard on public.product_media;
create trigger product_media_guard before insert on public.product_media for each row execute function public.product_media_guard();

-- ---------------------------------------------------------------------------
-- 4. Quem vê o quê
-- ---------------------------------------------------------------------------
create or replace function public.product_visible(p_product uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.products p join public.shops s on s.id = p.shop_id
     where p.id = p_product
       and ((p.status = 'publicado' and s.status = 'ativa') or s.owner_id = auth.uid() or public.is_admin()))
$$;
revoke execute on function public.product_visible(uuid) from public, anon;
grant execute on function public.product_visible(uuid) to authenticated, service_role;

drop policy if exists "lojas ativas" on public.shops;
create policy "lojas ativas" on public.shops for select to authenticated
  using (status = 'ativa' or owner_id = auth.uid() or public.is_admin());
drop policy if exists "dono cria" on public.shops;
create policy "dono cria" on public.shops for insert to authenticated with check (owner_id = auth.uid());
drop policy if exists "dono edita" on public.shops;
create policy "dono edita" on public.shops for update to authenticated using (owner_id = auth.uid() or public.is_admin());

drop policy if exists "produtos visiveis" on public.products;
-- Usa as colunas da própria linha (e não product_visible), para o "insert ... returning" do dono enxergar a linha nova.
create policy "produtos visiveis" on public.products for select to authenticated
  using (public.is_admin() or exists (select 1 from public.shops s where s.id = products.shop_id
           and ((products.status = 'publicado' and s.status = 'ativa') or s.owner_id = auth.uid())));
drop policy if exists "dono cria" on public.products;
create policy "dono cria" on public.products for insert to authenticated
  with check (exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = auth.uid()));
drop policy if exists "dono edita" on public.products;
create policy "dono edita" on public.products for update to authenticated
  using (exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = auth.uid()) or public.is_admin());

drop policy if exists "fotos visiveis" on public.product_media;
create policy "fotos visiveis" on public.product_media for select to authenticated using (public.product_visible(product_id));
drop policy if exists "dono envia" on public.product_media;
create policy "dono envia" on public.product_media for insert to authenticated
  with check (exists (select 1 from public.products p join public.shops s on s.id = p.shop_id where p.id = product_id and s.owner_id = auth.uid()));
drop policy if exists "dono remove" on public.product_media;
create policy "dono remove" on public.product_media for delete to authenticated
  using (exists (select 1 from public.products p join public.shops s on s.id = p.shop_id where p.id = product_id and s.owner_id = auth.uid()));

drop policy if exists "proprias" on public.product_reports;
create policy "proprias" on public.product_reports for select to authenticated using (reporter_id = auth.uid() or public.is_admin());
drop policy if exists "partes" on public.product_interests;
create policy "partes" on public.product_interests for select to authenticated
  using (buyer_id = auth.uid() or exists (select 1 from public.products p join public.shops s on s.id = p.shop_id
                                          where p.id = product_id and s.owner_id = auth.uid()));

revoke all on public.shops, public.products, public.product_media, public.product_reports, public.product_interests,
  public.commerce_blocked_terms from anon, authenticated;
grant select, insert, update on public.shops, public.products to authenticated;
grant select, insert, delete on public.product_media to authenticated;
grant select on public.product_reports, public.product_interests to authenticated;
grant all on public.shops, public.products, public.product_media, public.product_reports, public.product_interests,
  public.commerce_blocked_terms to service_role;

-- ---------------------------------------------------------------------------
-- 5. Interesse, contato depois do aceite e denúncia
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito'));

create or replace function public.product_interest(p_product uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); owner uuid; p record;
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  select pr.id, pr.title, pr.available, s.owner_id into p
    from public.products pr join public.shops s on s.id = pr.shop_id
   where pr.id = p_product and pr.status = 'publicado' and s.status = 'ativa';
  if p.id is null then raise exception 'not_found' using errcode = '22023'; end if;
  if p.owner_id = me then raise exception 'own_product' using errcode = '22023'; end if;
  if not p.available then raise exception 'unavailable' using errcode = '22023'; end if;
  if exists (select 1 from public.product_interests where product_id = p_product and buyer_id = me) then return 'ja'; end if;
  if (select count(*) from public.product_interests where buyer_id = me and created_at > now() - interval '1 day') >= 20 then
    raise exception 'too_many' using errcode = '22023';
  end if;
  insert into public.product_interests (product_id, buyer_id) values (p_product, me);
  perform public.notify(p.owner_id, 'interesse', me, null, null, jsonb_build_object('produto', p_product, 'titulo', p.title));
  return 'ok';
end $$;

create or replace function public.answer_interest(p_product uuid, p_buyer uuid, p_accept boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); p record;
begin
  select pr.id, pr.title, s.owner_id into p from public.products pr join public.shops s on s.id = pr.shop_id where pr.id = p_product;
  if p.id is null or p.owner_id is distinct from me then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.product_interests set status = case when p_accept then 'aceito' else 'recusado' end, answered_at = now()
   where product_id = p_product and buyer_id = p_buyer and status = 'pendente';
  if not found then raise exception 'not_found' using errcode = '22023'; end if;
  if p_accept then
    perform public.notify(p_buyer, 'interesse_aceito', me, null, null, jsonb_build_object('produto', p_product, 'titulo', p.title));
  end if;
  return case when p_accept then 'aceito' else 'recusado' end;
end $$;

-- WhatsApp de cada lado, só depois do aceite (o comprador vê o do lojista e vice-versa).
create or replace function public.interest_contact(p_product uuid, p_buyer uuid)
returns table (seller_phone text, buyer_phone text, buyer_name text, seller_name text)
language sql stable security definer set search_path = '' as $$
  select ms.phone, mb.phone, coalesce(nb.name, 'Comprador'), s.name
    from public.product_interests i
    join public.products p on p.id = i.product_id
    join public.shops s on s.id = p.shop_id
    left join public.member_accounts ms on ms.user_id = s.owner_id
    left join public.member_accounts mb on mb.user_id = i.buyer_id
    left join public.member_names nb on nb.user_id = i.buyer_id
   where i.product_id = p_product and i.buyer_id = p_buyer and i.status = 'aceito'
     and auth.uid() in (s.owner_id, i.buyer_id)
$$;

-- Interessados num produto (só o lojista), com o nome público.
create or replace function public.product_interested(p_product uuid)
returns table (buyer_id uuid, buyer_name text, status text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.buyer_id, coalesce(n.name, 'Pessoa da comunidade'), i.status, i.created_at
    from public.product_interests i
    join public.products p on p.id = i.product_id
    join public.shops s on s.id = p.shop_id
    left join public.member_names n on n.user_id = i.buyer_id
   where i.product_id = p_product and s.owner_id = auth.uid()
   order by i.created_at desc
$$;

create or replace function public.report_product(p_product uuid, p_reason text, p_details text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.product_visible(p_product) then raise exception 'not_allowed' using errcode = '42501'; end if;
  insert into public.product_reports (product_id, reporter_id, reason, details)
  values (p_product, auth.uid(), p_reason, nullif(trim(coalesce(p_details, '')), ''))
  on conflict (product_id, reporter_id) do update set reason = excluded.reason, details = excluded.details, status = 'aberta';
end $$;

-- ---------------------------------------------------------------------------
-- 6. Moderação (equipe)
-- ---------------------------------------------------------------------------
create or replace function public.admin_remove_product(p_product uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.products set status = 'removido', removed_note = nullif(trim(coalesce(p_note, '')), '') where id = p_product;
  update public.product_reports set status = 'resolvida', resolution = 'removido' where product_id = p_product and status = 'aberta';
  insert into public.moderation_log (actor_id, action, target_type, target_id, note) values (auth.uid(), 'remover_produto', 'produto', p_product::text, p_note);
end $$;

create or replace function public.admin_dismiss_product_reports(p_product uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.product_reports set status = 'resolvida', resolution = 'mantido' where product_id = p_product and status = 'aberta';
  insert into public.moderation_log (actor_id, action, target_type, target_id, note) values (auth.uid(), 'manter_produto', 'produto', p_product::text, null);
end $$;

create or replace function public.admin_set_shop_status(p_shop uuid, p_status text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_status not in ('ativa', 'pausada') then raise exception 'invalid_status' using errcode = '22023'; end if;
  update public.shops set status = p_status, removed_note = case when p_status = 'pausada' then nullif(trim(coalesce(p_note, '')), '') end where id = p_shop;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), case when p_status = 'pausada' then 'pausar_loja' else 'reativar_loja' end, 'loja', p_shop::text, p_note);
end $$;

create or replace function public.admin_set_commerce_limits(p_active integer, p_daily integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_active not between 1 and 500 or p_daily not between 1 and 100 then raise exception 'invalid_value' using errcode = '22023'; end if;
  insert into public.app_settings (key, value) values ('comercio_limites', jsonb_build_object('ativos', p_active, 'por_dia', p_daily))
  on conflict (key) do update set value = excluded.value;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'limites_comercio', 'config', 'comercio_limites', p_active || ' ativos, ' || p_daily || ' por dia');
end $$;

-- Fila da aba Comércio: produtos com denúncia aberta, os mais denunciados primeiro.
create or replace function public.admin_commerce_reports()
returns table (product_id uuid, title text, shop_id uuid, shop_name text, shop_status text, product_status text,
               reports bigint, reasons text[], last_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.title, s.id, s.name, s.status, p.status, count(r.id), array_agg(distinct r.reason), max(r.created_at)
    from public.product_reports r
    join public.products p on p.id = r.product_id
    join public.shops s on s.id = p.shop_id
   where r.status = 'aberta' and public.is_admin()
   group by p.id, s.id
   order by count(r.id) desc, max(r.created_at) desc
$$;

-- ---------------------------------------------------------------------------
-- 7. Publicação "Novidade na loja" ligada ao produto
-- ---------------------------------------------------------------------------
alter table public.posts add column if not exists product_id uuid references public.products (id) on delete set null;
grant insert (product_id) on public.posts to authenticated;

create or replace function public.posts_product_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.product_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.product_id is not distinct from old.product_id then return new; end if;
  if auth.uid() is not null and not public.is_admin() and not exists (
       select 1 from public.products p join public.shops s on s.id = p.shop_id
        where p.id = new.product_id and s.owner_id = new.author_id and p.status = 'publicado') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists posts_product_guard on public.posts;
create trigger posts_product_guard before insert or update of product_id on public.posts for each row execute function public.posts_product_guard();

-- Cartão do produto nas publicações (só produtos visíveis).
drop function if exists public.post_products(uuid[]);
create or replace function public.post_products(p_posts uuid[])
returns table (post_id uuid, product_id uuid, title text, price_cents integer, available boolean, shop_name text, shop_slug text, cover text)
language sql stable security definer set search_path = '' as $$
  select po.id, p.id, p.title, p.price_cents, p.available, s.name, s.slug,
         (select m.path from public.product_media m where m.product_id = p.id order by m.sort, m.id limit 1)
    from public.posts po
    join public.products p on p.id = po.product_id
    join public.shops s on s.id = p.shop_id
   where po.id = any (p_posts) and p.status = 'publicado' and s.status = 'ativa'
$$;

-- ---------------------------------------------------------------------------
-- 8. Vitrine
-- ---------------------------------------------------------------------------
create or replace function public.commerce_search(p_q text default null, p_category text default null, p_neighborhood integer default null,
  p_delivery boolean default false, p_min integer default null, p_max integer default null, p_shop uuid default null,
  p_limit integer default 24, p_offset integer default 0)
returns table (id uuid, title text, price_cents integer, category text, condition text, available boolean, created_at timestamptz,
               shop_id uuid, shop_name text, shop_slug text, neighborhood text, delivery boolean, pickup boolean, verified boolean, cover text,
               total bigint)
language sql stable security definer set search_path = '' as $$
  with q as (select nullif(trim(public.plain_text(left(coalesce(p_q, ''), 60))), '') as term),
  base as (
    select p.*, s.name as shop_name, s.slug as shop_slug, n.name as hood, s.delivery, s.pickup, s.owner_id
      from public.products p
      join public.shops s on s.id = p.shop_id
      left join public.neighborhoods n on n.id = s.neighborhood_id, q
     where auth.uid() is not null and p.status = 'publicado' and s.status = 'ativa'
       and (p_shop is null or s.id = p_shop)
       and (p_category is null or p.category = p_category)
       and (p_neighborhood is null or s.neighborhood_id = p_neighborhood)
       and (not coalesce(p_delivery, false) or s.delivery)
       and (p_min is null or p.price_cents >= p_min)
       and (p_max is null or p.price_cents <= p_max)
       and (q.term is null or public.plain_text(p.title || ' ' || p.description || ' ' || s.name) like '%' || q.term || '%')
  )
  select b.id, b.title, b.price_cents, b.category, b.condition, b.available, b.created_at,
         b.shop_id, b.shop_name, b.shop_slug, b.hood, b.delivery, b.pickup, public.shop_verified(b.owner_id),
         (select m.path from public.product_media m where m.product_id = b.id order by m.sort, m.id limit 1),
         count(*) over ()
    from base b
   order by b.available desc, b.created_at desc, b.id desc
   limit least(greatest(coalesce(p_limit, 24), 1), 60) offset greatest(coalesce(p_offset, 0), 0)
$$;

revoke execute on function public.product_interest(uuid), public.answer_interest(uuid, uuid, boolean), public.interest_contact(uuid, uuid),
  public.product_interested(uuid), public.report_product(uuid, text, text), public.admin_remove_product(uuid, text),
  public.admin_dismiss_product_reports(uuid), public.admin_set_shop_status(uuid, text, text), public.admin_set_commerce_limits(integer, integer),
  public.admin_commerce_reports(), public.post_products(uuid[]),
  public.commerce_search(text, text, integer, boolean, integer, integer, uuid, integer, integer) from public, anon;
grant execute on function public.product_interest(uuid), public.answer_interest(uuid, uuid, boolean), public.interest_contact(uuid, uuid),
  public.product_interested(uuid), public.report_product(uuid, text, text), public.admin_remove_product(uuid, text),
  public.admin_dismiss_product_reports(uuid), public.admin_set_shop_status(uuid, text, text), public.admin_set_commerce_limits(integer, integer),
  public.admin_commerce_reports(), public.post_products(uuid[]),
  public.commerce_search(text, text, integer, boolean, integer, integer, uuid, integer, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Fotos: bucket privado product-media (cada um grava só na própria pasta; o servidor assina os links)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-media', 'product-media', false, 5242880, array['image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "produtos: dono envia na propria pasta" on storage.objects;
create policy "produtos: dono envia na propria pasta" on storage.objects for insert to authenticated
  with check (bucket_id = 'product-media' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "produtos: dono le a propria pasta" on storage.objects;
create policy "produtos: dono le a propria pasta" on storage.objects for select to authenticated
  using (bucket_id = 'product-media' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "produtos: dono remove na propria pasta" on storage.objects;
create policy "produtos: dono remove na propria pasta" on storage.objects for delete to authenticated
  using (bucket_id = 'product-media' and (storage.foldername(name))[1] = auth.uid()::text);


-- ===== 20261130000100_conexoes_mensagens_comunidades.sql =====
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


-- ===== 20261201000100_encontros.sql =====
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


-- ===== 20261202000100_eventos.sql =====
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


-- ===== 20261203000100_indicacoes.sql =====
-- Próximo · Fase 6, parte 1: Indicações da rede (migração aditiva, não apaga dados).
--   Qualquer conta indica um profissional publicado que conhece, com um recado curto opcional.
--   Quem vê o perfil enxerga "Indicado por N pessoas", e quantas e quais delas são suas conexões.
--   A Início mostra "Indicados pela sua rede": profissionais indicados pelas suas conexões.

create table if not exists public.recommendations (
  recommender_id uuid not null references auth.users (id) on delete cascade,
  provider_id uuid not null references public.provider_profiles (id) on delete cascade,
  note text check (note is null or char_length(note) <= 280),
  created_at timestamptz not null default now(),
  primary key (recommender_id, provider_id),
  check (recommender_id <> provider_id)
);
create index if not exists recommendations_provider_idx on public.recommendations (provider_id, created_at);
alter table public.recommendations enable row level security;
revoke all on public.recommendations from anon, authenticated;

create or replace function public.recommend_provider(p_provider uuid, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); n text := nullif(left(trim(coalesce(p_note, '')), 280), ''); fresh boolean;
begin
  if me is null or p_provider is null or p_provider = me then raise exception 'not_allowed' using errcode = '42501'; end if;
  if not public.provider_in_community(p_provider) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if public.blocked_between(me, p_provider) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if n is not null and public.text_offense(n) is not null then raise exception 'blocked_word'; end if;
  if (select count(*) from public.recommendations r where r.recommender_id = me and r.created_at > now() - interval '1 day') >= 20 then
    raise exception 'rate_limited';
  end if;
  fresh := not exists (select 1 from public.recommendations r where r.recommender_id = me and r.provider_id = p_provider);
  insert into public.recommendations (recommender_id, provider_id, note) values (me, p_provider, n)
  on conflict (recommender_id, provider_id) do update set note = excluded.note;
  if fresh then perform public.notify(p_provider, 'indicacao', me, null, null, '{}'); end if;
end $$;

create or replace function public.unrecommend_provider(p_provider uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.recommendations where recommender_id = auth.uid() and provider_id = p_provider
$$;

-- Indicações de um profissional, do ponto de vista de quem vê.
create or replace function public.provider_recommendations(p_provider uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is null then null else jsonb_build_object(
    'total', (select count(*) from public.recommendations r where r.provider_id = p_provider),
    'network', (select count(*) from public.recommendations r where r.provider_id = p_provider and public.are_connected(auth.uid(), r.recommender_id)),
    'names', coalesce((select jsonb_agg(x.name) from (
        select coalesce(public.public_name(r.recommender_id), 'Pessoa da comunidade') as name
          from public.recommendations r
         where r.provider_id = p_provider and public.are_connected(auth.uid(), r.recommender_id)
         order by r.created_at desc limit 3) x), '[]'),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('name', y.name, 'note', y.note, 'network', y.network)) from (
        select coalesce(public.public_name(r.recommender_id), 'Pessoa da comunidade') as name, r.note,
               public.are_connected(auth.uid(), r.recommender_id) as network
          from public.recommendations r
         where r.provider_id = p_provider and r.note is not null
           and not public.blocked_between(auth.uid(), r.recommender_id)
         order by public.are_connected(auth.uid(), r.recommender_id) desc, r.created_at desc limit 5) y), '[]'),
    'mine', exists (select 1 from public.recommendations r where r.provider_id = p_provider and r.recommender_id = auth.uid()),
    'my_note', (select r.note from public.recommendations r where r.provider_id = p_provider and r.recommender_id = auth.uid())
  ) end
$$;

-- Início: profissionais indicados pelas conexões de quem vê (o mais indicado primeiro).
create or replace function public.network_recommended(p_limit integer default 6)
returns table (provider_id uuid, slug text, name text, service text, photo_path text, network integer, names text[])
language sql stable security definer set search_path = '' as $$
  select p.id, p.slug, p.display_name, s.name, p.photo_path, count(*)::integer,
         (array_agg(coalesce(public.public_name(r.recommender_id), 'Pessoa da comunidade') order by r.created_at desc))[1:2]
    from public.recommendations r
    join public.provider_profiles p on p.id = r.provider_id
    left join public.services s on s.id = p.main_service_id
   where auth.uid() is not null and p.id <> auth.uid()
     and public.are_connected(auth.uid(), r.recommender_id)
     and public.provider_in_community(p.id)
     and not public.blocked_between(auth.uid(), p.id)
   group by p.id, p.slug, p.display_name, s.name, p.photo_path
   order by count(*) desc, max(r.created_at) desc
   limit least(greatest(coalesce(p_limit, 6), 1), 20)
$$;

-- Avisos novos.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita',
                  'encontro', 'evento', 'indicacao'));

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('recommend_provider', 'unrecommend_provider', 'provider_recommendations', 'network_recommended')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;


-- ===== 20261204000100_privacidade_post.sql =====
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


-- ===== 20261204000200_contas_dono.sql =====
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


-- ===== 20261204000300_mensagens_grupo_midia.sql =====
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


-- ===== 20261205000100_versiculo_push.sql =====
-- Próximo · Versículo do dia e notificações no celular (migração aditiva, não apaga dados).
--   Todo dia às 5h (Campo Grande) um versículo novo: aparece no alto da Início, entra no sino quando a pessoa abre
--   o app e, para quem ativou, chega como notificação no celular (web push, sem custo).
--   Cada pessoa liga ou desliga o versículo e as notificações no celular em Minha conta.

create table if not exists public.notification_prefs (
  user_id uuid primary key references auth.users (id) on delete cascade,
  verse boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.notification_prefs enable row level security;
revoke all on public.notification_prefs from anon, authenticated;
grant select on public.notification_prefs to authenticated;
drop policy if exists "proprias" on public.notification_prefs;
create policy "proprias" on public.notification_prefs for select to authenticated using (user_id = auth.uid());

-- Aparelhos que aceitaram notificações (um por navegador). Só o servidor lê para enviar.
create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now(),
  failures integer not null default 0
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

create or replace function public.set_verse_pref(p_on boolean)
returns void language sql security definer set search_path = '' as $$
  insert into public.notification_prefs (user_id, verse) values (auth.uid(), coalesce(p_on, true))
  on conflict (user_id) do update set verse = excluded.verse, updated_at = now()
$$;

create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if (select count(*) from public.push_subscriptions where user_id = me) >= 10 then
    delete from public.push_subscriptions where id = (select id from public.push_subscriptions where user_id = me order by created_at limit 1);
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (me, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = me, p256dh = excluded.p256dh, auth = excluded.auth, failures = 0;
end $$;

create or replace function public.remove_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where user_id = auth.uid() and endpoint = p_endpoint
$$;

create or replace function public.push_device_count()
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.push_subscriptions where user_id = auth.uid()
$$;

-- Aviso do versículo no sino: uma vez por dia, para quem não desligou.
create or replace function public.daily_verse_notice(p_day date, p_ref text)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null or p_day is null or p_day > (now() at time zone 'America/Campo_Grande')::date or char_length(coalesce(p_ref, '')) > 60 then return; end if;
  if exists (select 1 from public.notification_prefs p where p.user_id = me and not p.verse) then return; end if;
  if exists (select 1 from public.notifications n where n.user_id = me and n.kind = 'versiculo' and n.data ->> 'day' = p_day::text) then return; end if;
  insert into public.notifications (user_id, kind, data) values (me, 'versiculo', jsonb_build_object('day', p_day::text, 'ref', p_ref));
end $$;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita',
                  'encontro', 'evento', 'indicacao', 'versiculo'));

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('set_verse_pref', 'save_push_subscription', 'remove_push_subscription', 'push_device_count', 'daily_verse_notice')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;


-- ===== 20261206000100_admin_numeros.sql =====
-- Próximo · Admin: números de cada área e registro da exportação de contas (migração aditiva, não apaga dados).

-- Números por área, nos últimos 7 e 30 dias e no total. Só contagens: nenhum dado pessoal.
create or replace function public.admin_module_numbers()
returns table (area text, item text, last7 bigint, last30 bigint, total bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  return query
  with d as (select now() - interval '7 days' as d7, now() - interval '30 days' as d30)
  select x.area, x.item, x.l7, x.l30, x.t from d, lateral (values
    ('Contas', 'Contas novas',
      (select count(*) from public.member_accounts where created_at > d.d7), (select count(*) from public.member_accounts where created_at > d.d30), (select count(*) from public.member_accounts)),
    ('Serviços', 'Pedidos de serviço',
      (select count(*) from public.bookings where created_at > d.d7), (select count(*) from public.bookings where created_at > d.d30), (select count(*) from public.bookings)),
    ('Serviços', 'Indicações',
      (select count(*) from public.recommendations where created_at > d.d7), (select count(*) from public.recommendations where created_at > d.d30), (select count(*) from public.recommendations)),
    ('Trabalho', 'Vagas publicadas',
      (select count(*) from public.jobs where created_at > d.d7), (select count(*) from public.jobs where created_at > d.d30), (select count(*) from public.jobs)),
    ('Trabalho', 'Candidaturas',
      (select count(*) from public.job_applications where created_at > d.d7), (select count(*) from public.job_applications where created_at > d.d30), (select count(*) from public.job_applications)),
    ('Comércio', 'Produtos anunciados',
      (select count(*) from public.products where created_at > d.d7), (select count(*) from public.products where created_at > d.d30), (select count(*) from public.products)),
    ('Comunidade', 'Publicações',
      (select count(*) from public.posts where created_at > d.d7), (select count(*) from public.posts where created_at > d.d30), (select count(*) from public.posts)),
    ('Comunidade', 'Conexões aceitas',
      (select count(*) from public.connections where status = 'aceita' and created_at > d.d7), (select count(*) from public.connections where status = 'aceita' and created_at > d.d30), (select count(*) from public.connections where status = 'aceita')),
    ('Comunidade', 'Mensagens',
      (select count(*) from public.messages where system is null and created_at > d.d7), (select count(*) from public.messages where system is null and created_at > d.d30), (select count(*) from public.messages where system is null)),
    ('Encontros', 'Encontros marcados',
      (select count(*) from public.meetings where created_at > d.d7), (select count(*) from public.meetings where created_at > d.d30), (select count(*) from public.meetings)),
    ('Eventos', 'Eventos criados',
      (select count(*) from public.events where created_at > d.d7), (select count(*) from public.events where created_at > d.d30), (select count(*) from public.events)),
    ('Eventos', 'Inscrições',
      (select count(*) from public.event_registrations where created_at > d.d7), (select count(*) from public.event_registrations where created_at > d.d30), (select count(*) from public.event_registrations))
  ) as x(area, item, l7, l30, t);
end $$;

-- O dono exporta a base de contas em planilha: cada exportação fica no histórico.
create or replace function public.owner_log_export(p_rows integer, p_filter text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'not_allowed' using errcode = '42501'; end if;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), 'exportou_contas', 'conta', 'base', left(coalesce(p_rows, 0) || ' contas' || coalesce(' (' || nullif(p_filter, '') || ')', ''), 200));
end $$;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('admin_module_numbers', 'owner_log_export')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;


-- ===== 20261207000100_pontos.sql =====
-- Próximo · Pontos do prestador (migração aditiva, não apaga dados).
--   Pedido do Diego (30/11/2026): pagamento fica entre cliente e prestador; o app foca em contato direto,
--   publicações mostrando os serviços que valem pontos, e segurança.
--   Os pontos são calculados na hora a partir do que já existe (nada novo para gravar ou apagar):
--     publicação de trabalho com foto ou vídeo ...... 10 (até 2 por dia contam)
--     cliente confirmou o trabalho no post ........... 30 (+10 com nota 5)
--     pedido concluído pelo app ...................... 20
--     avaliação de pedido com nota 4 ou 5 ............ 10
--     indicação recebida ............................. 15
--     reação de outra pessoa nas publicações de trabalho  1 (até 10 por publicação)
--     verificação aprovada ........................... 50 (uma vez)
--     denúncia procedente ........................... -50
--   O total nunca fica abaixo de zero. Todos veem o total; o detalhe só a própria pessoa e a equipe.
--   Na busca, entre quem está no mesmo grupo (atende hoje ou não), quem tem mais pontos aparece antes.

create or replace function public.points_breakdown(p_provider uuid)
returns table (rule text, qty integer, points integer)
language sql stable security definer set search_path = '' as $$
  with posts_ok as (
    select po.id, (po.created_at at time zone 'America/Campo_Grande')::date as day
      from public.posts po
     where po.author_id = p_provider and po.kind = 'trabalho' and po.status = 'publicado'
       and exists (select 1 from public.post_media m where m.post_id = po.id)
  ),
  per_day as (select least(count(*), 2)::int as n from posts_ok group by day),
  tags as (select t.rating from public.post_client_tags t where t.provider_id = p_provider and t.status = 'confirmado'),
  reacts as (
    select least(count(*), 10)::int as n
      from public.post_reactions r join posts_ok po on po.id = r.post_id
     where r.user_id <> p_provider
     group by r.post_id
  )
  select 'publicacoes', coalesce((select sum(n) from per_day), 0)::int, coalesce((select sum(n) from per_day), 0)::int * 10
  union all
  select 'cliente_confirmou', (select count(*) from tags)::int,
         ((select count(*) from tags) * 30 + (select count(*) from tags where rating = 5) * 10)::int
  union all
  select 'pedidos', c::int, c::int * 20 from (select count(*) c from public.bookings b where b.provider_id = p_provider and b.status = 'concluido') x
  union all
  select 'avaliacoes', c::int, c::int * 10 from (select count(*) c from public.booking_reviews r where r.provider_id = p_provider and r.rating >= 4) x
  union all
  select 'indicacoes', c::int, c::int * 15 from (select count(*) c from public.recommendations r where r.provider_id = p_provider) x
  union all
  select 'reacoes', coalesce((select sum(n) from reacts), 0)::int, coalesce((select sum(n) from reacts), 0)::int
  union all
  select 'verificacao', c::int, c::int * 50 from (select count(*) c from public.provider_verification v where v.provider_id = p_provider and v.status = 'aprovado') x
  union all
  select 'denuncias', c::int, c::int * -50 from (select count(*) c from public.reports r where r.provider_id = p_provider and r.status = 'procedente') x
$$;

create or replace function public.provider_points_total(p_provider uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select greatest(0, coalesce(sum(points), 0))::int from public.points_breakdown(p_provider)
$$;

-- Total de pontos de vários perfis (cards da busca, favoritos, perfil). Só perfis visíveis, o próprio ou para a equipe.
create or replace function public.provider_points(p_ids uuid[])
returns table (provider_id uuid, points integer)
language sql stable security definer set search_path = '' as $$
  select p.id, public.provider_points_total(p.id)
    from public.provider_profiles p
   where p.id = any (p_ids[1:60])
     and ((p.status = 'published' and public.provider_cleared(p.id)) or p.id = auth.uid() or public.is_admin())
$$;

-- Detalhe dos próprios pontos (painel do prestador).
create or replace function public.my_points()
returns table (rule text, qty integer, points integer)
language sql stable security definer set search_path = '' as $$
  select b.rule, b.qty, b.points from public.points_breakdown(auth.uid()) b
   where exists (select 1 from public.provider_profiles p where p.id = auth.uid())
$$;

-- Busca: mesma regra de antes, com os pontos desempatando dentro de cada grupo.
create or replace function public.search_providers(
  p_q text default null,
  p_service_slug text default null,
  p_city_slug text default null,
  p_neighborhood_slug text default null,
  p_online boolean default false,
  p_today boolean default false,
  p_limit integer default 20,
  p_offset integer default 0,
  p_category_slug text default null
)
returns table (
  id uuid, slug text, display_name text, photo_path text, main_service text,
  area_label text, serves_online boolean, available_today boolean, total_count bigint,
  main_category text
)
language sql stable set search_path = '' as $$
  with q as (select nullif(public.normalize_text(p_q), '') as qn),
  matched as (select m.service_id from public.query_service_ids(p_q) m),
  city as (select c.id from public.cities c where c.slug = p_city_slug),
  nb as (
    select n.id, n.city_id from public.neighborhoods n join public.cities c on c.id = n.city_id
     where n.slug = p_neighborhood_slug and (p_city_slug is null or c.slug = p_city_slug)
  ),
  svc as (select s.id from public.services s join public.service_categories sc on sc.id = s.category_id and sc.active
           where s.slug = p_service_slug and s.active),
  cat as (select s.id from public.services s join public.service_categories sc on sc.id = s.category_id
           where sc.slug = p_category_slug and sc.active and s.active),
  base as (
    select p.*,
      exists (select 1 from public.availability_today a
               where a.provider_id = p.id and a.expires_at > now()) as avail
      from public.provider_profiles p
     where p.status = 'published'
       and public.provider_cleared(p.id)
       -- perfil sem nenhum serviço visível (ex.: só crédito, ainda desligado) fica fora
       and exists (select 1 from public.provider_services ps where ps.provider_id = p.id and public.provider_service_public(p.id, ps.service_id))
       and (p_service_slug is null
            or exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id = (select id from svc)
                         and public.provider_service_public(p.id, ps.service_id)))
       and (p_category_slug is null
            or exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id in (select id from cat)
                         and public.provider_service_public(p.id, ps.service_id)))
       and ((select qn from q) is null
            or p.name_norm like '%' || (select qn from q) || '%'
            or exists (select 1 from public.provider_services ps where ps.provider_id = p.id and ps.service_id in (select service_id from matched)
                         and public.provider_service_public(p.id, ps.service_id)))
       and (not coalesce(p_online, false) or p.serves_online)
       and (p.serves_online or p.serves_whole_city
            or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id))
       and (coalesce(p_online, false) or p_city_slug is null or p.city_id = (select id from city))
       and (coalesce(p_online, false) or p_neighborhood_slug is null
            or (p.serves_whole_city and p.city_id = (select city_id from nb))
            or exists (select 1 from public.provider_areas pa where pa.provider_id = p.id and pa.neighborhood_id = (select id from nb)))
       and (not coalesce(p_today, false) or exists (
              select 1 from public.availability_today a
               where a.provider_id = p.id and a.expires_at > now()
                 and (p_service_slug is null or (select id from svc) = any (a.service_ids))
                 and (p_neighborhood_slug is null or a.whole_city or (select id from nb) = any (a.neighborhood_ids))))
  )
  select b.id, b.slug, b.display_name, b.photo_path, ms.name,
         public.provider_area_label(b.id), b.serves_online, b.avail, count(*) over (),
         mc.slug
    from base b
    left join public.services ms on ms.id = b.main_service_id and public.provider_service_public(b.id, ms.id)
    left join public.service_categories mc on mc.id = ms.category_id
   order by b.avail desc, public.provider_points_total(b.id) desc, b.published_at desc nulls last, b.id
   limit least(coalesce(p_limit, 20), 50) offset greatest(coalesce(p_offset, 0), 0)
$$;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('points_breakdown', 'provider_points_total', 'provider_points', 'my_points')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('provider_points', 'my_points', 'provider_points_total') then
      execute format('grant execute on function %s to authenticated, service_role', f.sig);
    else
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;


-- ===== 20261208000100_busca_erro_digitacao.sql =====
-- Próximo · Busca que entende erro de digitação (migração aditiva, não apaga dados).
--   "eletrisista" acha Eletricista, "pedrero" acha Pedreiro, "fachina" acha Faxina.
--   Só entra quando a busca exata não acha nenhum serviço: quem digita certo vê o mesmo resultado de antes.
--   Compara palavra com palavra (nome do serviço e sinônimos), com a mesma letra inicial e até 1 letra
--   diferente em palavras de 4 a 6 letras, ou até 2 em palavras maiores.

create extension if not exists fuzzystrmatch with schema extensions;

-- Busca exata (a regra que já existia).
create or replace function public.query_service_ids_exact(p_q text)
returns table (service_id integer)
language sql stable set search_path = '' as $$
  with q as (select public.normalize_text(p_q) as qn)
  select s.id
    from public.services s
    join public.service_categories c on c.id = s.category_id and c.active, q
   where s.active and length(q.qn) >= 2
     and (s.name_norm like '%' || q.qn || '%'
          or (' ' || q.qn || ' ') like ('% ' || s.name_norm || '%'))
  union
  select ss.service_id
    from public.service_synonyms ss
    join public.services s on s.id = ss.service_id and s.active
    join public.service_categories c on c.id = s.category_id and c.active, q
   where length(q.qn) >= 2
     and ((' ' || q.qn || ' ') like ('% ' || ss.term_norm || '%')
          or (length(q.qn) >= 3 and ss.term_norm like q.qn || '%'))
$$;

-- Aproximada: cada palavra digitada contra cada palavra dos nomes e sinônimos.
create or replace function public.query_service_ids_fuzzy(p_q text)
returns table (service_id integer)
language sql stable set search_path = '' as $$
  with words as (
    select distinct w from regexp_split_to_table(public.normalize_text(p_q), '\s+') w where length(w) >= 4 limit 6
  ),
  terms as (
    select s.id as service_id, t
      from public.services s
      join public.service_categories c on c.id = s.category_id and c.active,
           regexp_split_to_table(s.name_norm, '\s+') t
     where s.active
    union
    select ss.service_id, t
      from public.service_synonyms ss
      join public.services s on s.id = ss.service_id and s.active
      join public.service_categories c on c.id = s.category_id and c.active,
           regexp_split_to_table(ss.term_norm, '\s+') t
  )
  select distinct te.service_id
    from words, terms te
   where length(te.t) >= 4
     and left(te.t, 1) = left(words.w, 1)
     and abs(length(te.t) - length(words.w)) <= 2
     and extensions.levenshtein(words.w, te.t) <= case when length(words.w) <= 6 then 1 else 2 end
$$;

-- A busca usada no app: exata; se não achar nada, aproximada.
create or replace function public.query_service_ids(p_q text)
returns table (service_id integer)
language sql stable set search_path = '' as $$
  select e.service_id from public.query_service_ids_exact(p_q) e
  union all
  select f.service_id from public.query_service_ids_fuzzy(p_q) f
   where not exists (select 1 from public.query_service_ids_exact(p_q))
$$;

-- Diz se a busca precisou corrigir a digitação (a tela mostra "Mostrando resultados para ...").
create or replace function public.query_was_corrected(p_q text)
returns boolean
language sql stable set search_path = '' as $$
  select not exists (select 1 from public.query_service_ids_exact(p_q))
     and exists (select 1 from public.query_service_ids_fuzzy(p_q))
$$;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('query_service_ids_exact', 'query_service_ids_fuzzy', 'query_service_ids', 'query_was_corrected')
  loop
    -- Só catálogo (nomes de serviço), como antes: liberado também para visitante.
    execute format('grant execute on function %s to anon, authenticated, service_role', f.sig);
  end loop;
end $$;


-- ===== 20261209000100_avisos_de_erro.sql =====
-- Próximo · Aviso de erro (migração aditiva, não apaga dados).
--   Quando algo quebra no app (no servidor ou na tela de alguém), o erro fica registrado, agrupado por tipo,
--   e o dono recebe um aviso no sino na primeira vez que aquele erro aparece (ou quando volta depois de resolvido).
--   Sem serviço externo. O texto é cortado e e-mails são apagados antes de gravar.

create table if not exists public.app_errors (
  id bigint generated always as identity primary key,
  signature text not null unique,
  source text not null check (source in ('servidor', 'navegador')),
  message text not null check (char_length(message) <= 300),
  last_path text check (last_path is null or char_length(last_path) <= 200),
  digest text check (digest is null or char_length(digest) <= 64),
  count integer not null default 1,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists app_errors_open_idx on public.app_errors (last_seen desc) where resolved_at is null;
alter table public.app_errors enable row level security;
revoke all on public.app_errors from anon, authenticated;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita',
                  'encontro', 'evento', 'indicacao', 'versiculo', 'erro_app'));

-- Registra um erro (só o servidor do app chama, com a chave de serviço). Agrupa pelo texto sem números e ids.
create or replace function public.log_app_error(p_source text, p_message text, p_path text, p_digest text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  msg text := left(regexp_replace(coalesce(nullif(trim(p_message), ''), 'Erro sem mensagem'), '[^\s@]+@[^\s@]+', '[e-mail]', 'g'), 300);
  sig text := md5(coalesce(p_source, '') || ':' || regexp_replace(lower(msg), '[0-9a-f-]{8,}|\d+', '#', 'g'));
  was record;
  o record;
begin
  if p_source not in ('servidor', 'navegador') then return; end if;
  select id, resolved_at into was from public.app_errors where signature = sig;
  insert into public.app_errors (signature, source, message, last_path, digest)
  values (sig, p_source, msg, left(p_path, 200), left(p_digest, 64))
  on conflict (signature) do update
     set count = public.app_errors.count + 1, last_seen = now(), last_path = excluded.last_path,
         digest = coalesce(excluded.digest, public.app_errors.digest), resolved_at = null;
  -- Aviso ao dono: erro novo, ou que voltou depois de marcado como resolvido.
  if was.id is null or was.resolved_at is not null then
    for o in select user_id from public.app_owners loop
      perform public.notify(o.user_id, 'erro_app', null, null, null,
        jsonb_build_object('mensagem', left(msg, 120), 'origem', p_source, 'voltou', was.id is not null));
    end loop;
  end if;
end $$;

-- Lista para a equipe (abertos primeiro).
create or replace function public.admin_app_errors(p_all boolean default false)
returns table (id bigint, source text, message text, last_path text, digest text, count integer, first_seen timestamptz, last_seen timestamptz, resolved_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  return query
  select e.id, e.source, e.message, e.last_path, e.digest, e.count, e.first_seen, e.last_seen, e.resolved_at
    from public.app_errors e
   where coalesce(p_all, false) or e.resolved_at is null
   order by (e.resolved_at is null) desc, e.last_seen desc
   limit 100;
end $$;

create or replace function public.admin_resolve_app_error(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.app_errors set resolved_at = now() where id = p_id and resolved_at is null;
  if found then
    insert into public.moderation_log (actor_id, action, target_type, target_id, note)
    values (auth.uid(), 'erro_resolvido', 'erro', p_id::text, null);
  end if;
end $$;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('log_app_error', 'admin_app_errors', 'admin_resolve_app_error')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname = 'log_app_error' then
      execute format('grant execute on function %s to service_role', f.sig);
    else
      execute format('grant execute on function %s to authenticated, service_role', f.sig);
    end if;
  end loop;
end $$;


-- ===== 20261210000100_destaques_niveis.sql =====
-- Próximo · Destaques da semana, aviso de nível e lembrete para mostrar o trabalho (migração aditiva, não apaga dados).
--   1. Pontos ganhos num período (mesmas regras de points_breakdown, contando só o que aconteceu desde a data).
--   2. "Destaques da semana": quem mais ganhou pontos nos últimos 7 dias (perfis visíveis).
--   3. Aviso no sino quando o prestador sobe de nível (Ativo 100, Destaque 300, Referência 700).
--   4. Pedido concluído: o prestador recebe um lembrete para mostrar o trabalho e marcar o cliente.

-- 1. Pontos ganhos desde uma data.
create or replace function public.points_since(p_provider uuid, p_since timestamptz)
returns integer language sql stable security definer set search_path = '' as $$
  with posts_ok as (
    select po.id, po.created_at, (po.created_at at time zone 'America/Campo_Grande')::date as day
      from public.posts po
     where po.author_id = p_provider and po.kind = 'trabalho' and po.status = 'publicado'
       and exists (select 1 from public.post_media m where m.post_id = po.id)
  ),
  per_day as (select least(count(*), 2)::int as n from posts_ok where created_at >= p_since group by day),
  reacts as (
    select least(count(*), 10)::int as n
      from public.post_reactions r join posts_ok po on po.id = r.post_id
     where r.user_id <> p_provider and r.created_at >= p_since
     group by r.post_id
  )
  select (
      coalesce((select sum(n) from per_day), 0) * 10
    + coalesce((select sum(30 + case when t.rating = 5 then 10 else 0 end) from public.post_client_tags t
                 where t.provider_id = p_provider and t.status = 'confirmado' and t.answered_at >= p_since), 0)
    + (select count(*) from public.bookings b where b.provider_id = p_provider and b.status = 'concluido' and b.completed_at >= p_since) * 20
    + (select count(*) from public.booking_reviews r where r.provider_id = p_provider and r.rating >= 4 and r.created_at >= p_since) * 10
    + (select count(*) from public.recommendations r where r.provider_id = p_provider and r.created_at >= p_since) * 15
    + coalesce((select sum(n) from reacts), 0)
    + (select count(*) from public.provider_verification v where v.provider_id = p_provider and v.status = 'aprovado' and v.decided_at >= p_since) * 50
    - (select count(*) from public.reports r where r.provider_id = p_provider and r.status = 'procedente' and r.resolved_at >= p_since) * 50
  )::int
$$;

-- 2. Destaques da semana (só quem ganhou pontos; nunca lista vazia com zeros).
create or replace function public.weekly_highlights(p_limit integer default 6)
returns table (id uuid, slug text, display_name text, photo_path text, main_service text, week_points integer, total_points integer)
language sql stable security definer set search_path = '' as $$
  select x.id, x.slug, x.display_name, x.photo_path, x.main_service, x.week_points, public.provider_points_total(x.id)
    from (
      select p.id, p.slug, p.display_name, p.photo_path, s.name as main_service, public.points_since(p.id, now() - interval '7 days') as week_points, p.published_at
        from public.provider_profiles p
        left join public.services s on s.id = p.main_service_id
       where p.status = 'published' and public.provider_cleared(p.id)
    ) x
   where x.week_points > 0
   order by x.week_points desc, x.published_at desc nulls last, x.id
   limit least(greatest(coalesce(p_limit, 6), 1), 12)
$$;

-- 3. Nível de cada prestador já avisado (para avisar só quando sobe).
create table if not exists public.provider_levels (
  provider_id uuid primary key references public.provider_profiles (id) on delete cascade,
  level_min integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.provider_levels enable row level security;
revoke all on public.provider_levels from anon, authenticated;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita',
                  'encontro', 'evento', 'indicacao', 'versiculo', 'erro_app', 'nivel', 'mostrar_trabalho'));

-- Confere o nível da própria conta (o app chama ao abrir). A primeira vez só registra, sem aviso.
create or replace function public.check_my_level()
returns void language plpgsql security definer set search_path = '' as $$
declare
  pts integer; lvl integer; prev integer;
begin
  if auth.uid() is null or not exists (select 1 from public.provider_profiles where id = auth.uid()) then return; end if;
  pts := public.provider_points_total(auth.uid());
  lvl := case when pts >= 700 then 700 when pts >= 300 then 300 when pts >= 100 then 100 else 0 end;
  select level_min into prev from public.provider_levels where provider_id = auth.uid();
  if prev is null then
    insert into public.provider_levels (provider_id, level_min) values (auth.uid(), lvl) on conflict (provider_id) do nothing;
    return;
  end if;
  if lvl > prev then
    update public.provider_levels set level_min = lvl, updated_at = now() where provider_id = auth.uid();
    perform public.notify(auth.uid(), 'nivel', null, null, null, jsonb_build_object('nivel',
      case lvl when 700 then 'Referência' when 300 then 'Destaque' else 'Ativo' end, 'pontos', pts));
  elsif lvl < prev then
    -- Caiu (denúncia confirmada): registra sem aviso, para avisar de novo quando voltar a subir.
    update public.provider_levels set level_min = lvl, updated_at = now() where provider_id = auth.uid();
  end if;
end $$;

-- 4. Pedido concluído: lembrete para mostrar o trabalho (uma vez por pedido).
create or replace function public.notify_show_work() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'concluido' and old.status is distinct from 'concluido' then
    perform public.notify(new.provider_id, 'mostrar_trabalho', null, null, null, jsonb_build_object('pedido', new.id::text));
  end if;
  return new;
end $$;
drop trigger if exists bookings_show_work on public.bookings;
create trigger bookings_show_work after update of status on public.bookings for each row execute function public.notify_show_work();

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('points_since', 'weekly_highlights', 'check_my_level', 'notify_show_work')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('weekly_highlights', 'check_my_level') then
      execute format('grant execute on function %s to authenticated, service_role', f.sig);
    else
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;


-- ===== 20261211000100_feed_v5.sql =====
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


-- ===== 20261212000100_interacoes.sql =====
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


-- ===== 20261213000100_momentos_v5.sql =====
-- Próximo V5 · Fase 2, entrega 4: Momentos completos (migração aditiva, não apaga nem muda dados existentes).
--   1. stories.audience ('publico' | 'conexoes'; os que já existem ficam públicos) e texto sobre a imagem (overlay_text, overlay_style).
--   2. A regra de leitura dos momentos passa a respeitar quem vê e o bloqueio (nos dois sentidos).
--   3. stories_feed: foto pública de todos os autores, quem vê, texto sobre a imagem e a minha reação.
--   4. story_reactions: reagir a um momento (as 4 reações do app), com aviso ao autor uma vez por pessoa.
--   5. story_viewers(story): quem viu e como reagiu, só para o autor do momento.

alter table public.stories add column if not exists audience text not null default 'publico';
alter table public.stories add column if not exists overlay_text text not null default '';
alter table public.stories add column if not exists overlay_style text not null default 'claro';
do $$ begin
  alter table public.stories add constraint stories_audience_check check (audience in ('publico', 'conexoes'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.stories add constraint stories_overlay_check check (char_length(overlay_text) <= 80 and overlay_style in ('claro', 'escuro', 'marca'));
exception when duplicate_object then null; end $$;
grant insert (audience, overlay_text, overlay_style) on public.stories to authenticated;

create or replace function public.stories_overlay_trim() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.overlay_text := trim(coalesce(new.overlay_text, ''));
  return new;
end $$;
revoke execute on function public.stories_overlay_trim() from public, anon, authenticated;
drop trigger if exists stories_overlay_trim on public.stories;
create trigger stories_overlay_trim before insert on public.stories for each row execute function public.stories_overlay_trim();
drop trigger if exists stories_overlay_offense on public.stories;
create trigger stories_overlay_offense before insert or update of overlay_text on public.stories
  for each row execute function public.reject_offense('overlay_text');

-- Quem vê: no ar, e Público ou conexão do autor; nunca entre contas bloqueadas. O autor e a equipe sempre veem.
drop policy if exists "no ar, proprios ou admin" on public.stories;
-- Visitantes sem conta já não leem momentos (acesso fechado desde o cadastro obrigatório).
drop policy if exists "no ar conforme quem ve, proprios ou admin" on public.stories;
create policy "no ar conforme quem ve, proprios ou admin" on public.stories for select to authenticated
  using ((status = 'publicado' and expires_at > now()
          and (audience = 'publico' or public.are_connected(auth.uid(), author_id))
          and not public.blocked_between(auth.uid(), author_id))
         or author_id = auth.uid() or public.is_admin());

-- Reações aos momentos.
create table if not exists public.story_reactions (
  story_id uuid not null references public.stories (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  reaction text not null check (reaction in ('valeu', 'inspirou', 'to_junto', 'indico')),
  created_at timestamptz not null default now(),
  primary key (story_id, user_id)
);
alter table public.story_reactions enable row level security;
revoke all on public.story_reactions from anon, authenticated;
grant select, delete on public.story_reactions to authenticated;
grant insert (story_id, user_id, reaction), update (reaction) on public.story_reactions to authenticated;

drop policy if exists "propria ou do autor" on public.story_reactions;
create policy "propria ou do autor" on public.story_reactions for select to authenticated
  using (user_id = auth.uid() or exists (select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid()));
drop policy if exists "reage ao que ve" on public.story_reactions;
create policy "reage ao que ve" on public.story_reactions for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.stories s where s.id = story_id and s.status = 'publicado' and s.expires_at > now() and s.author_id <> auth.uid()));
drop policy if exists "troca a propria" on public.story_reactions;
create policy "troca a propria" on public.story_reactions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "tira a propria" on public.story_reactions;
create policy "tira a propria" on public.story_reactions for delete to authenticated using (user_id = auth.uid());

create or replace function public.story_reactions_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and auth.uid() is not null
     and (select count(*) from public.story_reactions r where r.user_id = new.user_id and r.created_at > now() - interval '1 hour') >= 200 then
    raise exception 'Muitas reações em pouco tempo. Aguarde um pouco.' using errcode = '54000';
  end if;
  if tg_op = 'UPDATE' then new.story_id := old.story_id; new.user_id := old.user_id; end if;
  new.created_at := now();
  return new;
end $$;
revoke execute on function public.story_reactions_check() from public, anon, authenticated;
drop trigger if exists story_reactions_check on public.story_reactions;
create trigger story_reactions_check before insert or update on public.story_reactions
  for each row execute function public.story_reactions_check();

-- Aviso ao autor: uma vez por pessoa e momento (trocar a reação não repete).
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita',
                  'encontro', 'evento', 'indicacao', 'versiculo', 'erro_app', 'nivel', 'mostrar_trabalho',
                  'curtida_comentario', 'compartilhou', 'reacao_momento'));

create or replace function public.notify_story_reaction() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a uuid;
begin
  select s.author_id into a from public.stories s where s.id = new.story_id;
  if a is null or exists (select 1 from public.notifications n where n.user_id = a and n.kind = 'reacao_momento'
       and n.actor_id = new.user_id and n.data ->> 'story' = new.story_id::text) then
    return new;
  end if;
  perform public.notify(a, 'reacao_momento', new.user_id, null, null, jsonb_build_object('story', new.story_id, 'reacao', new.reaction));
  return new;
end $$;
revoke execute on function public.notify_story_reaction() from public, anon, authenticated;
drop trigger if exists story_reactions_notify on public.story_reactions;
create trigger story_reactions_notify after insert on public.story_reactions
  for each row execute function public.notify_story_reaction();

-- Faixa de Momentos (mesmas colunas de antes + quem vê, texto sobre a imagem e a minha reação nos itens).
-- Roda com os direitos de quem vê: a regra acima decide quem aparece.
create or replace function public.stories_feed()
returns table (author_id uuid, name text, slug text, photo_path text, is_mine boolean, all_seen boolean, latest timestamptz, items jsonb)
language sql stable set search_path = '' as $$
  select s.author_id, public.public_name(s.author_id),
         case when public.provider_in_community(s.author_id) then max(pr.slug) end,
         public.public_photo(s.author_id),
         s.author_id = auth.uid(),
         bool_and(s.author_id = auth.uid() or exists (select 1 from public.story_views v where v.story_id = s.id and v.viewer_id = auth.uid())),
         max(s.created_at),
         jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'path', s.path, 'caption', s.caption, 'created_at', s.created_at,
                     'seen', exists (select 1 from public.story_views v where v.story_id = s.id and v.viewer_id = auth.uid()),
                     'audience', s.audience, 'overlay_text', s.overlay_text, 'overlay_style', s.overlay_style,
                     'my_reaction', (select r.reaction from public.story_reactions r where r.story_id = s.id and r.user_id = auth.uid()))
                   order by s.created_at)
    from public.stories s
    left join public.provider_profiles pr on pr.id = s.author_id
   where s.status = 'publicado' and s.expires_at > now()
   group by s.author_id
   order by (s.author_id = auth.uid()) desc,
            bool_and(s.author_id = auth.uid() or exists (select 1 from public.story_views v where v.story_id = s.id and v.viewer_id = auth.uid())) asc,
            max(s.created_at) desc
   limit 60
$$;

-- Quem viu (e a reação de cada um), só para o autor do momento. Nada além de nome público e foto pública.
create or replace function public.story_viewers(p_story uuid)
returns table (user_id uuid, name text, photo_path text, seen_at timestamptz, reaction text)
language sql stable security definer set search_path = '' as $$
  select v.viewer_id, public.public_name(v.viewer_id), public.public_photo(v.viewer_id), v.seen_at,
         (select r.reaction from public.story_reactions r where r.story_id = v.story_id and r.user_id = v.viewer_id)
    from public.story_views v
    join public.stories s on s.id = v.story_id
   where v.story_id = p_story and s.author_id = auth.uid()
   order by v.seen_at desc
   limit 500
$$;
revoke execute on function public.story_viewers(uuid) from public, anon;
grant execute on function public.story_viewers(uuid) to authenticated;


-- ===== 20261214000100_videos.sql =====
-- Próximo V5 · Fase 2, entrega 5: área Vídeos (não muda tabelas nem dados).
--   feed_v5 ganha o parâmetro p_media ('video' = só publicações com vídeo), com as mesmas regras de sempre:
--   quem vê (RLS), bloqueio nos dois sentidos, fora de comunidades. Chamadas antigas (sem p_media) continuam iguais.
--   A versão antiga é trocada pela nova na mesma transação (uma função só, sem ambiguidade de nomes).
--   Índice para achar vídeos depressa.

drop function if exists public.feed_v5(text, text, timestamptz, uuid, integer, integer, text, text, integer);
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
revoke execute on function public.feed_v5(text, text, timestamptz, uuid, integer, integer, text, text, integer, text) from public, anon;
grant execute on function public.feed_v5(text, text, timestamptz, uuid, integer, integer, text, text, integer, text) to authenticated;

create index if not exists post_media_video_idx on public.post_media (post_id) where kind = 'video';


-- ===== 20261215000100_destaques_momentos.sql =====
-- Próximo V5 · Fase 2, entrega 6: Destaques no perfil (migração aditiva, não apaga nem muda dados existentes).
--   Coleções permanentes de Momentos da própria pessoa. Um momento num Destaque continua seguindo o "quem vê"
--   dele (Público ou Só conexões) e o bloqueio; só deixa de sumir em 24 horas para quem abre o Destaque.
--   story_highlights (título, capa, ordem), story_highlight_items (momento, ordem),
--   profile_highlights(pessoa): os Destaques que quem vê pode ver, com os momentos visíveis,
--   story_in_highlight(momento): o app não apaga o arquivo de um momento guardado num Destaque.

create table if not exists public.story_highlights (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 30),
  cover_story_id uuid references public.stories (id) on delete set null,
  sort smallint not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists story_highlights_owner_idx on public.story_highlights (owner_id, sort, created_at);

create table if not exists public.story_highlight_items (
  highlight_id uuid not null references public.story_highlights (id) on delete cascade,
  story_id uuid not null references public.stories (id) on delete cascade,
  sort smallint not null default 0,
  added_at timestamptz not null default now(),
  primary key (highlight_id, story_id)
);
create index if not exists story_highlight_items_story_idx on public.story_highlight_items (story_id);

alter table public.story_highlights enable row level security;
alter table public.story_highlight_items enable row level security;
revoke all on public.story_highlights, public.story_highlight_items from anon, authenticated;
-- Só a dona lê e mexe direto nas tabelas; quem visita usa profile_highlights().
grant select, delete on public.story_highlights to authenticated;
grant insert (owner_id, title, cover_story_id, sort), update (title, cover_story_id, sort) on public.story_highlights to authenticated;
grant select, delete on public.story_highlight_items to authenticated;
grant insert (highlight_id, story_id, sort), update (sort) on public.story_highlight_items to authenticated;

drop policy if exists "dona" on public.story_highlights;
create policy "dona" on public.story_highlights for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists "dona dos destaques" on public.story_highlight_items;
create policy "dona dos destaques" on public.story_highlight_items for all to authenticated
  using (exists (select 1 from public.story_highlights h where h.id = highlight_id and h.owner_id = auth.uid()))
  with check (exists (select 1 from public.story_highlights h where h.id = highlight_id and h.owner_id = auth.uid()));

create or replace function public.story_highlights_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.title := trim(new.title);
  if tg_op = 'UPDATE' then new.owner_id := old.owner_id; new.created_at := old.created_at; end if;
  if tg_op = 'INSERT' and (select count(*) from public.story_highlights h where h.owner_id = new.owner_id) >= 20 then
    raise exception 'Limite de 20 destaques' using errcode = '54000';
  end if;
  if new.cover_story_id is not null and not exists (select 1 from public.stories s where s.id = new.cover_story_id and s.author_id = new.owner_id) then
    raise exception 'A capa precisa ser um momento seu' using errcode = '23514';
  end if;
  return new;
end $$;
revoke execute on function public.story_highlights_check() from public, anon, authenticated;
drop trigger if exists story_highlights_check on public.story_highlights;
create trigger story_highlights_check before insert or update on public.story_highlights for each row execute function public.story_highlights_check();
drop trigger if exists story_highlights_offense on public.story_highlights;
create trigger story_highlights_offense before insert or update of title on public.story_highlights
  for each row execute function public.reject_offense('title');

create or replace function public.story_highlight_items_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.stories s join public.story_highlights h on h.id = new.highlight_id
                  where s.id = new.story_id and s.author_id = h.owner_id and s.status = 'publicado') then
    raise exception 'Só momentos seus entram nos seus destaques' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' and (select count(*) from public.story_highlight_items i where i.highlight_id = new.highlight_id) >= 100 then
    raise exception 'Limite de 100 momentos por destaque' using errcode = '54000';
  end if;
  if tg_op = 'UPDATE' then new.highlight_id := old.highlight_id; new.story_id := old.story_id; end if;
  return new;
end $$;
revoke execute on function public.story_highlight_items_check() from public, anon, authenticated;
drop trigger if exists story_highlight_items_check on public.story_highlight_items;
create trigger story_highlight_items_check before insert or update on public.story_highlight_items
  for each row execute function public.story_highlight_items_check();

-- O momento está guardado em algum Destaque? (o app não apaga o arquivo dele ao limpar momentos vencidos)
create or replace function public.story_in_highlight(p_story uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.story_highlight_items i join public.stories s on s.id = i.story_id
                  where i.story_id = p_story and s.author_id = auth.uid())
$$;
revoke execute on function public.story_in_highlight(uuid) from public, anon;
grant execute on function public.story_in_highlight(uuid) to authenticated;

-- Destaques de uma pessoa, como quem vê pode ver: só momentos publicados, Público ou da conexão, sem bloqueio.
-- Destaque sem nenhum momento visível não aparece. Só caminhos de arquivo (o servidor assina os links).
create or replace function public.profile_highlights(p_user uuid)
returns table (id uuid, title text, cover_path text, items jsonb)
language sql stable security definer set search_path = '' as $$
  with vis as (
    select h.id, h.title, h.sort, h.created_at, h.cover_story_id, s.id as sid, s.kind, s.path, s.caption, s.overlay_text, s.overlay_style,
           s.created_at as s_created, i.sort as isort
      from public.story_highlights h
      join public.story_highlight_items i on i.highlight_id = h.id
      join public.stories s on s.id = i.story_id
     where h.owner_id = p_user and auth.uid() is not null
       and s.status = 'publicado' and s.author_id = p_user
       and (p_user = auth.uid()
            or ((s.audience = 'publico' or public.are_connected(auth.uid(), p_user))
                and not public.blocked_between(auth.uid(), p_user)))
  )
  select v.id, max(v.title),
         coalesce(max(v.path) filter (where v.sid = v.cover_story_id and v.kind = 'foto'),
                  (array_agg(v.path order by v.isort, v.s_created) filter (where v.kind = 'foto'))[1]),
         jsonb_agg(jsonb_build_object('id', v.sid, 'kind', v.kind, 'path', v.path, 'caption', v.caption,
                     'overlay_text', v.overlay_text, 'overlay_style', v.overlay_style, 'created_at', v.s_created)
                   order by v.isort, v.s_created)
    from vis v
   group by v.id
   order by min(v.sort), min(v.created_at)
$$;
revoke execute on function public.profile_highlights(uuid) from public, anon;
grant execute on function public.profile_highlights(uuid) to authenticated;

-- Denúncia também vale para um momento visto num Destaque (já fora das 24 horas), com as mesmas regras de quem vê.
create or replace function public.story_visible_in_highlight(p_story uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.story_highlight_items i join public.stories s on s.id = i.story_id
     where i.story_id = p_story and auth.uid() is not null and s.status = 'publicado'
       and (s.author_id = auth.uid()
            or ((s.audience = 'publico' or public.are_connected(auth.uid(), s.author_id))
                and not public.blocked_between(auth.uid(), s.author_id))))
$$;
revoke execute on function public.story_visible_in_highlight(uuid) from public, anon;
grant execute on function public.story_visible_in_highlight(uuid) to authenticated;

drop policy if exists "denuncia logado" on public.story_reports;
create policy "denuncia logado" on public.story_reports for insert to authenticated
  with check (reporter_id = auth.uid()
              and (exists (select 1 from public.stories s where s.id = story_id) or public.story_visible_in_highlight(story_id)));


-- ===== 20261216000100_perfil_profissional.sql =====
-- Próximo V5 · Fase 3, entrega 7: perfil profissional para todas as contas (migração aditiva, não apaga nem muda dados).
--   public_profiles: frase profissional, sobre, capa, "Aberto a trabalho" e o que do currículo aparece no perfil
--     (experiência, formação e certificações, habilidades). Tudo começa desligado: nada do currículo fica público sem a pessoa ligar.
--   resumes.certifications: certificações (nome, instituição, ano), além de formação e cursos.
--   public_profile(pessoa): o que quem vê pode ver. Nunca telefone, e-mail, nome completo ou referências do currículo.

create table if not exists public.public_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  headline text check (headline is null or char_length(headline) <= 100),
  about text check (about is null or char_length(about) <= 1500),
  cover_path text check (cover_path is null or (char_length(cover_path) <= 200 and cover_path ~ '^[0-9a-f-]{36}/cover-[0-9a-f-]{36}\.webp$')),
  open_to_work boolean not null default false,
  work_roles text[] not null default '{}' check (cardinality(work_roles) <= 3),
  show_experience boolean not null default false,
  show_education boolean not null default false,
  show_skills boolean not null default false,
  updated_at timestamptz not null default now(),
  check (cover_path is null or split_part(cover_path, '/', 1) = user_id::text)
);
create index if not exists public_profiles_open_idx on public.public_profiles (updated_at desc) where open_to_work;

alter table public.public_profiles enable row level security;
revoke all on public.public_profiles from anon, authenticated;
grant select, delete on public.public_profiles to authenticated;
grant insert (user_id, headline, about, cover_path, open_to_work, work_roles, show_experience, show_education, show_skills),
      update (headline, about, cover_path, open_to_work, work_roles, show_experience, show_education, show_skills)
   on public.public_profiles to authenticated;

drop policy if exists "dona" on public.public_profiles;
create policy "dona" on public.public_profiles for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.public_profiles_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r text;
begin
  new.headline := nullif(regexp_replace(trim(coalesce(new.headline, '')), '\s+', ' ', 'g'), '');
  new.about := nullif(trim(coalesce(new.about, '')), '');
  -- limpa, tira repetidas e mantém a ordem em que a pessoa escreveu
  new.work_roles := coalesce((select array_agg(x order by o) from (
      select x, min(o) as o from (
        select left(regexp_replace(trim(w), '\s+', ' ', 'g'), 60) as x, o from unnest(new.work_roles) with ordinality as u(w, o)) s
       where x <> '' group by x) d), '{}');
  if cardinality(new.work_roles) > 3 then raise exception 'Até 3 funções' using errcode = '23514'; end if;
  if tg_op = 'UPDATE' then new.user_id := old.user_id; end if;
  new.updated_at := now();
  foreach r in array array[new.headline, new.about, array_to_string(new.work_roles, ' ')] loop
    if public.text_offense(r) is not null then
      raise exception 'Quer reescrever com mais carinho? O texto tem palavras que não usamos aqui.' using errcode = '23514';
    end if;
  end loop;
  return new;
end $$;
revoke execute on function public.public_profiles_check() from public, anon, authenticated;
drop trigger if exists public_profiles_check on public.public_profiles;
create trigger public_profiles_check before insert or update on public.public_profiles
  for each row execute function public.public_profiles_check();

alter table public.resumes add column if not exists certifications jsonb not null default '[]'
  check (jsonb_typeof(certifications) = 'array' and jsonb_array_length(certifications) <= 15);

-- Perfil profissional de uma pessoa, como quem vê pode ver (só com conta e sem bloqueio entre os dois).
-- Do currículo, só o que a pessoa ligou, e só cargo, lugar, datas e descrição; formação, certificações e habilidades.
create or replace function public.public_profile(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is null or not exists (select 1 from public.member_accounts ma where ma.user_id = p_user)
                 or (p_user <> auth.uid() and public.blocked_between(auth.uid(), p_user)) then null else
    jsonb_build_object(
      'headline', pp.headline,
      'about', pp.about,
      'cover_path', pp.cover_path,
      'open_to_work', coalesce(pp.open_to_work, false),
      'work_roles', to_jsonb(coalesce(pp.work_roles, '{}')),
      'show_experience', coalesce(pp.show_experience, false),
      'show_education', coalesce(pp.show_education, false),
      'show_skills', coalesce(pp.show_skills, false),
      'experiences', case when pp.show_experience and r.user_id is not null then coalesce((
          select jsonb_agg(jsonb_build_object('role', e->>'role', 'company', e->>'company', 'start', e->>'start', 'end', e->>'end',
                                              'current', coalesce((e->>'current')::boolean, false), 'description', e->>'description')
                           order by coalesce((e->>'current')::boolean, false) desc, coalesce(nullif(e->>'end', ''), '9999') desc, e->>'start' desc)
            from jsonb_array_elements(r.experiences) e), '[]') else '[]' end,
      'education', case when pp.show_education and r.user_id is not null then coalesce((
          select jsonb_agg(jsonb_build_object('course', e->>'course', 'school', e->>'school', 'end', e->>'end', 'status', e->>'status'))
            from jsonb_array_elements(r.education) e), '[]') else '[]' end,
      'certifications', case when pp.show_education and r.user_id is not null then coalesce((
          select jsonb_agg(jsonb_build_object('name', e->>'name', 'issuer', e->>'issuer', 'year', e->>'year'))
            from jsonb_array_elements(r.certifications) e), '[]') else '[]' end,
      'skills', case when pp.show_skills and r.user_id is not null then to_jsonb(r.skills) else '[]' end,
      'resume_headline', case when pp.show_experience then r.headline end
    ) end
    from (select p_user as uid) x
    left join public.public_profiles pp on pp.user_id = x.uid
    left join public.resumes r on r.user_id = x.uid
$$;
revoke execute on function public.public_profile(uuid) from public, anon;
grant execute on function public.public_profile(uuid) to authenticated;


-- ===== 20261217000100_recomendacoes_habilidades.sql =====
-- Próximo V5 · Fase 3, entrega 8: confirmar habilidades e recomendações escritas (migração aditiva, não apaga nem muda dados).
--   skill_endorsements: uma conexão confirma uma habilidade que a pessoa mostra no perfil (uma vez por habilidade).
--   member_recommendations: recomendação escrita, identificada, para qualquer conta. Só escreve quem é conexão ou cliente
--     confirmado (pedido concluído no app ou marcação aceita), com conta de mais de 7 dias, até 5 por dia e uma por pessoa.
--     A pessoa recomendada pode ocultar; 3 denúncias deixam em análise até a equipe ver.
--   As indicações de prestador (recommendations) continuam como estão.

-- ------------------------------------------------------------------ habilidades
create table if not exists public.skill_endorsements (
  endorser_id uuid not null references auth.users (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  skill text not null check (char_length(skill) between 1 and 40),
  created_at timestamptz not null default now(),
  primary key (endorser_id, user_id, skill),
  check (endorser_id <> user_id)
);
create index if not exists skill_endorsements_user_idx on public.skill_endorsements (user_id, skill);
alter table public.skill_endorsements enable row level security;
revoke all on public.skill_endorsements from anon, authenticated;

-- Confirma (ou desfaz) uma habilidade de uma conexão. A habilidade precisa estar no perfil dela.
create or replace function public.endorse_skill(p_user uuid, p_skill text, p_on boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null or p_user is null or p_user = me then raise exception 'not_allowed' using errcode = '42501'; end if;
  if not p_on then
    delete from public.skill_endorsements where endorser_id = me and user_id = p_user and skill = p_skill;
    return;
  end if;
  if not public.are_connected(me, p_user) or public.blocked_between(me, p_user) then
    raise exception 'Só conexões confirmam habilidades' using errcode = '42501';
  end if;
  if not exists (select 1 from public.public_profiles pp join public.resumes r on r.user_id = pp.user_id
                  where pp.user_id = p_user and pp.show_skills and p_skill = any (r.skills)) then
    raise exception 'Habilidade não encontrada' using errcode = 'P0002';
  end if;
  insert into public.skill_endorsements (endorser_id, user_id, skill) values (me, p_user, p_skill) on conflict do nothing;
end $$;
revoke execute on function public.endorse_skill(uuid, text, boolean) from public, anon;
grant execute on function public.endorse_skill(uuid, text, boolean) to authenticated;

-- Habilidades que a pessoa mostra, com quantas confirmações, se quem vê confirmou e até 3 conexões de quem vê que confirmaram.
create or replace function public.skill_endorsement_counts(p_user uuid)
returns table (skill text, total bigint, mine boolean, names jsonb) language sql stable security definer set search_path = '' as $$
  select s.skill,
         (select count(*) from public.skill_endorsements e where e.user_id = p_user and e.skill = s.skill
             and not public.blocked_between(auth.uid(), e.endorser_id)),
         exists (select 1 from public.skill_endorsements e where e.user_id = p_user and e.skill = s.skill and e.endorser_id = auth.uid()),
         coalesce((select jsonb_agg(x.name) from (
             select coalesce(public.public_name(e.endorser_id), 'Pessoa da comunidade') as name
               from public.skill_endorsements e
              where e.user_id = p_user and e.skill = s.skill and public.are_connected(auth.uid(), e.endorser_id)
              order by e.created_at desc limit 3) x), '[]')
    from public.public_profiles pp
    join public.resumes r on r.user_id = pp.user_id
    cross join lateral unnest(r.skills) with ordinality as s(skill, o)
   where pp.user_id = p_user and pp.show_skills and auth.uid() is not null
     and (p_user = auth.uid() or not public.blocked_between(auth.uid(), p_user))
   order by s.o
$$;
revoke execute on function public.skill_endorsement_counts(uuid) from public, anon;
grant execute on function public.skill_endorsement_counts(uuid) to authenticated;

-- ------------------------------------------------------------------ recomendações
create table if not exists public.member_recommendations (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  relation text not null check (relation in ('cliente', 'colega', 'conexao')),
  body text not null check (char_length(body) between 20 and 600),
  status text not null default 'visivel' check (status in ('visivel', 'oculta', 'em_analise', 'removida')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (author_id, user_id),
  check (author_id <> user_id)
);
create index if not exists member_recommendations_user_idx on public.member_recommendations (user_id, created_at desc);
alter table public.member_recommendations enable row level security;
revoke all on public.member_recommendations from anon, authenticated;

create table if not exists public.member_recommendation_reports (
  id bigint generated always as identity primary key,
  recommendation_id uuid not null references public.member_recommendations (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason text not null check (reason in ('falsa', 'ofensiva', 'spam', 'outro')),
  status text not null default 'aberta' check (status in ('aberta', 'procedente', 'improcedente')),
  created_at timestamptz not null default now(),
  unique (recommendation_id, reporter_id)
);
alter table public.member_recommendation_reports enable row level security;
revoke all on public.member_recommendation_reports from anon, authenticated;

-- Quem escreve pode recomendar como cliente? (pedido concluído no app ou marcação aceita numa publicação de trabalho)
create or replace function public.was_client_of(p_client uuid, p_provider uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.bookings b where b.client_id = p_client and b.provider_id = p_provider and b.status = 'concluido')
      or exists (select 1 from public.post_client_tags t where t.client_id = p_client and t.provider_id = p_provider and t.status = 'confirmado')
$$;
revoke execute on function public.was_client_of(uuid, uuid) from public, anon, authenticated;

-- Pode escrever uma recomendação para esta pessoa? Devolve as relações permitidas (vazio = não pode).
create or replace function public.recommendation_relations(p_user uuid)
returns text[] language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is null or p_user = auth.uid() or public.blocked_between(auth.uid(), p_user)
                 or not exists (select 1 from public.member_accounts ma where ma.user_id = auth.uid() and ma.created_at < now() - interval '7 days')
              then '{}'::text[] else
    array_remove(array[
      case when public.was_client_of(auth.uid(), p_user) then 'cliente' end,
      case when public.are_connected(auth.uid(), p_user) then 'colega' end,
      case when public.are_connected(auth.uid(), p_user) then 'conexao' end], null) end
$$;
revoke execute on function public.recommendation_relations(uuid) from public, anon;
grant execute on function public.recommendation_relations(uuid) to authenticated;

-- Escreve (ou edita) a própria recomendação. Editar volta a deixar visível só se não estiver em análise ou removida.
create or replace function public.write_recommendation(p_user uuid, p_relation text, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); b text := trim(coalesce(p_body, '')); rid uuid; fresh boolean;
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if not (p_relation = any (public.recommendation_relations(p_user))) then
    raise exception 'Só conexões e clientes confirmados recomendam, com conta de mais de 7 dias' using errcode = '42501';
  end if;
  if char_length(b) < 20 or char_length(b) > 600 then raise exception 'Escreva de 20 a 600 letras' using errcode = '23514'; end if;
  if public.text_offense(b) is not null then
    raise exception 'Quer reescrever com mais carinho? O texto tem palavras que não usamos aqui.' using errcode = '23514';
  end if;
  fresh := not exists (select 1 from public.member_recommendations r where r.author_id = me and r.user_id = p_user);
  if fresh and (select count(*) from public.member_recommendations r where r.author_id = me and r.created_at > now() - interval '1 day') >= 5 then
    raise exception 'Limite de 5 recomendações por dia' using errcode = '54000';
  end if;
  insert into public.member_recommendations (author_id, user_id, relation, body) values (me, p_user, p_relation, b)
  on conflict (author_id, user_id) do update set relation = excluded.relation, body = excluded.body, updated_at = now(),
     status = case when public.member_recommendations.status in ('em_analise', 'removida') then public.member_recommendations.status else 'visivel' end
  returning id into rid;
  if fresh then perform public.notify(p_user, 'recomendacao', me, null, null, jsonb_build_object('recommendation', rid)); end if;
  return rid;
end $$;
revoke execute on function public.write_recommendation(uuid, text, text) from public, anon;
grant execute on function public.write_recommendation(uuid, text, text) to authenticated;

create or replace function public.delete_my_recommendation(p_user uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.member_recommendations where author_id = auth.uid() and user_id = p_user
$$;
revoke execute on function public.delete_my_recommendation(uuid) from public, anon;
grant execute on function public.delete_my_recommendation(uuid) to authenticated;

-- A pessoa recomendada oculta ou mostra de novo uma recomendação que recebeu.
create or replace function public.set_recommendation_hidden(p_id uuid, p_hidden boolean)
returns void language sql security definer set search_path = '' as $$
  update public.member_recommendations set status = case when p_hidden then 'oculta' else 'visivel' end
   where id = p_id and user_id = auth.uid() and status in ('visivel', 'oculta')
$$;
revoke execute on function public.set_recommendation_hidden(uuid, boolean) from public, anon;
grant execute on function public.set_recommendation_hidden(uuid, boolean) to authenticated;

-- Denúncia (de quem vê a recomendação). Com 3 denúncias abertas, fica em análise até a equipe ver.
create or replace function public.report_recommendation(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); rec public.member_recommendations;
begin
  select * into rec from public.member_recommendations where id = p_id;
  if me is null or rec.id is null or rec.status not in ('visivel', 'oculta') or rec.author_id = me
     or (rec.status = 'oculta' and rec.user_id <> me) or public.blocked_between(me, rec.user_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_reason not in ('falsa', 'ofensiva', 'spam', 'outro') then raise exception 'Motivo inválido' using errcode = '23514'; end if;
  insert into public.member_recommendation_reports (recommendation_id, reporter_id, reason) values (p_id, me, p_reason)
  on conflict (recommendation_id, reporter_id) do nothing;
  if (select count(*) from public.member_recommendation_reports x where x.recommendation_id = p_id and x.status = 'aberta') >= 3 then
    update public.member_recommendations set status = 'em_analise' where id = p_id and status in ('visivel', 'oculta');
  end if;
end $$;
revoke execute on function public.report_recommendation(uuid, text) from public, anon;
grant execute on function public.report_recommendation(uuid, text) to authenticated;

-- Recomendações de uma pessoa, como quem vê pode ver. A dona vê também as que ocultou.
-- Sempre identificadas: nome público e foto de quem escreveu, relação e data. Sem bloqueio com quem escreveu.
create or replace function public.profile_recommendations(p_user uuid)
returns table (id uuid, author_id uuid, author_name text, author_photo text, relation text, body text, status text,
               created_at timestamptz, network boolean, mine boolean)
language sql stable security definer set search_path = '' as $$
  select r.id, r.author_id, coalesce(public.public_name(r.author_id), 'Pessoa da comunidade'), public.public_photo(r.author_id),
         r.relation, r.body, r.status, r.created_at, public.are_connected(auth.uid(), r.author_id), r.author_id = auth.uid()
    from public.member_recommendations r
   where r.user_id = p_user and auth.uid() is not null
     and (p_user = auth.uid() or not public.blocked_between(auth.uid(), p_user))
     and not public.blocked_between(auth.uid(), r.author_id)
     and (r.status = 'visivel' or (r.status = 'oculta' and p_user = auth.uid()) or r.author_id = auth.uid())
   order by r.created_at desc
   limit 50
$$;
revoke execute on function public.profile_recommendations(uuid) from public, anon;
grant execute on function public.profile_recommendations(uuid) to authenticated;

-- Equipe: recomendações denunciadas (abertas) e a decisão.
create or replace function public.admin_recommendation_reports()
returns table (id uuid, author_name text, user_name text, user_id uuid, body text, status text, reports bigint, reasons text[])
language sql stable security definer set search_path = '' as $$
  select r.id, coalesce(public.public_name(r.author_id), 'Conta sem nome'), coalesce(public.public_name(r.user_id), 'Conta sem nome'), r.user_id,
         r.body, r.status, count(x.id), array_agg(distinct x.reason)
    from public.member_recommendations r
    join public.member_recommendation_reports x on x.recommendation_id = r.id and x.status = 'aberta'
   where public.is_admin()
   group by r.id
   order by count(x.id) desc, max(x.created_at) desc
   limit 100
$$;
revoke execute on function public.admin_recommendation_reports() from public, anon;
grant execute on function public.admin_recommendation_reports() to authenticated;

create or replace function public.admin_recommendation_action(p_id uuid, p_op text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  if p_op = 'remover' then
    update public.member_recommendations set status = 'removida' where id = p_id;
    update public.member_recommendation_reports set status = 'procedente' where recommendation_id = p_id and status = 'aberta';
  elsif p_op = 'manter' then
    update public.member_recommendations set status = 'visivel' where id = p_id and status = 'em_analise';
    update public.member_recommendation_reports set status = 'improcedente' where recommendation_id = p_id and status = 'aberta';
  else
    raise exception 'Operação inválida' using errcode = '23514';
  end if;
  insert into public.moderation_log (actor_id, action, target_type, target_id, note)
  values (auth.uid(), p_op || '_recomendacao', 'member_recommendation', p_id::text, nullif(trim(coalesce(p_note, '')), ''));
end $$;
revoke execute on function public.admin_recommendation_action(uuid, text, text) from public, anon;
grant execute on function public.admin_recommendation_action(uuid, text, text) to authenticated;

-- Notificação "recomendou você".
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('reacao', 'comentario', 'resposta', 'seguiu', 'marcado', 'avaliacao', 'interesse', 'interesse_aceito', 'conexao', 'conexao_aceita',
                  'encontro', 'evento', 'indicacao', 'versiculo', 'erro_app', 'nivel', 'mostrar_trabalho',
                  'curtida_comentario', 'compartilhou', 'reacao_momento', 'recomendacao'));


-- ===== 20261218000100_portfolio.sql =====
-- Próximo V5 · Fase 3, entrega 9: portfólio (migração aditiva, não apaga nem muda dados).
--   posts.done_on: data em que o trabalho foi feito (opcional, só publicações de Trabalho, nunca no futuro).
--   portfolio_pins: os trabalhos que a pessoa escolhe para o portfólio (até 30, na ordem em que escolheu).
--   portfolio_of(pessoa): os trabalhos escolhidos; o app mostra só os que quem vê pode ver (mesmas regras do feed).
--   Pontos: nada muda. Escolher para o portfólio não dá ponto.

alter table public.posts add column if not exists done_on date;
grant insert (done_on), update (done_on) on public.posts to authenticated;

create or replace function public.posts_done_on_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.done_on is not null then
    if new.kind <> 'trabalho' then new.done_on := null;
    elsif new.done_on > (now() at time zone 'America/Campo_Grande')::date then
      raise exception 'A data do trabalho não pode ser no futuro' using errcode = '23514';
    elsif new.done_on < date '1970-01-01' then
      raise exception 'Data do trabalho inválida' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.posts_done_on_check() from public, anon, authenticated;
drop trigger if exists posts_done_on_check on public.posts;
create trigger posts_done_on_check before insert or update of done_on, kind on public.posts
  for each row execute function public.posts_done_on_check();

create table if not exists public.portfolio_pins (
  owner_id uuid not null references auth.users (id) on delete cascade,
  post_id uuid not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_id, post_id)
);
create index if not exists portfolio_pins_post_idx on public.portfolio_pins (post_id);
alter table public.portfolio_pins enable row level security;
revoke all on public.portfolio_pins from anon, authenticated;
grant select, delete on public.portfolio_pins to authenticated;
grant insert (owner_id, post_id) on public.portfolio_pins to authenticated;

drop policy if exists "dona" on public.portfolio_pins;
create policy "dona" on public.portfolio_pins for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create or replace function public.portfolio_pins_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.posts p where p.id = new.post_id and p.author_id = new.owner_id
                    and p.kind = 'trabalho' and p.status = 'publicado') then
    raise exception 'Só trabalhos seus entram no seu portfólio' using errcode = '42501';
  end if;
  if (select count(*) from public.portfolio_pins x where x.owner_id = new.owner_id) >= 30 then
    raise exception 'Limite de 30 trabalhos no portfólio' using errcode = '54000';
  end if;
  return new;
end $$;
revoke execute on function public.portfolio_pins_check() from public, anon, authenticated;
drop trigger if exists portfolio_pins_check on public.portfolio_pins;
create trigger portfolio_pins_check before insert on public.portfolio_pins for each row execute function public.portfolio_pins_check();

-- Trabalhos escolhidos de uma pessoa (só com conta e sem bloqueio). A visibilidade de cada publicação o app confere pelo feed.
create or replace function public.portfolio_of(p_user uuid)
returns table (post_id uuid, pinned_at timestamptz) language sql stable security definer set search_path = '' as $$
  select x.post_id, x.created_at
    from public.portfolio_pins x
    join public.posts p on p.id = x.post_id and p.status = 'publicado' and p.author_id = p_user
   where x.owner_id = p_user and auth.uid() is not null
     and (p_user = auth.uid() or not public.blocked_between(auth.uid(), p_user))
   order by x.created_at
$$;
revoke execute on function public.portfolio_of(uuid) from public, anon;
grant execute on function public.portfolio_of(uuid) to authenticated;


-- ===== 20261219000100_pagina_empresa.sql =====
-- Próximo V5 · Fase 4, entrega 10: página da empresa e seguidores (migração aditiva, não apaga nem muda dados).
--   shops ganha capa, descrição longa, endereço comercial opcional e "mostrar WhatsApp" (desligado por padrão).
--   shop_follows: quem segue a loja. Seguir não dá ponto.
--   shop_card(loja): seguidores e se quem vê segue; shop_whatsapp(loja): o WhatsApp só quando a dona ligou, só com conta e sem bloqueio.
--   can_message: lojas ativas também recebem mensagem (como prestadores), sempre respeitando o bloqueio.

alter table public.shops add column if not exists cover_path text;
alter table public.shops add column if not exists about_long text;
alter table public.shops add column if not exists address_public text;
alter table public.shops add column if not exists whatsapp_open boolean not null default false;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'shops_about_long_len') then
    alter table public.shops add constraint shops_about_long_len check (about_long is null or char_length(about_long) <= 1500);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'shops_address_public_len') then
    alter table public.shops add constraint shops_address_public_len check (address_public is null or char_length(address_public) <= 160);
  end if;
end $$;

create or replace function public.shops_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  if tg_op = 'UPDATE' then
    new.owner_id := old.owner_id; new.created_at := old.created_at;
    if auth.uid() is not null and not public.is_admin() then new.status := old.status; new.removed_note := old.removed_note; end if;
  end if;
  if auth.uid() is not null and not public.is_admin() and new.owner_id <> auth.uid() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  -- capa e logo só na pasta da própria dona
  if new.cover_path is not null and (tg_op = 'INSERT' or new.cover_path is distinct from old.cover_path)
     and new.cover_path not like new.owner_id::text || '/%' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  t := new.name || ' ' || coalesce(new.about, '') || ' ' || coalesce(new.about_long, '') || ' ' || coalesce(new.address_public, '');
  if public.commerce_offense(t) is not null then
    raise exception 'Texto não permitido no Comércio: %', public.commerce_offense(t) using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end $$;

-- ------------------------------------------------------------------ seguidores
create table if not exists public.shop_follows (
  shop_id uuid not null references public.shops (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (shop_id, user_id)
);
create index if not exists shop_follows_user_idx on public.shop_follows (user_id);
alter table public.shop_follows enable row level security;
revoke all on public.shop_follows from anon, authenticated;
grant select, delete on public.shop_follows to authenticated;
grant insert (shop_id, user_id) on public.shop_follows to authenticated;
grant all on public.shop_follows to service_role;

drop policy if exists "quem segue" on public.shop_follows;
create policy "quem segue" on public.shop_follows for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.shop_follows_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s record;
begin
  select owner_id, status into s from public.shops where id = new.shop_id;
  if s.owner_id is null or s.status <> 'ativa' then raise exception 'Loja indisponível' using errcode = '42501'; end if;
  if s.owner_id = new.user_id then raise exception 'Você não precisa seguir a sua própria loja' using errcode = '23514'; end if;
  if public.blocked_between(new.user_id, s.owner_id) then raise exception 'not_allowed' using errcode = '42501'; end if;
  return new;
end $$;
revoke execute on function public.shop_follows_check() from public, anon, authenticated;
drop trigger if exists shop_follows_check on public.shop_follows;
create trigger shop_follows_check before insert on public.shop_follows for each row execute function public.shop_follows_check();

-- Seguidores da loja e se quem vê segue (só com conta; bloqueio esconde).
create or replace function public.shop_card(p_shop uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'followers', (select count(*) from public.shop_follows f where f.shop_id = s.id),
           'following', exists (select 1 from public.shop_follows f where f.shop_id = s.id and f.user_id = auth.uid()),
           'whatsapp', s.whatsapp_open and exists (select 1 from public.member_accounts m where m.user_id = s.owner_id and m.phone is not null),
           'blocked', public.blocked_between(auth.uid(), s.owner_id))
    from public.shops s
   where s.id = p_shop and auth.uid() is not null and (s.status = 'ativa' or s.owner_id = auth.uid() or public.is_admin())
$$;
revoke execute on function public.shop_card(uuid) from public, anon;
grant execute on function public.shop_card(uuid) to authenticated, service_role;

-- WhatsApp da loja: só quando a dona ligou "mostrar WhatsApp", com conta e sem bloqueio. O número nunca vai na página.
create or replace function public.shop_whatsapp(p_shop uuid)
returns text language sql stable security definer set search_path = '' as $$
  select m.phone
    from public.shops s join public.member_accounts m on m.user_id = s.owner_id
   where s.id = p_shop and s.status = 'ativa' and s.whatsapp_open
     and auth.uid() is not null and auth.uid() <> s.owner_id
     and not public.blocked_between(auth.uid(), s.owner_id)
$$;
revoke execute on function public.shop_whatsapp(uuid) from public, anon;
grant execute on function public.shop_whatsapp(uuid) to authenticated, service_role;

-- Mensagem: lojas ativas também podem ser chamadas (como prestadores), respeitando o bloqueio.
create or replace function public.can_message(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and p_user is not null and p_user <> auth.uid()
     and not public.blocked_between(auth.uid(), p_user)
     and (public.are_connected(auth.uid(), p_user)
          or public.provider_in_community(p_user)
          or exists (select 1 from public.shops s where s.owner_id = p_user and s.status = 'ativa')
          or exists (select 1 from public.conversation_members a join public.conversation_members b using (conversation_id)
                      where a.user_id = auth.uid() and b.user_id = p_user)
          or exists (select 1 from public.bookings bk where (bk.client_id = auth.uid() and bk.provider_id = p_user)
                                                        or (bk.client_id = p_user and bk.provider_id = auth.uid()))
          or exists (select 1 from public.product_interests i join public.products pr on pr.id = i.product_id
                       join public.shops s on s.id = pr.shop_id
                      where i.status = 'aceito' and ((i.buyer_id = auth.uid() and s.owner_id = p_user) or (i.buyer_id = p_user and s.owner_id = auth.uid()))))
$$;
revoke execute on function public.can_message(uuid) from public, anon;
grant execute on function public.can_message(uuid) to authenticated, service_role;


-- ===== 20261220000100_novidades_avaliacoes_loja.sql =====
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


-- ===== 20261221000100_comunidades_v5.sql =====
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


-- ===== 20261222000100_descobrir.sql =====
-- Próximo V5 · Fase 4, entrega 13: Descobrir com filtros (não muda tabelas nem dados; só cria funções de leitura).
--   discover_people: pessoas para conhecer (conexões em comum, mesmo bairro, perfil profissional), sem quem já é conexão,
--     sem pedido pendente e sem bloqueio. Só nome público, foto, frase profissional e bairro: nada de telefone ou e-mail.
--   discover_shops: empresas locais ativas (logo, categoria, bairro, seguidores e nota), com filtro de bairro.

create or replace function public.discover_people(p_neighborhood integer default null, p_limit integer default 6)
returns table (user_id uuid, name text, photo text, headline text, open_to_work boolean, neighborhood text, mutual bigint, reason text)
language sql stable security definer set search_path = '' as $$
  with me as (select auth.uid() as uid, (select ma.neighborhood_id from public.member_accounts ma where ma.user_id = auth.uid()) as hood),
  mine as (
    select case when c.requester_id = me.uid then c.addressee_id else c.requester_id end as friend
      from public.connections c cross join me
     where c.status = 'aceita' and me.uid in (c.requester_id, c.addressee_id)
  ),
  cand as (
    select ma.user_id, ma.neighborhood_id,
           (select count(*) from public.connections c join mine on mine.friend = case when c.requester_id = ma.user_id then c.addressee_id else c.requester_id end
             where c.status = 'aceita' and ma.user_id in (c.requester_id, c.addressee_id)) as mutual
      from public.member_accounts ma cross join me
      join public.member_names nm on nm.user_id = ma.user_id
     where me.uid is not null and ma.user_id <> me.uid
       and (p_neighborhood is null or ma.neighborhood_id = p_neighborhood)
       and not exists (select 1 from public.connections c where (c.requester_id = me.uid and c.addressee_id = ma.user_id) or (c.requester_id = ma.user_id and c.addressee_id = me.uid))
       and not public.blocked_between(me.uid, ma.user_id)
       and not exists (select 1 from public.account_bans b where b.user_id = ma.user_id and b.lifted_at is null and b.banned_until > now())
  )
  select c.user_id, public.public_name(c.user_id), public.public_photo(c.user_id), pp.headline, coalesce(pp.open_to_work, false), nb.name, c.mutual,
         case when c.mutual = 1 then '1 conexão em comum' when c.mutual > 1 then c.mutual || ' conexões em comum'
              when c.neighborhood_id is not null and c.neighborhood_id = me.hood then 'Do seu bairro'
              when pp.open_to_work then 'Aberto a trabalho' else 'Novo por aqui' end
    from cand c cross join me
    left join public.public_profiles pp on pp.user_id = c.user_id
    left join public.neighborhoods nb on nb.id = c.neighborhood_id
   order by c.mutual * 3 + case when c.neighborhood_id = me.hood then 2 else 0 end + case when pp.headline is not null then 1 else 0 end desc,
            c.user_id
   limit least(greatest(coalesce(p_limit, 6), 1), 24)
$$;

create or replace function public.discover_shops(p_neighborhood integer default null, p_limit integer default 6)
returns table (id uuid, slug text, name text, category text, neighborhood text, logo_path text, followers bigint, rating numeric, reviews bigint, verified boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, s.slug, s.name, s.category, nb.name, s.logo_path,
         (select count(*) from public.shop_follows f where f.shop_id = s.id),
         (select round(avg(r.rating)::numeric, 1) from public.shop_reviews r where r.shop_id = s.id and r.status = 'visivel'),
         (select count(*) from public.shop_reviews r where r.shop_id = s.id and r.status = 'visivel'),
         public.shop_verified(s.owner_id)
    from public.shops s
    left join public.neighborhoods nb on nb.id = s.neighborhood_id
   where auth.uid() is not null and s.status = 'ativa'
     and (p_neighborhood is null or s.neighborhood_id = p_neighborhood)
     and not public.blocked_between(auth.uid(), s.owner_id)
   order by (select count(*) from public.shop_follows f where f.shop_id = s.id) desc, s.created_at desc
   limit least(greatest(coalesce(p_limit, 6), 1), 24)
$$;

revoke execute on function public.discover_people(integer, integer) from public, anon;
grant execute on function public.discover_people(integer, integer) to authenticated, service_role;
revoke execute on function public.discover_shops(integer, integer) from public, anon;
grant execute on function public.discover_shops(integer, integer) to authenticated, service_role;


-- ===== 20261223000100_feed_que_aprende.sql =====
-- Próximo V5 · Fase 5, entrega 14: feed que aprende (migração aditiva, não apaga nem muda dados).
--   feed_hides: "Não quero ver isso". Ocultar uma publicação (para sempre) ou mostrar menos de um autor (30 dias).
--     Só a própria pessoa vê, cria e desfaz.
--   feed_v5: o "Para você" soma interesse pelas categorias em que a pessoa reagiu, comentou ou salvou (até +2),
--     espalha as publicações do mesmo autor e respeita o que a pessoa ocultou (Recentes também; Seguindo mantém os autores seguidos).
--   feed_reasons: a linha "Por que estou vendo isto" do card.

create table if not exists public.feed_hides (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  post_id uuid references public.posts(id) on delete cascade,
  author_id uuid references auth.users(id) on delete cascade,
  until timestamptz,
  created_at timestamptz not null default now(),
  constraint feed_hides_one check ((post_id is null) <> (author_id is null)),
  constraint feed_hides_not_self check (author_id is null or author_id <> user_id)
);
create unique index if not exists feed_hides_post_uq on public.feed_hides (user_id, post_id) where post_id is not null;
create unique index if not exists feed_hides_author_uq on public.feed_hides (user_id, author_id) where author_id is not null;
alter table public.feed_hides enable row level security;
drop policy if exists "proprios ocultos" on public.feed_hides;
create policy "proprios ocultos" on public.feed_hides for select to authenticated using (user_id = auth.uid());
drop policy if exists "ocultar" on public.feed_hides;
create policy "ocultar" on public.feed_hides for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "desfazer" on public.feed_hides;
create policy "desfazer" on public.feed_hides for delete to authenticated using (user_id = auth.uid());
revoke all on public.feed_hides from anon;
grant select, insert, delete on public.feed_hides to authenticated;

-- "Mostrar menos" de um autor vale 30 dias, contados de quando a pessoa escolheu.
create or replace function public.feed_hides_until() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.author_id is not null then new.until := now() + interval '30 days'; else new.until := null; end if;
  new.created_at := now();
  return new;
end $$;
drop trigger if exists feed_hides_until on public.feed_hides;
create trigger feed_hides_until before insert on public.feed_hides for each row execute function public.feed_hides_until();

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

-- Por que a publicação aparece no "Para você" (a primeira razão que vale, da mais forte para a mais fraca).
create or replace function public.feed_reasons(p_posts uuid[])
returns table (post_id uuid, reason text)
language sql stable security definer set search_path = '' as $$
  with me as (select auth.uid() as uid, (select ma.neighborhood_id from public.member_accounts ma where ma.user_id = auth.uid()) as hood),
  likes as (
    select x.category_id, count(*) as n from (
      select po.category_id from public.post_reactions r join public.posts po on po.id = r.post_id cross join me
       where r.user_id = me.uid and po.author_id <> me.uid and r.created_at > now() - interval '60 days'
      union all
      select po.category_id from public.post_comments c join public.posts po on po.id = c.post_id cross join me
       where c.author_id = me.uid and po.author_id <> me.uid and c.created_at > now() - interval '60 days'
      union all
      select po.category_id from public.post_saves s join public.posts po on po.id = s.post_id cross join me
       where s.user_id = me.uid and po.author_id <> me.uid and s.created_at > now() - interval '60 days'
    ) x where x.category_id is not null group by x.category_id
  )
  select po.id,
         case
           when po.author_id = me.uid then null
           when public.are_connected(me.uid, po.author_id) then 'Da sua rede'
           when po.shop_id is not null and exists (select 1 from public.shop_follows sf where sf.shop_id = po.shop_id and sf.user_id = me.uid) then 'Você segue esta loja'
           when exists (select 1 from public.provider_follows f where f.provider_id = po.author_id and f.follower_id = me.uid) then 'Você segue'
           when exists (select 1 from likes l where l.category_id = po.category_id) then 'Porque você se interessa por ' || sc.name
           when me.hood is not null and po.neighborhood_id = me.hood then 'Do seu bairro'
           when (select count(*) from public.post_reactions r where r.post_id = po.id and r.user_id <> po.author_id)
              + (select count(*) from public.post_comments c where c.post_id = po.id and c.status = 'visivel' and c.author_id <> po.author_id) >= 3
             then 'Em alta perto de você'
         end
    from public.posts po cross join me
    left join public.service_categories sc on sc.id = po.category_id
   where me.uid is not null and po.id = any(p_posts[1:50]) and po.status = 'publicado'
     and not public.blocked_between(me.uid, po.author_id)
$$;
revoke execute on function public.feed_reasons(uuid[]) from public, anon;
grant execute on function public.feed_reasons(uuid[]) to authenticated, service_role;

-- Autores que a pessoa escolheu ver menos (para "Minha conta"), com o nome público e até quando vale.
create or replace function public.my_feed_mutes()
returns table (id bigint, author_id uuid, name text, until timestamptz)
language sql stable security definer set search_path = '' as $$
  select h.id, h.author_id, public.public_name(h.author_id), h.until
    from public.feed_hides h
   where h.user_id = auth.uid() and h.author_id is not null and h.until > now()
   order by h.created_at desc
$$;
revoke execute on function public.my_feed_mutes() from public, anon;
grant execute on function public.my_feed_mutes() to authenticated;


-- ===== 20261224000100_sugestoes_conexoes.sql =====
-- Próximo V5 · Fase 5, entrega 15: sugestões de conexões (migração aditiva, não apaga nem muda dados).
--   suggestion_dismissals: "Agora não" numa sugestão; a pessoa some das sugestões por 90 dias. Só a própria pessoa vê e desfaz.
--   suggest_people: "Pessoas que você talvez conheça". Sinais: conexões em comum, mesmo bairro, mesmos grupos,
--     quem contratou ou foi contratado (pedido concluído) e quem comentou nas suas publicações nos últimos 90 dias.
--     Nunca sugere a própria conta, conexões, pedidos pendentes, bloqueios, contas suspensas nem quem foi dispensado.
--     Só nome público, foto, frase profissional, bairro e o motivo: nada de telefone ou e-mail.

create table if not exists public.suggestion_dismissals (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  dismissed_id uuid not null references auth.users(id) on delete cascade,
  until timestamptz not null default now() + interval '90 days',
  created_at timestamptz not null default now(),
  primary key (user_id, dismissed_id),
  constraint suggestion_dismissals_not_self check (dismissed_id <> user_id)
);
alter table public.suggestion_dismissals enable row level security;
drop policy if exists "proprias dispensas" on public.suggestion_dismissals;
create policy "proprias dispensas" on public.suggestion_dismissals for select to authenticated using (user_id = auth.uid());
drop policy if exists "dispensar" on public.suggestion_dismissals;
create policy "dispensar" on public.suggestion_dismissals for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "desfazer dispensa" on public.suggestion_dismissals;
create policy "desfazer dispensa" on public.suggestion_dismissals for delete to authenticated using (user_id = auth.uid());
revoke all on public.suggestion_dismissals from anon;
revoke update on public.suggestion_dismissals from authenticated;
grant select, insert, delete on public.suggestion_dismissals to authenticated;

-- O prazo de 90 dias é sempre contado de agora (quem dispensa não escolhe a data).
create or replace function public.suggestion_dismissals_until() returns trigger language plpgsql set search_path = '' as $$
begin
  new.until := now() + interval '90 days';
  new.created_at := now();
  return new;
end $$;
drop trigger if exists suggestion_dismissals_until on public.suggestion_dismissals;
create trigger suggestion_dismissals_until before insert on public.suggestion_dismissals for each row execute function public.suggestion_dismissals_until();

-- Ajuste pedido na revisão da entrega 14: revoga o update padrão de feed_hides (não há política de update).
revoke update on public.feed_hides from authenticated;

create or replace function public.suggest_people(p_limit integer default 6)
returns table (user_id uuid, name text, photo text, headline text, neighborhood text, mutual bigint, groups bigint, reason text)
language sql stable security definer set search_path = '' as $$
  with me as (select auth.uid() as uid, (select ma.neighborhood_id from public.member_accounts ma where ma.user_id = auth.uid()) as hood),
  mine as (
    select case when c.requester_id = me.uid then c.addressee_id else c.requester_id end as friend
      from public.connections c cross join me
     where c.status = 'aceita' and me.uid in (c.requester_id, c.addressee_id)
  ),
  my_groups as (
    select cm.community_id from public.community_members cm cross join me where cm.user_id = me.uid and cm.status = 'ativo'
  ),
  hired as (
    select case when b.client_id = me.uid then b.provider_id else b.client_id end as other
      from public.bookings b cross join me
     where b.status = 'concluido' and b.provider_id is not null and me.uid in (b.client_id, b.provider_id)
  ),
  commenters as (
    select distinct c.author_id as other
      from public.post_comments c join public.posts po on po.id = c.post_id cross join me
     where po.author_id = me.uid and c.author_id <> me.uid and c.status = 'visivel' and c.created_at > now() - interval '90 days'
  ),
  cand as (
    select ma.user_id, ma.neighborhood_id,
           (select count(*) from public.connections c join mine on mine.friend = case when c.requester_id = ma.user_id then c.addressee_id else c.requester_id end
             where c.status = 'aceita' and ma.user_id in (c.requester_id, c.addressee_id)) as mutual,
           (select count(*) from public.community_members cm join my_groups g on g.community_id = cm.community_id
             where cm.user_id = ma.user_id and cm.status = 'ativo') as groups,
           exists (select 1 from hired h where h.other = ma.user_id) as hired,
           exists (select 1 from commenters k where k.other = ma.user_id) as commented
      from public.member_accounts ma cross join me
      join public.member_names nm on nm.user_id = ma.user_id
     where me.uid is not null and ma.user_id <> me.uid
       and not exists (select 1 from public.connections c where (c.requester_id = me.uid and c.addressee_id = ma.user_id) or (c.requester_id = ma.user_id and c.addressee_id = me.uid))
       and not exists (select 1 from public.suggestion_dismissals d where d.user_id = me.uid and d.dismissed_id = ma.user_id and d.until > now())
       and not public.blocked_between(me.uid, ma.user_id)
       and not exists (select 1 from public.account_bans b where b.user_id = ma.user_id and b.lifted_at is null and b.banned_until > now())
  )
  select c.user_id, public.public_name(c.user_id), public.public_photo(c.user_id), pp.headline, nb.name, c.mutual, c.groups,
         case when c.hired then 'Vocês já fecharam um serviço'
              when c.mutual = 1 then '1 conexão em comum'
              when c.mutual > 1 then c.mutual || ' conexões em comum'
              when c.commented then 'Comentou nas suas publicações'
              when c.groups = 1 then 'Participa de um grupo com você'
              when c.groups > 1 then 'Participa de ' || c.groups || ' grupos com você'
              when c.neighborhood_id is not null and c.neighborhood_id = me.hood then 'Do seu bairro'
              else 'Novo por aqui' end
    from cand c cross join me
    left join public.public_profiles pp on pp.user_id = c.user_id
    left join public.neighborhoods nb on nb.id = c.neighborhood_id
   order by (case when c.hired then 5 else 0 end) + least(c.mutual, 10) * 3 + (case when c.commented then 3 else 0 end)
            + least(c.groups, 5) * 1.5 + (case when c.neighborhood_id = me.hood then 2 else 0 end)
            + (case when pp.headline is not null then 0.5 else 0 end) desc,
            c.user_id
   limit least(greatest(coalesce(p_limit, 6), 1), 24)
$$;
revoke execute on function public.suggest_people(integer) from public, anon;
grant execute on function public.suggest_people(integer) to authenticated, service_role;


-- ===== 20261225000100_meu_bairro.sql =====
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


-- ===== 20261226000100_indicadores.sql =====
-- Próximo V5 · Fase 5, entrega 17: indicadores de engajamento (migração aditiva, não apaga nem muda dados).
--   profile_visits: visitas ao perfil ou à loja, uma por pessoa por dia. Ninguém lê a tabela: quem é visitado só vê
--     o total, pela função my_performance, e nunca quem visitou.
--   activity_days: o dia em que cada pessoa usou o app (uma linha por pessoa por dia), para contar pessoas ativas.
--     Some depois de 13 meses (purge_activity, chamada pelo agendador semanal).
--   usage_events ganha owner_id (de quem foi o contato pelo WhatsApp) e o tipo 'contato_loja'.
--   my_performance: "Seu desempenho" de quem está vendo, em 7 ou 30 dias, comparando com o período anterior.
--   admin_engagement: números da rede para a equipe (só agregados, só administradores).

create table if not exists public.profile_visits (
  owner_id uuid not null references auth.users(id) on delete cascade,
  visitor_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('perfil', 'loja')),
  day date not null default (now() at time zone 'America/Campo_Grande')::date,
  primary key (owner_id, kind, day, visitor_id)
);
create index if not exists profile_visits_visitor_idx on public.profile_visits (visitor_id);
alter table public.profile_visits enable row level security;
revoke all on public.profile_visits from anon, authenticated;

create table if not exists public.activity_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default (now() at time zone 'America/Campo_Grande')::date,
  primary key (day, user_id)
);
create index if not exists activity_days_user_idx on public.activity_days (user_id);
alter table public.activity_days enable row level security;
revoke all on public.activity_days from anon, authenticated;

alter table public.usage_events add column if not exists owner_id uuid references auth.users(id) on delete set null;
create index if not exists usage_events_owner_idx on public.usage_events (owner_id, created_at desc) where owner_id is not null;
alter table public.usage_events drop constraint if exists usage_events_kind_check;
alter table public.usage_events add constraint usage_events_kind_check
  check (kind in ('busca', 'busca_hoje', 'contato_geral', 'contato_hoje', 'canal_oficial', 'contato_loja'));

-- Conta uma visita (uma por pessoa por dia). Não conta a própria, quem não tem conta nem quem está bloqueado.
create or replace function public.record_visit(p_owner uuid, p_kind text)
returns void language sql security definer set search_path = '' as $$
  insert into public.profile_visits (owner_id, visitor_id, kind)
  select p_owner, auth.uid(), p_kind
   where auth.uid() is not null and p_owner is not null and p_owner <> auth.uid() and p_kind in ('perfil', 'loja')
     and exists (select 1 from auth.users u where u.id = p_owner)
     and not public.blocked_between(auth.uid(), p_owner)
  on conflict do nothing
$$;
revoke execute on function public.record_visit(uuid, text) from public, anon;
grant execute on function public.record_visit(uuid, text) to authenticated;

-- Marca que a pessoa usou o app hoje.
create or replace function public.record_activity()
returns void language sql security definer set search_path = '' as $$
  insert into public.activity_days (user_id) select auth.uid() where auth.uid() is not null on conflict do nothing
$$;
revoke execute on function public.record_activity() from public, anon;
grant execute on function public.record_activity() to authenticated;

create or replace function public.purge_activity()
returns integer language sql security definer set search_path = '' as $$
  with d as (delete from public.activity_days where day < (now() - interval '13 months')::date returning 1),
       v as (delete from public.profile_visits where day < (now() - interval '13 months')::date returning 1)
  select ((select count(*) from d) + (select count(*) from v))::integer
$$;
revoke execute on function public.purge_activity() from public, anon, authenticated;
grant execute on function public.purge_activity() to service_role;

-- "Seu desempenho": números de quem está vendo, no período (7 ou 30 dias) e no período anterior, mais as publicações
-- que mais engajaram. Interações de quem a pessoa bloqueou e as dela mesma não contam.
create or replace function public.my_performance(p_days integer default 7)
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (select auth.uid() as uid, case when p_days = 30 then 30 else 7 end as d),
  w as (select uid, d, now() - make_interval(days => d) as since, now() - make_interval(days => 2 * d) as before from me),
  shop as (select s.id from public.shops s join w on s.owner_id = w.uid limit 1),
  mine as (select po.id from public.posts po join w on po.author_id = w.uid where po.status = 'publicado'),
  ev as (
    select 'reacoes' as k, r.created_at as t from public.post_reactions r join mine on mine.id = r.post_id cross join w
     where r.user_id <> w.uid and not public.blocked_between(w.uid, r.user_id)
    union all
    select 'comentarios', c.created_at from public.post_comments c join mine on mine.id = c.post_id cross join w
     where c.author_id <> w.uid and c.status = 'visivel' and not public.blocked_between(w.uid, c.author_id)
    union all
    select 'compartilhamentos', s.created_at from public.posts s join mine on mine.id = s.shared_post_id cross join w
     where s.author_id <> w.uid and s.status = 'publicado'
    union all
    select 'salvos', sv.created_at from public.post_saves sv join mine on mine.id = sv.post_id cross join w where sv.user_id <> w.uid
    union all
    select 'seguidores', f.created_at from public.provider_follows f cross join w where f.provider_id = w.uid
    union all
    select 'seguidores', sf.created_at from public.shop_follows sf join shop on shop.id = sf.shop_id
    union all
    select 'conexoes', coalesce(c.answered_at, c.created_at) from public.connections c cross join w
     where c.status = 'aceita' and w.uid in (c.requester_id, c.addressee_id)
    union all
    select 'visitas_perfil', v.day::timestamptz from public.profile_visits v cross join w where v.owner_id = w.uid and v.kind = 'perfil'
    union all
    select 'visitas_loja', v.day::timestamptz from public.profile_visits v cross join w where v.owner_id = w.uid and v.kind = 'loja'
    union all
    select 'whatsapp', u.created_at from public.usage_events u cross join w where u.owner_id = w.uid and u.kind in ('contato_geral', 'contato_hoje', 'contato_loja')
  ),
  agg as (
    select k, count(*) filter (where t > w.since) as now_n, count(*) filter (where t > w.before and t <= w.since) as prev_n
      from ev cross join w group by k
  ),
  top as (
    select po.id, left(po.body, 120) as body, po.kind,
           (select count(*) from public.post_reactions r cross join w where r.post_id = po.id and r.user_id <> w.uid and r.created_at > w.since)
         + (select count(*) from public.post_comments c cross join w where c.post_id = po.id and c.author_id <> w.uid and c.status = 'visivel' and c.created_at > w.since) as n
      from public.posts po join mine on mine.id = po.id
     order by n desc, po.created_at desc limit 3
  )
  select case when (select uid from me) is null then null else jsonb_build_object(
    'days', (select d from me),
    'has_shop', exists (select 1 from shop),
    'metrics', coalesce((select jsonb_object_agg(k, jsonb_build_object('now', now_n, 'prev', prev_n)) from agg), '{}'::jsonb),
    'top', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'body', body, 'kind', kind, 'n', n) order by n desc) from top where n > 0), '[]'::jsonb)
  ) end
$$;
revoke execute on function public.my_performance(integer) from public, anon;
grant execute on function public.my_performance(integer) to authenticated;

-- Números da rede para a equipe: só agregados, nenhum dado pessoal.
create or replace function public.admin_engagement()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone 'America/Campo_Grande')::date;
begin
  if not public.is_admin() then raise exception 'Apenas administradores' using errcode = '42501'; end if;
  return jsonb_build_object(
    'dau', (select count(*) from public.activity_days a where a.day = today),
    'wau', (select count(distinct a.user_id) from public.activity_days a where a.day > today - 7),
    'mau', (select count(distinct a.user_id) from public.activity_days a where a.day > today - 30),
    -- quem usou na semana retrasada e voltou na semana passada
    'retention', (select case when count(*) = 0 then null else round(100.0 * count(*) filter (where back) / count(*)) end from (
        select a.user_id, exists (select 1 from public.activity_days b where b.user_id = a.user_id and b.day > today - 7) as back
          from public.activity_days a where a.day > today - 14 and a.day <= today - 7 group by a.user_id) r),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', g.d, 'active', (select count(*) from public.activity_days a where a.day = g.d),
               'posts', (select count(*) from public.posts p where (p.created_at at time zone 'America/Campo_Grande')::date = g.d),
               'interactions', (select count(*) from public.post_reactions r where (r.created_at at time zone 'America/Campo_Grande')::date = g.d)
                             + (select count(*) from public.post_comments c where (c.created_at at time zone 'America/Campo_Grande')::date = g.d))
               order by g.d desc), '[]'::jsonb)
             from (select (today - i) as d from generate_series(0, 13) i) g),
    'groups', (select coalesce(jsonb_agg(x order by (x->>'posts')::int desc), '[]'::jsonb) from (
        select jsonb_build_object('name', c.name, 'slug', c.slug, 'posts', count(p.id)) as x
          from public.communities c join public.posts p on p.community_id = c.id and p.created_at > now() - interval '7 days' and p.status = 'publicado'
         group by c.id order by count(p.id) desc limit 5) t),
    'hoods', (select coalesce(jsonb_agg(x order by (x->>'posts')::int desc), '[]'::jsonb) from (
        select jsonb_build_object('name', n.name, 'posts', count(p.id)) as x
          from public.neighborhoods n join public.posts p on p.neighborhood_id = n.id and p.created_at > now() - interval '7 days' and p.status = 'publicado'
         group by n.id order by count(p.id) desc limit 5) t)
  );
end $$;
revoke execute on function public.admin_engagement() from public, anon;
grant execute on function public.admin_engagement() to authenticated;


-- ===== 20261227000100_nome_agape.sql =====
-- Nome do app: Próximo passa a se chamar Ágape. Só troca o texto padrão do motivo quando a equipe retira um evento
-- (admin_resolve_event_report, mesma assinatura e permissões). Não apaga nem muda dados.
create or replace function public.admin_resolve_event_report(p_report bigint, p_remove boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare x public.event_reports; e public.events; n text := nullif(left(trim(coalesce(p_note, '')), 300), ''); r record;
begin
  if not public.is_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  select * into x from public.event_reports where id = p_report and status = 'aberta' for update;
  if x.id is null then raise exception 'not_found'; end if;
  update public.event_reports set status = 'resolvida', resolved_by = auth.uid(), resolved_at = now() where event_id = x.event_id and status = 'aberta';
  if p_remove then
    update public.events set status = 'cancelado', cancel_reason = coalesce(n, 'Retirado pela equipe do Ágape'), updated_at = now()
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

commit;
