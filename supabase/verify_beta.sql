-- Read-only. Run from the SQL Editor after applying the beta migration.
select 'Beta-Konfiguration' as check_name,
  jsonb_build_object('registration',registration,'operator_ready',operator_ready,
    'legal_keys',(select coalesce(jsonb_agg(key),'[]') from jsonb_object_keys(legal) key),
    'daily_signups',daily_signups,'invite_limit',to_jsonb(settings)->'invite_limit','manual_policy',manual_policy) as detail
from rp17_private.beta_settings settings
union all
select 'Einladungsverwaltung',to_jsonb(to_regprocedure('public.rp17_beta_invites()') is not null
  and to_regprocedure('public.rp17_beta_revoke_invite(uuid)') is not null
  and to_regprocedure('public.rp17_beta_pilot_settings(text,jsonb,integer,integer)') is not null)
union all
select 'Geschützte aktive Basisadministratoren',to_jsonb(count(*))
from public.rp_users where role::text='admin' and status::text='active'
union all
select 'Anmelde- und Synchronisationsschutz',coalesce(jsonb_agg(tgname order by tgname),'[]')
from pg_trigger where not tgisinternal and tgname in
 ('rp17_beta_before_signup','zz_rp17_beta_ensure_profile','rp17_beta_verify_email',
  'rp17_beta_new_profile','rp17_beta_guard_workspace')
union all
select 'Private Storage-Regeln',coalesce(jsonb_agg(polname order by polname),'[]')
from pg_policy where polrelid='storage.objects'::regclass and polname like 'rp17_%'
union all
select 'Privater Bucket',
  jsonb_build_object('public',public,'file_size_limit',file_size_limit,'allowed_mime_types',allowed_mime_types)
from storage.buckets where id='rp-documents';
