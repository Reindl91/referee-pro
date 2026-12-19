const test = require('node:test');
const assert = require('node:assert/strict');
for (const name of ['data17','address17','clubs17-data','catalog17-data','clubs17','schedule-data17','fees17','crew181','schedule17',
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

test('0.18.1 backfill, 76 imported rows without time and three linked assignments, never infer from a partial archive',()=>{
  const directory=RefProClubs.withDefaults(content);
  const row=historicalFixture({status:'Beendet',hs:2,as:1,periods:'1:0 · 1:0 · 0:1',complete:true});
  for(let n=0;n<79;n++){
    const game={id:'synthetic-'+n,date:row.date,league:'U17',city:'Garmisch',
      ...(n<76?{historyImport17:'batch'}:{officialKey17:row.key,officialId15:row.id}),
      ...(n>=43?{home:row.home,away:row.away}:{}),fee:70+n,km:55,paid:true,actualExtra:8,travelTime:'60 Minuten',status:'Absolviert'};
    const before=structuredClone(game);
    const match=RefProHistoryMatch.inspect(game,archive([row]),directory);
    assert.equal(match.state,n<76?'matched':'assigned');
    const changed=n<76?RefProHistoryMatch.apply(game,match.row,directory):RefProSchedule.apply(game,row,directory);
    for(const k of ['fee','km','paid','actualExtra','travelTime','status'])assert.equal(changed[k],before[k],k);
    assert.equal(changed.result15?.hs,2);
    assert.deepEqual(game,before);
    if(n===0){
      const other={...row,key:'deb-online.live:other',id:'other',time:'19:45'};
      assert.equal(RefProHistoryMatch.inspect(game,archive([row,other]),directory).choices.length,2);
      const key=RefProHistoryMatch.windowFor(game).key;
      const partial={...archive([row],false),historyWindows:new Map([[key,{state:'error',from:row.date,to:row.date,games:[row]}]])};
      assert.equal(RefProHistoryMatch.inspect(game,partial,directory).state,'review');
    }
  }
});

test('older linked Excel assignment accepts a late final once, without repricing or replacing corrections',t=>{
  const original=globalThis.db;
  t.after(()=>{if(original===undefined)delete globalThis.db;else globalThis.db=original});
  globalThis.db={profile:{name:'Andere Person'}};
  const planned=historicalFixture({status:'Geplant'});
  const row=historicalFixture({status:'Beendet',hs:2,as:1,periods:'1:0 · 1:0 · 0:1',complete:true,report:'https://deb-online.live/spielbericht/?gameId='+planned.id,referees:['Demo Selbst'],linesmen:['Max Test']});
  const directory=RefProClubs.withDefaults(content);
  const old={id:'old',date:row.date,league:'U17',historyImport17:'batch',fee:67,paid:true,km:48,notes:'kept',status:'Absolviert'};
  const g=RefProHistoryMatch.apply(old,planned,directory);
  const idx=archive([row]),key=RefProHistoryMatch.windowFor(g).key;
  const window={state:'available',from:row.date,to:row.date,games:[row]};
  idx.historyWindows=new Map([[key,window]]);
  const apply=x=>RefProHistoryMatch.supplement(x,idx,directory);
  assert.equal(apply(g).colleagues,undefined);
  globalThis.db.profile.name='Demo Selbst';
  const result=apply(g);
  assert.equal(result.result15.hs,2);
  assert.equal(result.colleagues,'LSR Max Test');
  assert.deepEqual([result.fee,result.paid,result.km,result.notes,result.status],[67,true,48,'kept','Absolviert']);
  assert.equal(apply(result),result);
  const undo=RefProHistoryMatch.undo(result);
  assert.equal(undo.result15,undefined);assert.equal(undo.colleagues,undefined);
  const manual={...g,crewManual181:true,colleagues:'HSR Selbst',resultManual15:true,result15:{status:'Beendet',hs:9,as:1}};
  assert.equal(apply(manual),manual);
  assert.equal(apply({...g,home:'Anderer Verein'}).result15,undefined);
  window.state='error';assert.equal(apply(g),g);
  window.state='available';idx.conflicts.set(row.key,[row,planned]);assert.equal(apply(g),g);
});
