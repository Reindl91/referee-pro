const test = require('node:test');
const assert = require('node:assert/strict');
require('../assets/data17.js');
require('../assets/address17.js');
require('../assets/fees17.js');
require('../assets/time19.js');
require('../assets/schedule-data17.js');
require('../assets/trips17.js');

test('uses separate opt-in salutations and titles while archived billing profiles keep their original names', () => {
  const archived = {name:'Mara Beispiel'};
  const profile = {...archived,salutation17:'Frau',title17:'Dr. med.'};
  assert.equal(RefProData.billingName(archived),'Mara Beispiel');
  assert.equal(RefProData.billingName(profile),'Frau Dr. med. Mara Beispiel');
  assert.equal(RefProData.billingName({...archived,customTitle17:'  Mag.  '}),'Mag. Mara Beispiel');
  assert.equal(RefProData.billingName({...archived,salutation17:'Herr'}),'Herr Mara Beispiel');
});

test('applies saved asymmetric distances and durations to new and already imported future games only', () => {
  const profile = {address17:RefProAddress.parse('Dorfweg 4, 83646 Bad Tölz')};
  const known = {id:'future',date:'2027-01-03',venue:'Eisstadion',address17:RefProAddress.parse('Jahnstraße 1, 83022 Rosenheim')};
  const arena = RP17Trips.identify(known,[]);
  const originKey = RP17Trips.homeKey(profile);
  const old = {...known,id:'old',date:'2026-01-01',km:19};
  const manual = {...known,id:'manual',km:22,trip17Variant:true};
  const paid = {...known,id:'paid',paid:true};
  const olderAuto = {...known,id:'auto',trip17Auto17:true,trip17Origin:originKey,km:100};
  const unknown = {...known,venue:'Anderes Stadion',address17:RefProAddress.parse('Akazienweg 3, 12345 Neustadt')};
  const database = {profile, games:[known,old,manual,paid,olderAuto,unknown], personalRoutes17:[{...arena,
    originKey,outboundKm:49,inboundKm:51,totalKm:100,outboundMinutes:45,inboundMinutes:55,minutes:100}]};
  const output = RP17Trips.applyRoutes(database,[],'2026-12-11');
  assert.deepEqual([output[0].km,output[0].route17.outboundMinutes,output[0].route17.inboundMinutes,output[0].route17.minutes],[100,45,55,100]);
  assert.equal(output[4].route17.minutes,100);
  assert.deepEqual([output[1],output[2],output[3],output[5]],[old,manual,paid,unknown]);
  const changed = {...database,games:output,profile:{address17:RefProAddress.parse('Anderer Weg 3, 83646 Bad Tölz')}};
  changed.games = RP17Trips.reviewOrigin(changed,'2026-12-11');
  assert.equal(changed.games[0].trip17NeedsReview,true);
  assert.equal(RefProTime.plan(changed.games[0],changed.profile).travel,null);
  assert.equal(RP17Trips.applyRoutes(changed,[],'2026-12-11')[0].trip17NeedsReview,true);
  const pinned = {...known,km:88,trip17Origin:originKey};
  const revised = {...changed,games:[pinned],personalRoutes17:[{...database.personalRoutes17[0],
    originKey:RP17Trips.homeKey(changed.profile)}]};
  revised.games = RP17Trips.reviewOrigin(revised,'2026-12-11');
  assert.equal(revised.games[0].trip17NeedsReview,true);
  assert.equal(RP17Trips.applyRoutes(revised,[],'2026-12-11')[0].km,88);
});

test('calculates youth and Oberliga plans, midnight, per-game/league overrides and unknown routes', () => {
  const game = {league:'DEB Oberliga',time:'19:30',route17:{outboundMinutes:60,inboundMinutes:60}};
  const p = RefProTime.plan(game,{});
  assert.deepEqual([p.total,RefProTime.clock(p.departure),RefProTime.clock(p.arrival),RefProTime.clock(p.end),RefProTime.clock(p.home)],
    [345,'17:00','18:00','21:45','22:45']);
  assert.equal(RefProTime.plan({...game,league:'DEB U17 Division 2'},{}).total,300);
  assert.equal(RefProTime.clock(RefProTime.plan({...game,time:'22:30'},{}).home),'01:45 (+1 Tag)');
  assert.equal(RefProTime.plan({...game,route17:{}},{}).total,null);
  assert.equal(RefProTime.plan({...game,league:'DFEL'},{}).arena,null);
  assert.equal(RefProTime.plan({...game,timePlan19:{before:30}},{timeClasses19:{'DEB Oberliga':{duration:120}}}).total,270);
  assert.equal(RefProTime.actual({depart:'23:30',returnTime:'01:00'}).total,90);
  assert.equal(RefProTime.actual({depart:'23:00',returnTime:'03:00',timeActual19:{arrival:'00:15',end:'02:05'}}).arena,110);
});

test('counts shared travel once, merges overlapping arena times and calculates weighted hourly earnings', () => {
  const game = {date:'2027-01-03',league:'DEB U17 Division 2',routeGroup:'confirmed-shared',time:'18:00',
    fee:115,km:100,actualExtra:5,route17:{outboundMinutes:60,inboundMinutes:60}};
  const second = {...game,id:'b',time:'20:00',fee:115,km:0,actualExtra:2,route17:{minutes:0}};
  const rows = [{...game,id:'a'},second].map(g => RefProData.gameFinance(g));
  const result = RefProTime.summarize(rows,{},false,[{gameId:'b',amount:3}]);
  assert.deepEqual([result.travel,result.arena,result.total,result.average,result.missing],[120,300,420,210,0]);
  assert.ok(Math.abs(result.grossHourly - 230/7) < 1e-8);
  assert.ok(Math.abs(result.netHourly - 190/7) < 1e-8);
  assert.equal(RefProTime.summarize(rows,{},true).missing,2);
  const canceled = RefProData.gameFinance({...game,hours:3,status:'Absolviert',result15:{status:'Abgesagt'}});
  assert.deepEqual(RefProTime.summarize([canceled],{},true),
    {total:null,arena:null,travel:null,average:null,missing:0,grossHourly:null,netHourly:null});
  const autoRows = [{...game,id:'c'}, {...second,id:'d',km:100,route17:game.route17}].map(g =>
    RefProData.gameFinance({...g,routeGroup:'',trip17Auto17:true,trip17Origin:'same origin',route17:{...g.route17,destination:'same venue'}}));
  assert.equal(RefProTime.summarize(autoRows,{}).travel,120);
});

test('merges attachments added to the same coaching on two devices', () => {
  const wrapped = docs => ({db:{coaches:[{id:'review',documents15:docs}]}});
  const base = wrapped([]), local = wrapped([{id:'first'}]), remote = wrapped([{id:'second'}]);
  const result = RefProData.merge(base,local,remote);
  assert.equal(result.conflicts.length,0);
  assert.deepEqual(result.value.db.coaches[0].documents15.map(x=>x.id),['first','second']);
});

test('release build agrees across service worker, recovery page, beta metadata and profile header', () => {
  const {readFileSync}=require('node:fs');
  const {resolve}=require('node:path');
  const read=name=>readFileSync(resolve(__dirname,'..',name),'utf8');
  const {version}=JSON.parse(read('version.json'));
  assert.equal(read('sw.js').match(/const BUILD = '([^']+)'/)?.[1],version);
  assert.equal(read('sw-recovery.html').match(/event\.data === '([^']+)'/)?.[1],version);
  assert.equal(read('assets/beta17.js').match(/const build = '([^']+)'/)?.[1],version);
  assert.ok(read('assets/profile18.js').includes(" · "+version+"'"));
  assert.ok(read('assets/admin17.js').includes("add('Geladene App-Version','"+version+"')"));
});

test('selects the next Berlin kickoff without waiting for a same-day final score', () => {
  const games = ['11:15','18:00','20:00'].map((time,index)=>({id:String(index),
    date:index<2?'2026-12-13':'2026-12-14',time,league:'DEB Oberliga',status:'Zugesagt'}));
  assert.equal(RefProTime.nextAssignment(games,{},Date.parse('2026-12-13T15:00:00Z')).id,'1');
  assert.equal(RefProTime.nextAssignment(games,{},Date.parse('2026-12-13T20:01:00Z')).id,'2');
  assert.equal(RefProTime.nextAssignment(games.slice(0,2),{},Date.parse('2026-12-13T20:01:00Z')),undefined);
  assert.equal(RefProTime.assignmentPhase(games[1],{},Date.parse('2026-12-13T18:50:00Z')),'playing');
  assert.equal(RefProTime.assignmentPhase(games[1],{},Date.parse('2026-12-13T20:01:00Z')),'awaiting');
  assert.equal(RefProTime.assignmentPhase({...games[1],status:'Verschoben'}, {}, Date.now()),'excluded');
  const summer = {...games[0],date:'2027-08-03',time:'23:30',timePlan19:{duration:120}};
  assert.equal(RefProTime.assignmentPhase(summer,{},Date.parse('2027-08-03T22:30:00Z')),'playing');
  assert.equal(RefProTime.assignmentPhase(summer,{},Date.parse('2027-08-03T23:32:00Z')),'awaiting');
});

test('counts accepted past assignments without requiring personal or fee confirmation', () => {
  const now=Date.parse('2026-12-15T12:00:00Z');
  const past={date:'2026-12-13',time:'19:30',league:'DEB Oberliga',status:'Eingeteilt',calendarUid:'test',personalStatus15:'pending',fee:230};
  const state=g=>RefProTime.statisticsState(g,{},now);
  assert.equal(state(past),'done');
  assert.equal(state({...past,status:'Zugesagt'}),'done');
  assert.equal(state({...past,date:'2026-12-15',time:'08:00'}),'done');
  assert.equal(state({...past,date:'2026-12-15',time:'12:00'}),'live');
  assert.equal(state({...past,date:'2026-12-16'}),'future');
  assert.equal(state({...past,status:'Angefragt'}),'unconfirmed');
  assert.equal(state({...past,pendingCalendar14:true}),'unconfirmed');
  for(const status of ['Abgesagt','Abgelehnt','Verschoben']) assert.equal(state({...past,status}),'excluded');
  assert.equal(state({...past,result15:{status:'Abgesagt'}}),'excluded');
  assert.equal(state({...past,date:'2026-12-15',time:'12:00',league:'Unbekannt'}),'unconfirmed');
  assert.equal(state({...past,date:'2026-12-15',result15:{status:'Beendet'}}),'done');
  assert.equal(past.personalStatus15,'pending');
  assert.equal(past.feeConfirmed,undefined);
});
