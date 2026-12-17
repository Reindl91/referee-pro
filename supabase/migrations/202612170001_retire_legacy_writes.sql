-- Only apply at cutover after the write freeze. Preserve records, functions and triggers.
begin;
do $$
declare legacy regprocedure;
begin
  for legacy in
    select p.oid::regprocedure from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='rp_save_record' and p.prokind='f'
  loop
    execute format('revoke execute on function %s from public, anon, authenticated',legacy);
    if has_function_privilege('anon',legacy,'execute')
      or has_function_privilege('authenticated',legacy,'execute') then
      raise exception 'Unexpected inherited legacy write privileges';
    end if;
  end loop;
end $$;
-- Superseded client diagnostic endpoint has no current caller.
revoke execute on function public.rp17_beta_activity(text,text) from public, anon, authenticated;
commit;
