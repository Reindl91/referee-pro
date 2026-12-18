const test = require('node:test');
const assert = require('node:assert/strict');
for (const name of ['data17','address17','clubs17-data','catalog17-data','clubs17','schedule-data17','fees17','schedule17',
  'history-match17','import-core17','import-workbook17']) require('../assets/'+name+'.js');
const content = {...require('../data/content.json')};
const historicalFixture = extra => {
  const {official} = require('./fixtures/deb-live-easyref-2026-12-10.json').cases[0];
  const source = require('../worker/deb-sources17.json').sources.find(row=>row.url===official.schedule);
  return RefProScheduleData.row({...official,...source,scheduleSource:official.schedule, ...extra});
};
const archive = (rows,complete=true) => RefProSchedule.index([{games:rows,officialRolling:!complete,
  ...(complete?{coverage:{from:'2026-12-12',to:'2026-12-12'}}:{})}]);

test('requests coarse competition windows for historical shorthand and distinguishes missing from a failed feed', () => {
  const row=historicalFixture();
  const directory=RefProClubs.withDefaults(content);
  const hint = RefProHistoryMatch.windowFor({date:'2026-09-04',city:'Miesbach',league:'BYL',notes:'private'});
  assert.deepEqual(hint,{month:'2026-09',org:'BEV',age:'senioren',level:'bayernliga',division:'',key:'2026-09|BEV|senioren|bayernliga|'});
  assert.equal(RefProHistoryMatch.windowFor({date:'2026-08-16',league:'DNL2'}).division,'2');
  const game={date:row.date,city:'Garmisch',league:'U17'};
  const key=RefProHistoryMatch.windowFor(game).key;
  const historical={...archive([],false),historyWindows:new Map([[key,{state:'error',games:[]}]])};
  assert.equal(RefProHistoryMatch.inspect(game,historical,directory).state,'error');
  historical.historyWindows.set(key,{state:'available',from:row.date,to:row.date,games:[]});
  assert.equal(RefProHistoryMatch.inspect(game,historical,directory).state,'missing');
});

test('matches a historical workbook row without teams using published site and age, and requires review for partial coverage', () => {
  const row = historicalFixture();
  const directory = RefProClubs.withDefaults(content);
  const game = {date:row.date,city:'Garmisch',league:'U17',fee:77,km:48,travelTime:'60 Minuten'};
  assert.equal(RefProHistoryMatch.inspect(game,archive([row]),directory).row?.id,row.id);
  assert.equal(RefProHistoryMatch.inspect(game,archive([row],false),directory).state,'review');
  const unrelatedCoverage = RefProSchedule.index([
    {games:[],coverage:{from:row.date,to:row.date}}, {games:[row],officialRolling:true}
  ]);
  assert.equal(RefProHistoryMatch.inspect(game,unrelatedCoverage,directory).state,'review');
  assert.equal(RefProHistoryMatch.inspect({...game,competitionAge17:'U13'},archive([row]),directory).state,'missing');
  assert.equal(RefProHistoryMatch.inspect({...game,competitionDivision17:'Division 1'},archive([row]),directory).state,'missing');
  assert.equal(RefProHistoryMatch.inspect({...game,date:'2021-01-03'},archive([row]),directory).state,'unavailable');
  assert.equal(RefProHistoryMatch.inspect(game,archive([
    row,{...row,key:'deb-online.live:other',id:'other',time:'19:45'}
  ]),directory).state,'ambiguous');
});

test('enriches only official fields and rolls those back without losing subsequent personal edits', () => {
  const row = historicalFixture({status:'Beendet',hs:2,as:1,periods:'1:0 · 1:0 · 0:1',complete:true});
  const directory = RefProClubs.withDefaults(content);
  const game = {id:'excel-historical',historyImport17:'batch',date:row.date,venue:'Olympia-Eissport-Zentrum',
    city:'Garmisch',league:'U17',fee:77,km:48,travelTime:'60 Minuten', actualExtra:8,paid:true,
    status:'Absolviert',notes:'Erhalten',documents15:[{id:'beleg'}],resultManual15:true,result15:{status:'Beendet',hs:4,as:1}};
  const enriched = RefProHistoryMatch.apply(game,row,directory);
  assert.deepEqual([enriched.id,enriched.fee,enriched.km,enriched.travelTime,enriched.actualExtra,enriched.paid,
    enriched.status,enriched.home,enriched.result15.hs,enriched.deb16.officialStatus,enriched.officialId15],
  [game.id,77,48,'60 Minuten',8,true,'Absolviert',row.home,4,'Beendet',row.id]);
  const edited = {...enriched,notes:'Später geändert',home:'Bewusst berichtigt',km:52};
  const reverted = RefProHistoryMatch.undo(edited);
  assert.equal(reverted.notes,'Später geändert');
  assert.equal(reverted.home,'Bewusst berichtigt');
  assert.equal(reverted.km,52);
  assert.deepEqual(reverted.documents15,game.documents15);
  assert.equal(reverted.officialId15,undefined);
  assert.equal(RefProHistoryMatch.inspect({...reverted,home:game.home},archive([row]),directory).state,'review');
});

test('folds a sparse historical row into the same official EasyRef game and protects personal conflicts', () => {
  const row = historicalFixture();
  const directory = RefProClubs.withDefaults(content);
  const sheet = RefProWorkbook.sheetSetup({name:'Spiele',start:1,rows:[
    ['Datum','Spielort','Altersklasse','Honorar','Kilometer'],
    ['12.12.2026','Garmisch','U17',70,50]
  ]},'games');
  const stored = {id:'easyref-test',officialKey17:row.key,officialId15:row.id,date:row.date,home:row.home,away:row.away,
    status:'Eingeteilt',note:'Persönlich',fee:125,paid:true};
  const draft = {name:'Spiele.xlsx',sheets:[sheet],corrections:new Map(),choices:new Map()};
  const args = {today:'2026-12-15',content:directory,officialHistory:archive([row])};
  const first = RefProWorkbook.plan(draft,{games:[stored]},args);
  assert.equal(first.games.length,1);
  assert.equal(first.games[0].before.id,stored.id);
  assert.equal(first.games[0].game.fee,125);
  assert.equal(first.games[0].game.km,50);
  assert.ok(first.review[0].conflicts.some(conflict=>conflict.key==='fee'));
  draft.choices.set('field:0:1:fee','replace');
  const selected = RefProWorkbook.plan(draft,{games:[stored]},args);
  assert.equal(selected.games[0].game.fee,70);
  assert.equal(selected.games[0].game.paid,true);
});

test('181: report, backfill, final correction and shared assignments',async()=>{
  const {readSheet}=await import('../worker/report181.mjs');
  const {changesFor}=await import('../worker/backfill181.mjs');
  const link='https://deb-online.live/spielbericht/?gameId=a87654b3-2b33-4f68-9880-55f6abc3bedb';
  const sheet=['6 : 2','Team A','Spiel beendet','Team B','Spielstand','3:0','2:1','1:1','0:0','Geplantes Datum','13.12.26','Geplante Uhrzeit','18:45','1. Schiedsrichter','Meier F','2. Schiedsrichter','Ich','1. Linienrichter','Test A','2. Linienrichter','Test B'].join('\n');
  const row=readSheet(sheet,link);
  assert.equal(row.officials.length,4);
  assert.equal(readSheet(sheet.replace('6 : 2','6 : 1'),link),null);
  const g={id:'a',date:row.date,officialKey17:row.key,officialId15:row.id,paid:true,fee:71};
  const patch=changesFor([g],archive([row]),Date.now()).a;
  assert.equal(patch.result15.hs,6);
  assert.equal(patch.fee,undefined);
  require('../assets/statistics18.js');
  const rank=RefProStatistics.ranking([{...g,...patch},{...g,...patch},{id:'b',date:g.date,colleagues:'HSR: Meier F; HSR: Meier F'}],{name:'Ich'});
  assert.equal(rank.length,3);
  assert.equal(rank[0].matches.length,2);
  const next=RefProScheduleData.resultDue(row,0,Date.parse('2026-12-13T21:00Z'));
  assert.equal(new Date(next).toISOString(),'2026-12-14T07:00:00.000Z');
  assert.equal(RefProScheduleData.resultDue(row,next,next),Infinity);
});
