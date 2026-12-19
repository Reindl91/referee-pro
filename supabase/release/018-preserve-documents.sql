-- Manual release step only, while uploads, account changes and all cleanup jobs are stopped.
-- Set refpro.preservation_sha256 in this connection from the independently pinned inventory.
-- Run after the privacy migration, before any worker or workspace import. Never seed on a retry.
begin;
set local lock_timeout = '5s';
lock table rp17_private.workspaces, rp17_private.document_cleanup, rp17_private.beta_deletion
  in share row exclusive mode;

create table rp17_private.preserved_documents_018 (
  user_id uuid not null references auth.users(id) on delete restrict,
  hash text not null check (hash ~ '^[a-f0-9]{64}$'),
  object_id uuid not null unique,
  bytes bigint not null check(bytes>=0),
  primary key(user_id,hash)
);
alter table rp17_private.preserved_documents_018 enable row level security;
revoke all on rp17_private.preserved_documents_018 from public, anon, authenticated, service_role;

insert into rp17_private.preserved_documents_018(user_id,hash,object_id,bytes)
select w.user_id,split_part(o.name,'/',3),o.id,(o.metadata->>'size')::bigint
from storage.objects o join rp17_private.workspaces w on w.user_id::text=o.owner_id
where o.bucket_id='rp-documents' and o.name ~ '^[a-f0-9-]{36}/v17/[a-f0-9]{64}$'
  and split_part(o.name,'/',1)=o.owner_id and o.owner::text=o.owner_id
  and not exists (select 1 from jsonb_each(w.snapshot->'files') f where f.value->>'hash'=split_part(o.name,'/',3));

do $$
declare actual text;
begin
  select encode(sha256(convert_to(string_agg(object_id::text||'|'||user_id::text||'/v17/'||hash||'|'||
    user_id::text||'|'||bytes::text,E'\n' order by object_id),'UTF8')),'hex')
    into actual from rp17_private.preserved_documents_018;
  if (select count(*) from rp17_private.preserved_documents_018) <> 9 or
     actual is distinct from current_setting('refpro.preservation_sha256',true) then
    raise exception 'Document preservation inventory changed or missing' using errcode='55000';
  end if;
  if exists (select 1 from rp17_private.preserved_documents_018 p
       join rp17_private.document_cleanup q using(user_id,hash))
    or exists (select 1 from rp17_private.preserved_documents_018 p
       join rp17_private.beta_deletion d on d.id=p.user_id) then
    raise exception 'Unresolved deletion request or cleanup job' using errcode='55000';
  end if;
end $$;

-- Both the orphan scan and the workspace removal trigger use this queue.
create function rp17_private.skip_preserved_018()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists (select 1 from rp17_private.preserved_documents_018 p
             where p.user_id=new.user_id and p.hash=new.hash) then
    return null;
  end if;
  return new;
end $$;
revoke all on function rp17_private.skip_preserved_018() from public, anon, authenticated, service_role;
create trigger preserve_documents_018 before insert or update on rp17_private.document_cleanup
  for each row execute function rp17_private.skip_preserved_018();

-- Allow a deletion request to be recorded. Stop preparation before the worker gets any paths.
create function rp17_private.review_preserved_owner_018()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.prepared_at is not null and exists (
    select 1 from rp17_private.preserved_documents_018 p where p.user_id=new.id
  ) then
    raise exception 'Document retention requires operator review' using errcode='55000';
  end if;
  return new;
end $$;
revoke all on function rp17_private.review_preserved_owner_018() from public, anon, authenticated, service_role;
create trigger preserve_owner_018 before insert or update on rp17_private.beta_deletion
  for each row execute function rp17_private.review_preserved_owner_018();

-- Return only a boolean. A missing RPC, trigger, object or owner must stop the worker.
create function public.rp18_preservation_ready() returns boolean
language sql stable security definer set search_path='' as $$
  select (select count(*) from rp17_private.preserved_documents_018) = 9
    and (select count(*) from rp17_private.preserved_documents_018 p
         join storage.objects o on o.id=p.object_id and o.bucket_id='rp-documents'
          and o.name=p.user_id::text||'/v17/'||p.hash and o.owner_id=p.user_id::text and o.owner=p.user_id
          and (o.metadata->>'size')::bigint=p.bytes) = 9
    and not exists (select from rp17_private.preserved_documents_018 p
                    join rp17_private.document_cleanup q using(user_id,hash))
    and (select count(*) from pg_trigger where tgenabled in ('O','A') and
         ((tgname='preserve_documents_018' and tgrelid='rp17_private.document_cleanup'::regclass
           and tgfoid='rp17_private.skip_preserved_018()'::regprocedure)
          or (tgname='preserve_owner_018' and tgrelid='rp17_private.beta_deletion'::regclass
           and tgfoid='rp17_private.review_preserved_owner_018()'::regprocedure))) = 2;
$$;
revoke all on function public.rp18_preservation_ready() from public,anon,authenticated;
grant execute on function public.rp18_preservation_ready() to service_role;
commit;
