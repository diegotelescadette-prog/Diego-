-- Atualização do banco que JÁ está em produção: Próximo, aviso de erro do app.
-- Aplicar DEPOIS de 2026-12-08-busca-erro-digitacao.sql. Cole no SQL Editor e clique em Run.
-- Não apaga dados. Pode ser aplicada de novo sem erro.
begin;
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

notify pgrst, 'reload schema';
commit;
