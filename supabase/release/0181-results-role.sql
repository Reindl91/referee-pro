begin;
-- Same service-only projection, enriched with match metadata. No changes to saved games.
create or replace function public.rp181_candidates() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(t),'[]') from (
 select w.user_id,w.revision,case when c.reports then w.snapshot#>>'{db,profile,name}' end as self,c.reports,jsonb_agg(
    (select jsonb_object_agg(k,v) from jsonb_each(g) e(k,v) where k in
    ('id','date','time','status','home','away','league','city','venue','number','association','competitionAge17',
    'competitionDivision17','competitionPhase17','officialKey17','officialId15','officialImportLink17','historyOfficialDismissed17',
    'officialRecheck17','resultManual15','result15','competitionEdited17','homeClub17','awayClub17','arenaId17') or (c.reports and k in ('role','assignmentRole17'))) ||
    jsonb_strip_nulls(jsonb_build_object('linkedReport',g#>>'{deb16,source}')) || jsonb_build_object('crewKnown',coalesce(g->>'colleagues','')<>'' or coalesce(g->>'crewManual181','false')<>'false')
    order by pos) games
 from rp17_private.workspaces w join public.rp_users u on u.id=w.user_id
 cross join lateral jsonb_array_elements(w.snapshot#>'{db,games}') with ordinality as x(g,pos)
 join rp17_private.result_control181 c on c.enabled where u.status='active' and g->>'date' <= to_char(now() at time zone 'Europe/Berlin','YYYY-MM-DD') and g->>'id' is not null
 group by w.user_id,w.revision,c.reports) t;
$$;
revoke all on function public.rp181_candidates() from public,anon,authenticated;
grant execute on function public.rp181_candidates() to service_role;
commit;
