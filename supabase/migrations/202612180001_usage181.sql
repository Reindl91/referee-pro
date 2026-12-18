begin;
create table rp17_private.opens181 (
 event_id uuid primary key,
 account uuid not null references public.rp_users(id) on delete cascade,
 opened timestamptz not null default now()
);
alter table rp17_private.opens181 enable row level security;
revoke all on rp17_private.opens181 from public,anon,authenticated;
create index opens181_date on rp17_private.opens181(opened);
create function public.rp181_purge() returns void language sql security definer set search_path='' as $$
 delete from rp17_private.opens181 where opened <
 (((now() at time zone 'Europe/Berlin')::date - 13)::timestamp at time zone 'Europe/Berlin');
$$;
create function public.rp181_open(p_event uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if not rp17_private.active_user() then raise insufficient_privilege; end if;
 perform public.rp181_purge();
 insert into rp17_private.opens181(event_id,account) values(p_event,auth.uid()) on conflict do nothing;
end $$;
create function public.rp181_usage(p_days int default 14) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not rp17_private.active_admin() then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(t),'[]') from (
 select (opened at time zone 'Europe/Berlin')::date as day, account, u.display_name as name,
 count(*) as opens,max(opened) as latest
 from rp17_private.opens181 join public.rp_users u on u.id=account
 where (opened at time zone 'Europe/Berlin')::date >= (now() at time zone 'Europe/Berlin')::date - least(14,greatest(1,p_days))+1
 group by 1,2,3 order by 1 desc,4 desc) t);
end $$;
revoke all on function public.rp181_purge(), public.rp181_open(uuid), public.rp181_usage(int) from public,anon,authenticated;
grant execute on function public.rp181_purge() to service_role;
grant execute on function public.rp181_open(uuid),public.rp181_usage(int) to authenticated;
commit;
