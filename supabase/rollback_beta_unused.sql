-- Only for an unused beta layer. Once admissions, permissions, tickets or deletion requests
-- exist, close registration and roll back the frontend while retaining these tables.
begin;
lock table auth.users, rp17_private.beta_settings in access exclusive mode;
do $$
begin
 if exists(select 1 from rp17_private.beta_admissions)
   or exists(select 1 from rp17_private.beta_invites)
   or exists(select 1 from rp17_private.beta_users)
   or exists(select 1 from rp17_private.beta_feedback)
   or exists(select 1 from rp17_private.beta_deletion)
   or exists(select 1 from rp17_private.beta_audit) then
    raise exception 'RefPro: Beta-Daten sind vorhanden. Registrierung schließen und Beta-Tabellen erhalten.';
 end if;
end $$;

drop policy rp17_beta_storage_limit on storage.objects;
drop trigger rp17_beta_before_signup on auth.users;
drop trigger zz_rp17_beta_ensure_profile on auth.users;
drop trigger rp17_beta_verify_email on auth.users;
drop trigger rp17_beta_new_profile on public.rp_users;
drop trigger rp17_beta_guard_workspace on rp17_private.workspaces;

create or replace function rp17_private.active_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.rp_users u where u.id = auth.uid()
                 and u.status::text = 'active' and u.role::text = 'admin');
$$;

create or replace function rp17_private.guard_profile_changes()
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

create or replace function public.rp17_profile()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('id', u.id, 'role', u.role::text, 'status', u.status::text)
  from public.rp_users u where u.id = auth.uid();
$$;

create or replace function public.rp17_admin_users(p_after uuid default null)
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

create or replace function public.rp17_admin_set_status(p_user uuid, p_status text)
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

drop function if exists public.rp17_beta_invites(),public.rp17_beta_revoke_invite(uuid),
 public.rp17_beta_pilot_settings(text,jsonb,integer,integer);
drop function public.rp17_beta_public(),public.rp17_beta_settings(text,jsonb,integer),public.rp17_beta_limits(jsonb),
 public.rp17_beta_invite(text),public.rp17_beta_user(uuid,text,text,jsonb,integer,integer),
 public.rp17_beta_storage_cap(uuid,integer),public.rp17_beta_overview(),public.rp17_beta_activity(text,text),
 public.rp17_beta_deletion(uuid),public.rp17_beta_prepare_deletion(uuid),public.rp17_beta_deletion_files(uuid),
 public.rp17_beta_finish_deletion(uuid),public.rp17_beta_feedback_send(text,text,jsonb,text),
 public.rp17_beta_feedback_list(boolean),public.rp17_beta_feedback_triage(uuid,text,text);
drop function rp17_private.beta_role(uuid),rp17_private.beta_permitted(uuid,text),rp17_private.beta_signup(),
 rp17_private.beta_signup_profile(),rp17_private.beta_ensure_profile(),rp17_private.beta_activate_verified(),
 rp17_private.beta_workspace_guard(),rp17_private.beta_storage_within_limit(jsonb);
drop table rp17_private.beta_settings,rp17_private.beta_users,rp17_private.beta_invites,rp17_private.beta_admissions,
 rp17_private.beta_audit,rp17_private.beta_feedback,rp17_private.beta_deletion;
commit;
