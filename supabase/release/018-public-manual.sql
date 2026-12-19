-- Release candidate for an isolated rehearsal. No hosted deployment invokes this file.
-- The operator switch, SMTP setup, provider rate limits and public signup remain separate actions.
-- Installing the definitions does not change the current registration mode.
begin;

create or replace function public.rp17_beta_public()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('registration',
    case when operator_ready and registration in ('invite','manual') and rp17_private.beta_legal_ready(legal) then registration else 'closed' end,
    'legal', legal)
  from rp17_private.beta_settings where singleton
$$;

create or replace function public.rp17_beta_settings(p_registration text,p_legal jsonb,p_daily_signups integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ready boolean;
begin
  if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
  if p_registration is null or p_registration not in ('closed','manual') or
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
  if (select legal from rp17_private.beta_settings where singleton) is distinct from p_legal then
    raise exception 'RefPro: Veröffentlichungstexte geändert. Bitte neu laden.' using errcode='55000';
  end if;
  update rp17_private.beta_settings set registration=p_registration,daily_signups=p_daily_signups where singleton;
  insert into rp17_private.beta_audit(actor,action,detail) values(auth.uid(),'registration',jsonb_build_object('mode',p_registration));
  return public.rp17_beta_public();
end $$;

create or replace function rp17_private.beta_signup()
returns trigger language plpgsql security definer set search_path='' as $$
declare s rp17_private.beta_settings%rowtype;
declare invite text := new.raw_user_meta_data->>'refpro_invite';
begin
  select * into s from rp17_private.beta_settings where singleton for update;
  if not s.operator_ready or not rp17_private.beta_legal_ready(s.legal) or s.registration not in ('invite','manual') or new.email is null then
    raise exception 'RefPro: Die Registrierung ist geschlossen.' using errcode='42501';
  end if;
  if (select count(*) from rp17_private.beta_admissions where registered_at >= date_trunc('day',now(),'UTC')) >= s.daily_signups then
    raise exception 'RefPro: Heute sind keine weiteren Registrierungen möglich.';
  end if;
  if s.registration='invite' then
    if invite is null or invite !~ '^[0-9a-f]{64}$' then raise exception 'RefPro: Die Einladung ist ungültig.'; end if;
    if lower(trim(new.email)) !~ '[.]invalid$' and rp17_private.beta_pilot_admitted() >= s.invite_limit then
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

-- Public metadata may expose only the approved legal copy and registration mode.
revoke all on function public.rp17_beta_public() from public, anon, authenticated;
grant execute on function public.rp17_beta_public() to anon, authenticated;
-- A stale beta client must not replace live copy or switch back to invitations.
revoke all on function public.rp17_beta_pilot_settings(text,jsonb,integer,integer) from public,anon,authenticated;
revoke all on function public.rp17_beta_settings(text,jsonb,integer) from public,anon,authenticated;
grant execute on function public.rp17_beta_settings(text,jsonb,integer) to authenticated;
revoke all on function rp17_private.beta_signup() from public,anon,authenticated;

commit;
