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
const reportDue=(g,now)=>RefProScheduleData.time(g.time)?
  RefProScheduleData.resultCheckAt(g)<=now: g.date<RefProScheduleData.berlinDay(now);
const needsCrew=g=>!g.crewKnown&&!g.crewManual181&&!g.colleagues;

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
    if(g.crewKnown && finished(g) && g.officialId15 && !(g.imported181 && (!g.home || !g.away)))continue;
    const key=RefProHistoryMatch.localKey(g);
    const answer=key ? RefProSchedule.match(g,index,content) : RefProHistoryMatch.inspect(g,index,content,remote);
    // Partial archives can suggest a game but cannot prove uniqueness.
    // Only the official sheet explicitly listing this official can corroborate it.
    const uncertain=answer.state==='review' && (answer.sheetEvidence || answer.needsSite) && answer.choices.length===1;
    const disputed=answer.state==='ambiguous' && g.imported181 && answer.sheetChoices?.length>0;
    const needsIdentity=(uncertain && !(answer.needsSite && answer.completeArchive)) || disputed;
    const fallback=key && !index.byKey.has(key) && !index.conflicts.has(key) && linkedRecord(g,key);
    const rows=disputed ? answer.sheetChoices : [answer.row || (uncertain && answer.choices[0]) || fallback];
    if(counts){
      if(['ambiguous','review'].includes(answer.state))counts.ambiguous++;
      if(!answer.row || answer.row.status!=='Beendet')counts.missing++;
      if(!g.crewKnown&&!answer.row?.officials?.length)counts.missingCrew++;
    }
    for (const row of rows) {
      const link=RefProScheduleData.gameLink(row?.report);
      if(!row || (answer.state!=='matched' && !uncertain && !disputed && !fallback) ||
        (row.status!=='Beendet' && !(g.imported181 && ['Geplant','Läuft','Unterbrochen'].includes(row.status) &&
         now && RefProScheduleData.startAt(row)<=now) && (!fallback || !now || !(RefProScheduleData.expectedEndAt(g)<=now))) ||
        row.date!==g.date || index.conflicts.has(row.key) ||
        !link || !RefProScheduleData.linkMatches(link,row) || RefProSchedule.claimed(row,g.id,games)) continue;
      if(g.officialId15 && g.officialId15!==row.id)continue;
      if(g.imported181 && !key && ['home','away'].some(side=>{
        const club=row[side+'Club'] || RefProClubs.resolve(row[side],row.league,content)?.id;
        return g[side+'Club17'] && club && g[side+'Club17']!==club;
      }))continue;
      if(g.officialImportLink17 && RefProScheduleData.gameLink(g.officialImportLink17)?.id!==row.id)continue;
      if(key && !fallback && ['home','away'].some(side=>g[side] && !RefProSchedule.teamMatch(g[side],row,side,content)))continue;
      if(g.result15?.status==='Beendet' && !g.resultManual15 &&
         (row.hs!==g.result15.hs || row.as!==g.result15.as))continue;
      if(proposed.has(row.key)){proposed.set(row.key,null);continue;}
      proposed.set(row.key,{g,row,needsIdentity,needsSite:answer.needsSite || disputed && !RefProHistoryMatch.sameSite(g,row,content),disputed,fallback:!!fallback});
    }
  }
  return [...proposed.values()].filter(Boolean);
}
export function changesFor(games,index,now,self="") {
  const content=RefProClubs.withDefaults({});
  return patches(assignments(games,index,content,null,now),content,now,self);
}
function patches(pairs,content,now,self){
  const changes=Object.create(null);
  const confirmed=new Map();
  for(const {g,row,disputed} of pairs){
    if(disputed && row.officials?.length && colleagues(row,g,self))confirmed.set(g,(confirmed.get(g)||0)+1);
  }
  for(const {g,row,needsIdentity,fallback,disputed,needsSite,rejected} of pairs){
    if(rejected)continue;
    if((row.status!=='Beendet' && !g.imported181) || (fallback && !row.verifiedSheet))continue;
    if((disputed && confirmed.get(g)!==1) || (needsSite && !row.verifiedSite))continue;
    const ownAssignment=self && row.officials?.length && colleagues(row,g,self);
    if(needsIdentity && !ownAssignment)continue;
    const crew=needsCrew(g) && ownAssignment;
    const data=RefProSchedule.apply(g,row,content,{checked:now});
    const patch={officialId15:row.id,officialKey17:row.key};
    if(row.league)patch.officialLeague17=row.league;
    if(crew){
      patch.colleagues=patch.crewSource181=crew;
      const own=RefProCrew.ownOfficial(row,self,g.role||g.assignmentRole17);
      if(own)patch.officialRole181=own.role;
    }
    if(g.imported181){
      // Keep the stable import key accepted by the existing protected RPC.
      // The final holds the complete public URL, including the friendly competition.
      const link=RefProScheduleData.gameLink(row.report);
      patch.officialImportLink17='https://deb-online.live/spielbericht/?gameId='+link.id+(link.division?'&divisionId='+link.division:'');
      for(const side of ['home','away']){
        if(!g[side])patch[side]=row[side];
        const club=side+'Club17';
        if(!g[club] && data[club])patch[club]=data[club];
      }
    }
    const score=data.result15;
    // A verified final may precede the period breakdown. Leave it eligible for a later supplement.
    if(row.status==='Beendet' && !finished(g) && score?.status==='Beendet' && score.id===row.id && RefProScheduleData.reportHref(score.source)===RefProScheduleData.reportHref(row.report) &&
       Number.isInteger(score.hs) && Number.isInteger(score.as))patch.result15=score;
    if(Object.entries(patch).some(([k,v])=>k==='result15'?
        !g.result15 || !RefProData.equal({...v,checked:null},{...g.result15,checked:null}):!g[k] && v))changes[g.id]=patch;
  }
  return changes;
}
// Schedule by competition, then month. The old eight-at-a-time offset
// depended on the order of workspaces returned by an unordered SQL aggregate.
export function windowBatch(hints,hour){
  const lanes=new Map();
  for(const [key,value] of [...hints].sort(([a],[b])=>a.localeCompare(b))){
    const lane=key.slice(7);
    if(!lanes.has(lane))lanes.set(lane,[]);
    lanes.get(lane).push(value);
  }
  const rings=[...lanes.values()];
  if(!rings.length)return [];
  const taken=rings.map(()=>0), batch=[];
  // Visit eight distinct windows even when multiple lanes have only one month.
  const start=hour%rings.length;
  for(let i=0;batch.length<Math.min(8,hints.size);i++){
    const n=(start+i)%rings.length, lane=rings[n];
    if(taken[n]===lane.length)continue;
    const turn=rings.length>8 ? Math.floor(hour/rings.length) : hour;
    batch.push(lane[(turn+taken[n]++)%lane.length]);
  }
  return batch;
}

function rosterRequests(a,now,index,content) {
  if(!a.reports)return [];
  const unique=new Map();
  for(const g of a.games){
    const links=[g.officialImportLink17,g.linkedReport,g.result15?.source].map(RefProScheduleData.gameLink).filter(Boolean);
    let link=links.find(item=>item.test)||links.find(item=>item.division)||links[0];
    if(!link)continue;
    const key='deb-online.live:'+link.id;
    if(unique.has(key)){unique.set(key,null);continue}
    const stored=RefProHistoryMatch.localKey(g);
    if(index.conflicts.has(key))continue;
    if(excluded(g)||(!needsCrew(g)&&finished(g))||!g.home||!g.away||
       (stored && stored!==key) || (g.officialId15 && g.officialId15!==link.id) ||
       links.some(item=>item.id!==link.id || item.division && item.division!==link.division) ||
       RefProSchedule.claimed({key,id:link.id},g.id,a.games) ||
       !reportDue(g,now))continue;
    // Older imports stored the game and division but omitted the friendly
    // identifier. Recover it only from a verified row for the same fixture.
    const row=index.conflicts.has(key)?null:index.byKey.get(key);
    const published=RefProScheduleData.gameLink(row?.report);
    if(!link.test && published?.test && row.status==='Beendet' && row.date===g.date &&
       RefProScheduleData.linkMatches(link,row) && RefProScheduleData.linkMatches(published,row) &&
       ['home','away'].every(side=>RefProSchedule.teamMatch(g[side],row,side,content))){
      link=published;
    }
    unique.set(key,{g,link,key});
  }
  return [...unique.values()].filter(Boolean);
}

// A fresh official response can independently confirm an already saved
// final without rewriting it. A roster-only reply, manual score, different
// fixture, missing thirds or contradictory score never establishes proof.
function confirmsSavedFinal(request,row,content,rosterOnly) {
  const {g,link,key}=request,old=g.result15;
  if(rosterOnly || g.resultManual15 || !old || !finished(g) ||
     old.status!=='Beendet' || row.status!=='Beendet' || old.id!==row.id ||
     row.key!==key || row.date!==g.date || (g.time && row.time && g.time!==row.time) ||
     !RefProScheduleData.linkMatches(link,row) ||
     RefProScheduleData.reportHref(link.url)!==RefProScheduleData.reportHref(row.report) ||
     !RefProScheduleData.gameLink(old.source) ||
     RefProScheduleData.reportHref(old.source)!==RefProScheduleData.reportHref(row.report) ||
     !['home','away'].every(side=>RefProSchedule.teamMatch(g[side],row,side,content)))return false;
  const stored=RefProScheduleData.row({...old,date:g.date,home:g.home,away:g.away,report:old.source});
  return !!stored && Number.isInteger(row.hs) && Number.isInteger(row.as) &&
    /^\d{1,3}:\d{1,3}( · \d{1,3}:\d{1,3}){2}$/.test(row.periods) &&
    ['hs','as','periods','overtime','shootout'].every(k=>stored[k]===row[k]) &&
    (!stored.finish || stored.finish===row.finish);
}
function rosterPatch(a,request,row,content,now,rosterOnly) {
  const {g,link,key}=request;
  if(!row || row.key!==key || row.date!==g.date || !RefProScheduleData.linkMatches(link,row) ||
     (g.time && row.time && g.time!==row.time))return;
  const teamsMatch=['home','away'].every(side=>RefProSchedule.teamMatch(g[side],row,side,content));
  // Existing official result and identical official game identity provide a
  // second independent corroboration when historical display aliases differ.
  const storedSource=RefProScheduleData.gameLink(g.result15?.source);
  const sameFinal=!rosterOnly && !g.resultManual15 && finished(g) && g.result15?.id===row.id &&
    g.result15.status==='Beendet' && row.status==='Beendet' && storedSource &&
    RefProScheduleData.linkMatches(storedSource,row) &&
    g.result15.hs===row.hs && g.result15.as===row.as &&
    String(g.result15.periods).replace(/\s/g,'')===String(row.periods).replace(/\s/g,'');
  if(!teamsMatch&&!sameFinal)return;
  const patch={officialId15:link.id,officialKey17:key};
  const crew=needsCrew(g)&&colleagues(row,g,a.self);
  const own=RefProCrew.ownOfficial(row,a.self,g.role||g.assignmentRole17);
  if(crew&&own)Object.assign(patch,{colleagues:crew,crewSource181:crew,officialRole181:own.role});
  // Already linked fixtures can have a stale scheduled cache entry. The final
  // from that exact public report is independent of the referee name match.
  const old=g.result15;
  const conflict=old?.status==='Beendet' && Number.isInteger(old.hs)&&Number.isInteger(old.as)&&
    (old.hs!==row.hs||old.as!==row.as);
  if(!rosterOnly&&RefProScheduleData.reportHref(link.url)===RefProScheduleData.reportHref(row.report)&&!finished(g)&&!conflict&&row.status==='Beendet'&&Number.isInteger(row.hs)&&Number.isInteger(row.as)){
    const score=RefProSchedule.apply(g,row,content,{checked:now}).result15;
    if(score?.status==='Beendet'&&score.id===row.id&&
       RefProScheduleData.reportHref(score.source)===RefProScheduleData.reportHref(row.report))patch.result15=score;
  }
  return patch.colleagues||patch.result15?patch:undefined;
}

export async function backfill(queue,call,now,reports=false,storage){
  const rpc=(name,body={})=>call('/rest/v1/rpc/rp181_'+name,{admin:true,body});
  const accounts=(await rpc('candidates')).map(account=>({...account,games:account.games.filter(RefProSchedule.supportsDeb)}))
    .filter(account=>account.games.length);
  const hints=new Map(), dates=new Set();
  if(!accounts.length)return {changed:0};
  const cache=await queue.fetch('https://budget.invalid/official-schedule-cached');
  const current=cache.ok && RefProScheduleData.feed(await cache.json());
  if(!current && !reports)throw Error('cache');
  const feed=current || {games:[]};
  const base=RefProSchedule.index([feed]);
  for(const {games} of accounts) for(const game of games){
    if(excluded(game) || RefProScheduleData.startAt(game)>now ||
       game.crewKnown && finished(game) && game.officialId15 && !(game.imported181 && (!game.home || !game.away)))continue;
    const keyOfGame=RefProHistoryMatch.localKey(game);
    const cached=base.byKey.get(keyOfGame);
    // A linked final can use its own report, leaving archive slots for
    // unlinked games. It remains eligible for the separate roster pass.
    if(keyOfGame && finished(game) && game.home && game.away && linkedRecord(game,keyOfGame))continue;
    if(cached?.status==='Beendet' && (!game.imported181 || cached.city || cached.venue))continue;
    const hint=RefProHistoryMatch.windowFor(game);
    if(!hint) continue;
    const {key,...fields}=hint;
    if(historyWindows([fields],now)?.length){hints.set(key,fields);dates.add(game.date)}
  }
  const windows=[], hour=Math.floor(now/3600000);
  if(hints.size){
    const batch=windowBatch(hints,hour);
    // Internal filter only. Never send assignment dates upstream or persist them.
    const result=await queue.fetch('https://budget.invalid/official-history',{method:'POST',
      body:JSON.stringify({windows:historyWindows(batch,now),dates:[...dates]})});
    if(result.ok) for(const win of (await result.json()).windows||[]){
      if(!['available','queued','error','unavailable'].includes(win.state))continue;
      windows.push({...win,games:RefProScheduleData.feed({games:win.games})?.games||[]});
    }
  }
  // Remember only published rink data. Never retain rosters, account data,
  // inferred locations or responses in the shared historical lookup.
  const places=(await storage?.get('history:sheetSites')) || [];
  const locations=new Map(places.filter(v=>v.until>now).map(v=>[v.report,v]));
  for(const source of [feed,...windows])for(const row of source.games){
    const place=locations.get(row.report);
    if(place && row.date===place.date && !row.venue && !row.city){
      row.venue=place.venue;
      row.city=place.city;
    }
  }
  // The cached results list may lack the venue present in the schedule.
  // Transfer venue evidence only across the very same verified fixture.
  for(const win of windows)for(const row of win.games){
    const live=base.byKey.get(row.key);
    if(!live || live.date!==row.date || live.report!==row.report ||
       live.home!==row.home || live.away!==row.away || base.conflicts.has(row.key))continue;
    const [target,source]=live.venue || live.city ? [row,live] : [live,row];
    if(!target.venue && !target.city && (source.venue || source.city)){
      target.venue=source.venue; target.city=source.city;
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
  let changed=0,conflicts=0,verifiedDirectResult=false;
  const counts={missing:0,missingCrew:0,ambiguous:0,windows:windows.length,requested:hints.size,completeWindows:windows.filter(w=>w.scheduleComplete).length,queued:windows.filter(w=>w.state==="queued").length,sheet:"idle"};
  const targets=new Map(), content=RefProClubs.withDefaults({});
  const selected=accounts.map(a=>({a,pairs:assignments(a.games,index,content,counts,now),
    pending:reports?rosterRequests(a,now,index,content):[],rosters:new Map(),confirmedResults:new Set()}));
  const pendingUrls=new Set();
  for(const {pending} of selected)for(const {link} of pending){
    pendingUrls.add(link.url);
    targets.set(link.url,null);
  }
  for(const {a,pairs} of selected) for(const {g,row,fallback,needsSite} of pairs) {
    if(!reports || !a.reports || !RefProCrew.key(a.self) || !reportDue(g,now) || g.crewKnown && finished(g) && !needsSite)continue;
    if([...pendingUrls].some(raw=>RefProScheduleData.gameLink(raw)?.id===row.id && raw!==row.report))continue;
    if(needsSite || (!g.crewKnown && !row.officials?.length) || fallback || !row.periods)targets.set(row.report,row);
  }
  counts.waitingSheets=targets.size;
  if(reports && targets.size) {
    const priority=new Set(),linked=new Set(pendingUrls),fresh=new Map();
    for(const {pending} of selected)for(const {g,link} of pending){
      const start=RefProScheduleData.startAt(g);
      if(now-start<48*3600000)fresh.set(link.url,{start,missing:!finished(g)||fresh.get(link.url)?.missing===true});
    }
    for(const {pairs} of selected)for(const {g,row} of pairs){
      if(!targets.has(row.report))continue;
      if(g.officialId15 && !g.crewKnown)linked.add(row.report);
      if(!g.imported181 || g.officialId15)continue;
      const home=RefProClubs.resolve(row.home,row.league,content);
      if(RefProHistoryMatch.sameSite(g,row,content) || home?.arenaIds?.some(arenaId17=>
          RefProHistoryMatch.sameSite(g,{arenaId17},content)) || g.home && g.away)priority.add(row.report);
    }
    // Independent turns for a likely location, a verified fixture missing
    // colleagues and other potential reports. Keep one shared browser request.
    const groups=[new Set([...priority].filter(u=>!linked.has(u))),linked,
      new Set([...targets.keys()].filter(u=>!priority.has(u)&&!linked.has(u)))];
    const order=[[1,0,2],[1,2,0],[0,2,1],[1,2,0]][hour%4];
    // Three linked turns in each cycle, with an archive turn retained. Advance even
    // when an unavailable report remains at its head after the daily cooldown.
    const urls=order.flatMap(i=>{
      const list=[...groups[i]].sort();
      const rotation=i===1 ? Math.floor(hour/4)*3+[0,1,2,2][hour%4] : Math.floor(hour/4);
      const offset=rotation%Math.max(1,list.length);
      return list.slice(offset).concat(list.slice(0,offset));
    });
    const first=[...fresh].sort((a,b)=>Number(b[1].missing)-Number(a[1].missing)||a[1].start-b[1].start).map(([url])=>url);
    // Keep historical slots available whenever no just-finished fixture is due.
    const ordered=[...new Set([...first,...urls])].slice(0,64);
    const res=await queue.fetch('https://budget.invalid/official-sheet',{method:'POST',body:JSON.stringify({url:ordered[0],urls:ordered,urgent:first.filter(url=>fresh.get(url).missing)})});
    const result=res.ok ? await res.json() : {};
    counts.sheet=result.reason || 'empty';
    const sheet=RefProScheduleData.row(result.game);
    // The public site returns the current portal URL for an older saved link.
    const verifiedUrl=RefProScheduleData.reportHref(sheet?.report);
    const requested=verifiedUrl && ordered.some(url=>RefProScheduleData.reportHref(url)===verifiedUrl);
    if(requested && (sheet.status==='Beendet'||result.game.rosterOnly===true)){
      for(const {a,pending,rosters,confirmedResults} of selected)for(const item of pending){
        if(item.key!==sheet.key)continue;
        if(confirmsSavedFinal(item,sheet,content,result.game.rosterOnly===true))confirmedResults.add(item.g.id);
        const patch=rosterPatch(a,item,sheet,content,now,result.game.rosterOnly===true);
        if(patch)rosters.set(item.g.id,patch);
        counts.sheet=patch?.colleagues?'confirmed':patch?.result15?'confirmed':counts.sheet==='confirmed'?'confirmed':'identity';
      }
    }
    if(requested && (sheet.status==='Beendet' || result.game.rosterOnly===true)){
      if(counts.sheet!=='confirmed')counts.sheet='disagreement';
      for(const {a,pairs} of selected)for(const pair of pairs){
        const {row,g}=pair;
        // A missing breakdown must not hide an official venue and roster.
        // Use the independent final from the results table, never an inferred score.
        const rosterOnly=result.game.rosterOnly===true;
        if(rosterOnly && (row.status!=='Beendet' || pair.fallback || !row.periods))continue;
        if(!a.reports || sheet.key!==row.key || verifiedUrl!==RefProScheduleData.reportHref(row.report) || row.date!==sheet.date ||
           (row.time && sheet.time && row.time!==sheet.time) ||
           !['home','away'].every(side=>RefProSchedule.teamMatch(row[side],sheet,side,content)) ||
           !rosterOnly && ((row.hs!==null && row.hs!==sheet.hs) || (row.as!==null && row.as!==sheet.as) ||
           (row.periods && row.periods!==sheet.periods) ||
           (row.overtime && row.overtime!==sheet.overtime) || (row.shootout && row.shootout!==sheet.shootout)))continue;
        if(storage && (sheet.venue || sheet.city) && !locations.has(row.report)){
          locations.set(row.report,{date:sheet.date,report:row.report,venue:sheet.venue,city:sheet.city,until:now+30*86400000});
          await storage.put('history:sheetSites',[...locations.values()].slice(-72));
        }
        const siteRow=sheet.venue || sheet.city ? sheet : row;
        if(g.imported181 && (pair.needsSite || !g.officialId15 && (sheet.venue || sheet.city)) &&
           !RefProHistoryMatch.sameSite(g,siteRow,content)){
          pair.rejected=true;
          continue;
        }
        pair.row={...row,verifiedSheet:true,verifiedSite:true,officials:sheet.officials,...(rosterOnly?{}:{periods:sheet.periods,
          hs:sheet.hs,as:sheet.as,status:sheet.status,overtime:sheet.overtime,shootout:sheet.shootout,finish:sheet.finish})};
        if(counts.sheet!=='confirmed')counts.sheet=colleagues(sheet,g,a.self)?'confirmed':'identity';
      }
    }
  }
  for(const {a,pairs,rosters,confirmedResults} of selected){
    const patch=patches(pairs,content,now,reports && a.reports?a.self:"");
    for(const [id,crew] of rosters){
      if(patch[id] && patch[id].officialKey17!==crew.officialKey17){delete patch[id];continue}
      patch[id]={...patch[id],...crew};
    }
    if(!Object.keys(patch).length){
      if(confirmedResults.size)verifiedDirectResult=true;
      continue;
    }
    const n=await rpc('enrich',{p_user:a.user_id,p_revision:a.revision,p_changes:patch});
    if(n===-1) conflicts++;
    else {
      changed+=n;
      if(n===Object.keys(patch).length &&
         (confirmedResults.size || [...rosters].some(([id,read])=>read.result15 && patch[id]?.result15===read.result15)))
        verifiedDirectResult=true;
    }
  }
  if(!current&&!verifiedDirectResult)throw Error('cache');
  return {changed,conflicts,verifiedDirectResult,...counts};
}
