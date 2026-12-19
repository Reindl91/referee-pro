-- Optional manual, transactional installation only if the managed provider allows
-- this role and policies. No direct writes to the storage schema or object rows.
create role rp18_import nologin noinherit nobypassrls;
grant rp18_import to supabase_storage_admin with inherit false, set true;
grant usage on schema storage to rp18_import;
grant select,insert on storage.objects to rp18_import;
do $$
declare
 paths text[]:=array(select jsonb_array_elements_text(current_setting('refpro.transfer_paths')::jsonb));
 cutoff timestamptz:=clock_timestamp()+interval '3 minutes';
 run_hash text:=current_setting('refpro.transfer_sha256');
 guard text;
begin
 if run_hash is null or run_hash !~ '^[a-f0-9]{64}$'
    or (select count(*) from rp17_private.transfer_018 t join public.rp_users u using(id)
        where t.batch=run_hash and u.status='blocked')<>3
    or (select count(*) from unnest(paths) p join public.rp_users u on u.id::text=split_part(p,'/',1)
        where u.role='admin' and u.status='active')<>2
    or (select count(*) from unnest(paths) p join rp17_private.transfer_018 t on t.id::text=split_part(p,'/',1)
        where t.hold and t.batch=run_hash)<>1
    or cardinality(paths)<>3 or (select count(distinct p) from unnest(paths) p)<>3
    or exists(select from unnest(paths) p where p !~ '^[a-f0-9-]{36}/v17/[a-f0-9]{64}$')
    or exists(select from storage.objects where bucket_id='rp-documents' and name=any(paths))
    or public.rp18_preservation_ready() is not true then raise exception 'Unexpected owner grant'; end if;
 guard:=format($scope$bucket_id='rp-documents' and encode(sha256(convert_to(name,'UTF8')),'hex')=any(%L::text[])
        and split_part(name,'/',1)=current_setting('request.jwt.claims',true)::jsonb->>'sub'
        and name=current_setting('request.jwt.claims',true)::jsonb->>'rp18_path'
        and current_setting('request.jwt.claims',true)::jsonb->>'rp18_batch'=%L
        and owner_id=split_part(name,'/',1) and owner::text=owner_id
        and clock_timestamp()<%L::timestamptz$scope$,
      array(select encode(sha256(convert_to(p,'UTF8')),'hex') from unnest(paths) p),run_hash,cutoff);
 execute format('create policy rp18_import_fence on storage.objects as restrictive for all to rp18_import using (%s) with check (%s)',guard,guard);
 execute format('create policy rp18_import_read on storage.objects for select to rp18_import using (%s)',guard);
 execute format('create policy rp18_import_insert on storage.objects for insert to rp18_import with check (%s)',guard);
end $$;
