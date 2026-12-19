begin;

alter table rp17_private.beta_settings add column invite_limit integer not null default 2
  check(invite_limit between 0 and 50);
alter table rp17_private.beta_invites add column id uuid not null default gen_random_uuid() unique,
  add column revoked timestamptz;

create function public.rp17_beta_pilot_settings(p_registration text,p_legal jsonb,p_daily_signups integer,p_invite_limit integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_invite_limit is null or p_invite_limit not between 0 and 50 then
    raise exception 'RefPro: Die Zahl der Pilotplätze muss zwischen 0 und 50 liegen.' using errcode='22023';
  end if;
  perform public.rp17_beta_settings(p_registration,p_legal,p_daily_signups);
  update rp17_private.beta_settings set invite_limit=p_invite_limit where singleton;
end $$;

create or replace function rp17_private.beta_signup()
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
    if invite is null or invite !~ '^[0-9a-f]{64}$' then raise exception 'RefPro: Die Einladung ist ungültig.'; end if;
    if (select count(*) from rp17_private.beta_admissions where mode='invite') >= s.invite_limit then
      raise exception 'RefPro: Alle Pilotplätze sind belegt.';
    end if;
    update rp17_private.beta_invites set redeemed=now()
    where token_hash=sha256(convert_to(invite,'UTF8')) and email=lower(trim(new.email))
      and redeemed is null and revoked is null and expires>now();
    if not found then raise exception 'RefPro: Die Einladung ist ungültig.'; end if;
  end if;
  new.raw_user_meta_data := coalesce(new.raw_user_meta_data,'{}')-'refpro_invite';
  insert into rp17_private.beta_admissions(id,mode) values(new.id,s.registration);
  return new;
end $$;

create or replace function rp17_private.beta_ensure_profile()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.rp_users(id,email,role,status)
  values(new.id,new.email,'referee','pending') on conflict(id) do nothing;
  if exists(select 1 from rp17_private.beta_admissions where id=new.id and mode='invite') then
    insert into rp17_private.beta_users(id,role) values(new.id,'beta') on conflict(id) do nothing;
  end if;
  return new;
end $$;

create or replace function rp17_private.beta_activate_verified()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.email_confirmed_at is null and new.email_confirmed_at is not null and auth.uid() is null and
    exists(select 1 from rp17_private.beta_admissions where id=new.id and mode='public') then
    update public.rp_users set status='active' where id=new.id and status::text='pending';
  end if;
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
  if not s.operator_ready or s.registration<>'invite' then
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

create function public.rp17_beta_invites()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
  return jsonb_build_object('limit',(select invite_limit from rp17_private.beta_settings where singleton),
    'admitted',(select count(*) from rp17_private.beta_admissions where mode='invite'),
    'pending',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'email',email,'expires',expires) order by expires,id),'[]')
      from rp17_private.beta_invites where revoked is null and redeemed is null and expires>now()));
end $$;

create function public.rp17_beta_revoke_invite(p_invite uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
  perform 1 from rp17_private.beta_settings where singleton for update;
  update rp17_private.beta_invites set revoked=now() where id=p_invite and redeemed is null and revoked is null and expires>now();
  if not found then return false; end if;
  insert into rp17_private.beta_audit(actor,action) values(auth.uid(),'invite_revoked');
  return true;
end $$;

revoke all on function public.rp17_beta_pilot_settings(text,jsonb,integer,integer),
  public.rp17_beta_invites(),public.rp17_beta_revoke_invite(uuid) from public,anon,authenticated;
grant execute on function public.rp17_beta_pilot_settings(text,jsonb,integer,integer),
  public.rp17_beta_invites(),public.rp17_beta_revoke_invite(uuid) to authenticated;
commit;
