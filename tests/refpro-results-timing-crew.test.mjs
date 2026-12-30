import {test} from 'node:test';
import assert from 'node:assert/strict';
import {backfill} from '../worker/backfill181.mjs';
import {parsePortalReport} from '../worker/portal190.mjs';
import {chooseOfficialSheet} from '../worker/report181.mjs';
const C=RefProCrew, D=RefProScheduleData;
const id='12345678-1234-4234-8234-123456789abc';
const url='https://deb-online.live/?hl_div=21614&hl_game='+id;
const key='deb-online.live:'+id;
const date='2026-12-28', time='19:30';
const raw={url,top:'Final score · Mon, 28/12/2026 · 19:30',teams:['ESV Kaufbeuren','EV Lindau Islanders'],
  score:'5:2',periods:'0:1 | 2:0 | 3:1',info:'Kaufbeuren - Energie Schwaben Arena',
  labels:[['Referees:','F. Beispiel, R. Muster'],['Linespersons:','P. Test, F. Beispielmann']]};
const report=parsePortalReport(raw,url);
const g={id:'local-game',officialId15:id,officialKey17:key,linkedReport:url,date,time,role:'LSR',
  league:'Oberliga',home:raw.teams[0],away:raw.teams[1],status:'Eingeteilt'};
const kickoff=D.startAt(g), now=kickoff+3*3600000;
const crew='HSR F. Beispiel; HSR R. Muster; LSR P. Test';
test('official report initials and roles',()=>{
  assert.equal(report.hs,5);assert.equal(report.as,2);
  assert.equal(C.teammates(report,'Florian Beispielmann','LSR'),crew);
  assert.equal(C.ownOfficial(report,'Florian Beispielmann','LSR').role,'LSR');
  assert.equal(C.teammates(report,'Florian Beispielmann','HSR'),'');
  assert.equal(C.teammates(report,'Franz Beispielmann','LSR'),crew); // abbreviated first name cannot distinguish two F. Beispielmann; only one exists in this verified fixture
  assert.equal(C.teammates(report,'Martin Beispielmann','LSR'),crew); // surname alone is sufficient
  assert.equal(C.teammates(report,'Martin Anders','LSR'),'');
});
test('surname only and reverse order; ambiguous same surname not guessed',()=>{
  const row={officials:[{role:'LSR',name:'Beispielmann'},{role:'HSR',name:'P. Meier'}]};
  assert.equal(C.teammates(row,'Florian Beispielmann','LSR'),'HSR P. Meier');
  assert.equal(C.teammates({...row,officials:[{role:'LSR',name:'BEISPIELMANN Florian'},{role:'HSR',name:'P. Meier'}]},'Florian Beispielmann','LSR'),'HSR P. Meier');
  const ambiguous={officials:[{role:'LSR',name:'F. Beispielmann'},{role:'LSR',name:'Beispielmann F.'},{role:'HSR',name:'P. Meier'}]};
  assert.equal(C.teammates(ambiguous,'Florian Beispielmann','LSR'),'');
});
test('ranking groups all first-name variants by surname, with unique full name as label',()=>{
  const games=[{id:'a',colleagues:'HSR R. Muster; LSR F. Beispiel'},{id:'b',colleagues:'HSR Robert Muster; LSR Beispiel'},
    {id:'c',colleagues:'LSR Muster; HSR Florian Beispiel'},{id:'d',colleagues:'HSR Muster R.; HSR Robert Muster'}];
  const result=C.ranking(games,'Florian Beispielmann');
  assert.equal(result.length,2);
  assert.deepEqual(result.map(r=>[r.name,r.count,r.HSR,r.LSR]),[['Robert Muster',4,3,1],['Florian Beispiel',3,1,2]]);
  assert.equal(C.ranking(games,'Florian Beispielmann','LSR').find(r=>r.name==='Robert Muster').count,1);
  assert.equal(C.ranking([games[0]],'Florian Beispielmann','',games).find(r=>r.name==='Robert Muster').count,1);
  assert.equal(C.ranking([games[0]],'Florian Beispielmann').find(r=>r.name==='Muster').count,1);
  const conflict=C.ranking([...games,{id:'e',colleagues:'HSR Peter Muster'}],'Florian Beispielmann');
  assert.equal(conflict[0].name,'Muster');assert.equal(conflict[0].count,5);
  assert.equal(C.ranking([{id:'f',colleagues:'HSR Muster; LSR M. Muster; LSR F. Beispielmann'}],'Florian Beispielmann')[0].offen,1);
  assert.ok(C.samePerson('F. Müller','Max Mueller'));
  assert.ok(C.samePerson('Muster, Robert','Muster'));
  assert.ok(C.samePerson('Robert Muster','Muster Robert'));
  assert.equal(C.teammates({officials:[{role:'LSR',name:'Robert Muster'},{role:'HSR',name:'P. Meier'}]},'Muster Robert','LSR'),'HSR P. Meier');
  assert.ok(!C.samePerson('Muster','Mustermann'));
});
test('surname-only self identification stays ambiguous; exact full identity can distinguish two colleagues',()=>{
  const row={officials:[{role:'LSR',name:'Florian Beispielmann'},{role:'HSR',name:'Max Beispielmann'},{role:'HSR',name:'P. Meier'}]};
  assert.equal(C.ownOfficial(row,'Beispielmann','LSR'),null);
  assert.equal(C.ownOfficial(row,'Florian Beispielmann','LSR').role,'LSR');
  assert.equal(C.teammates(row,'Florian Beispielmann','LSR'),'HSR Max Beispielmann; HSR P. Meier');
  const stats=C.ranking([{id:'same-surname',colleagues:'HSR Max Beispielmann; HSR P. Meier'}],'Florian Beispielmann');
  assert.equal(stats.length,2);
  assert.ok(stats.some(x=>x.name==='Max Beispielmann'&&x.count===1));
});
test('first result query at kickoff +3h including Berlin daylight-saving time',()=>{
  assert.equal(new Date(now).toISOString(),'2026-12-28T21:30:00.000Z');
  assert.equal(D.resultDue({...g,status:'Geplant'},now-60000,now-1),now);
  assert.equal(D.resultDue({...g,status:'Geplant'},now-60000,now),now);
  assert.equal(D.resultDue({...g,status:'Geplant'},now,now+1),now+3600000);
  assert.equal(D.resultDue({...g,status:'Beendet'},now,now),Infinity);
  assert.equal(D.resultDue({...g,status:'Abgesagt'},now,now),Infinity);
  assert.equal(new Date(D.resultCheckAt({...g,date:'2027-07-01'})).toISOString(),'2027-07-01T20:30:00.000Z');
});
async function run(game,at=now,sheet=report,self='Florian Beispielmann',writeAccepted=true){
  const calls=[],writes=[];
  const scheduled=D.row({...raw,id,date,time,home:g.home,away:g.away,report:url,status:'Geplant',league:'Oberliga'});
  const queue={fetch:async(url,opts)=>{
    calls.push({url,body:opts?.body?JSON.parse(opts.body):null});
    if(url.endsWith('official-schedule-cached'))return Response.json({games:[scheduled]});
    if(url.endsWith('official-history'))return Response.json({windows:[]});
    if(url.endsWith('official-sheet'))return Response.json({game:sheet});
    throw new Error(url);
  }};
  const call=async(path,{body})=>{
    if(path.endsWith('_candidates'))return [{user_id:'u',revision:1,games:[game],reports:true,self}];
    if(path.endsWith('_enrich')){writes.push(body.p_changes);return writeAccepted ? Object.keys(body.p_changes).length : 0;}
    throw new Error(path);
  };
  const outcome=await backfill(queue,call,at,true);
  return {calls,writes,outcome,patch:writes[0]?.[game.id]};
}
test('stale scheduled cache: no request before due, then save score and crew together',async()=>{
  const early=await run(g,now-1);
  assert.equal(early.calls.filter(c=>c.url.endsWith('official-sheet')).length,0);
  const result=await run(g);
  assert.equal(result.patch.result15.hs,5);
  assert.equal(result.outcome.verifiedDirectResult,true);
  assert.equal((await run(g,now,report,'Florian Beispielmann',false)).outcome.verifiedDirectResult,false);
  assert.equal(result.patch.result15.as,2);
  assert.equal(result.patch.result15.periods,'0:1 · 2:0 · 3:1');
  assert.equal(result.patch.colleagues,crew);
  assert.equal(result.patch.officialRole181,'LSR');
  assert.equal(result.calls.find(c=>c.url.endsWith('official-sheet')).body.urls[0],url);
});
test('score persists even if referee identity is unavailable',async()=>{
  const result=await run(g,now,report,'Martin Anders');
  assert.equal(result.patch.result15.hs,5);
  assert.equal(result.patch.colleagues,undefined);
});
test('fresh direct verification of an already saved historical final leaves the score untouched',async()=>{
  const historical={...g,result15:{status:'Beendet',id,hs:5,as:2,source:url,periods:'0:1 · 2:0 · 3:1'}};
  const result=await run(historical,now+10*86400000);
  assert.equal(result.patch.colleagues,crew);assert.equal(result.patch.result15,undefined);
  assert.equal(result.outcome.verifiedDirectResult,true);
  assert.equal((await run(historical,now+10*86400000,{...report,rosterOnly:true})).outcome.verifiedDirectResult,false);
  assert.equal((await run(historical,now+10*86400000,{...report,hs:6})).outcome.verifiedDirectResult,false);
  assert.equal((await run(historical,now+10*86400000,{...report,periods:'1:0 · 1:1 · 3:1'})).outcome.verifiedDirectResult,false);
  assert.equal((await run(historical,now+10*86400000,{...report,date:'2026-12-27'})).outcome.verifiedDirectResult,false);
  assert.equal((await run({...historical,resultManual15:true},now+10*86400000)).outcome.verifiedDirectResult,false);
  assert.equal((await run(historical,now+10*86400000,report,'Florian Beispielmann',false)).outcome.verifiedDirectResult,false);
});
test('manual fields and DEL2 stay protected',async()=>{
  const result=await run({...g,colleagues:'HSR Test Kolleg',crewManual181:true,resultManual15:true});
  assert.equal(result.writes.length,0);
  const del2=await run({...g,league:'DEL2'});
  assert.equal(del2.calls.length,0);
});
test('wrong report date and contradictory existing score are rejected or untouched',async()=>{
  const wrong=await run(g,now,{...report,date:'2026-12-27'});
  assert.equal(wrong.writes.length,0);
  const result=await run({...g,result15:{status:'Beendet',id,hs:9,as:2,source:url}},now);
  assert.equal(result.patch?.result15,undefined);
});
test('shared fresh report takes precedence over older roster-only work and is read once',async()=>{
  const pastId='98765432-4321-4321-8321-abcdef123456';
  const pastUrl='https://deb-online.live/?hl_div=21614&hl_game='+pastId;
  const old={...g,id:'historical',date:'2026-10-10',officialId15:pastId,officialKey17:'deb-online.live:'+pastId,
    linkedReport:pastUrl,result15:{status:'Beendet',id:pastId,hs:5,as:2,source:pastUrl,periods:'0:1 · 2:0 · 3:1'}};
  const calls=[],writes=[];
  const scheduled=D.row({...raw,id,date,time,home:g.home,away:g.away,report:url,status:'Geplant',league:'Oberliga'});
  const queue={fetch:async(target,opts)=>{
    if(target.endsWith('cached'))return Response.json({games:[scheduled]});
    if(target.endsWith('history'))return Response.json({windows:[]});
    calls.push(JSON.parse(opts.body));return Response.json({game:report});
  }};
  const call=async(path,{body})=>{
    if(path.endsWith('candidates'))return [
      {user_id:'a',revision:1,games:[old,g],reports:true,self:'Florian Beispielmann'},
      {user_id:'b',revision:1,games:[{...g,id:'second'}],reports:true,self:'P. Test'}
    ];
    writes.push(body.p_changes);return Object.keys(body.p_changes).length;
  };
  await backfill(queue,call,now,true);
  assert.equal(calls.length,1);
  assert.equal(calls[0].urls[0],url);
  assert.equal(calls[0].urls.filter(v=>v===url).length,1);
  assert.deepEqual(calls[0].urgent,[url]);
  assert.ok(calls[0].urls.includes(pastUrl));
  assert.equal(writes.length,2);
  assert.equal(writes[0][g.id].result15.hs,5);
  assert.equal(writes[1].second.result15.hs,5);
});

test('numbered surname-only entries work; ambiguous unnumbered comma pair is rejected',()=>{
  const numbered=parsePortalReport({...raw,labels:[['1. Schiedsrichter','Meier'],['1. Linienrichter','Beispielmann']]},url);
  assert.equal(C.teammates(numbered,'Florian Beispielmann','LSR'),'HSR Meier');
  const grouped=parsePortalReport({...raw,labels:[['Referees:','Test, Muster'],['1. Linienrichter','Beispielmann'],['2. Linienrichter','Meier']]},url);
  assert.equal(grouped.hs,5);assert.equal(grouped.officials,undefined);
});

test('a just-due untried result gets a turn without starving queued roster reports',()=>{
  const other='98765432-4321-4321-8321-abcdef123456';
  const roster='abcdef12-4321-4321-8321-abcdef123456';
  const link=value=>'https://deb-online.live/?hl_div=21614&hl_game='+value;
  const queued=[link(other),url,link(roster)];
  const tick=Date.UTC(2026,11,28,22);
  const recent=[{id:other,at:tick-3600000,until:tick+23*3600000}];
  assert.equal(chooseOfficialSheet(queued,[link(other),url],recent,tick).id,id);
  assert.equal(chooseOfficialSheet(queued,[link(other)],recent,tick).id,other);
  assert.equal(chooseOfficialSheet([link(other),link(roster)],[link(other)],recent,tick+3600000).id,roster);
  assert.equal(chooseOfficialSheet([link(other)],[link(other)],recent,tick-1),undefined);
});

test('a saved legacy report accepts the same official result on the current portal',async()=>{
  const legacy='https://deb-online.live/spielbericht/?gameId='+id+'&divisionId=21614';
  const imported={...g,linkedReport:legacy,officialImportLink17:legacy,imported181:true};
  const result=await run(imported);
  assert.equal(result.calls.find(c=>c.url.endsWith('official-sheet')).body.urls[0],legacy);
  assert.equal(result.patch.result15.hs,5);
  assert.equal(result.patch.result15.as,2);
  assert.equal(result.patch.result15.source,url);
  assert.equal(result.patch.colleagues,crew);
  const mismatch=await run(imported,now,{...report,report:url.replace('21614','21620')});
  assert.equal(mismatch.patch?.result15,undefined);
  assert.equal(mismatch.patch?.colleagues,undefined);
});
