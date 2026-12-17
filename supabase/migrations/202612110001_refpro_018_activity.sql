begin;

create or replace function public.rp17_beta_activity(p_version text,p_state text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not rp17_private.active_user() then raise exception 'RefPro: Zugriff verweigert.' using errcode='42501'; end if;
 if p_version is null or p_version !~ '^0[.](17|18)([.][0-9]{1,3})?(-(beta|rc)[.][0-9]{1,3})?$' or
    p_state is null or p_state not in ('ok','offline','error','conflict') then return; end if;
 insert into rp17_private.beta_users(id,last_active,last_version,sync_state)
   values(auth.uid(),now(),p_version,p_state) on conflict(id) do update
   set last_active=excluded.last_active,last_version=excluded.last_version,sync_state=excluded.sync_state
   where beta_users.last_active is null or beta_users.last_active<now()-interval '15 minutes' or
     beta_users.last_active<now()-interval '1 minute' and
       (beta_users.sync_state is distinct from excluded.sync_state or beta_users.last_version is distinct from excluded.last_version);
end $$;

create or replace function public.rp17_beta_overview()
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
   'lastSyncAt',(select max(last_active) from rp17_private.beta_users where sync_state='ok'),
   'operatorReady',(select operator_ready from rp17_private.beta_settings where singleton),
   'dailySignups',(select daily_signups from rp17_private.beta_settings where singleton),
   'manualPolicy',(select manual_policy from rp17_private.beta_settings where singleton),
   'registration',public.rp17_beta_public(),
   'audit',(select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc),'[]') from
     (select id,actor,subject,action,created_at from rp17_private.beta_audit order by id desc limit 25) x));
end $$;

commit;
