begin;

-- Keep admission history independent from the personal invitation record.
create function rp17_private.beta_pilot_admitted()
returns bigint language sql stable set search_path = '' as $$
  select count(*)
  from rp17_private.beta_admissions a join auth.users u on u.id=a.id
  where a.mode='invite' and rp17_private.beta_role(a.id) is distinct from 'admin'
    and lower(coalesce(u.email,'')) !~ '[.]invalid$'
$$;
revoke all on function rp17_private.beta_pilot_admitted() from public, anon, authenticated;

alter table rp17_private.beta_feedback add column closed_at timestamptz;
-- Earlier terminal tickets have no reliable completion timestamp. Start their retention clock at rollout.
update rp17_private.beta_feedback set closed_at=now() where state in ('fixed','closed');

create function rp17_private.beta_feedback_closed_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.state not in ('fixed','closed') then
    new.closed_at := null;
  elsif old.state not in ('fixed','closed') then
    new.closed_at := now();
  end if;
  return new;
end $$;
revoke all on function rp17_private.beta_feedback_closed_at() from public, anon, authenticated;
create trigger rp17_beta_feedback_closed_at before update of state on rp17_private.beta_feedback
for each row execute function rp17_private.beta_feedback_closed_at();

create index rp17_beta_invite_retention on rp17_private.beta_invites ((coalesce(redeemed,revoked,expires)));
create index rp17_beta_feedback_retention on rp17_private.beta_feedback (closed_at) where closed_at is not null;
create index rp17_beta_audit_retention on rp17_private.beta_audit (created_at);

create function public.rp17_beta_apply_retention()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare invitations integer;
declare feedback integer;
declare audit integer;
begin
  delete from rp17_private.beta_invites where token_hash in (
    select token_hash from rp17_private.beta_invites
    where coalesce(redeemed,revoked,expires)<=now()-interval '30 days'
    order by coalesce(redeemed,revoked,expires) limit 250 for update skip locked
  );
  get diagnostics invitations=row_count;

  delete from rp17_private.beta_feedback where id in (
    select id from rp17_private.beta_feedback where closed_at<=now()-interval '90 days'
      and state in ('fixed','closed')
    order by closed_at limit 250 for update skip locked
  );
  get diagnostics feedback=row_count;

  delete from rp17_private.beta_audit where id in (
    select id from rp17_private.beta_audit where created_at<=now()-interval '90 days'
    order by created_at limit 250 for update skip locked
  );
  get diagnostics audit=row_count;
  return jsonb_build_object('invitations',invitations,'feedback',feedback,'audit',audit);
end $$;
revoke all on function public.rp17_beta_apply_retention() from public, anon, authenticated;
grant execute on function public.rp17_beta_apply_retention() to service_role;

create or replace function public.rp17_beta_public()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('registration',
    case when operator_ready and registration='invite' and rp17_private.beta_legal_ready(legal) then registration else 'closed' end,
    'legal', legal)
  from rp17_private.beta_settings where singleton
$$;

create or replace function public.rp17_beta_settings(p_registration text,p_legal jsonb,p_daily_signups integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ready boolean;
begin
  if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
  if p_registration is null or p_registration not in ('closed','invite') or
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

create or replace function rp17_private.beta_signup()
returns trigger language plpgsql security definer set search_path='' as $$
declare s rp17_private.beta_settings%rowtype;
declare invite text := new.raw_user_meta_data->>'refpro_invite';
begin
  select * into s from rp17_private.beta_settings where singleton for update;
  if not s.operator_ready or not rp17_private.beta_legal_ready(s.legal) or s.registration<>'invite' or new.email is null then
    raise exception 'RefPro: Die Registrierung ist geschlossen.' using errcode='42501';
  end if;
  if (select count(*) from rp17_private.beta_admissions where registered_at >= date_trunc('day',now(),'UTC')) >= s.daily_signups then
    raise exception 'RefPro: Heute sind keine weiteren Registrierungen möglich.';
  end if;
  if invite is null or invite !~ '^[0-9a-f]{64}$' then raise exception 'RefPro: Die Einladung ist ungültig.'; end if;
  if lower(trim(new.email)) !~ '[.]invalid$' and rp17_private.beta_pilot_admitted() >= s.invite_limit then
    raise exception 'RefPro: Alle Pilotplätze sind belegt.';
  end if;
  update rp17_private.beta_invites set redeemed=now(),redeemed_by=new.id
  where token_hash=sha256(convert_to(invite,'UTF8')) and email=lower(trim(new.email))
    and redeemed is null and revoked is null and expires>now();
  if not found then raise exception 'RefPro: Die Einladung ist ungültig.'; end if;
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
  if recipient !~ '[.]invalid$' and rp17_private.beta_pilot_admitted() +
     (select count(*) from rp17_private.beta_invites where redeemed is null and revoked is null and expires>now() and email !~ '[.]invalid$') >= s.invite_limit then
    raise exception 'RefPro: Alle Pilotplätze sind belegt oder reserviert.';
  end if;
  insert into rp17_private.beta_invites(token_hash,email,expires,created_by)
    values(sha256(convert_to(token,'UTF8')),recipient,now()+interval '7 days',auth.uid());
  insert into rp17_private.beta_audit(actor,action) values(auth.uid(),'invite');
  return token;
end $$;

create or replace function public.rp17_beta_invites()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
  return jsonb_build_object('limit',(select invite_limit from rp17_private.beta_settings where singleton),
    'admitted',rp17_private.beta_pilot_admitted(),
    'reserved',(select count(*) from rp17_private.beta_invites
      where redeemed is null and revoked is null and expires>now() and email !~ '[.]invalid$'),
    'pending',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'email',email,'expires',expires) order by expires,id),'[]')
      from rp17_private.beta_invites where revoked is null and redeemed is null and expires>now()));
end $$;

commit;
