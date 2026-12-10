-- Protected, read-only export after the 0.17 base migration and before beta changes.
-- Storage bytes, authentication credentials and Cloudflare cache are outside this SQL export.
select jsonb_pretty(jsonb_build_object(
 'captured_at',statement_timestamp(),
 'active_admins',(select count(*) from public.rp_users where role::text='admin' and status::text='active'),
 'counts',jsonb_build_object(
    'users',(select count(*) from public.rp_users),
    'workspaces',(select count(*) from rp17_private.workspaces),
    'central_content',(select count(*) from rp17_private.content),
    'storage_objects',(select count(*) from storage.objects where bucket_id='rp-documents')),
 'profiles',(select coalesce(jsonb_agg(to_jsonb(row)), '[]') from public.rp_users row),
 'workspaces',(select coalesce(jsonb_agg(to_jsonb(row)), '[]') from rp17_private.workspaces row),
 'central_content',(select coalesce(jsonb_agg(to_jsonb(row)), '[]') from rp17_private.content row),
 'bucket',(select to_jsonb(row) from storage.buckets row where id='rp-documents'),
 'storage_metadata',(select coalesce(jsonb_agg(to_jsonb(row) order by row.name), '[]')
   from storage.objects row where bucket_id='rp-documents')
)) as refpro_beta_baseline;
