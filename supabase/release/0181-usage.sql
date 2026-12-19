-- 0.18.1 only. Install in one transaction with the purge job, after privacy review.
create table rp17_private.usage_day (
  day date not null,
  person uuid not null references auth.users(id) on delete cascade,
  opens integer not null check (opens between 1 and 1500),
  last_seen timestamptz not null,
  last_open timestamptz,
  primary key (day,person)
);
alter table rp17_private.usage_day enable row level security;
revoke all on rp17_private.usage_day from public,anon,authenticated,service_role;

create function rp17_private.usage_purge()
returns void language sql security definer set search_path='' as $$
  delete from rp17_private.usage_day where day < (now() at time zone 'Europe/Berlin')::date - 13
$$;
revoke execute on function rp17_private.usage_purge() from public,anon,authenticated,service_role;

create function public.rp181_open()
returns void language plpgsql security definer set search_path='' as $$
declare stamp timestamptz := date_trunc('minute',now());
begin
  if not rp17_private.active_user() then
    raise exception 'Kein Zugriff' using errcode='42501';
  end if;
  perform rp17_private.usage_purge();
  insert into rp17_private.usage_day as d(day,person,opens,last_seen,last_open)
  values ((stamp at time zone 'Europe/Berlin')::date,auth.uid(),1,stamp,stamp)
  on conflict (day,person) do update set opens=d.opens+1,last_seen=greatest(d.last_seen,excluded.last_seen),last_open=excluded.last_open
    where excluded.last_open>coalesce(d.last_open,d.last_seen) and d.opens<1500;
end $$;

-- Foreground interaction, at most once per five minutes, no event payload.
create function public.rp181_activity()
returns void language plpgsql security definer set search_path='' as $$
declare stamp timestamptz := date_trunc('minute',now());
begin
  if not rp17_private.active_user() then raise exception 'Kein Zugriff' using errcode='42501'; end if;
  update rp17_private.usage_day set last_seen=stamp
    where person=auth.uid() and day=(stamp at time zone 'Europe/Berlin')::date
      and last_seen<=stamp-interval '5 minutes';
end $$;

create function public.rp181_usage(p_users uuid[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date := (now() at time zone 'Europe/Berlin')::date;
begin
  if not rp17_private.active_admin() or coalesce(cardinality(p_users),101)>100 then
    raise exception 'Kein Zugriff' using errcode='42501';
  end if;
  return (
    with recent as (
      select * from rp17_private.usage_day where day between today-13 and today
    ), daily as (
      select today-i as day,count(r.person) as active,coalesce(sum(r.opens),0) as opens
      from generate_series(0,13) i left join recent r on r.day=today-i group by i
    ), accounts as (
      select person,count(*) as days,sum(opens) as opens,max(last_seen) as last_seen,
        jsonb_agg(jsonb_build_object('day',day,'opens',opens,'last_seen',last_seen) order by day desc) as series
      from recent where person=any(p_users) group by person
    )
    select jsonb_build_object(
      'daily',(select jsonb_agg(to_jsonb(d) order by d.day desc) from daily d),
      'accounts',coalesce((select jsonb_object_agg(a.person,to_jsonb(a)-'person') from accounts a),'{}'::jsonb)
    )
  );
end $$;
revoke execute on function public.rp181_open(), public.rp181_activity(), public.rp181_usage(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.rp181_open(), public.rp181_activity(), public.rp181_usage(uuid[]) to authenticated;
