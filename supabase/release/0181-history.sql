begin;
-- Same service-only projection, enriched with match metadata. No changes to saved games.
create or replace function public.rp181_candidates() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(t),'[]') from (
 select w.user_id,w.revision,case when c.reports then w.snapshot#>>'{db,profile,name}' end as self,c.reports,jsonb_agg(
    (select jsonb_object_agg(k,v) from jsonb_each(g) e(k,v) where k in
    ('id','date','time','status','home','away','league','city','venue','number','association','competitionAge17',
    'competitionDivision17','competitionPhase17','officialKey17','officialLeague17','officialId15','officialImportLink17','historyOfficialDismissed17',
    'officialRecheck17','resultManual15','result15','competitionEdited17','homeClub17','awayClub17','arenaId17') or (c.reports and k in ('role','assignmentRole17'))) ||
    jsonb_strip_nulls(jsonb_build_object('linkedReport',g#>>'{deb16,source}')) || jsonb_build_object('imported181',coalesce(g->>'historyImport17',g->>'excelId','')<>'',
    'crewKnown',coalesce(g->>'colleagues','')<>'' or coalesce(g->>'crewManual181','false')<>'false')
    order by pos) games
 from rp17_private.workspaces w join public.rp_users u on u.id=w.user_id
 cross join lateral jsonb_array_elements(w.snapshot#>'{db,games}') with ordinality as x(g,pos)
 join rp17_private.result_control181 c on c.enabled where u.status='active' and g->>'date' <= to_char(now() at time zone 'Europe/Berlin','YYYY-MM-DD') and g->>'id' is not null
 group by w.user_id,w.revision,c.reports) t;
$$;
create or replace function public.rp181_enrich(p_user uuid,p_revision bigint,p_changes jsonb)
returns int language plpgsql security definer set search_path='' as $$
declare saved jsonb; original jsonb; games jsonb; updated int;
begin
 if not exists(select from rp17_private.result_control181 where enabled for share) then return -1; end if;
 if jsonb_typeof(p_changes)<>'object' then raise invalid_parameter_value; end if;
 select snapshot#>'{db,games}' into original from rp17_private.workspaces
 where user_id=p_user and revision=p_revision and exists(select from public.rp_users where id=p_user and status='active') for update;
 if not found then return -1; end if;
 if exists(select from jsonb_array_elements(original) a group by a->>'id' having count(*)>1) then return -1; end if;
 with patches as (
 select pos,g,coalesce((select jsonb_object_agg(k,v) from jsonb_each(p_changes->(g->>'id')) f(k,v)
 where v<>'null' and coalesce(g->>'officialRecheck17','false')='false'
 and coalesce(g->>'status','') not in ('Abgesagt','Abgelehnt','Verschoben','Abgebrochen','Angefragt')
 and coalesce(g->>'historyOfficialDismissed17','') in ('','false')
 and not exists(select from jsonb_array_elements(original) other
   where other->>'id'<>g->>'id' and (other->>'officialId15'=p_changes->(g->>'id')->>'officialId15'
     or other->>'officialKey17'=p_changes->(g->>'id')->>'officialKey17'))
 and (coalesce(g->>'officialId15','')='' or g->>'officialId15'=p_changes->(g->>'id')->>'officialId15')
 and (coalesce(g->>'officialKey17','')='' or g->>'officialKey17'=p_changes->(g->>'id')->>'officialKey17')
 and (
 (k in ('officialId15','officialKey17','officialLeague17')
 and coalesce(g->>k,'')='')
 or (k in ('home','away','homeClub17','awayClub17','officialImportLink17')
 and coalesce(g->>'historyImport17',g->>'excelId','')<>'' and coalesce(g->>k,'')=''
 and jsonb_typeof(v)='string' and length(v#>>'{}') between 1 and 200
 and (v#>>'{}') !~ '[[:cntrl:]<>]'
 and p_changes->(g->>'id')->>'officialId15' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
 and p_changes->(g->>'id')->>'officialKey17'='deb-online.live:'||(p_changes->(g->>'id')->>'officialId15')
 and p_changes->(g->>'id')->>'officialImportLink17' ~
   ('^https://deb-online[.]live/spielbericht/[?]gameId='||(p_changes->(g->>'id')->>'officialId15')||'(&divisionId=[0-9]{1,15})?$'))
 or ((k in ('colleagues','crewSource181') or
   (k='officialRole181' and coalesce(g->>'officialRole181','')='' and v#>>'{}' in ('HSR','LSR')))
 and coalesce(g->>'crewSource181','')='' and jsonb_typeof(v)='string'
 and coalesce(g->>'crewManual181','false')='false' and coalesce(g->>'colleagues','')=''
 and exists(select from rp17_private.result_control181 where enabled and reports)
 and p_changes->(g->>'id')->>'colleagues'=p_changes->(g->>'id')->>'crewSource181')
 or (k='result15' and coalesce(g->>'resultManual15','false')='false' and v->>'status'='Beendet'
 and (g->'result15' is null or g->'result15'='null' or (g#>>'{result15,id}'=v->>'id' and g#>>'{result15,source}'=v->>'source'
 and (g#>>'{result15,status}'<>'Beendet' or (g#>>'{result15,hs}'=v->>'hs' and g#>>'{result15,as}'=v->>'as' and coalesce(g#>>'{result15,periods}','')=''))))
 and ((g->'result15')-'checked') is distinct from (v-'checked')))), '{}') patch
 from jsonb_array_elements(original) with ordinality x(g,pos)
 )
 select jsonb_agg(g||patch order by pos),count(*) filter(where g<>(g||patch)) into games,updated from patches;
 if updated>0 then
 update rp17_private.workspaces set snapshot=jsonb_set(snapshot,'{db,games}',games),revision=revision+1,updated_at=now()
 where user_id=p_user returning snapshot#>'{db,games}' into strict saved;
 -- Abort the entire transaction on a reordered entry, an overwritten assignment
 -- or any change to amounts, settlement, routes, manual flags or personal fields.
 if saved is distinct from games or jsonb_array_length(saved)<>jsonb_array_length(original) or exists (
   select from jsonb_array_elements(original) with ordinality x(before_game,pos)
   cross join lateral (select saved->(pos::int-1) after_game) y
   where (before_game-array['officialId15','officialKey17','officialLeague17','result15','crewSource181','colleagues','officialRole181',
          'home','away','homeClub17','awayClub17','officialImportLink17'])
      is distinct from (after_game-array['officialId15','officialKey17','officialLeague17','result15','crewSource181','colleagues','officialRole181',
          'home','away','homeClub17','awayClub17','officialImportLink17'])
   or exists(select from jsonb_each(before_game) e(field,prior)
       where field<>'result15' and coalesce(before_game->>field,'')<>'' and prior is distinct from after_game->field)
   or (before_game->>'resultManual15'='true' and before_game->'result15' is distinct from after_game->'result15')
 ) then raise exception 'Unexpected historical change'; end if;
 end if;
 return updated;
end $$;
revoke all on function public.rp181_candidates(),public.rp181_enrich(uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.rp181_candidates(),public.rp181_enrich(uuid,bigint,jsonb) to service_role;
commit;
