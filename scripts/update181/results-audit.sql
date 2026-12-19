-- Read-only. Count past personal assignments, never print IDs, teams or individual results.
-- A second assignment for the same fixture is a separate item. Today is reported separately.
with games as (
  select g, g->'result15' r, to_char(now() at time zone 'Europe/Berlin','YYYY-MM-DD') today
  from rp17_private.workspaces w
  cross join lateral jsonb_array_elements(w.snapshot#>'{db,games}') g
  where coalesce(g->>'status','') not in ('Abgesagt','Abgelehnt','Verschoben','Abgebrochen')
), flags as (
  select *, coalesce(r->>'status'='Beendet' and jsonb_typeof(r->'hs')='number'
    and jsonb_typeof(r->'as')='number',false) final_score,
    coalesce(g->>'resultManual15'='true',false) protected,
    coalesce(g->>'historyImport17',g->>'excelId','')<>'' imported,
    coalesce(g->>'officialId15','')<>'' linked,
    string_to_array(coalesce(r->>'periods',''),' · ') periods
  from games
), tally as (
  select *,coalesce((select sum(split_part(s,':',1)::int - split_part(s,':',2)::int)
    from unnest(periods[1:3]) s where s ~ '^[0-9]{1,3}:[0-9]{1,3}$'),0) diff
  from flags
), checks as (
  select *, final_score and (protected or coalesce(r->>'officialComplete17'='true',false)
    or linked and coalesce(r->>'source','')<>'' and cardinality(periods)>=3
    and (diff<>0 or r->>'hs'=r->>'as' or cardinality(periods)>3
    or concat(r->>'overtime',r->>'shootout',r->>'finish')<>'')) done
  from tally
)
select count(*) filter(where g->>'date'=today) as today_separate,
  count(*) filter(where g->>'date'<today) as past,
  count(*) filter(where g->>'date'<today and not final_score) as missing,
  count(*) filter(where g->>'date'<today and final_score and not done) as partial,
  count(*) filter(where g->>'date'<today and not done and protected) as protected_open,
  count(*) filter(where g->>'date'<today and not done and imported) as excel_open,
  count(*) filter(where g->>'date'<today and not done and linked) as linked_open
from checks;
