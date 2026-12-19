-- Fixed production policy set inspected before cutover. New quota and cleanup
-- policies are additional restrictive INSERT checks installed later in the run.
with rules as (
 select * from pg_policies where schemaname='storage' and tablename='objects'
   and policyname not in ('rp17_beta_storage_limit','rp17_doc_cleanup_upload_guard')
)
select
  (select encode(sha256(convert_to(jsonb_agg(to_jsonb(p) order by policyname)::text,'UTF8')),'hex')
    from rules p)='3c3f671e2647fe1182cc6dc8441f791c62c410e506799cbc0b976ba3f5a630a1'
  and (select relrowsecurity from pg_class where oid='storage.objects'::regclass)
  and (select not public and file_size_limit>=52428800 and 'application/pdf'=any(allowed_mime_types) from storage.buckets where id='rp-documents')
  and (select count(*)=2 and bool_and(not rolbypassrls and not rolsuper) from pg_roles where rolname in ('anon','authenticated'))
  and (select regexp_replace(trim(prosrc),'[[:space:]]','','g')=
    'selectexists(select1frompublic.rp_usersuwhereu.id=auth.uid()andu.status::text=''active'');'
    from pg_proc where oid='rp17_private.active_user()'::regprocedure)
  and not exists(select from pg_policies where schemaname='storage' and tablename='objects'
    and policyname in ('rp17_beta_storage_limit','rp17_doc_cleanup_upload_guard')
    and (permissive<>'RESTRICTIVE' or cmd<>'INSERT'))
  and to_regrole('rp18_import') is null as ok
