begin;
create table if not exists rp17_private.approval_mail (
  user_id uuid primary key references auth.users(id) on delete cascade,
  queued_at timestamptz not null default now(),
  next_attempt timestamptz not null default now(),
  attempts integer not null default 0,
  first_attempt_at timestamptz,
  sent_at timestamptz,
  outcome text check(outcome in ('accepted','retry','failed','skipped'))
);
alter table rp17_private.approval_mail enable row level security;
revoke all on rp17_private.approval_mail from public,anon,authenticated;

create or replace function rp17_private.enqueue_approval_mail()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status::text='pending' and new.role::text<>'admin' then
    insert into rp17_private.approval_mail(user_id) values(new.id) on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function rp17_private.enqueue_approval_mail() from public,anon,authenticated;
drop trigger if exists rp17_enqueue_approval_mail on public.rp_users;
create trigger rp17_enqueue_approval_mail after insert on public.rp_users for each row
  execute function rp17_private.enqueue_approval_mail();

create or replace function public.rp17_approval_mail_claim()
returns table(id uuid,attempt integer,email text,display_name text,association text,registered_at timestamptz)
language plpgsql security definer set search_path='' as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Zugriff verweigert.' using errcode='42501'; end if;
  delete from rp17_private.approval_mail where queued_at<now()-interval '90 days';
  update rp17_private.approval_mail q set outcome='failed'
    where q.sent_at is null and q.first_attempt_at<now()-interval '22 hours' and coalesce(q.outcome,'retry')='retry';
  update rp17_private.approval_mail q set outcome='skipped'
    where q.outcome is distinct from 'accepted' and q.queued_at<now()-interval '7 days';
  return query
    with due as (select q.user_id from rp17_private.approval_mail q
      join public.rp_users u on u.id=q.user_id and u.status::text='pending'
      join auth.users a on a.id=q.user_id and a.email_confirmed_at is not null
      where q.sent_at is null and q.attempts<6 and q.next_attempt<=now() and coalesce(q.outcome,'retry')='retry'
      order by q.next_attempt,q.queued_at limit 3 for update of q skip locked),
    claimed as (update rp17_private.approval_mail q set attempts=q.attempts+1,next_attempt=now()+interval '20 minutes',
      first_attempt_at=coalesce(q.first_attempt_at,now())
      from due where q.user_id=due.user_id returning q.user_id,q.attempts)
    select c.user_id,c.attempts,u.email::text,
      left(coalesce(nullif(w.snapshot#>>'{db,profile,name}',''),u.display_name,''),160),
      left(coalesce(w.snapshot#>>'{db,profile,association}',''),80),u.created_at
    from claimed c join public.rp_users u on u.id=c.user_id
      left join rp17_private.workspaces w on w.user_id=c.user_id;
end;
$$;

create or replace function public.rp17_approval_mail_finish(p_id uuid,p_attempt integer,p_outcome text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Zugriff verweigert.' using errcode='42501'; end if;
  if p_outcome is null or p_outcome not in ('accepted','retry','failed','deferred') then raise exception 'Ungültiger Status.' using errcode='22023'; end if;
  update rp17_private.approval_mail q
    set sent_at=case when p_outcome='accepted' then now() end,
      outcome=case when p_outcome='deferred' then 'retry' when q.attempts>=6 and p_outcome='retry' then 'failed' else p_outcome end,
      attempts=case when p_outcome='deferred' then greatest(0,q.attempts-1) else q.attempts end,
      first_attempt_at=case when p_outcome='deferred' and q.attempts=1 then null else q.first_attempt_at end,
      next_attempt=case when p_outcome='deferred' then
        (date_trunc('day',now() at time zone 'UTC')+interval '1 day') at time zone 'UTC'
        else now()+(15*(2^least(q.attempts-1,4)))::integer*interval '1 minute' end
    where q.user_id=p_id and q.attempts=p_attempt and q.sent_at is null;
  return found;
end;
$$;

create or replace function public.rp17_approval_mail_status()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not rp17_private.active_admin() then raise exception 'Administration erforderlich.' using errcode='42501'; end if;
  return (select jsonb_build_object('sent',count(*) filter(where outcome='accepted'),
    'failed',count(*) filter(where outcome='failed' or attempts>=6 and sent_at is null),
    'queued',count(*) filter(where sent_at is null and coalesce(outcome,'retry')='retry' and attempts<6))
    from rp17_private.approval_mail q join public.rp_users u on u.id=q.user_id
    where u.status::text='pending' or q.outcome='accepted');
end;
$$;

revoke all on function public.rp17_approval_mail_claim(),public.rp17_approval_mail_finish(uuid,integer,text),
  public.rp17_approval_mail_status() from public,anon,authenticated;
grant execute on function public.rp17_approval_mail_claim(),public.rp17_approval_mail_finish(uuid,integer,text) to service_role;
grant execute on function public.rp17_approval_mail_status() to authenticated;
commit;
