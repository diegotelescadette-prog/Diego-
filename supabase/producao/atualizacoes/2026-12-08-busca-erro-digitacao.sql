-- Atualização do banco que JÁ está em produção: Próximo, busca que entende erro de digitação.
-- Aplicar DEPOIS de 2026-12-07-pontos.sql. Cole no SQL Editor e clique em Run.
-- Não apaga dados. Pode ser aplicada de novo sem erro. Ativa a extensão fuzzystrmatch (já disponível no Supabase).
begin;
-- Próximo · Busca que entende erro de digitação (migração aditiva, não apaga dados).
--   "eletrisista" acha Eletricista, "pedrero" acha Pedreiro, "fachina" acha Faxina.
--   Só entra quando a busca exata não acha nenhum serviço: quem digita certo vê o mesmo resultado de antes.
--   Compara palavra com palavra (nome do serviço e sinônimos), com a mesma letra inicial e até 1 letra
--   diferente em palavras de 4 a 6 letras, ou até 2 em palavras maiores.

create extension if not exists fuzzystrmatch with schema extensions;

-- Busca exata (a regra que já existia).
create or replace function public.query_service_ids_exact(p_q text)
returns table (service_id integer)
language sql stable set search_path = '' as $$
  with q as (select public.normalize_text(p_q) as qn)
  select s.id
    from public.services s
    join public.service_categories c on c.id = s.category_id and c.active, q
   where s.active and length(q.qn) >= 2
     and (s.name_norm like '%' || q.qn || '%'
          or (' ' || q.qn || ' ') like ('% ' || s.name_norm || '%'))
  union
  select ss.service_id
    from public.service_synonyms ss
    join public.services s on s.id = ss.service_id and s.active
    join public.service_categories c on c.id = s.category_id and c.active, q
   where length(q.qn) >= 2
     and ((' ' || q.qn || ' ') like ('% ' || ss.term_norm || '%')
          or (length(q.qn) >= 3 and ss.term_norm like q.qn || '%'))
$$;

-- Aproximada: cada palavra digitada contra cada palavra dos nomes e sinônimos.
create or replace function public.query_service_ids_fuzzy(p_q text)
returns table (service_id integer)
language sql stable set search_path = '' as $$
  with words as (
    select distinct w from regexp_split_to_table(public.normalize_text(p_q), '\s+') w where length(w) >= 4 limit 6
  ),
  terms as (
    select s.id as service_id, t
      from public.services s
      join public.service_categories c on c.id = s.category_id and c.active,
           regexp_split_to_table(s.name_norm, '\s+') t
     where s.active
    union
    select ss.service_id, t
      from public.service_synonyms ss
      join public.services s on s.id = ss.service_id and s.active
      join public.service_categories c on c.id = s.category_id and c.active,
           regexp_split_to_table(ss.term_norm, '\s+') t
  )
  select distinct te.service_id
    from words, terms te
   where length(te.t) >= 4
     and left(te.t, 1) = left(words.w, 1)
     and abs(length(te.t) - length(words.w)) <= 2
     and extensions.levenshtein(words.w, te.t) <= case when length(words.w) <= 6 then 1 else 2 end
$$;

-- A busca usada no app: exata; se não achar nada, aproximada.
create or replace function public.query_service_ids(p_q text)
returns table (service_id integer)
language sql stable set search_path = '' as $$
  select e.service_id from public.query_service_ids_exact(p_q) e
  union all
  select f.service_id from public.query_service_ids_fuzzy(p_q) f
   where not exists (select 1 from public.query_service_ids_exact(p_q))
$$;

-- Diz se a busca precisou corrigir a digitação (a tela mostra "Mostrando resultados para ...").
create or replace function public.query_was_corrected(p_q text)
returns boolean
language sql stable set search_path = '' as $$
  select not exists (select 1 from public.query_service_ids_exact(p_q))
     and exists (select 1 from public.query_service_ids_fuzzy(p_q))
$$;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('query_service_ids_exact', 'query_service_ids_fuzzy', 'query_service_ids', 'query_was_corrected')
  loop
    -- Só catálogo (nomes de serviço), como antes: liberado também para visitante.
    execute format('grant execute on function %s to anon, authenticated, service_role', f.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
