-- Read-only inspection for the database operator before applying the migration.
select table_name, column_name, data_type, udt_name, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name in ('rp_users', 'rp_records', 'rp_content')
order by table_name, ordinal_position;

select id, public, file_size_limit, allowed_mime_types
from storage.buckets where id = 'rp-documents';

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where (schemaname = 'public' and tablename in ('rp_users','rp_records','rp_content'))
   or (schemaname = 'storage' and tablename = 'objects')
order by schemaname, tablename, policyname;

select p.oid::regprocedure as signature, p.prosecdef as security_definer,
       pg_get_functiondef(p.oid) as definition
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'rp_save_record';
