begin;

-- This trigger is installed by the Supabase Dashboard on some projects.
-- Its owner and its event trigger registration retain their original privileges.
do $$
begin
  if exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('public.rls_auto_enable()')
      and p.prorettype = 'pg_catalog.event_trigger'::pg_catalog.regtype
  ) then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated, service_role;
  end if;
end
$$;

commit;
