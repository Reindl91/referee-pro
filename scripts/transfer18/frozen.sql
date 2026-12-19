-- Read-only. Bind the independent cutoff window digest as the first parameter.
select obj_description('rp18_stop'::regnamespace,'pg_namespace')=$1
  and not has_function_privilege('authenticated','rp17_private.active_user()','execute')
  and not has_function_privilege('anon','rp17_private.active_user()','execute')
  and has_table_privilege('service_role','storage.objects','INSERT')
  and not exists(
    select from pg_class c join pg_namespace n on n.oid=c.relnamespace
     where c.relkind='r' and (n.nspname='rp17_private' or (n.nspname='public' and c.relname like 'rp%')
       or (n.nspname='auth' and c.relname in ('users','identities','mfa_factors','webauthn_credentials')))
       and not exists(select from pg_trigger t where t.tgrelid=c.oid and t.tgname='refpro018_stop'
         and t.tgfoid='rp18_stop.guard()'::regprocedure and t.tgenabled='O' and t.tgtype=29)
  ) as ok
