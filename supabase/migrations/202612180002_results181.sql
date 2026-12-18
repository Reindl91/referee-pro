begin;
-- Only the worker gets the matching projection, never the full snapshot.
create function public.rp181_candidates() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(t),'[]') from (
 select w.user_id,w.revision,jsonb_agg(
    (select jsonb_object_agg(k,v) from jsonb_each(g) e(k,v) where k in
    ('id','date','time','status','home','away','league','city','venue','number','association','competitionAge17',
    'competitionDivision17','competitionPhase17','officialKey17','officialId15','officialImportLink17','historyOfficialDismissed17',
    'officialRecheck17','resultManual15','homeClub17','awayClub17')) || jsonb_build_object('crewKnown',coalesce(jsonb_array_length(g->'officials181'),0)>0)
    order by pos) games
 from rp17_private.workspaces w join public.rp_users u on u.id=w.user_id
 cross join lateral jsonb_array_elements(w.snapshot#>'{db,games}') with ordinality as x(g,pos)
 where u.status='active' and g->>'date' <= to_char(now() at time zone 'Europe/Berlin','YYYY-MM-DD') and g->>'id' is not null
 group by w.user_id,w.revision) t;
$$;
create function public.rp181_enrich(p_user uuid,p_revision bigint,p_changes jsonb)
returns int language plpgsql security definer set search_path='' as $$
declare original jsonb; games jsonb; updated int;
begin
 if jsonb_typeof(p_changes)<>'object' then raise invalid_parameter_value; end if;
 select snapshot#>'{db,games}' into original from rp17_private.workspaces
 where user_id=p_user and revision=p_revision and exists(select from public.rp_users where id=p_user and status='active') for update;
 if not found then return -1; end if;
 with patches as (
 select pos,g,coalesce((select jsonb_object_agg(k,v) from jsonb_each(p_changes->(g->>'id')) f(k,v)
 where v<>'null' and (
 (k in ('home','away','time','number','venue','city','officialId15','officialKey17','officialLeague17','homeClub17','awayClub17')
 and coalesce(g->>k,'')='')
 or (k='officials181' and jsonb_typeof(v)='array' and v<>'[]')
 or (k='result15' and coalesce(g->>'resultManual15','false')='false' and v->>'status'='Beendet'
 and (g->'result15' is null or g->'result15'='null' or g#>>'{result15,id}'=v->>'id' or g#>>'{result15,status}'<>'Beendet')
 and ((g->'result15')-'checked') is distinct from (v-'checked')))), '{}') patch
 from jsonb_array_elements(original) with ordinality x(g,pos)
 )
 select jsonb_agg(g||patch order by pos),count(*) filter(where g<>(g||patch)) into games,updated from patches;
 if updated>0 then
 update rp17_private.workspaces set snapshot=jsonb_set(snapshot,'{db,games}',games),revision=revision+1,updated_at=now() where user_id=p_user;
 end if;
 return updated;
end $$;
revoke all on function public.rp181_candidates(),public.rp181_enrich(uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.rp181_candidates(),public.rp181_enrich(uuid,bigint,jsonb) to service_role;
commit;
