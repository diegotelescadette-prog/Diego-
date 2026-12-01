-- Próximo V5 · Fase 5, entrega 15: sugestões de conexões. Aditiva: tabela nova suggestion_dismissals ("Agora não", só da própria pessoa), a função suggest_people e o revoke de update em feed_hides; não apaga nem muda dados.
-- Aplicar depois de 2026-12-23-feed-que-aprende.sql. Pode ser aplicada de novo sem erro.
begin;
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

notify pgrst, 'reload schema';
commit;
