begin;

create table rp17_private.beta_settings (
  singleton boolean primary key default true check(singleton),
  registration text not null default 'closed' check(registration in ('closed','manual','invite','public')),
  operator_ready boolean not null default false,
  legal jsonb not null default '{}'::jsonb,
  daily_signups integer not null default 20 check(daily_signups between 1 and 50),
  manual_policy jsonb not null default '{"referee":{"limit":2,"interval":180},"beta":{"limit":6,"interval":90},"admin":{"limit":12,"interval":30}}'::jsonb
);
insert into rp17_private.beta_settings default values;

create table rp17_private.beta_users (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'referee' check(role in ('admin','beta','referee')),
  permissions jsonb not null default '{}'::jsonb,
  manual_limit integer check(manual_limit between 0 and 30),
  manual_interval integer check(manual_interval between 30 and 3600),
  storage_mib integer check(storage_mib between 0 and 100),
  last_active timestamptz,
  last_version text,
  sync_state text check(sync_state in ('ok','offline','error','conflict'))
);

create table rp17_private.beta_invites (
  token_hash bytea primary key,
  email text not null,
  expires timestamptz not null,
  redeemed timestamptz,
  created_by uuid
);
-- Contains only admission decisions. Rows share the lifecycle of the account.
create table rp17_private.beta_admissions (
  id uuid primary key references auth.users(id) on delete cascade deferrable initially deferred,
  mode text not null,
  registered_at timestamptz not null default now()
);
create table rp17_private.beta_audit (
  id bigint generated always as identity primary key,
  actor uuid,
  subject uuid,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create table rp17_private.beta_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check(category in ('error','idea','club','venue','result','game','sync','other')),
  message text not null check(length(message) between 5 and 3000),
  diagnostic jsonb not null default '{}'::jsonb,
  screenshot text,
  state text not null default 'new' check(state in ('new','review','working','fixed','closed')),
  reply text not null default '' check(length(reply)<=2000),
  created_at timestamptz not null default now()
);
create index rp17_beta_feedback_user on rp17_private.beta_feedback(user_id,created_at desc);
create table rp17_private.beta_deletion (
  id uuid primary key references auth.users(id) on delete cascade,
  requested_at timestamptz not null default now(),
  requested_by uuid not null,
  prepared_at timestamptz
);

alter table rp17_private.beta_settings enable row level security;
alter table rp17_private.beta_users enable row level security;
alter table rp17_private.beta_invites enable row level security;
alter table rp17_private.beta_admissions enable row level security;
alter table rp17_private.beta_audit enable row level security;
alter table rp17_private.beta_feedback enable row level security;
alter table rp17_private.beta_deletion enable row level security;
revoke all on all tables in schema rp17_private from public, anon, authenticated;

create function rp17_private.beta_role(p_id uuid)
returns text language sql stable security definer set search_path='' as $$
 select case when u.role::text='admin' then 'admin' else coalesce(b.role,'referee') end
 from public.rp_users u left join rp17_private.beta_users b on b.id=u.id where u.id=p_id
$$;

create or replace function rp17_private.active_admin()
returns boolean language sql stable security definer set search_path='' as $$
 select rp17_private.active_user() and coalesce(rp17_private.beta_role(auth.uid())='admin',false)
$$;

create function rp17_private.beta_permitted(p_id uuid,p_permission text)
returns boolean language sql stable security definer set search_path='' as $$
 select case when role='admin' then true else coalesce((permissions->>p_permission)::boolean,
   p_permission in ('coaching','statistics','excelImport') or role='beta' and p_permission in ('beta','diagnostics','extendedRequests')) end
 from (select rp17_private.beta_role(p_id) as role,coalesce((select permissions from rp17_private.beta_users where id=p_id),'{}') as permissions) row
$$;

create or replace function public.rp17_profile()
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',u.id,'role',rp17_private.beta_role(u.id),'status',u.status::text,
  'betaSchema',1,'manualLimit',coalesce(b.manual_limit,(s.manual_policy->rp17_private.beta_role(u.id)->>'limit')::int),
  'manualInterval',coalesce(b.manual_interval,(s.manual_policy->rp17_private.beta_role(u.id)->>'interval')::int),
  'permissions',(select jsonb_object_agg(key,rp17_private.beta_permitted(u.id,key))
    from unnest(array['coaching','statistics','excelImport','beta','extendedRequests','diagnostics']) key))
 from public.rp_users u left join rp17_private.beta_users b on b.id=u.id cross join rp17_private.beta_settings s where s.singleton and u.id=auth.uid()
$$;

create function public.rp17_beta_public()
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('registration',case when operator_ready then registration else 'closed' end,'legal',legal)
 from rp17_private.beta_settings where singleton
$$;

create function rp17_private.beta_signup()
returns trigger language plpgsql security definer set search_path='' as $$
declare s rp17_private.beta_settings%rowtype;
declare invite text := new.raw_user_meta_data->>'refpro_invite';
begin
  select * into s from rp17_private.beta_settings where singleton for update;
  if not s.operator_ready or s.registration='closed' or new.email is null then
    raise exception 'RefPro: Die Registrierung ist geschlossen.' using errcode='42501';
  end if;
  if (select count(*) from rp17_private.beta_admissions where registered_at >= date_trunc('day',now(),'UTC')) >= s.daily_signups then
    raise exception 'RefPro: Heute sind keine weiteren Registrierungen möglich.';
  end if;
  if s.registration='invite' then
    if invite is null or length(invite) <> 64 then raise exception 'RefPro: Die Einladung ist ungültig.'; end if;
    update rp17_private.beta_invites set redeemed=now()
      where token_hash=sha256(convert_to(invite,'UTF8')) and email=lower(trim(new.email)) and redeemed is null and expires>now();
    if not found then raise exception 'RefPro: Die Einladung ist ungültig.'; end if;
  end if;
  new.raw_user_meta_data := coalesce(new.raw_user_meta_data,'{}')-'refpro_invite';
  insert into rp17_private.beta_admissions(id,mode) values(new.id,s.registration);
  return new;
end $$;
create trigger rp17_beta_before_signup before insert on auth.users
 for each row execute function rp17_private.beta_signup();

create function rp17_private.beta_signup_profile()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from rp17_private.beta_admissions where id=new.id) then
    new.role := 'referee';
    new.status := 'pending';
  end if;
  return new;
end $$;
create trigger rp17_beta_new_profile before insert on public.rp_users
 for each row execute function rp17_private.beta_signup_profile();

create function rp17_private.beta_ensure_profile()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.rp_users(id,email,role,status)
 values(new.id,new.email,'referee','pending') on conflict(id) do nothing;
 return new;
end $$;
create trigger zz_rp17_beta_ensure_profile after insert on auth.users
 for each row execute function rp17_private.beta_ensure_profile();

create function rp17_private.beta_activate_verified()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.email_confirmed_at is null and new.email_confirmed_at is not null and auth.uid() is null and
   exists(select 1 from rp17_private.beta_admissions where id=new.id and mode in ('invite','public')) then
    update public.rp_users set status='active' where id=new.id and status::text='pending';
  end if;
  return new;
end $$;
create trigger rp17_beta_verify_email after update of email_confirmed_at on auth.users
 for each row execute function rp17_private.beta_activate_verified();

create function public.rp17_beta_settings(p_registration text,p_legal jsonb,p_daily_signups integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ready boolean;
begin
  if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
  if p_registration is null or p_registration not in ('closed','manual','invite','public') or
   p_daily_signups is null or p_daily_signups not between 1 and 50 or jsonb_typeof(p_legal) is distinct from 'object' or
   jsonb_typeof(p_legal->'imprint') is distinct from 'string' or jsonb_typeof(p_legal->'privacy') is distinct from 'string' or
   jsonb_typeof(p_legal->'contact') is distinct from 'string' or jsonb_typeof(p_legal->'beta') is distinct from 'string' or
   length(p_legal::text)>24000 or (p_legal-array['imprint','privacy','contact','beta'])<>'{}'::jsonb then
    raise exception 'RefPro: Ungültige Einstellungen.' using errcode='22023';
  end if;
  select operator_ready into ready from rp17_private.beta_settings where singleton for update;
  if p_registration<>'closed' and (not ready or length(trim(p_legal->>'imprint'))<5 or
    length(trim(p_legal->>'privacy'))<5 or length(trim(p_legal->>'beta'))<5 or length(trim(p_legal->>'contact'))<5) then
    raise exception 'RefPro: Registrierung erst nach technischer und rechtlicher Freigabe öffnen.' using errcode='22023';
  end if;
  update rp17_private.beta_settings set registration=p_registration,legal=p_legal,daily_signups=p_daily_signups where singleton;
  insert into rp17_private.beta_audit(actor,action,detail) values(auth.uid(),'registration',jsonb_build_object('mode',p_registration));
  return public.rp17_beta_public();
end $$;

create function public.rp17_beta_limits(p_limits jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare role text;
begin
 if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
 if jsonb_typeof(p_limits) is distinct from 'object' or (p_limits-array['referee','beta','admin'])<>'{}'::jsonb then
   raise exception 'RefPro: Ungültige Abrufregeln.' using errcode='22023'; end if;
 foreach role in array array['referee','beta','admin'] loop
   if jsonb_typeof(p_limits->role) is distinct from 'object' or (p_limits->role-array['limit','interval'])<>'{}'::jsonb or
    coalesce(p_limits->role->>'limit','') !~ '^[0-9]{1,2}$' or coalesce(p_limits->role->>'interval','') !~ '^[0-9]{1,4}$' then
      raise exception 'RefPro: Ungültige Abrufregeln.' using errcode='22023'; end if;
   if (p_limits->role->>'limit')::int not between 0 and 30 or (p_limits->role->>'interval')::int not between 30 and 3600 then
    raise exception 'RefPro: Abrufregeln liegen außerhalb der Sicherheitsgrenzen.' using errcode='22023'; end if;
 end loop;
 update rp17_private.beta_settings set manual_policy=p_limits where singleton;
 insert into rp17_private.beta_audit(actor,action,detail) values(auth.uid(),'manual_policy',p_limits);
end $$;

create function public.rp17_beta_invite(p_email text)
returns text language plpgsql security definer set search_path='' as $$
declare token text := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
begin
  if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
  if p_email is null or length(p_email)>254 or p_email !~ '^[^ @]+@[^ @]+[.][^ @]+$' then
    raise exception 'RefPro: Ungültige E-Mail-Adresse.';
  end if;
  insert into rp17_private.beta_invites(token_hash,email,expires,created_by)
    values(sha256(convert_to(token,'UTF8')),lower(trim(p_email)),now()+interval '7 days',auth.uid());
  insert into rp17_private.beta_audit(actor,action) values(auth.uid(),'invite');
  return token;
end $$;

create or replace function rp17_private.guard_profile_changes()
returns trigger language plpgsql security definer set search_path='' as $$
declare caller uuid := auth.uid();
begin
 if (caller is null and current_setting('role', true) in ('anon','authenticated')) or
  (caller is not null and (new.id is distinct from old.id or new.role is distinct from old.role or
   (new.status is distinct from old.status and
    (old.id=caller or old.role::text='admin' or not rp17_private.active_admin() or
     (new.status::text<>'blocked' and exists(select 1 from rp17_private.beta_deletion d where d.id=old.id)) or
     new.status::text='active' and not exists(select 1 from auth.users a where a.id=old.id and a.email_confirmed_at is not null))))) then
    raise exception 'RefPro: Zugriff verweigert.' using errcode='42501';
 end if;
 if new.status is distinct from old.status and caller is not null then
   insert into rp17_private.beta_audit(actor,subject,action,detail) values(caller,old.id,'status_changed',
     jsonb_build_object('status',new.status::text));
 end if;
 return new;
end $$;

create function public.rp17_beta_user(p_user uuid,p_role text,p_status text,p_permissions jsonb,p_limit integer,p_interval integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare target public.rp_users%rowtype;
begin
  perform pg_advisory_xact_lock(170002);
  if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
  if p_user is null or p_user=auth.uid() or p_role is null or p_role not in ('admin','beta','referee') or
    p_status is null or p_status not in ('active','blocked','pending') or (p_limit is not null and p_limit not between 0 and 30) or
    (p_interval is not null and p_interval not between 30 and 3600) or jsonb_typeof(p_permissions) is distinct from 'object' then
    raise exception 'RefPro: Ungültige Kontoänderung.' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_each(p_permissions) e where e.key not in
    ('coaching','statistics','excelImport','beta','extendedRequests','diagnostics') or jsonb_typeof(e.value)<>'boolean') then
    raise exception 'RefPro: Ungültige Berechtigung.' using errcode='22023';
  end if;
  select * into target from public.rp_users where id=p_user for update;
  -- The original administrator remains protected, so a valid active administrator always remains.
  if not found or target.role::text='admin' or exists(select 1 from rp17_private.beta_deletion where id=p_user) then
    raise exception 'RefPro: Dieses Konto ist geschützt.' using errcode='42501';
  end if;
  if p_status='active' and not exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null) then
    raise exception 'RefPro: Dieses Konto hat die E-Mail-Adresse noch nicht bestätigt.' using errcode='22023';
  end if;
  if p_status='active' then update public.rp_users set status='active' where id=p_user;
  elsif p_status='blocked' then update public.rp_users set status='blocked' where id=p_user;
  else update public.rp_users set status='pending' where id=p_user;
  end if;
  insert into rp17_private.beta_users(id,role,permissions,manual_limit,manual_interval)
   values(p_user,p_role,p_permissions,p_limit,p_interval)
   on conflict(id) do update set role=excluded.role,permissions=excluded.permissions,manual_limit=excluded.manual_limit,manual_interval=excluded.manual_interval;
  insert into rp17_private.beta_audit(actor,subject,action,detail)
    values(auth.uid(),p_user,'account_changed',jsonb_build_object('role',p_role,'status',p_status,'permissions',p_permissions,'limit',p_limit,'interval',p_interval));
  return true;
end $$;

create or replace function public.rp17_admin_set_status(p_user uuid,p_status text)
returns boolean language sql security definer set search_path='' as $$
 select public.rp17_beta_user(p_user,coalesce(b.role,'referee'),p_status,coalesce(b.permissions,'{}'),b.manual_limit,b.manual_interval)
 from (select p_user id) i left join rp17_private.beta_users b on b.id=i.id
$$;

create or replace function public.rp17_admin_users(p_after uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(to_jsonb(row) order by row.id) from (
  select u.id,u.email,coalesce(nullif(w.snapshot#>>'{db,profile,name}',''),u.display_name) as display_name,
    u.status::text,rp17_private.beta_role(u.id) as role,(u.role::text='admin') as protected,u.created_at,a.last_sign_in_at,b.last_active,b.last_version,b.sync_state,
    coalesce(b.permissions,'{}') as permissions,b.manual_limit,b.manual_interval,b.storage_mib,
    case when jsonb_typeof(w.snapshot#>'{db,games}')='array' then jsonb_array_length(w.snapshot#>'{db,games}') else 0 end as games,
    (select coalesce(sum((o.metadata->>'size')::bigint),0) from storage.objects o where bucket_id='rp-documents' and name like u.id::text||'/%'
      and o.metadata->>'size' ~ '^[0-9]{1,14}$') as bytes,d.requested_at as deletion_requested
  from public.rp_users u join auth.users a on a.id=u.id left join rp17_private.beta_users b on b.id=u.id
    left join rp17_private.workspaces w on w.user_id=u.id left join rp17_private.beta_deletion d on d.id=u.id
  where p_after is null or u.id>p_after order by u.id limit 100
 ) row),'[]'::jsonb);
end $$;

-- Keep headroom under the free-tier object storage quota. The owner guard and
-- immutable hash-addressed objects remain in force alongside this policy.
create function rp17_private.beta_storage_within_limit(p_metadata jsonb)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare uid uuid := auth.uid();
declare size_bytes bigint;
declare account_cap integer;
declare total_bytes bigint;
declare account_bytes bigint;
begin
 if not (select operator_ready from rp17_private.beta_settings where singleton) then return true; end if;
 if uid is null or coalesce(p_metadata->>'size','') !~ '^[0-9]{1,14}$' then return false; end if;
 size_bytes := (p_metadata->>'size')::bigint;
 select coalesce((select storage_mib from rp17_private.beta_users where id=uid),25) into account_cap;
 perform pg_advisory_xact_lock(170003);
 select coalesce(sum(bytes),0),coalesce(sum(bytes) filter(where name like uid::text||'/%'),0)
  into total_bytes,account_bytes
  from (select name,case when metadata->>'size' ~ '^[0-9]{1,14}$' then (metadata->>'size')::bigint else 0 end as bytes
    from storage.objects where bucket_id='rp-documents') files;
 return total_bytes+size_bytes <= 750*1048576::bigint and account_bytes+size_bytes <= account_cap*1048576::bigint;
end $$;
revoke all on function rp17_private.beta_storage_within_limit(jsonb) from public,anon,authenticated;
grant execute on function rp17_private.beta_storage_within_limit(jsonb) to authenticated;
create policy rp17_beta_storage_limit on storage.objects as restrictive for insert to authenticated
  with check(bucket_id<>'rp-documents' or rp17_private.beta_storage_within_limit(metadata));

create function public.rp17_beta_storage_cap(p_user uuid,p_mib integer)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not rp17_private.active_admin() or rp17_private.beta_role(p_user) is null then
   raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
 if p_mib is not null and p_mib not between 0 and 100 then raise exception 'RefPro: Ungültiges Speicherlimit.' using errcode='22023'; end if;
 insert into rp17_private.beta_users(id,storage_mib) values(p_user,p_mib)
   on conflict(id) do update set storage_mib=excluded.storage_mib;
 insert into rp17_private.beta_audit(actor,subject,action,detail) values(auth.uid(),p_user,'storage_cap',jsonb_build_object('mib',p_mib));
end $$;
revoke all on function public.rp17_beta_storage_cap(uuid,integer) from public,anon,authenticated;
grant execute on function public.rp17_beta_storage_cap(uuid,integer) to authenticated;

create function public.rp17_beta_overview()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
 return jsonb_build_object(
   'accounts',(select jsonb_build_object('total',count(*),'active',count(*) filter(where status::text='active'),
     'pending',count(*) filter(where status::text='pending'),'blocked',count(*) filter(where status::text='blocked'),
     'new',count(*) filter(where created_at>=now()-interval '7 days')) from public.rp_users),
   'roles',(select jsonb_object_agg(role,n) from (select rp17_private.beta_role(id) role,count(*) n from public.rp_users group by 1) r),
   'feedback',(select count(*) from rp17_private.beta_feedback where state not in ('fixed','closed')),
   'deletions',(select count(*) from rp17_private.beta_deletion),
   'syncIssues',(select count(*) from rp17_private.beta_users where last_active>=now()-interval '1 day' and sync_state in ('error','conflict')),
   'operatorReady',(select operator_ready from rp17_private.beta_settings where singleton),
   'dailySignups',(select daily_signups from rp17_private.beta_settings where singleton),
   'manualPolicy',(select manual_policy from rp17_private.beta_settings where singleton),
   'registration',public.rp17_beta_public(),
   'audit',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc),'[]') from
     (select id,actor,subject,action,created_at from rp17_private.beta_audit order by id desc limit 25) x));
end $$;

create function public.rp17_beta_activity(p_version text,p_state text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not rp17_private.active_user() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
 if p_version is null or p_version !~ '^0[.]17([.][0-9]{1,3})?(-beta[.][0-9]{1,3})?$' or
    p_state is null or p_state not in ('ok','offline','error','conflict') then return; end if;
 insert into rp17_private.beta_users(id,last_active,last_version,sync_state)
   values(auth.uid(),now(),p_version,p_state) on conflict(id) do update
   set last_active=excluded.last_active,last_version=excluded.last_version,sync_state=excluded.sync_state
   where beta_users.last_active is null or beta_users.last_active<now()-interval '15 minutes' or
     beta_users.last_active<now()-interval '1 minute' and
       (beta_users.sync_state is distinct from excluded.sync_state or beta_users.last_version is distinct from excluded.last_version);
end $$;

create function public.rp17_beta_deletion(p_user uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare target uuid := coalesce(p_user,auth.uid());
begin
 perform pg_advisory_xact_lock(170002);
 if not rp17_private.active_user() or (target<>auth.uid() and not rp17_private.active_admin()) or
   coalesce(rp17_private.beta_role(target),'admin')='admin' then
   raise exception 'RefPro: Dieses Konto ist geschützt.' using errcode='42501';
 end if;
 insert into rp17_private.beta_deletion(id,requested_by) values(target,auth.uid()) on conflict do nothing;
 if found then insert into rp17_private.beta_audit(actor,subject,action) values(auth.uid(),target,'deletion_requested'); end if;
end $$;

-- Only a checked administrative request may freeze an account for cleanup.
create function public.rp17_beta_prepare_deletion(p_user uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(170002);
 if not rp17_private.active_admin() or coalesce(rp17_private.beta_role(p_user),'admin')='admin' or
    not exists(select 1 from rp17_private.beta_deletion d where d.id=p_user) then
   raise exception 'RefPro: Kein freigegebener Löschantrag.' using errcode='42501';
 end if;
 update public.rp_users set status='blocked' where id=p_user and status::text<>'blocked';
 update rp17_private.beta_deletion set prepared_at=coalesce(prepared_at,now()) where id=p_user;
end $$;

create function public.rp17_beta_deletion_files(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if coalesce(rp17_private.beta_role(p_user),'admin')='admin' or not exists(
   select 1 from rp17_private.beta_deletion d join public.rp_users u on u.id=d.id
    where d.id=p_user and d.prepared_at is not null and u.status::text='blocked') then
   raise exception 'RefPro: Kein freigegebener Löschantrag.' using errcode='42501';
 end if;
 return (select coalesce(jsonb_agg(name),'[]') from (
   select name from storage.objects where bucket_id='rp-documents' and name like p_user::text||'/%' order by name limit 100
 ) batch);
end $$;

create function public.rp17_beta_finish_deletion(p_user uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(170002);
 if not exists(select 1 from auth.users where id=p_user) then return true; end if;
 if jsonb_array_length(public.rp17_beta_deletion_files(p_user))>0 then return false; end if;
 delete from public.rp_records where user_id=p_user;
 delete from rp17_private.beta_invites where created_by=p_user or email=lower((select email from auth.users where id=p_user));
 delete from rp17_private.beta_audit where actor=p_user or subject=p_user;
 delete from public.rp_users where id=p_user;
 delete from auth.users where id=p_user;
 insert into rp17_private.beta_audit(action) values('deletion_completed');
 return true;
end $$;
revoke all on function public.rp17_beta_prepare_deletion(uuid),public.rp17_beta_deletion_files(uuid),
 public.rp17_beta_finish_deletion(uuid) from public,anon,authenticated;
grant execute on function public.rp17_beta_prepare_deletion(uuid) to authenticated;
grant execute on function public.rp17_beta_deletion_files(uuid),public.rp17_beta_finish_deletion(uuid) to service_role;

create function public.rp17_beta_feedback_send(p_category text,p_message text,p_diagnostic jsonb,p_screenshot text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare ticket uuid;
begin
 if not rp17_private.active_user() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,170002));
 if (select count(*) from rp17_private.beta_feedback where user_id=auth.uid() and created_at>=now()-interval '24 hours')>=8 then
   raise exception 'RefPro: Heute sind keine weiteren Meldungen möglich.';
 end if;
 if jsonb_typeof(p_diagnostic) is distinct from 'object' or
   exists(select 1 from jsonb_each(p_diagnostic) e where e.key not in ('version','platform','browser','time','area','code') or
     jsonb_typeof(e.value)<>'string' or length(e.value#>>'{}')>80) or
   (p_screenshot is not null and (length(p_screenshot)>300000 or p_screenshot !~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$')) then
    raise exception 'RefPro: Ungültige Meldungsdaten.' using errcode='22023';
 end if;
 -- Bound aggregate attachment usage independently of private Storage.
 perform pg_advisory_xact_lock(170004);
 if (select count(*) from rp17_private.beta_feedback where created_at>=now()-interval '24 hours')>=150 then
   raise exception 'RefPro: Heute sind keine weiteren Meldungen möglich.';
 end if;
 if p_screenshot is not null and
   (select coalesce(sum(octet_length(screenshot)),0) from rp17_private.beta_feedback where screenshot is not null) + octet_length(p_screenshot)>12582912 then
   raise exception 'RefPro: Der Speicher für Screenshots ist voll. Sende die Rückmeldung ohne Bild.';
 end if;
 insert into rp17_private.beta_feedback(user_id,category,message,diagnostic,screenshot)
   values(auth.uid(),p_category,trim(p_message),p_diagnostic,p_screenshot) returning id into ticket;
 return ticket;
end $$;

create function public.rp17_beta_feedback_list(p_admin boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not rp17_private.active_user() or (p_admin and not rp17_private.active_admin()) then
  raise exception 'RefPro: Zugriff verweigert.' using errcode='42501';
 end if;
 return (select coalesce(jsonb_agg(to_jsonb(row) order by row.created_at desc),'[]') from (
   select f.id,f.category,f.message,f.state,f.reply,f.created_at,f.diagnostic,
     case when p_admin then f.user_id end as user_id,case when p_admin then f.screenshot end as screenshot
   from rp17_private.beta_feedback f where p_admin or f.user_id=auth.uid() order by f.created_at desc limit 60
 ) row);
end $$;

create function public.rp17_beta_feedback_triage(p_id uuid,p_state text,p_reply text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
 update rp17_private.beta_feedback set state=p_state,reply=coalesce(trim(p_reply),'') where id=p_id;
 if not found then return false; end if;
 insert into rp17_private.beta_audit(actor,action,detail) values(auth.uid(),'feedback_changed',jsonb_build_object('ticket',p_id,'state',p_state));
 return true;
end $$;

create function rp17_private.beta_workspace_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare previous jsonb := case when tg_op='UPDATE' then old.snapshot else '{}' end;
begin
 if auth.uid() is null then return new; end if;
 if not rp17_private.beta_permitted(auth.uid(),'coaching') and
  coalesce(new.snapshot#>'{db,coaches}','[]') is distinct from coalesce(previous#>'{db,coaches}','[]') then
    raise exception 'RefPro: Coaching ist für dieses Konto deaktiviert.' using errcode='42501';
 end if;
 if not rp17_private.beta_permitted(auth.uid(),'excelImport') and
  (coalesce(new.snapshot#>'{db,historyImports17}','[]') is distinct from coalesce(previous#>'{db,historyImports17}','[]') or
    exists(select 1 from jsonb_array_elements(coalesce(new.snapshot#>'{db,games}','[]')) entry
      where entry ? 'historyImport17' and not exists(select 1 from jsonb_array_elements(coalesce(previous#>'{db,games}','[]')) old_entry
        where old_entry->>'id'=entry->>'id' and old_entry->'historyImport17'=entry->'historyImport17'))) then
    raise exception 'RefPro: Tabellenimporte sind für dieses Konto deaktiviert.' using errcode='42501';
 end if;
 return new;
end $$;
create trigger rp17_beta_guard_workspace before insert or update on rp17_private.workspaces
 for each row execute function rp17_private.beta_workspace_guard();

revoke all on function rp17_private.beta_role(uuid),rp17_private.beta_permitted(uuid,text),rp17_private.beta_signup(),
 rp17_private.beta_signup_profile(),rp17_private.beta_ensure_profile(),rp17_private.beta_activate_verified(),rp17_private.beta_workspace_guard() from public,anon,authenticated;
revoke all on function public.rp17_beta_public(),public.rp17_beta_settings(text,jsonb,integer),public.rp17_beta_limits(jsonb),public.rp17_beta_invite(text),
 public.rp17_beta_user(uuid,text,text,jsonb,integer,integer),public.rp17_beta_overview(),public.rp17_beta_activity(text,text),
 public.rp17_beta_deletion(uuid),public.rp17_beta_feedback_send(text,text,jsonb,text),
 public.rp17_beta_feedback_list(boolean),public.rp17_beta_feedback_triage(uuid,text,text) from public,anon,authenticated;
grant execute on function public.rp17_beta_public() to anon,authenticated;
grant execute on function public.rp17_beta_settings(text,jsonb,integer),public.rp17_beta_limits(jsonb),public.rp17_beta_invite(text),
 public.rp17_beta_user(uuid,text,text,jsonb,integer,integer),public.rp17_beta_overview(),public.rp17_beta_activity(text,text),
 public.rp17_beta_deletion(uuid),public.rp17_beta_feedback_send(text,text,jsonb,text),
 public.rp17_beta_feedback_list(boolean),public.rp17_beta_feedback_triage(uuid,text,text) to authenticated;
commit;
