-- Atualização do banco que JÁ está em produção: Próximo V5, Fase 2, entrega 4 (Momentos: quem vê, bloqueio, texto sobre a imagem, reações e quem viu).
-- Aplicar DEPOIS de 2026-12-12-interacoes.sql. Cole no SQL Editor e clique em Run.
-- Não apaga dados. Pode ser aplicada de novo sem erro.
begin;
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

notify pgrst, 'reload schema';
commit;
