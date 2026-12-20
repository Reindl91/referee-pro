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

const excluded=g=>!g?.id || g.historyOfficialDismissed17 || g.officialRecheck17 ||
  ['Abgesagt','Abgelehnt','Verschoben','Abgebrochen','Angefragt'].includes(g.status);
const finished=g=>g.resultManual15 || (RefProSchedule.complete(g) && !!g.result15?.periods);
const colleagues=(row,g,self)=>RefProCrew.teammates(row,self,g.role||g.assignmentRole17);
// A linked fixture can leave the rolling cache. Use only its own previously
// verified link and both teams, never a URL synthesized from untrusted input.
function linkedRecord(g,key) {
  const link=RefProScheduleData.gameLink(g.result15?.source || g.linkedReport || g.officialImportLink17);
  if(!link || key!=='deb-online.live:'+link.id || !g.home || !g.away)return null;
  const final=g.result15?.status==='Beendet' && !g.resultManual15;
  return RefProScheduleData.row({...(final?g.result15:{}),id:link.id,report:link.url,
    date:g.date,time:g.time,home:g.home,away:g.away,league:g.officialLeague17||g.league});
}
function assignments(games,index,content,counts,now) {
  const proposed=new Map(), remote=new WeakMap();
  for(const g of games){
    if(excluded(g) || now && RefProScheduleData.startAt(g)>now)continue;
    if(g.crewKnown && finished(g) && g.officialId15)continue;
    const key=RefProHistoryMatch.localKey(g);
    const answer=key ? RefProSchedule.match(g,index,content) : RefProHistoryMatch.inspect(g,index,content,remote);
    // Partial archives can suggest a game but cannot prove uniqueness.
    // Only the official sheet explicitly listing this official can corroborate it.
    const needsIdentity=answer.state==='review' && answer.sheetEvidence && answer.choices.length===1;
    const fallback=key && !index.byKey.has(key) && !index.conflicts.has(key) && linkedRecord(g,key);
    const row=answer.row || (needsIdentity && answer.choices[0]) || fallback;
    if(counts){
      if(['ambiguous','review'].includes(answer.state))counts.ambiguous++;
      if(!row || row.status!=='Beendet')counts.missing++;
      if(!g.crewKnown&&!row?.officials?.length)counts.missingCrew++;
    }
    const link=RefProScheduleData.gameLink(row?.report);
    if(!row || (answer.state!=='matched' && !needsIdentity && !fallback) ||
      (row.status!=='Beendet' && (!fallback || !now || !(RefProScheduleData.expectedEndAt(g)<=now))) ||
      row.date!==g.date || index.conflicts.has(row.key) ||
      !link || !RefProScheduleData.linkMatches(link,row) || RefProSchedule.claimed(row,g.id,games)) continue;
    if(g.officialId15 && g.officialId15!==row.id)continue;
    if(key && !fallback && ['home','away'].some(side=>g[side] && !RefProSchedule.teamMatch(g[side],row,side,content)))continue;
    if(g.result15?.status==='Beendet' && !g.resultManual15 &&
       (row.hs!==g.result15.hs || row.as!==g.result15.as))continue;
    if(proposed.has(row.key)){proposed.set(row.key,null);continue;}
    proposed.set(row.key,{g,row,needsIdentity,fallback:!!fallback});
  }
  return [...proposed.values()].filter(Boolean);
}
export function changesFor(games,index,now,self="") {
  const content=RefProClubs.withDefaults({});
  return patches(assignments(games,index,content,null,now),content,now,self);
}
function patches(pairs,content,now,self){
  const changes=Object.create(null);
  for(const {g,row,needsIdentity,fallback} of pairs){
    if(row.status!=='Beendet' || (fallback && !row.verifiedSheet))continue;
    const crew=self && !g.crewKnown && row.officials?.length && colleagues(row,g,self);
    if(needsIdentity && !crew)continue;
    const data=RefProSchedule.apply(g,row,content,{checked:now});
    const patch={officialId15:row.id,officialKey17:row.key};
    if(row.league)patch.officialLeague17=row.league;
    if(crew)patch.colleagues=patch.crewSource181=crew;
    const score=data.result15;
    // A verified final may precede the period breakdown. Leave it eligible for a later supplement.
    if(!finished(g) && score?.status==='Beendet' && score.id===row.id && score.source===row.report &&
       Number.isInteger(score.hs) && Number.isInteger(score.as))patch.result15=score;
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
    if(excluded(game) || RefProScheduleData.startAt(game)>now ||
       game.crewKnown && finished(game))continue;
    const cached=base.byKey.get(RefProHistoryMatch.localKey(game));
    if(cached?.status==='Beendet')continue;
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
      if(!['available','queued','error','unavailable'].includes(win.state))continue;
      windows.push({...win,games:RefProScheduleData.feed({games:win.games})?.games||[]});
    }
  }
  const index=RefProSchedule.index([feed,...windows]);
  const finals=new Map();
  for(const row of [feed,...windows].flatMap(f=>f.games)){
    if(row.status!=='Beendet')continue;
    const score=[row.hs,row.as,row.periods,row.overtime,row.shootout];
    const before=finals.get(row.key);
    if(before && before.some((v,i)=>v!=='' && v!=null && score[i]!=='' && score[i]!=null && score[i]!==v))
      index.conflicts.set(row.key,true);
    finals.set(row.key,score.map((v,i)=>v==='' || v==null ? before?.[i] : v));
  }
  index.historyWindows=new Map(windows.map(w=>[w.key,w]));
  let changed=0,conflicts=0;
  const counts={missing:0,missingCrew:0,ambiguous:0,queued:windows.filter(w=>w.state==="queued").length,sheet:"idle"};
  const targets=new Map(), content=RefProClubs.withDefaults({});
  const selected=accounts.map(a=>({a,pairs:assignments(a.games,index,content,counts,now)}));
  for(const {a,pairs} of selected) for(const {g,row,fallback} of pairs) {
    if(!reports || !a.reports || !RefProCrew.key(a.self) || g.crewKnown && finished(g))continue;
    if(!g.crewKnown && !row.officials?.length || fallback || !row.periods)targets.set(row.report,row);
  }
  counts.waitingSheets=targets.size;
  if(reports && targets.size) {
    const links=[...targets.keys()].sort(), offset=Math.floor(now/3600000)%links.length;
    const urls=links.slice(offset).concat(links.slice(0,offset)).slice(0,64);
    const res=await queue.fetch('https://budget.invalid/official-sheet',{method:'POST',body:JSON.stringify({url:urls[0],urls})});
    const result=res.ok ? await res.json() : {};
    counts.sheet=result.reason || 'empty';
    const sheet=RefProScheduleData.row(result.game);
    if(sheet?.status==='Beendet' && urls.includes(sheet.report)){
      counts.sheet='disagreement';
      for(const {a,pairs} of selected)for(const pair of pairs){
        const {row,g}=pair;
        if(!a.reports || sheet.key!==row.key || sheet.report!==row.report || row.date!==sheet.date ||
           (row.time && sheet.time && row.time!==sheet.time) ||
           !['home','away'].every(side=>RefProSchedule.teamMatch(row[side],sheet,side,content)) ||
           (row.hs!==null && row.hs!==sheet.hs) || (row.as!==null && row.as!==sheet.as) ||
           (row.periods && row.periods!==sheet.periods) ||
           (row.overtime && row.overtime!==sheet.overtime) || (row.shootout && row.shootout!==sheet.shootout))continue;
        pair.row={...row,verifiedSheet:true,officials:sheet.officials,periods:sheet.periods,
          hs:sheet.hs,as:sheet.as,status:sheet.status,overtime:sheet.overtime,shootout:sheet.shootout,finish:sheet.finish};
        if(counts.sheet!=='confirmed')counts.sheet=colleagues(sheet,g,a.self)?'confirmed':'identity';
      }
    }
  }
  for(const {a,pairs} of selected){
    const patch=patches(pairs,content,now,reports && a.reports?a.self:"");
    if(!Object.keys(patch).length) continue;
    const n=await rpc('enrich',{p_user:a.user_id,p_revision:a.revision,p_changes:patch});
    if(n===-1) conflicts++; else changed+=n;
  }
  return {changed,conflicts,...counts};
}
