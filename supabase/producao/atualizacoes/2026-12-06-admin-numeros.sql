-- Atualização do banco que JÁ está em produção: Próximo, números de cada área no admin e planilha de contas do dono.
-- Aplicar DEPOIS de 2026-12-05-versiculo-notificacoes.sql. Cole no SQL Editor e clique em Run.
-- Não apaga dados. Pode ser aplicada de novo sem erro.
begin;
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

notify pgrst, 'reload schema';
commit;
