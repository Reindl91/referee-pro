-- Manual, one transaction per project. Bind refpro.window_sha256 and
-- refpro.window_side. Keep the matching release script available before use.
set local lock_timeout='4s';
do $$
begin
 if current_setting('refpro.window_sha256',true) is null or
    current_setting('refpro.window_sha256') !~ '^[a-f0-9]{64}$' or
    coalesce(current_setting('refpro.window_side',true),'') not in ('production','beta') or
    (current_setting('refpro.window_side')='beta')<>(to_regclass('rp17_private.beta_settings') is not null)
    or to_regclass('rp17_private.transfer_018') is not null
    or not exists(select from storage.buckets where id='rp-documents' and not public)
    or exists(select from storage.buckets where id<>'rp-documents')
    or (select count(*) from pg_policies where schemaname='storage' and tablename='objects'
       and policyname in ('rp17_doc_immutable_update','rp17_doc_immutable_delete') and permissive='RESTRICTIVE')<>2
    or exists(select from pg_trigger where tgname='refpro018_stop')
    or not has_function_privilege('authenticated','rp17_private.active_user()','execute')
    or has_function_privilege('anon','rp17_private.active_user()','execute')
    or not exists(select from pg_proc where oid='rp17_private.active_user()'::regprocedure and proowner='postgres'::regrole)
    or (select count(*) from pg_policies where schemaname='storage' and tablename='objects'
      and permissive='RESTRICTIVE' and cmd='ALL' and (
      (policyname='rp17_doc_owner_guard' and with_check like '%active_user()%' and roles='{authenticated}')
      or (policyname='rp17_doc_anonymous_guard' and roles='{anon}' and with_check like '%<>%rp-documents%')))<>2 then
   raise exception 'Unexpected write-stop baseline';
 end if;
end $$;
create schema rp18_stop;
revoke all on schema rp18_stop from public,anon,authenticated,service_role;
create table rp18_stop.receipt (
  singleton boolean primary key default true check(singleton),fingerprint jsonb not null
);
alter table rp18_stop.receipt enable row level security;
revoke all on rp18_stop.receipt from public,anon,authenticated,service_role;
do $$
begin
 execute format('comment on schema rp18_stop is %L',current_setting('refpro.window_sha256'));
end $$;
-- This RefPro function is required for every authenticated object access.
-- Leave the platform-owned ACL and the restrictive Storage policies intact.
revoke execute on function rp17_private.active_user() from authenticated;
do $$
begin
 if has_function_privilege('authenticated','rp17_private.active_user()','execute')
    or has_function_privilege('anon','rp17_private.active_user()','execute')
    or not has_table_privilege('service_role','storage.objects','INSERT') then
   raise exception 'Could not isolate Storage uploads';
 end if;
end $$;

create function rp18_stop.guard() returns trigger
 language plpgsql security definer set search_path='' as $$
declare uid uuid;
begin
 -- A trusted direct transaction may run the approved transfer. A SECURITY
 -- DEFINER RPC invoked by PostgREST retains the authenticator session user.
 if session_user='postgres' and current_setting('role') in ('postgres','none') and nullif(current_setting('request.jwt.claims',true),'') is null then return null; end if;
 if session_user='supabase_auth_admin' and tg_op in ('INSERT','UPDATE')
    and to_regclass('rp17_private.transfer_018') is not null
    and exists(select from pg_trigger where tgrelid='public.rp_users'::regclass
      and tgname='zz_reserve_018' and tgenabled='O') then
   if tg_table_schema='auth' and tg_table_name='users' then uid:=new.id;
   elsif tg_table_schema='auth' and tg_table_name='identities' then uid:=new.user_id;
   elsif tg_table_schema='public' and tg_table_name='rp_users' and new.status='blocked' then uid:=new.id;
   end if;
   if uid is not null and exists(select from rp17_private.transfer_018 where id=uid) then return null; end if;
 end if;
 raise exception 'RefPro Wartungsfenster' using errcode='55000';
end $$;
revoke all on function rp18_stop.guard() from public,anon,authenticated,service_role;
do $$
declare tbl regclass;
begin
 for tbl in select c.oid::regclass from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where c.relkind='r' and (n.nspname='rp17_private' or (n.nspname='public' and c.relname like 'rp%')
    or (n.nspname='auth' and c.relname in ('users','identities','mfa_factors','webauthn_credentials')))
   order by c.oid
 loop
   execute format('create trigger refpro018_stop after insert or update or delete on %s for each row execute function rp18_stop.guard()',tbl);
 end loop;
 if not exists(select from pg_trigger where tgname='refpro018_stop' and tgrelid='rp17_private.workspaces'::regclass)
    or not exists(select from pg_trigger where tgname='refpro018_stop' and tgrelid='auth.users'::regclass)
    then raise exception 'Incomplete stop'; end if;
end $$;
