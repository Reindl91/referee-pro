-- Read-only. Run after the migration, before enabling clients.
with required_tables(relation) as (
  values ('public.rp_users'::regclass), ('public.rp_records'::regclass),
         ('storage.objects'::regclass), ('rp17_private.workspaces'::regclass),
         ('rp17_private.content'::regclass)
), expected_policies(relation, name, permissive, command, grantee) as (
  values
    ('public.rp_users'::regclass, 'rp17_users_self', false, 'r', 'authenticated'),
    ('public.rp_users'::regclass, 'rp17_users_anon', false, '*', 'anon'),
    ('public.rp_users'::regclass, 'rp17_users_no_insert', false, 'a', 'authenticated'),
    ('public.rp_users'::regclass, 'rp17_users_no_update', false, 'w', 'authenticated'),
    ('public.rp_users'::regclass, 'rp17_users_no_delete', false, 'd', 'authenticated'),
    ('public.rp_records'::regclass, 'rp17_legacy_records_owner', false, '*', 'authenticated'),
    ('public.rp_records'::regclass, 'rp17_legacy_records_anon', false, '*', 'anon'),
    ('storage.objects'::regclass, 'rp17_doc_owner_guard', false, '*', 'authenticated'),
    ('storage.objects'::regclass, 'rp17_doc_anonymous_guard', false, '*', 'anon'),
    ('storage.objects'::regclass, 'rp17_doc_read', true, 'r', 'authenticated'),
    ('storage.objects'::regclass, 'rp17_doc_upload', true, 'a', 'authenticated'),
    ('storage.objects'::regclass, 'rp17_doc_immutable_update', false, 'w', 'authenticated'),
    ('storage.objects'::regclass, 'rp17_doc_immutable_delete', false, 'd', 'authenticated')
), policy_failures as (
  select e.name
  from expected_policies e left join pg_policy p on p.polrelid = e.relation and p.polname = e.name
  where p.oid is null or p.polpermissive <> e.permissive or p.polcmd::text <> e.command
     or p.polroles <> array[e.grantee::regrole::oid]
), expected_triggers(relation, name) as (
  values ('public.rp_users'::regclass, 'rp17_guard_profile_changes'),
         ('public.rp_users'::regclass, 'rp17_guard_users_truncate'),
         ('public.rp_records'::regclass, 'rp17_guard_legacy_writes'),
         ('public.rp_records'::regclass, 'rp17_guard_records_truncate')
), trigger_failures as (
  select e.name from expected_triggers e
  left join pg_trigger t on t.tgrelid = e.relation and t.tgname = e.name
  where t.oid is null or t.tgenabled not in ('O', 'A')
), expected_rpc(signature) as (
  values ('public.rp17_profile()'), ('public.rp17_pull()'), ('public.rp17_push(bigint,jsonb)'),
         ('public.rp17_get_content()'), ('public.rp17_publish(bigint,jsonb)'),
         ('public.rp17_admin_users(uuid)'), ('public.rp17_admin_set_status(uuid,text)'),
         ('public.rp17_admin_status()')
), rpc_failures as (
  select e.signature from expected_rpc e
  left join pg_proc p on p.oid = to_regprocedure(e.signature)
  where p.oid is null or not p.prosecdef
     or not has_function_privilege('authenticated', p.oid, 'execute')
     or has_function_privilege('anon', p.oid, 'execute')
), bucket as (
  select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'rp-documents'
), counts as (
  select
    (select count(*) from public.rp_users u join auth.users a on a.id = u.id
      where u.role::text = 'admin' and u.status::text = 'active') as admins,
    (select count(*) from public.rp_records) as legacy_records,
    (select count(*) from public.rp_content) as legacy_content,
    (select count(*) from rp17_private.workspaces) as workspaces,
    (select count(*) from rp17_private.content) as new_content,
    (select count(*) from storage.objects where bucket_id = 'rp-documents') as documents
), results(position, pruefung, ok, ergebnis) as (
  select 1, 'Aktive Administratorkonten mit Auth-Konto', admins > 0, admins::text from counts
  union all
  select 2, 'RLS aktiviert', bool_and(c.relrowsecurity),
         coalesce(string_agg(t.relation::text, ', ' order by t.relation::text) filter (where not c.relrowsecurity), 'Alle erforderlichen Tabellen')
  from required_tables t join pg_class c on c.oid = t.relation
  union all
  select 3, 'Neue RLS-Regeln', not exists (select 1 from policy_failures),
         coalesce((select string_agg(name, ', ' order by name) from policy_failures), '13 Regeln vorhanden')
  union all
  select 4, 'Neue Schutztrigger', not exists (select 1 from trigger_failures),
         coalesce((select string_agg(name, ', ' order by name) from trigger_failures), '4 Trigger aktiv')
  union all
  select 5, 'RPC-Zugriff für angemeldete Konten', not exists (select 1 from rpc_failures),
         coalesce((select string_agg(signature, ', ' order by signature) from rpc_failures), '8 Funktionen vorhanden und für Anonyme gesperrt')
  union all
  select 6, 'Direktzugriff auf neue Datentabellen gesperrt', not exists (
    select 1 from (values ('anon'), ('authenticated')) r(name)
    cross join (values ('rp17_private.workspaces'), ('rp17_private.content')) t(name)
    where has_table_privilege(r.name, t.name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  ), 'Anon und Authenticated'
  union all
  select 7, 'Bucket rp-documents privat', coalesce((select not public from bucket), false),
         case (select public from bucket) when false then 'Privat' when true then 'Öffentlich' else 'Bucket fehlt' end
  union all
  select 8, 'Bucket-Limit mindestens 50 MB', coalesce((select file_size_limit >= 52428800 from bucket), false),
         coalesce((select file_size_limit::text || ' Bytes' from bucket), 'Kein Limit gefunden')
  union all
  select 9, 'Bucket-MIME-Typen für RefPro', coalesce((select allowed_mime_types @> array[
    'application/pdf', 'application/json', 'application/octet-stream',
    'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif',
    'image/avif', 'image/bmp', 'image/tiff'
  ]::text[] from bucket), false),
         coalesce((select array_to_string(allowed_mime_types, ', ') from bucket), 'Keine Typen gefunden')
  union all
  select 10, 'Persönliche Alt-Datensätze', null, legacy_records::text from counts
  union all
  select 11, 'Zentrale Alt-Inhalte', null, legacy_content::text from counts
  union all
  select 12, 'Persönliche 0.17-Datensätze', null, workspaces::text from counts
  union all
  select 13, 'Zentrale 0.17-Inhalte', null, new_content::text from counts
  union all
  select 14, 'Dokumente im Bucket', null, documents::text from counts
)
select pruefung, case ok when true then 'OK' when false then 'PRÜFEN' else 'INFO' end as status, ergebnis
from results order by position;
