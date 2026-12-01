-- Nome do app Ágape: troca o texto padrão de admin_resolve_event_report ('Retirado pela equipe do Ágape'). Não apaga nem muda dados.
-- Aplicar depois de 2026-12-26-indicadores.sql. Pode ser aplicada de novo sem erro.
begin;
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

notify pgrst, 'reload schema';
commit;
