-- RefPro 0.17. Run the entire file in the Supabase SQL Editor.
-- Set the bucket limit and MIME types in the Storage Dashboard first.
begin;
set local lock_timeout = '10s';

do $$
begin
  if to_regnamespace('rp17_private') is not null then
    raise exception 'RefPro 0.17: Das Schema rp17_private existiert bereits. Bitte zuerst die Prüfabfrage ausführen.';
  end if;
  if to_regclass('public.rp_users') is null or to_regclass('public.rp_records') is null
     or to_regclass('public.rp_content') is null then
    raise exception 'RefPro 0.17: Die bestehenden Tabellen rp_users, rp_records und rp_content fehlen.';
  end if;
  if exists (
    select 1
    from (values
      ('public.rp_users'::regclass, 'id'), ('public.rp_users'::regclass, 'email'),
      ('public.rp_users'::regclass, 'display_name'), ('public.rp_users'::regclass, 'created_at'),
      ('public.rp_users'::regclass, 'role'), ('public.rp_users'::regclass, 'status'),
      ('public.rp_records'::regclass, 'user_id')
    ) as required(relation, column_name)
    where not exists (
      select 1 from pg_attribute a where a.attrelid = required.relation
        and a.attname = required.column_name and a.attnum > 0 and not a.attisdropped
    )
  ) then
    raise exception 'RefPro 0.17: Mindestens eine benötigte Spalte in rp_users oder rp_records fehlt.';
  end if;
  if exists (
    select 1 from pg_class where oid in ('public.rp_users'::regclass, 'public.rp_records'::regclass, 'storage.objects'::regclass)
    and not relrowsecurity
  ) then
    raise exception 'RefPro 0.17: RLS muss auf rp_users, rp_records und storage.objects bereits aktiv sein.';
  end if;
  if not exists (
    select 1 from storage.buckets
    where id = 'rp-documents' and not public and file_size_limit >= 52428800
      and allowed_mime_types @> array[
        'application/pdf', 'application/json', 'application/octet-stream',
        'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif',
        'image/avif', 'image/bmp', 'image/tiff'
      ]::text[]
  ) then
    raise exception 'RefPro 0.17: rp-documents im Storage Dashboard auf privat, 50 MB und die MIME-Liste aus der Anleitung einstellen.';
  end if;
end;
$$;

create schema rp17_private;
revoke all on schema rp17_private from public, anon, authenticated;
grant usage on schema rp17_private to authenticated;

create function rp17_private.active_user()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.rp_users u where u.id = auth.uid() and u.status::text = 'active');
$$;
create function rp17_private.active_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.rp_users u where u.id = auth.uid()
                 and u.status::text = 'active' and u.role::text = 'admin');
$$;
revoke all on function rp17_private.active_user(), rp17_private.active_admin() from public, anon, authenticated;
grant execute on function rp17_private.active_user(), rp17_private.active_admin() to authenticated;

-- Add restrictions without changing the existing RLS flags, policies or grants.
create policy rp17_legacy_records_owner on public.rp_records as restrictive for all to authenticated
  using ((select rp17_private.active_user()) and user_id = (select auth.uid()))
  with check ((select rp17_private.active_user()) and user_id = (select auth.uid()));
create policy rp17_legacy_records_anon on public.rp_records as restrictive for all to anon
  using (false) with check (false);
create policy rp17_users_self on public.rp_users as restrictive for select to authenticated
  using (id = (select auth.uid()));
create policy rp17_users_anon on public.rp_users as restrictive for all to anon
  using (false) with check (false);
create policy rp17_users_no_insert on public.rp_users as restrictive for insert to authenticated
  with check (false);
create policy rp17_users_no_update on public.rp_users as restrictive for update to authenticated
  using (false) with check (false);
create policy rp17_users_no_delete on public.rp_users as restrictive for delete to authenticated
  using (false);

-- TRUNCATE does not pass through RLS.
create function rp17_private.guard_legacy_truncate()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if auth.uid() is not null or current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'RefPro: Zugriff verweigert.' using errcode = '42501';
  end if;
  return null;
end;
$$;
revoke all on function rp17_private.guard_legacy_truncate() from public, anon, authenticated;
create trigger rp17_guard_users_truncate before truncate on public.rp_users
  for each statement execute function rp17_private.guard_legacy_truncate();
create trigger rp17_guard_records_truncate before truncate on public.rp_records
  for each statement execute function rp17_private.guard_legacy_truncate();

create function rp17_private.guard_profile_changes()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare caller uuid := auth.uid();
begin
  if (caller is null and current_setting('role', true) in ('anon', 'authenticated'))
    or (caller is not null and (new.id is distinct from old.id or new.role is distinct from old.role
    or (new.status is distinct from old.status and (
      old.id = caller or old.role::text <> 'referee' or not rp17_private.active_admin()
    )))) then
    raise exception 'RefPro: Zugriff verweigert.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function rp17_private.guard_profile_changes() from public, anon, authenticated;
create trigger rp17_guard_profile_changes before update on public.rp_users
  for each row execute function rp17_private.guard_profile_changes();

-- Guard writes from legacy definer functions, too. Trusted maintenance without a user JWT still works.
create function rp17_private.guard_legacy_writes()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare caller uuid := auth.uid();
begin
  if (caller is null and current_setting('role', true) in ('anon', 'authenticated'))
    or (caller is not null and (
      not rp17_private.active_user()
      or (tg_op <> 'INSERT' and old.user_id is distinct from caller)
      or (tg_op <> 'DELETE' and new.user_id is distinct from caller)
    )) then
    raise exception 'RefPro: Zugriff verweigert.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function rp17_private.guard_legacy_writes() from public, anon, authenticated;
create trigger rp17_guard_legacy_writes before insert or update or delete on public.rp_records
  for each row execute function rp17_private.guard_legacy_writes();

create table rp17_private.workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null check (revision > 0),
  snapshot jsonb not null,
  updated_at timestamptz not null default now()
);
create table rp17_private.content (
  singleton boolean primary key default true check (singleton),
  revision bigint not null check (revision > 0),
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table rp17_private.workspaces enable row level security;
alter table rp17_private.content enable row level security;
revoke all on rp17_private.workspaces, rp17_private.content from public, anon, authenticated;

create function public.rp17_profile()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('id', u.id, 'role', u.role::text, 'status', u.status::text)
  from public.rp_users u where u.id = auth.uid();
$$;

create function public.rp17_pull()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare record_value jsonb;
begin
  if not rp17_private.active_user() then
    raise exception 'RefPro: Das Konto ist nicht freigeschaltet.' using errcode = '42501';
  end if;
  select jsonb_build_object('revision', revision, 'snapshot', snapshot, 'updatedAt', updated_at)
  into record_value from rp17_private.workspaces where user_id = auth.uid();
  return coalesce(record_value, '{"revision":0,"snapshot":null}'::jsonb);
end;
$$;

create function public.rp17_push(p_revision bigint, p_snapshot jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare next_revision bigint;
begin
  -- Serialize a write with a concurrent status change on this profile.
  perform 1 from public.rp_users where id = auth.uid() and status::text = 'active' for share;
  if not found then
    raise exception 'RefPro: Das Konto ist nicht freigeschaltet.' using errcode = '42501';
  end if;
  if p_revision is null or p_revision < 0 or p_snapshot is null
     or jsonb_typeof(p_snapshot->'db') is distinct from 'object'
     or jsonb_typeof(p_snapshot->'files') is distinct from 'object'
     or p_snapshot->'db'->'profile' ? 'routeKey'
     or octet_length(p_snapshot::text) > 8388608 then
    raise exception 'RefPro: Datensatz ungültig oder größer als 8 MB.' using errcode = '22023';
  end if;
  if p_revision = 0 then
    insert into rp17_private.workspaces(user_id, revision, snapshot)
    values (auth.uid(), 1, p_snapshot) on conflict (user_id) do nothing returning revision into next_revision;
  else
    update rp17_private.workspaces set revision = revision + 1, snapshot = p_snapshot, updated_at = now()
      where user_id = auth.uid() and revision = p_revision returning revision into next_revision;
  end if;
  return jsonb_build_object('conflict', next_revision is null, 'revision', next_revision);
end;
$$;

create function public.rp17_get_content()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare content_value jsonb;
begin
  if not rp17_private.active_user() then
    raise exception 'RefPro: Das Konto ist nicht freigeschaltet.' using errcode = '42501';
  end if;
  select jsonb_build_object('revision', revision, 'value', value, 'updatedAt', updated_at)
  into content_value from rp17_private.content where singleton;
  return coalesce(content_value, '{"revision":0,"value":null}'::jsonb);
end;
$$;

create function public.rp17_publish(p_revision bigint, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare next_revision bigint;
begin
  perform 1 from public.rp_users where id = auth.uid() and role::text = 'admin' and status::text = 'active' for share;
  if not found then
    raise exception 'RefPro: Administratorzugriff erforderlich.' using errcode = '42501';
  end if;
  if p_revision is null or p_revision < 0 or p_value is null or p_value->>'schema' is distinct from 'rp-content-15'
     or octet_length(p_value::text) > 1048576
     or exists (select 1 from unnest(array['rules','fees','venues','leagues','messages','results']) k
                where jsonb_typeof(p_value->k) is distinct from 'array') then
    raise exception 'RefPro: Ungültige Inhalte oder größer als 1 MB.' using errcode = '22023';
  end if;
  if p_revision = 0 then
    insert into rp17_private.content(revision, value) values (1, p_value)
      on conflict (singleton) do nothing returning revision into next_revision;
  else
    update rp17_private.content set revision = revision + 1, value = p_value, updated_at = now()
      where singleton and revision = p_revision returning revision into next_revision;
  end if;
  return jsonb_build_object('conflict', next_revision is null, 'revision', next_revision);
end;
$$;

create function public.rp17_admin_users(p_after uuid default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare rows jsonb;
begin
  if not rp17_private.active_admin() then
    raise exception 'RefPro: Administratorzugriff erforderlich.' using errcode = '42501';
  end if;
  select jsonb_agg(to_jsonb(row) order by row.id) into rows from (
    select u.id, u.email, u.display_name, u.role::text, u.status::text, u.created_at
    from public.rp_users u where p_after is null or u.id > p_after order by u.id limit 100
  ) row;
  return coalesce(rows, '[]'::jsonb);
end;
$$;

create function public.rp17_admin_set_status(p_user uuid, p_status text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.rp_users where id = auth.uid() and role::text = 'admin' and status::text = 'active' for share;
  if not found then
    raise exception 'RefPro: Administratorzugriff erforderlich.' using errcode = '42501';
  end if;
  if p_user is null or p_user = auth.uid() or p_status is null or p_status not in ('active', 'blocked') then
    raise exception 'RefPro: Ungültige Statusänderung.' using errcode = '22023';
  end if;
  if p_status = 'active' then
    update public.rp_users set status = 'active' where id = p_user and role::text = 'referee';
  else
    update public.rp_users set status = 'blocked' where id = p_user and role::text = 'referee';
  end if;
  return found;
end;
$$;

create function public.rp17_admin_status()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not rp17_private.active_admin() then
    raise exception 'RefPro: Administratorzugriff erforderlich.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'users', (select count(*) from public.rp_users),
    'documents', (select count(*) from storage.objects where bucket_id = 'rp-documents'),
    'bytes', (select coalesce(sum((metadata->>'size')::bigint), 0)
              from storage.objects where bucket_id = 'rp-documents' and metadata->>'size' ~ '^[0-9]{1,14}$'),
    'checkedAt', now()
  );
end;
$$;

revoke all on function public.rp17_profile(), public.rp17_pull(), public.rp17_push(bigint,jsonb),
  public.rp17_get_content(), public.rp17_publish(bigint,jsonb), public.rp17_admin_users(uuid),
  public.rp17_admin_set_status(uuid,text), public.rp17_admin_status() from public, anon, authenticated;
grant execute on function public.rp17_profile(), public.rp17_pull(), public.rp17_push(bigint,jsonb),
  public.rp17_get_content(), public.rp17_publish(bigint,jsonb), public.rp17_admin_users(uuid),
  public.rp17_admin_set_status(uuid,text), public.rp17_admin_status() to authenticated;

-- The app uses authenticated downloads. Objects remain immutable for safe retries.
create policy rp17_doc_owner_guard on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'rp-documents' or
    ((select rp17_private.active_user()) and (storage.foldername(name))[1] = (select auth.uid())::text))
  with check (bucket_id <> 'rp-documents' or
    ((select rp17_private.active_user()) and (storage.foldername(name))[1] = (select auth.uid())::text));
create policy rp17_doc_anonymous_guard on storage.objects as restrictive for all to anon
  using (bucket_id <> 'rp-documents') with check (bucket_id <> 'rp-documents');
create policy rp17_doc_read on storage.objects for select to authenticated
  using (bucket_id = 'rp-documents' and (select rp17_private.active_user())
    and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy rp17_doc_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'rp-documents' and (select rp17_private.active_user())
    and name ~ ('^' || (select auth.uid())::text || '/v17/[a-f0-9]{64}$'));
create policy rp17_doc_immutable_update on storage.objects as restrictive for update to authenticated
  using (bucket_id <> 'rp-documents' or name !~ '/v17/')
  with check (bucket_id <> 'rp-documents' or name !~ '/v17/');
create policy rp17_doc_immutable_delete on storage.objects as restrictive for delete to authenticated
  using (bucket_id <> 'rp-documents' or name !~ '/v17/');

commit;
