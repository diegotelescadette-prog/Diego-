-- Próximo V5 · Fase 3, entrega 8: confirmar habilidades e recomendações escritas. Aditiva: só cria tabelas e funções e acrescenta o tipo de aviso 'recomendacao'; não apaga nem muda dados.
-- Aplicar depois de 2026-12-16-perfil-profissional.sql. Pode ser aplicada de novo sem erro.
begin;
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

notify pgrst, 'reload schema';
commit;
