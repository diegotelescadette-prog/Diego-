-- Próximo V5 · Fase 3, entrega 9: portfólio de trabalhos. Aditiva: acrescenta a coluna posts.done_on (vazia), cria a tabela portfolio_pins e a função portfolio_of; não apaga nem muda dados.
-- Aplicar depois de 2026-12-17-recomendacoes-habilidades.sql. Pode ser aplicada de novo sem erro.
begin;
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

notify pgrst, 'reload schema';
commit;
