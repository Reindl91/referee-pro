-- Manual transaction only. The server binds a reviewed projection, never raw request data.
-- All account reservations and the protected-file list must already exist.
set local lock_timeout='5s';
lock table rp17_private.workspaces, rp17_private.transfer_018, public.rp_users,
 rp17_private.beta_users, rp17_private.library_access, rp17_private.beta_settings,
 rp17_private.beta_deletion, rp17_private.document_cleanup in share row exclusive mode;
-- Provenance only. This table never grants Storage access. Match the immutable
-- Storage object ID as well as the path so replacement objects cannot inherit it.
create table rp17_private.imported_documents_018 (
 object_id uuid primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 hash text not null check (hash ~ '^[0-9a-f]{64}$'),
 bytes bigint not null check(bytes>0),
 batch text not null check (batch ~ '^[0-9a-f]{64}$'),
 unique(user_id,hash)
);
alter table rp17_private.imported_documents_018 enable row level security;
revoke all on rp17_private.imported_documents_018 from public,anon,authenticated,service_role;

do $$
declare
 data jsonb:=current_setting('refpro.transfer_data')::jsonb;
 batch_id text:=current_setting('refpro.transfer_sha256');
 admin_id uuid:=(data->>'admin')::uuid;
 item jsonb;
 r record;
begin
 if batch_id !~ '^[a-f0-9]{64}$' or data->>'batch' is distinct from batch_id
   or jsonb_array_length(data->'rows') is distinct from 4
   or (select count(*) from rp17_private.transfer_018 where batch=batch_id)<>3
   or (select count(*) from rp17_private.transfer_018 where hold)<>1
   or (select count(*) from auth.users)<>4
   or (select count(*) from public.rp_users)<>4
   or (select count(*) from rp17_private.workspaces)<>1
   or not exists(select from public.rp_users where id=admin_id and role='admin' and status='active')
   or not exists(select from rp17_private.beta_settings where registration='closed' and not operator_ready)
   or public.rp18_preservation_ready() is not true
   or exists(select from rp17_private.beta_deletion)
   or exists(select from rp17_private.document_cleanup)
   or (select count(*) from storage.objects where bucket_id='rp-documents')<>15
   or (select count(distinct value->>'id') from jsonb_array_elements(data->'rows'))<>4
   or (select count(distinct f->>'path') from jsonb_array_elements(data->'rows') rr,
        lateral jsonb_array_elements(rr->'files') f)<>15 then
    raise exception 'Unverified transfer state';
 end if;
 insert into rp17_private.imported_documents_018(object_id,user_id,hash,bytes,batch)
   select x.object_id,x.user_id,x.hash,x.bytes,batch_id
   from jsonb_to_recordset(data->'imported') as x(object_id uuid,user_id uuid,hash text,bytes bigint)
   join storage.objects o on o.id=x.object_id and o.bucket_id='rp-documents'
     and o.name=x.user_id::text||'/v17/'||x.hash and o.owner is null and o.owner_id is null
     and (o.metadata->>'size')::bigint=x.bytes
   where exists(select from jsonb_array_elements(data->'rows') rr,
        lateral jsonb_each(rr->'ws'->'files') ref
        where rr->>'id'=x.user_id::text and ref.value->>'hash'=x.hash
          and (ref.value->>'size')::bigint=x.bytes);
 if jsonb_array_length(data->'imported') is distinct from 3
   or (select count(*) from rp17_private.imported_documents_018 where user_id=admin_id)<>2
   or (select count(*) from rp17_private.imported_documents_018 i join rp17_private.transfer_018 t
         on i.user_id=t.id and t.hold and i.batch=t.batch)<>1 then
   raise exception 'Unexpected service import';
 end if;
 for item in select value from jsonb_array_elements(data->'rows') loop
   if jsonb_typeof(item->'ws'->'db') is distinct from 'object'
      or jsonb_typeof(item->'ws'->'files') is distinct from 'object'
      or jsonb_typeof(item->'files') is distinct from 'array' then
     raise exception 'Missing workspace';
   end if;
   for r in select * from jsonb_to_recordset(item->'files') as f(path text,size bigint,sha256 text) loop
     if r.sha256 !~ '^[a-f0-9]{64}$' or r.path is distinct from (item->>'id')||'/v17/'||r.sha256
       or not exists(select from storage.objects o where bucket_id='rp-documents'
         and name=r.path and (metadata->>'size')::bigint=r.size
         and ((o.owner_id=item->>'id' and o.owner::text=o.owner_id)
           or (o.owner_id is null and o.owner is null and exists(
             select from rp17_private.imported_documents_018 i where i.object_id=o.id
               and i.user_id::text=item->>'id' and i.hash=r.sha256 and i.bytes=r.size and i.batch=batch_id)))) then
       raise exception 'File verification failed';
     end if;
   end loop;
   if exists(select from jsonb_each(item->'ws'->'files') d where not exists(
     select from jsonb_array_elements(item->'files') f where f->>'sha256'=d.value->>'hash'
       and f->>'size'=d.value->>'size')) then raise exception 'Unresolved attachment'; end if;
   if (item->>'id')::uuid=admin_id then
     update rp17_private.workspaces set snapshot=item->'ws',revision=revision+1,updated_at=now()
      where user_id=admin_id and revision=(data->>'revision')::bigint
        and snapshot=data->'previous';
     if not found then raise exception 'Operator revision conflict'; end if;
   else
     if not exists(select from rp17_private.transfer_018 t join public.rp_users u using(id)
        join auth.users a using(id) where t.id=(item->>'id')::uuid and u.status='blocked'
        and u.role='referee' and a.email_confirmed_at is not null and a.deleted_at is null
        and lower(u.email)=lower(a.email) and lower(a.email)=lower(item->>'email')
        and t.hold=((item->>'targetStatus')='blocked') and item->>'targetStatus' in ('active','blocked')
        and t.batch=batch_id) or (item->>'role') not in ('beta','referee')
       then raise exception 'Reservation conflict'; end if;
     insert into rp17_private.beta_users(id,role,permissions,manual_limit,manual_interval,storage_mib)
       values((item->>'id')::uuid,item->>'role',item->'permissions',(item->>'manual_limit')::int,
         (item->>'manual_interval')::int,(item->>'storage_mib')::int);
     insert into rp17_private.library_access(user_id,association)
       select (item->>'id')::uuid,value from jsonb_array_elements_text(item->'library');
     insert into rp17_private.workspaces(user_id,revision,snapshot)
       values((item->>'id')::uuid,1,item->'ws');
     update public.rp_users set display_name=item->>'display_name' where id=(item->>'id')::uuid;
   end if;
 end loop;
 if exists(select from rp17_private.document_cleanup) or public.rp18_preservation_ready() is not true
   or (select count(*) from jsonb_array_elements(data->'rows') x
        join rp17_private.workspaces w on w.user_id=(x->>'id')::uuid and w.snapshot=x->'ws')<>4
   then raise exception 'Workspace read-back failed'; end if;
 update public.rp_users u set status='active' from rp17_private.transfer_018 t
   where u.id=t.id and not t.hold and u.status='blocked';
 if (select count(*) from public.rp_users u join rp17_private.transfer_018 t using(id)
     where (t.hold and u.status='blocked') or (not t.hold and u.status='active'))<>3 then
   raise exception 'Account read-back failed';
 end if;
end $$;
-- Remove only the new temporary insertion guard. The normal signup gate is now closed.
drop trigger zz_reserve_018 on public.rp_users;
drop function rp17_private.reserve_018();
drop trigger zz_hold_018 on public.rp_users;
drop function rp17_private.hold_018();
