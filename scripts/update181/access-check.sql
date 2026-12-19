-- Read only. Before requesting interactive tests, distinguish a live maintenance
-- guard from the inert trigger kept for preservation after the 0.18.0 cutover.
with blockers as (
  select c.oid as relation_id
  from pg_catalog.pg_trigger t
  join pg_catalog.pg_class c on c.oid=t.tgrelid
  join pg_catalog.pg_proc p on p.oid=t.tgfoid
  where t.tgname='refpro018_stop' and t.tgenabled in ('O','A')
    and (t.tgtype & 20)<>0
    and c.oid in ('auth.users'::regclass, 'auth.identities'::regclass, 'rp17_private.workspaces'::regclass)
    and not (p.oid is not distinct from to_regprocedure('rp18_stop.guard()') and not p.prosecdef and
      lower(regexp_replace(p.prosrc,'[[:space:]]','','g')) in ('beginreturnnull;end','beginreturnnull;end;'))
)
select not exists(select from blockers where relation_id in ('auth.users'::regclass,'auth.identities'::regclass)) as auth_unfrozen,
       not exists(select from blockers where relation_id='rp17_private.workspaces'::regclass) as workspace_unfrozen,
       has_function_privilege('authenticated','rp17_private.active_user()','execute') as active_check_granted,
       has_function_privilege('authenticated','public.rp17_profile()','execute') as profile_granted;
