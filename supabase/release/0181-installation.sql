-- Installed by the database operator, never by the deployment job. No game or user rows.
-- Only this proof challenge is exposed. All state, including the approved contract,
-- remains in the private schema. Database owners can revoke it with DELETE.
create table rp17_private.installation181 (
 singleton boolean primary key default true check(singleton),
 contract text not null check(contract ~ '^[0-9a-f]{64}$'),
 fingerprint text not null check(fingerprint ~ '^[0-9a-f]{64}$'),
 registered_at timestamptz not null default statement_timestamp()
);
alter table rp17_private.installation181 enable row level security;
revoke all on rp17_private.installation181 from public,anon,authenticated,service_role;

create function rp17_private.installation_state181() returns text
language sql stable security definer set search_path='' as $state$
 with routines as (
   select p.oid,p.proname,p.prosecdef,p.proconfig,p.proacl,p.proowner,
          pg_catalog.pg_get_functiondef(p.oid) definition
   from pg_catalog.pg_proc p
   where (p.pronamespace='public'::regnamespace and p.proname in
     ('rp181_open','rp181_activity','rp181_usage','rp181_enrich','rp181_candidates','rp17_push','rp17_profile','refpro_install_check',
      'rp19_registration','rp19_invite','rp19_account_mail_claim','rp19_account_mail_finish',
      'rp17_beta_invite','rp17_beta_invites','rp17_beta_revoke_invite','rp17_beta_public','rp17_beta_user',
      'rp17_approval_mail_status'))
     or (p.pronamespace='rp17_private'::regnamespace and p.proname in
     ('usage_purge','active_user','installation_state181','beta_signup','beta_ensure_profile',
      'beta_activate_verified','beta_signup_profile','enqueue_account_mail190'))
 ), objects as (
   select c.oid,c.relname,c.relrowsecurity,c.relforcerowsecurity,c.relacl,c.relowner,
     (select jsonb_agg(jsonb_build_array(a.attname,a.atttypid,a.attnotnull) order by a.attnum)
       from pg_catalog.pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) cols,
     (select jsonb_agg(to_jsonb(p) order by p.polname) from pg_catalog.pg_policy p where p.polrelid=c.oid) policies
   from pg_catalog.pg_class c where c.relnamespace='rp17_private'::regnamespace and c.relname in
     ('workspaces','usage_day','result_control181','refpro181_sealed','installation181','beta_settings',
      'beta_invites','beta_admissions','account_mail190')
 ), triggers as (
   select t.tgname,t.tgenabled,pg_catalog.pg_get_triggerdef(t.oid) definition
   from pg_catalog.pg_trigger t
   join pg_catalog.pg_class c on c.oid=t.tgrelid
   join pg_catalog.pg_namespace n on n.oid=c.relnamespace
   where (n.nspname='auth' and c.relname='users' and t.tgname in
      ('rp17_beta_before_signup','zz_rp17_beta_ensure_profile','rp17_beta_verify_email','rp19_registration_mail'))
      or (n.nspname='public' and c.relname='rp_users' and t.tgname in ('rp17_beta_new_profile','rp19_activation_mail'))
 )
 select encode(sha256(convert_to(jsonb_build_array(
    (select jsonb_agg(to_jsonb(r) order by r.oid) from routines r),
    (select jsonb_agg(to_jsonb(o) order by o.oid) from objects o),
    (select jsonb_agg(to_jsonb(t) order by t.tgname) from triggers t),
    (select legal->>'privacy' from rp17_private.beta_settings where singleton)
 )::text,'UTF8')),'hex')
 where exists(select from rp17_private.beta_settings where singleton and
    (registration='closed' or registration in ('invite','manual') and operator_ready and
      (select count(*)=6 and bool_and(tgenabled in ('O','A')) from triggers)) and length(legal->>'privacy')>100)
   and exists(select from rp17_private.result_control181 where singleton and enabled and reports)
   and (select count(*) filter(where relname not in ('beta_invites','beta_admissions','account_mail190'))=6
     and bool_and(relrowsecurity) from objects)
   and (select count(*)=5 and bool_and(prosecdef and not has_function_privilege('anon',oid,'execute')
     and has_function_privilege('authenticated',oid,'execute')=(proname in ('rp181_open','rp181_activity','rp181_usage'))
     and has_function_privilege('service_role',oid,'execute')=(proname in ('rp181_enrich','rp181_candidates')))
     from routines where proname like 'rp181\_%' escape '\')
   and not exists(select from unnest(array['anon','authenticated','service_role']) r
     where has_table_privilege(r,'rp17_private.installation181','select,insert,update,delete,truncate')
        or has_function_privilege(r,'rp17_private.installation_state181()','execute'))
   and exists(select from cron.job where active and jobname='refpro-181-purge'
     and database=current_database() and schedule='0 22,23 * * *' and command='select rp17_private.usage_purge()')
   and exists(select from cron.job where active and jobname='refpro-181-sealed-purge'
     and database=current_database() and schedule='37 * * * *' and command='delete from rp17_private.refpro181_sealed where expiry <= now()')
$state$;
revoke all on function rp17_private.installation_state181() from public,anon,authenticated,service_role;

-- This is a read-only equality test, not a way to issue, enumerate or update approvals.
-- Reject unknown contracts before inspecting metadata. Never return the fingerprint.
create function public.refpro_install_check(p_contract text,p_challenge text) returns text
language plpgsql stable security definer set search_path='' as $proof$
declare pinned text;
begin
 if p_contract is null or p_challenge is null or octet_length(p_contract)<>64 or octet_length(p_challenge)<>64
   or p_contract !~ '^[a-f0-9]{64}$' or p_challenge !~ '^[a-f0-9]{64}$' then return null; end if;
 select fingerprint into pinned from rp17_private.installation181 where singleton and contract=p_contract;
 if not found or pinned is null then return null; end if;
 if pinned is distinct from rp17_private.installation_state181() then return null; end if;
 return encode(sha256(convert_to('refpro-install-v1/'||p_contract||'/'||p_challenge,'UTF8')),'hex');
exception when others then return null;
end $proof$;
revoke all on function public.refpro_install_check(text,text) from public,anon,authenticated,service_role;
grant execute on function public.refpro_install_check(text,text) to anon;
