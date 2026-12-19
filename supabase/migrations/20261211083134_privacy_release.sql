begin;

-- Installations without this platform event trigger need no change.
do $$
begin
  if exists (select 1 from pg_proc where oid = to_regprocedure('public.rls_auto_enable()')
    and prorettype = 'pg_catalog.event_trigger'::regtype) then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated, service_role;
  end if;
end $$;

create function rp17_private.beta_legal_ready(p_legal jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select not exists (
    select 1 from unnest(array['privacy','imprint','contact','beta']) as fields(key)
    where jsonb_typeof(p_legal->key) is distinct from 'string' or length(btrim(p_legal->>key)) < 5
  )
$$;
revoke all on function rp17_private.beta_legal_ready(jsonb) from public, anon, authenticated;

create or replace function public.rp17_beta_public()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('registration',
    case when operator_ready and rp17_private.beta_legal_ready(legal) then registration else 'closed' end,
    'legal', legal)
  from rp17_private.beta_settings where singleton
$$;

create table rp17_private.document_cleanup (
  user_id uuid not null references auth.users(id) on delete cascade,
  hash text not null check (hash ~ '^[a-f0-9]{64}$'),
  due_at timestamptz not null default now(),
  lease uuid,
  primary key (user_id, hash)
);
create index rp17_document_cleanup_due on rp17_private.document_cleanup(due_at);
alter table rp17_private.document_cleanup enable row level security;
revoke all on rp17_private.document_cleanup from public, anon, authenticated;

create function rp17_private.document_lock(p_user uuid)
returns bigint language sql immutable set search_path = '' as $$
  select hashtextextended(p_user::text, 170021)
$$;
revoke all on function rp17_private.document_lock(uuid) from public, anon, authenticated;

create function rp17_private.snapshot_hashes(p_snapshot jsonb)
returns setof text language sql immutable set search_path = '' as $$
  select distinct value->>'hash' from jsonb_each(coalesce(p_snapshot->'files', '{}'::jsonb))
  where value->>'hash' ~ '^[a-f0-9]{64}$'
$$;
revoke all on function rp17_private.snapshot_hashes(jsonb) from public, anon, authenticated;

-- The upload policy takes the same account lock as workspace writes and cleanup.
-- Upload/restore after a cleanup claim must wait until the Storage API confirms deletion.
create function rp17_private.document_upload_allowed(p_name text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare owner uuid := auth.uid();
begin
  if owner is null or p_name !~ ('^'||owner::text||'/v17/[a-f0-9]{64}$') then return false; end if;
  perform 1 from public.rp_users where id=owner and status::text='active' for share;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(rp17_private.document_lock(owner));
  return not exists (select 1 from rp17_private.document_cleanup
    where user_id=owner and hash=split_part(p_name,'/',3) and lease is not null);
end $$;
revoke all on function rp17_private.document_upload_allowed(text) from public, anon, authenticated;
grant execute on function rp17_private.document_upload_allowed(text) to authenticated;
create policy rp17_doc_cleanup_upload_guard on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'rp-documents' or rp17_private.document_upload_allowed(name));

create function rp17_private.track_removed_documents()
returns trigger language plpgsql security definer set search_path = '' as $$
declare previous jsonb;
declare added_hash text;
begin
  if tg_op='UPDATE' then
    previous := old.snapshot;
    if previous->'files' = new.snapshot->'files' then return new; end if;
  end if;
  perform pg_advisory_xact_lock(rp17_private.document_lock(new.user_id));
  for added_hash in
    select rp17_private.snapshot_hashes(new.snapshot)
    except select rp17_private.snapshot_hashes(previous)
  loop
    if exists (select 1 from rp17_private.document_cleanup q
      where q.user_id=new.user_id and q.hash=added_hash and q.lease is not null)
      or not exists (select 1 from storage.objects o where o.bucket_id='rp-documents'
        and o.name=new.user_id::text||'/v17/'||added_hash) then
      raise exception 'Eine private Datei fehlt oder wird gerade gelöscht. Der Abgleich wird wiederholt.' using errcode='55000';
    end if;
  end loop;
  -- A second attachment of the same bytes must keep the shared object.
  insert into rp17_private.document_cleanup(user_id,hash)
    select new.user_id, removed.hash from (
      select rp17_private.snapshot_hashes(previous) as hash
      except select rp17_private.snapshot_hashes(new.snapshot)
    ) removed
    on conflict (user_id,hash) do nothing;
  return new;
end $$;
revoke all on function rp17_private.track_removed_documents() from public, anon, authenticated;
-- AFTER avoids validating a losing INSERT ... ON CONFLICT DO NOTHING.
create trigger rp17_track_removed_documents after insert or update of snapshot on rp17_private.workspaces
  for each row execute function rp17_private.track_removed_documents();

create function public.rp17_document_cleanup_claim(p_user uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare item record;
declare batch jsonb := '[]'::jsonb;
declare batch_lease uuid := gen_random_uuid();
begin
  if p_user is null then
    -- Pick up abandoned uploads and old versioned objects with no workspace reference.
    -- Only touch known RefPro paths. Legacy paths remain subject to whole-account deletion.
    insert into rp17_private.document_cleanup(user_id,hash)
    select u.id, split_part(o.name,'/',3)
    from storage.objects o join auth.users u on u.id::text=split_part(o.name,'/',1)
    left join rp17_private.workspaces w on w.user_id=u.id
    where o.bucket_id='rp-documents' and o.name ~ '^[a-f0-9-]{36}/v17/[a-f0-9]{64}$'
      and o.created_at <= now()-interval '24 hours'
      and not exists (select 1 from rp17_private.document_cleanup q
        where q.user_id=u.id and q.hash=split_part(o.name,'/',3))
      and split_part(o.name,'/',3) not in (select rp17_private.snapshot_hashes(w.snapshot))
    order by o.created_at, o.name limit 100
    on conflict (user_id,hash) do nothing;
  end if;

  for item in
    select user_id,hash from rp17_private.document_cleanup
    where due_at <= now() and (p_user is null or user_id=p_user)
    order by due_at,user_id,hash limit 25
  loop
    if not pg_try_advisory_xact_lock(rp17_private.document_lock(item.user_id)) then continue; end if;
    if exists (select 1 from rp17_private.beta_deletion d where d.id=item.user_id and d.prepared_at is not null) then continue; end if;
    if exists (select 1 from rp17_private.workspaces w
      where w.user_id=item.user_id and item.hash in (select rp17_private.snapshot_hashes(w.snapshot))) then
      delete from rp17_private.document_cleanup where user_id=item.user_id and hash=item.hash and lease is null;
      continue;
    end if;
    update rp17_private.document_cleanup set lease=batch_lease,due_at=now()+interval '15 minutes'
      where user_id=item.user_id and hash=item.hash and due_at <= now();
    if found then
      batch := batch || jsonb_build_array(item.user_id::text||'/v17/'||item.hash);
    end if;
  end loop;
  return jsonb_build_object('lease',batch_lease,'paths',batch);
end $$;

create function public.rp17_document_cleanup_confirm(p_lease uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare removed integer;
begin
  delete from rp17_private.document_cleanup q where q.lease=p_lease and not exists (
    select 1 from storage.objects o where o.bucket_id='rp-documents' and o.name=q.user_id::text||'/v17/'||q.hash
  );
  get diagnostics removed = row_count;
  return removed;
end $$;
revoke all on function public.rp17_document_cleanup_claim(uuid), public.rp17_document_cleanup_confirm(uuid)
  from public, anon, authenticated;
grant execute on function public.rp17_document_cleanup_claim(uuid), public.rp17_document_cleanup_confirm(uuid) to service_role;

alter table rp17_private.beta_invites add column redeemed_by uuid references auth.users(id) on delete cascade deferrable initially deferred;

-- Already redeemed invitations can be linked when both the recipient and the original transaction time agree.
update rp17_private.beta_invites i set redeemed_by = a.id
from rp17_private.beta_admissions a join auth.users u on u.id=a.id
where a.mode='invite' and i.email=lower(trim(u.email)) and i.redeemed=a.registered_at;

create or replace function rp17_private.beta_signup()
returns trigger language plpgsql security definer set search_path='' as $$
declare s rp17_private.beta_settings%rowtype;
declare invite text := new.raw_user_meta_data->>'refpro_invite';
begin
  select * into s from rp17_private.beta_settings where singleton for update;
  if not s.operator_ready or not rp17_private.beta_legal_ready(s.legal) or s.registration='closed' or new.email is null then
    raise exception 'RefPro: Die Registrierung ist geschlossen.' using errcode='42501';
  end if;
  if (select count(*) from rp17_private.beta_admissions where registered_at >= date_trunc('day',now(),'UTC')) >= s.daily_signups then
    raise exception 'RefPro: Heute sind keine weiteren Registrierungen möglich.';
  end if;
  if s.registration='invite' then
    if invite is null or invite !~ '^[0-9a-f]{64}$' then raise exception 'RefPro: Die Einladung ist ungültig.'; end if;
    if (select count(*) from rp17_private.beta_admissions where mode='invite') >= s.invite_limit then
      raise exception 'RefPro: Alle Pilotplätze sind belegt.';
    end if;
    update rp17_private.beta_invites set redeemed=now(),redeemed_by=new.id
    where token_hash=sha256(convert_to(invite,'UTF8')) and email=lower(trim(new.email))
      and redeemed is null and revoked is null and expires>now();
    if not found then raise exception 'RefPro: Die Einladung ist ungültig.'; end if;
  end if;
  new.raw_user_meta_data := coalesce(new.raw_user_meta_data,'{}')-'refpro_invite';
  insert into rp17_private.beta_admissions(id,mode) values(new.id,s.registration);
  return new;
end $$;

create or replace function public.rp17_beta_invite(p_email text)
returns text language plpgsql security definer set search_path='' as $$
declare token text := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
declare recipient text := lower(trim(p_email));
declare s rp17_private.beta_settings%rowtype;
begin
  if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
  if recipient is null or length(recipient)>254 or recipient !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'RefPro: Ungültige E-Mail-Adresse.';
  end if;
  select * into s from rp17_private.beta_settings where singleton for update;
  if not s.operator_ready or not rp17_private.beta_legal_ready(s.legal) or s.registration<>'invite' then
    raise exception 'RefPro: Aktiviere zuerst die Registrierung nur mit Einladung.';
  end if;
  if exists(select 1 from auth.users where lower(email)=recipient) then
    raise exception 'RefPro: Für diese Adresse besteht bereits ein Konto.';
  end if;
  if exists(select 1 from rp17_private.beta_invites where email=recipient and revoked is null and redeemed is null and expires>now()) then
    raise exception 'RefPro: Für diese Adresse ist bereits eine Einladung offen.';
  end if;
  if (select count(*) from rp17_private.beta_admissions where mode='invite') +
     (select count(*) from rp17_private.beta_invites where redeemed is null and revoked is null and expires>now()) >= s.invite_limit then
    raise exception 'RefPro: Alle Pilotplätze sind belegt oder reserviert.';
  end if;
  insert into rp17_private.beta_invites(token_hash,email,expires,created_by)
    values(sha256(convert_to(token,'UTF8')),recipient,now()+interval '7 days',auth.uid());
  insert into rp17_private.beta_audit(actor,action) values(auth.uid(),'invite');
  return token;
end $$;

create or replace function public.rp17_beta_finish_deletion(p_user uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(170002);
 if not exists(select 1 from auth.users where id=p_user) then return true; end if;
 if jsonb_array_length(public.rp17_beta_deletion_files(p_user))>0 then return false; end if;
 delete from public.rp_records where user_id=p_user;
 delete from rp17_private.beta_invites where created_by=p_user or email=lower((select email from auth.users where id=p_user));
 -- Disassociate an erased administrator's historical requests, if the role was changed by the operator.
 update rp17_private.beta_deletion set requested_by=id where requested_by=p_user and id<>p_user;
 delete from rp17_private.beta_audit where actor=p_user or subject=p_user;
 delete from public.rp_users where id=p_user;
 delete from auth.users where id=p_user;
 insert into rp17_private.beta_audit(action) values('deletion_completed');
 return true;
end $$;

commit;
