-- Revoke only the dedicated, temporary transfer role inside a transaction.
revoke rp18_import from supabase_storage_admin;
revoke select,insert on storage.objects from rp18_import;
revoke usage on schema storage from rp18_import;
drop policy rp18_import_insert on storage.objects;
drop policy rp18_import_read on storage.objects;
drop policy rp18_import_fence on storage.objects;
drop role rp18_import;
