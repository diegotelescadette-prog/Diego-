-- Atualização do banco que JÁ está em produção: Próximo V5, Fase 2, entrega 6 (Destaques no perfil).
-- Aplicar DEPOIS de 2026-12-14-videos.sql. Cole no SQL Editor e clique em Run.
-- Não apaga dados. Pode ser aplicada de novo sem erro.
begin;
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

notify pgrst, 'reload schema';
commit;
