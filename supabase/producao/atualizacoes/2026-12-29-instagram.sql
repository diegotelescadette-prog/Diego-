-- Instagram (aplicar depois de 2026-12-27-nome-agape.sql; pode rodar de novo): o @ no perfil da pessoa e na loja (opcional) e a leitura do @ de um perfil para quem tem conta.
-- Aditiva: duas colunas vazias, checagem do formato, grants da coluna e uma função de leitura; não apaga nem muda dados.
begin;
alter table public.public_profiles add column if not exists instagram text;
alter table public.shops add column if not exists instagram text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'public_profiles_instagram_fmt') then
    alter table public.public_profiles add constraint public_profiles_instagram_fmt check (instagram is null or instagram ~ '^[a-z0-9._]{1,30}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'shops_instagram_fmt') then
    alter table public.shops add constraint shops_instagram_fmt check (instagram is null or instagram ~ '^[a-z0-9._]{1,30}$');
  end if;
end $$;
-- public_profiles usa grants por coluna: a dona pode gravar o próprio @ (a política "dona" continua valendo).
grant insert (instagram), update (instagram) on public.public_profiles to authenticated;

-- O @ de um perfil, para quem tem conta e não está bloqueado.
create or replace function public.instagram_of(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select pp.instagram from public.public_profiles pp
   where pp.user_id = p_user and auth.uid() is not null and not public.blocked_between(auth.uid(), p_user)
$$;
revoke execute on function public.instagram_of(uuid) from public, anon;
grant execute on function public.instagram_of(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
