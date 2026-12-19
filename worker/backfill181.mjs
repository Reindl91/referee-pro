import '../assets/data17.js';
import '../assets/crew181.js';
import '../assets/address17.js';
import '../assets/clubs17-data.js';
import '../assets/catalog17-data.js';
import '../assets/clubs17.js';
import '../assets/schedule-data17.js';
import '../assets/fees17.js';
import '../assets/schedule17.js';
import '../assets/history-match17.js';
import {historyWindows} from './history-archive.mjs';

function assignments(games,index,content,counts) {
  const proposed=new Map(), remote=new WeakMap();
  for(const g of games){
    if(!g?.id || g.historyOfficialDismissed17 || g.officialRecheck17 || ['Abgesagt','Abgelehnt','Verschoben','Abgebrochen'].includes(g.status)) continue;
    const key=RefProHistoryMatch.localKey(g);
    const answer=key ? RefProSchedule.match(g,index,content) : RefProHistoryMatch.inspect(g,index,content,remote);
    const row=answer.row;
    if(counts){
      if(['ambiguous','review'].includes(answer.state))counts.ambiguous++;
      if(!row || row.status!=='Beendet')counts.missing++;
      if(!g.crewKnown&&!row?.officials?.length)counts.missingCrew++;
    }
    const link=RefProScheduleData.gameLink(row?.report);
    if(answer.state!=='matched' || row.status!=='Beendet' || row.date!==g.date || index.conflicts.has(row.key) ||
      !link || !RefProScheduleData.linkMatches(link,row) || RefProSchedule.claimed(row,g.id,games)) continue;
    if(g.officialId15 && g.officialId15!==row.id)continue;
    if(proposed.has(row.key)){proposed.set(row.key,null);continue;}
    proposed.set(row.key,{g,row});
  }
  return [...proposed.values()].filter(Boolean);
}
export function changesFor(games,index,now,self="") {
  const content=RefProClubs.withDefaults({});
  return patches(assignments(games,index,content),content,now,self);
}
function patches(pairs,content,now,self){
  const changes=Object.create(null);
  for(const {g,row} of pairs){
    const data=RefProSchedule.apply(g,row,content,{checked:now});
    const patch={officialId15:row.id,officialKey17:row.key};
    if(row.league)patch.officialLeague17=row.league;
    if(self && !g.crewKnown && row.officials?.length){
      const crew=RefProCrew.teammates(row,self);
      if(crew)patch.colleagues=patch.crewSource181=crew;
    }
    if(!g.resultManual15 && data.result15 && RefProSchedule.complete(data)) patch.result15=data.result15;
    if(Object.entries(patch).some(([k,v])=>k==='result15'?
        !g.result15 || !RefProData.equal({...v,checked:null},{...g.result15,checked:null}):!g[k] && v))changes[g.id]=patch;
  }
  return changes;
}
export async function backfill(queue,call,now,reports=false){
  const rpc=(name,body={})=>call('/rest/v1/rpc/rp181_'+name,{admin:true,body});
  const accounts=await rpc('candidates'), hints=new Map();
  if(!accounts.length)return {changed:0};
  const cache=await queue.fetch('https://budget.invalid/official-schedule-cached');
  if(!cache.ok) throw Error('cache');
  const feed=RefProScheduleData.feed(await cache.json());
  if(!feed)throw Error("Invalid schedule");
  const base=RefProSchedule.index([feed]);
  for(const {games} of accounts) for(const game of games){
    if(base.byKey.has(RefProHistoryMatch.localKey(game)))continue;
    const hint=RefProHistoryMatch.windowFor(game);
    if(!hint) continue;
    const {key,...fields}=hint;
    if(historyWindows([fields],now)?.length)hints.set(key,fields);
  }
  const all=[...hints.values()], windows=[];
  if(all.length){
    const offset=Math.floor(now/3600000)*8%all.length;
    const batch=all.slice(offset).concat(all.slice(0,offset)).slice(0,8);
    const result=await queue.fetch('https://budget.invalid/official-history',{method:'POST',body:JSON.stringify({windows:historyWindows(batch,now)})});
    if(result.ok) for(const win of (await result.json()).windows||[]){
      if(win.state!=="available")continue;
      windows.push({...win,games:RefProScheduleData.feed({games:win.games})?.games||[]});
    }
  }
  const index=RefProSchedule.index([feed,...windows]);
  const finals=new Map();
  for(const row of [feed,...windows].flatMap(f=>f.games)){
    if(row.status!=='Beendet')continue;
    const score=[row.hs,row.as,row.periods,row.overtime,row.shootout].join('/');
    if(finals.has(row.key)&&finals.get(row.key)!==score)index.conflicts.set(row.key,true);
    finals.set(row.key,score);
  }
  index.historyWindows=new Map(windows.map(w=>[w.key,w]));
  let changed=0,conflicts=0;
  const counts={missing:0,missingCrew:0,ambiguous:0};
  const targets=new Map(), content=RefProClubs.withDefaults({});
  const selected=accounts.map(a=>({a,pairs:assignments(a.games,index,content,counts)}));
  for(const {a,pairs} of selected) for(const {g,row} of pairs) {
    if(reports && a.reports && RefProCrew.key(a.self) && !row.officials?.length && !g.crewKnown)targets.set(row.report,row);
  }
  if(reports && targets.size) {
    const [link,row]=[...targets][Math.floor(now/3600000)%targets.size];
    const res=await queue.fetch('https://budget.invalid/official-sheet',{method:'POST',body:JSON.stringify({url:link})});
    const sheet=res.ok && RefProScheduleData.row((await res.json()).game);
    if(sheet && sheet.key===row.key && sheet.report===link && sheet.status==='Beendet' &&
       row.home===sheet.home && row.away===sheet.away && row.date===sheet.date &&
       row.hs===sheet.hs && row.as===sheet.as)row.officials=sheet.officials;
  }
  for(const {a,pairs} of selected){
    const patch=patches(pairs,content,now,reports && a.reports?a.self:"");
    if(!Object.keys(patch).length) continue;
    const n=await rpc('enrich',{p_user:a.user_id,p_revision:a.revision,p_changes:patch});
    if(n===-1) conflicts++; else changed+=n;
  }
  return {changed,conflicts,...counts};
}
