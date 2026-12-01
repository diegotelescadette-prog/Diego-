-- Próximo V5 · Fase 3, entrega 7: perfil profissional. Aditiva: só cria tabela/coluna/funções; não apaga nem muda dados.
-- Aplicar depois de 2026-12-15-destaques-momentos.sql. Pode ser aplicada de novo sem erro.
begin;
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

notify pgrst, 'reload schema';
commit;
