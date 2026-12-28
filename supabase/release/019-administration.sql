-- Production user administration. Installation leaves the current registration mode closed.
alter table rp17_private.beta_invites add column if not exists display_name text;

create or replace function public.rp17_beta_public()
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('registration',
   case when operator_ready and registration in ('invite','manual') and rp17_private.beta_legal_ready(legal)
     then registration else 'closed' end,'legal',legal)
 from rp17_private.beta_settings where singleton
$$;

create or replace function public.rp19_registration(p_registration text,p_daily_signups integer,
  p_invite_limit integer,p_open_registration boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare settings rp17_private.beta_settings%rowtype;
begin
 if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
 if p_registration is null or p_registration not in ('closed','invite','manual') or
   p_daily_signups is null or p_daily_signups not between 1 and 50 or
   p_invite_limit is null or p_invite_limit not between 0 and 50 then
   raise exception 'RefPro: Ungültige Registrierungseinstellungen.' using errcode='22023';
 end if;
 select * into settings from rp17_private.beta_settings where singleton for update;
 if p_registration <> 'closed' and
   (not settings.operator_ready or not rp17_private.beta_legal_ready(settings.legal)) then
   raise exception 'RefPro: Die technische Freigabe und die Veröffentlichungstexte sind erforderlich.' using errcode='22023';
 end if;
 if p_registration='manual' and settings.registration<>'manual' and p_open_registration is distinct from true then
   raise exception 'RefPro: Bitte bestätige die selbstständige Registrierung.' using errcode='22023';
 end if;
 update rp17_private.beta_settings set registration=p_registration,daily_signups=p_daily_signups,invite_limit=p_invite_limit
   where singleton;
 insert into rp17_private.beta_audit(actor,action,detail)
   values(auth.uid(),'registration',jsonb_build_object('mode',p_registration));
 return public.rp17_beta_public();
end $$;

create or replace function rp17_private.beta_signup()
returns trigger language plpgsql security definer set search_path='' as $$
declare settings rp17_private.beta_settings%rowtype;
declare invite text := new.raw_user_meta_data->>'refpro_invite';
begin
 select * into settings from rp17_private.beta_settings where singleton for update;
 if not settings.operator_ready or not rp17_private.beta_legal_ready(settings.legal) or
   settings.registration not in ('invite','manual') or new.email is null or new.email_confirmed_at is not null then
   raise exception 'RefPro: Die Registrierung ist geschlossen.' using errcode='42501';
 end if;
 if (select count(*) from rp17_private.beta_admissions where registered_at >= date_trunc('day',now(),'UTC')) >= settings.daily_signups then
   raise exception 'RefPro: Heute sind keine weiteren Registrierungen möglich.';
 end if;
 if settings.registration='invite' then
   if invite is null or invite !~ '^[0-9a-f]{64}$' then raise exception 'RefPro: Die Einladung ist ungültig.'; end if;
   if lower(trim(new.email)) !~ '[.]invalid$' and rp17_private.beta_pilot_admitted() >= settings.invite_limit then
     raise exception 'RefPro: Alle Einladungsplätze sind belegt.';
   end if;
   update rp17_private.beta_invites set redeemed=now(),redeemed_by=new.id
    where token_hash=sha256(convert_to(invite,'UTF8')) and email=lower(trim(new.email))
      and redeemed is null and revoked is null and expires>now();
   if not found then raise exception 'RefPro: Die Einladung ist ungültig.'; end if;
 end if;
 new.raw_user_meta_data := coalesce(new.raw_user_meta_data,'{}')-'refpro_invite';
 insert into rp17_private.beta_admissions(id,mode) values(new.id,settings.registration);
 return new;
end $$;

create or replace function rp17_private.beta_ensure_profile()
returns trigger language plpgsql security definer set search_path='' as $$
declare invited_name text;
begin
 select display_name into invited_name from rp17_private.beta_invites where redeemed_by=new.id;
 insert into public.rp_users(id,email,display_name,role,status)
   values(new.id,new.email,invited_name,'referee','pending') on conflict(id) do nothing;
 if invited_name is not null then
   update public.rp_users set display_name=invited_name where id=new.id and coalesce(display_name,'')='';
   update rp17_private.beta_invites set display_name=null where redeemed_by=new.id;
 end if;
 return new;
end $$;

create or replace function public.rp19_invite(p_email text,p_name text)
returns text language plpgsql security definer set search_path='' as $$
declare name text := trim(p_name);
declare token text;
begin
 if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
 if name is null or length(name) not between 1 and 100 or name ~ '[[:cntrl:]]' then
   raise exception 'RefPro: Bitte gib einen gültigen Namen ein.' using errcode='22023';
 end if;
 -- The original issuer binds the token to the email, reserves the slot,
 -- prevents duplicate invitations and stores only the token hash.
 token := public.rp17_beta_invite(p_email);
 update rp17_private.beta_invites set display_name=name where token_hash=sha256(convert_to(token,'UTF8'));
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
   'pending',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'email',email,'expires',expires,
     'name',display_name) order by expires,id),'[]') from rp17_private.beta_invites
     where revoked is null and redeemed is null and expires>now()));
end $$;

-- Existing mail queue conventions, with separate records for the two events.
-- Recipients are resolved at dispatch. The queue retains only account IDs.
create table rp17_private.account_mail190 (
 user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('registered','activated')),
 queued_at timestamptz not null default now(),
 next_attempt timestamptz not null default now(),
 attempts integer not null default 0,
 first_attempt_at timestamptz,
 outcome text check(outcome in ('accepted','retry','failed')),
 primary key(user_id,kind)
);
alter table rp17_private.account_mail190 enable row level security;
revoke all on rp17_private.account_mail190 from public,anon,authenticated,service_role;

create function rp17_private.enqueue_account_mail190()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from rp17_private.beta_settings where singleton and operator_ready) then return new; end if;
 if tg_table_schema='auth' then
   if old.email_confirmed_at is null and new.email_confirmed_at is not null and
     exists(select from rp17_private.beta_admissions where id=new.id and mode in ('invite','manual')) then
     insert into rp17_private.account_mail190(user_id,kind) values(new.id,'registered') on conflict do nothing;
   end if;
 elsif old.status::text<>'active' and new.status::text='active' and new.role::text<>'admin' and
   exists(select from auth.users where id=new.id and email_confirmed_at is not null) then
   insert into rp17_private.account_mail190(user_id,kind) values(new.id,'activated') on conflict do nothing;
 end if;
 return new;
end $$;
create trigger rp19_registration_mail after update of email_confirmed_at on auth.users
 for each row execute function rp17_private.enqueue_account_mail190();
create trigger rp19_activation_mail after update of status on public.rp_users
 for each row execute function rp17_private.enqueue_account_mail190();
-- The existing beta outbox remains available for historical status counts.
-- New production events use the confirmation/activation queue above.
drop trigger rp17_enqueue_approval_mail on public.rp_users;

create or replace function public.rp17_approval_mail_status()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not rp17_private.active_admin() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
 return (select jsonb_build_object(
   'sent',count(*) filter(where outcome='accepted'),
   'failed',count(*) filter(where outcome='failed'),
   'queued',count(*) filter(where coalesce(outcome,'retry')='retry'))
   from (select outcome from rp17_private.account_mail190
     union all select outcome from rp17_private.approval_mail where outcome in ('accepted','failed')) messages);
end $$;

create function public.rp19_account_mail_claim()
returns table(id uuid,kind text,attempt integer,email text,registered_at timestamptz)
language plpgsql security definer set search_path='' as $$
begin
 if auth.role() is distinct from 'service_role' then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
 update rp17_private.beta_invites set display_name=null
   where display_name is not null and (revoked is not null or expires<=now());
 delete from rp17_private.account_mail190 where queued_at<now()-interval '90 days';
 update rp17_private.account_mail190 q set outcome='failed'
  where coalesce(q.outcome,'retry')='retry' and
   (q.queued_at<now()-interval '7 days' or q.first_attempt_at<now()-interval '22 hours' or
    q.attempts>=6 and q.next_attempt<=now());
 return query with due as (
   select q.user_id,q.kind from rp17_private.account_mail190 q
   join public.rp_users u on u.id=q.user_id
   join auth.users a on a.id=q.user_id and a.email_confirmed_at is not null
   where q.next_attempt<=now() and q.attempts<6 and coalesce(q.outcome,'retry')='retry'
     and (q.kind='registered' or u.status::text='active')
     and not exists(select from rp17_private.beta_deletion d where d.id=q.user_id)
   order by q.next_attempt,q.queued_at,q.user_id,q.kind limit 3 for update of q skip locked
 ), claimed as (
   update rp17_private.account_mail190 q set attempts=q.attempts+1,next_attempt=now()+interval '20 minutes',
     first_attempt_at=coalesce(q.first_attempt_at,now())
   from due where q.user_id=due.user_id and q.kind=due.kind returning q.user_id,q.kind,q.attempts
 )
 select c.user_id,c.kind,c.attempts,case when c.kind='activated' then a.email::text end,u.created_at
 from claimed c join auth.users a on a.id=c.user_id join public.rp_users u on u.id=c.user_id;
end $$;

create function public.rp19_account_mail_finish(p_id uuid,p_kind text,p_attempt integer,p_outcome text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.role() is distinct from 'service_role' then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
 if p_outcome is null or p_outcome not in ('accepted','failed','retry','deferred') then
   raise exception 'RefPro: Ungültiger Mailstatus.' using errcode='22023';
 end if;
 update rp17_private.account_mail190 q set
   outcome=case when p_outcome='deferred' then 'retry' when q.attempts>=6 and p_outcome='retry' then 'failed' else p_outcome end,
   attempts=case when p_outcome='deferred' then greatest(0,q.attempts-1) else q.attempts end,
   first_attempt_at=case when p_outcome='deferred' and q.attempts=1 then null else q.first_attempt_at end,
   next_attempt=case when p_outcome='deferred' then date_trunc('day',now(),'UTC')+interval '1 day'
     else now()+(15*(2^least(q.attempts-1,4)))::integer*interval '1 minute' end
 where q.user_id=p_id and q.kind=p_kind and q.attempts=p_attempt and coalesce(q.outcome,'retry')='retry';
 return found;
end $$;

revoke all on function public.rp17_beta_pilot_settings(text,jsonb,integer,integer),
 public.rp17_beta_settings(text,jsonb,integer),public.rp17_beta_invite(text),
 rp17_private.beta_signup(),rp17_private.beta_ensure_profile(),rp17_private.enqueue_account_mail190()
 from public,anon,authenticated,service_role;
revoke all on function public.rp19_registration(text,integer,integer,boolean),public.rp19_invite(text,text),
 public.rp19_account_mail_claim(),public.rp19_account_mail_finish(uuid,text,integer,text)
 from public,anon,authenticated,service_role;
grant execute on function public.rp19_registration(text,integer,integer,boolean),public.rp19_invite(text,text) to authenticated;
grant execute on function public.rp19_account_mail_claim(),public.rp19_account_mail_finish(uuid,text,integer,text) to service_role;
