import '../assets/data17.js';
import '../assets/address17.js';
import '../assets/clubs17-data.js';
import '../assets/catalog17-data.js';
import '../assets/clubs17.js';
import '../assets/schedule-data17.js';
import '../assets/fees17.js';
import '../assets/schedule17.js';
import '../assets/history-match17.js';
import {historyWindows} from './history-archive.mjs';

export function changesFor(games,index,now) {
  const changes=Object.create(null), proposed=new Map();
  const content=RefProClubs.withDefaults({});
  for(const g of games){
    if(!g?.id || g.officialRecheck17 || ['Abgesagt','Abgelehnt','Verschoben'].includes(g.status)) continue;
    const key=RefProHistoryMatch.localKey(g);
    const answer=key ? RefProSchedule.match(g,index,content) : RefProHistoryMatch.inspect(g,index,content,new WeakMap());
    const row=answer.row;
    if(answer.state!=='matched' || row.status!=='Beendet' || row.date!==g.date || index.conflicts.has(row.key) ||
      !row.report || RefProScheduleData.gameLink(row.report)?.id!==row.id || RefProSchedule.claimed(row,g.id,games)) continue;
    if(proposed.has(row.key)){proposed.set(row.key,null);continue;}
    proposed.set(row.key,{g,row});
  }
  for(const pair of proposed.values()){
    if(!pair)continue;
    const {g,row}=pair;
    const data=RefProSchedule.apply(g,row,content,{checked:now});
    const patch={officialId15:row.id,officialKey17:row.key,officialLeague17:row.league,officials181:data.officials181};
    for(const k of ['home','away','time','number','venue','city','homeClub17','awayClub17'])
      if(!g[k] && (row[k]||data[k])) patch[k]=row[k]||data[k];
    if(!g.resultManual15 && data.result15 && RefProSchedule.complete(data)) patch.result15=data.result15;
    changes[g.id]=patch;
  }
  return changes;
}
export async function backfill(queue,call,now,reports=false){
  const rpc=(name,body={})=>call('/rest/v1/rpc/rp181_'+name,{admin:true,body});
  const accounts=await rpc('candidates'), hints=new Map();
  const cache=await queue.fetch('https://budget.invalid/official-schedule-cached');
  if(!cache.ok) throw Error('cache');
  const feed=RefProScheduleData.feed(await cache.json());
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
    const offset=Math.floor(now/900000)*8%all.length;
    const batch=all.slice(offset).concat(all.slice(0,offset)).slice(0,8);
    const result=await queue.fetch('https://budget.invalid/official-history',{method:'POST',body:JSON.stringify({windows:historyWindows(batch,now)})});
    if(result.ok) for(const win of (await result.json()).windows||[]){
      windows.push({...win,games:RefProScheduleData.feed({games:win.games})?.games||[]});
    }
  }
  const index=RefProSchedule.index([feed,...windows]);
  index.historyWindows=new Map(windows.map(w=>[w.key,w]));
  let changed=0,conflicts=0,missing=0,missingCrew=0,ambiguous=0;
  const targets=new Set();
  for(const a of accounts) for(const g of a.games) {
    const answer=RefProHistoryMatch.localKey(g)?RefProSchedule.match(g,index,{}):RefProHistoryMatch.inspect(g,index,RefProClubs.withDefaults({}),new WeakMap());
    if(['ambiguous','review'].includes(answer.state)) ambiguous++;
    const row=answer.row;
    if(!row || row.status!=='Beendet')missing++;
    if(!row?.officials?.length) missingCrew++;
    if(row?.status==='Beendet' && row.report && !row.officials?.length && !g.crewKnown)targets.add(row.report);
  }
  if(reports && targets.size) {
    const link=[...targets][Math.floor(now/900000)%targets.size];
    const res=await queue.fetch('https://budget.invalid/official-sheet',{method:'POST',body:JSON.stringify({url:link})});
    const sheet=res.ok && RefProScheduleData.row((await res.json()).game);
    const row=sheet && index.byKey.get(sheet.key);
    if(row && row.date===sheet.date && row.hs===sheet.hs && row.as===sheet.as)row.officials=sheet.officials;
  }
  for(const a of accounts){
    const patch=changesFor(a.games,index,now);
    if(!Object.keys(patch).length) continue;
    const n=await rpc('enrich',{p_user:a.user_id,p_revision:a.revision,p_changes:patch});
    if(n===-1) conflicts++; else changed+=n;
  }
  return {changed,conflicts,missing,missingCrew,ambiguous};
}
