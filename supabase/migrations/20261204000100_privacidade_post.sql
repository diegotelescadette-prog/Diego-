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
