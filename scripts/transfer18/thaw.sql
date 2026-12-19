-- Manual and transactional. Never resume after partial transfer.
set local lock_timeout='4s';
do $$
declare tbl regclass;
begin
 if current_setting('refpro.window_sha256',true) is null or
    current_setting('refpro.window_sha256') is distinct from obj_description('rp18_stop'::regnamespace,'pg_namespace')
    or exists(select from pg_trigger where tgname in ('zz_reserve_018','zz_hold_018'))
    or coalesce(current_setting('refpro.resume',true),'') not in ('cancel-before-import','open-verified-target') then
   raise exception 'Invalid release window';
 end if;
 if current_setting('refpro.resume')='cancel-before-import' then
   if to_regclass('rp17_private.transfer_018') is not null then raise exception 'Transfer already started'; end if;
 else
   if to_regclass('rp17_private.imported_documents_018') is null
      or to_regclass('rp17_private.transfer_018') is null then raise exception 'Missing transfer'; end if;
   if not public.rp18_preservation_ready() or
      (select count(*) from rp17_private.imported_documents_018)<>3 or
      (select count(*) from storage.objects where bucket_id='rp-documents')<>15 or
      (select count(*) from rp17_private.transfer_018 t join public.rp_users u using(id)
        where t.hold and u.status='blocked')<>1 or
      not exists(select from rp17_private.beta_settings where singleton and registration='closed'
        and legal->>'contact' like '%kontakt@ref-pro.de%') then raise exception 'Release not verified'; end if;
 end if;
 for tbl in select tgrelid::regclass from pg_trigger where tgname='refpro018_stop'
    and tgfoid='rp18_stop.guard()'::regprocedure order by tgrelid
 loop
   execute format('drop trigger refpro018_stop on %s',tbl);
 end loop;
end $$;
grant execute on function rp17_private.active_user() to authenticated;
drop function rp18_stop.guard();
-- Transfer the technical receipt to the private operating evidence before teardown.
drop table rp18_stop.receipt;
drop schema rp18_stop;
