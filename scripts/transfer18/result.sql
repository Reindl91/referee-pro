-- Status values only, while still frozen. $1 is the independently verified batch.
select (select count(*) from auth.users a join public.rp_users u using(id)
   join rp17_private.workspaces w on w.user_id=a.id where a.deleted_at is null and a.email_confirmed_at is not null) as accounts,
 (select count(*) from rp17_private.transfer_018 t join public.rp_users u using(id)
   where t.hold and u.status='blocked' and t.batch=$1) as held,
 (select count(*) from storage.objects where bucket_id='rp-documents') as documents,
 (select count(*) from rp17_private.preserved_documents_018 where public.rp18_preservation_ready()) as protected,
 (select count(*) from rp17_private.imported_documents_018 d join storage.objects o
   on o.id=d.object_id and o.bucket_id='rp-documents' and o.name=d.user_id::text||'/v17/'||d.hash
   and o.owner is null and o.owner_id is null and (o.metadata->>'size')::bigint=d.bytes
   where d.batch=$1 and exists(select from rp17_private.workspaces w,
     lateral jsonb_each(w.snapshot->'files') f where w.user_id=d.user_id and f.value->>'hash'=d.hash)) as "newFiles",
 (select bool_and(legal->>'privacy' like 'Gültig ab %' and legal->>'beta' like 'Gültig ab %'
    and (select count(*)=4 and bool_and(position('kontakt@ref-pro.de' in value)>0
      and position('@' in replace(value,'kontakt@ref-pro.de',''))=0) from jsonb_each_text(legal)))
   from rp17_private.beta_settings where singleton) as publication,
 (public.rp17_beta_public()->>'registration'='closed' and exists(
   select from rp17_private.beta_settings where registration='closed' and not operator_ready)) as closed,
 ((select count(*) from public.rp_users where role='admin' and status='active')=1
   and (select count(*) from public.rp_users u join rp17_private.transfer_018 t using(id)
      where u.status='active' and not t.hold and t.batch=$1)=2
   and (select count(*) from public.rp_users)=4
   and not exists(select from rp17_private.document_cleanup)
   and not exists(select from rp17_private.beta_deletion)
   and not exists(select from pg_trigger where tgname in ('zz_reserve_018','zz_hold_018'))
   and exists(select from pg_trigger where tgname='refpro018_stop'
     and tgrelid='public.rp_users'::regclass and tgenabled='O')
   and not has_function_privilege('authenticated','rp17_private.active_user()','execute')) as verified
