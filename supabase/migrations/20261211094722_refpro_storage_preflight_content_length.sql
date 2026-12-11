-- Support Storage's authenticated raw-byte upload permission probe.
-- The probe exposes contentLength, persisted objects expose size. Unknown sizes remain denied.
CREATE OR REPLACE FUNCTION rp17_private.beta_storage_within_limit(p_metadata jsonb)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO ''
AS $function$
declare uid uuid := auth.uid();
declare size_text text;
declare size_bytes bigint;
declare account_cap integer;
declare total_bytes bigint;
declare account_bytes bigint;
begin
 if not (select operator_ready from rp17_private.beta_settings where singleton) then return true; end if;
 size_text := coalesce(p_metadata->>'size',p_metadata->>'contentLength');
 if uid is null or coalesce(size_text,'') !~ '^[0-9]{1,14}$' then return false; end if;
 size_bytes := size_text::bigint;
 select coalesce((select storage_mib from rp17_private.beta_users where id=uid),25) into account_cap;
 perform pg_advisory_xact_lock(170003);
 select coalesce(sum(bytes),0),coalesce(sum(bytes) filter(where name like uid::text||'/%'),0)
  into total_bytes,account_bytes
  from (select name,case when metadata->>'size' ~ '^[0-9]{1,14}$' then (metadata->>'size')::bigint else 0 end as bytes
    from storage.objects where bucket_id='rp-documents') files;
 return total_bytes+size_bytes <= 750*1048576::bigint and account_bytes+size_bytes <= account_cap*1048576::bigint;
end $function$;
