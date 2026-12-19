const test = require('node:test');
const assert = require('node:assert/strict');
for (const name of ['data17', 'address17', 'clubs17-data', 'catalog17-data', 'clubs17', 'schedule-data17', 'fees17-data', 'fees17', 'schedule17']) {
  require('../assets/' + name + '.js');
}
const content = {...RefProClubs.withDefaults(require('../data/content.json')), fees:RefProSeasonFees.rows};
require('../assets/arenas17.js');
require('../assets/trips17.js');

test('canonicalizes published match links and rejects other hosts, paths and ambiguous parameters', () => {
  const raw = require('./fixtures/deb-live-22653-schedule.json').games[0];
  const clean = RefProScheduleData.gameLink(raw.source);
  assert.deepEqual(clean,{id:raw.id,division:'22653',url:raw.source});
  assert.deepEqual(RefProScheduleData.gameLink('  ' + raw.source + '&utm_source=whatsapp  '),clean);
  for (const bad of [raw.source + '&gameId=' + raw.id,raw.source + '&divisionId=1',
    raw.source.replace('https:','http:'),raw.source.replace('deb-online.live','deb-online.live.evil.test'),
    raw.source.replace('deb-online.live','deb-online.live@127.0.0.1'),raw.source.replace('deb-online.live','deb-online.live:443'),
    raw.source.replace('spielbericht','x/../spielbericht'),raw.source.replace(raw.id,'arbitrary-id'),raw.source+'#redirect']) {
    assert.equal(RefProScheduleData.gameLink(bad),null,bad);
  }
});

test('imports published BEV fixture and result links from the official Bayernliga widget', async () => {
  const {legacyFixtures} = await import('../worker/legacy-schedule.mjs');
  const raw = require('./fixtures/deb-live-bev-21620-links.json');
  const source = require('../worker/deb-sources17.json').sources.find(row => row.url === raw.sourceUrl);
  const [fixture] = legacyFixtures({games:[raw.games[0]]},source);
  const [result] = legacyFixtures({games:[raw.games[1]]},source,[],true);
  assert.ok(RefProScheduleData.linkMatches(RefProScheduleData.gameLink(raw.games[0].source),fixture));
  assert.ok(RefProScheduleData.linkMatches(RefProScheduleData.gameLink(raw.games[1].source),result));
  assert.deepEqual([fixture.org,fixture.league,fixture.date,fixture.time,fixture.home,fixture.venue],
    ['BEV','Bayernliga','2026-12-18','19:00','EHC Waldkraiburg „Die Löwen“','Waldkraiburg - Raiffeisen Arena']);
  assert.deepEqual([result.status,result.hs,result.as,result.periods,result.time],
    ['Beendet',6,1,'1:1 · 4:0 · 1:0','']);
});

test('retains existing matches and uses the exact official identity across calendar and link imports', () => {
  require('../assets/import-core17.js');
  require('../assets/easyref17.js');
  const archive = require('./fixtures/deb-live-easyref-2026-12-10.json');
  const {official} = archive.cases[0];
  const source = require('../worker/deb-sources17.json').sources.find(row=> row.url === official.schedule);
  const row = RefProScheduleData.row({...official,...source,scheduleSource:official.schedule});
  const game = {id:'manual',home:row.home,away:row.away,time:row.time,date:row.date,notes:'Persönlich',
    feeConfirmed:true,fee:71,km:50,documents15:[{id:'my-pdf'}]};
  assert.deepEqual(RefProSchedule.linkDuplicates(row,[game],content).exact,[game]);
  assert.equal(RefProSchedule.linkDuplicates(row,[{...game,time:'20:30'}],content).exact.length,0);
  const linked = {...game,id:RefProScheduleData.localOfficialId(row),officialId15:row.id,officialKey17:row.key};
  assert.equal(RefProSchedule.linkDuplicates({...row,date:'2027-01-19'},[linked],content).exact[0],linked);
  const incoming = {...game,date:'2027-01-19',time:'19:30',uid:'calendar-match'};
  delete incoming.id;
  const actions = RefProEasyRef.plan([incoming],[linked],content,input=>input.officialKey17 || (input.uid ? row.key : ''));
  const result = RefProEasyRef.apply(actions,[linked],()=>assert.fail('duplicate was created'),content);
  assert.deepEqual(result.count,{added:0,changed:0,linked:1});
  assert.deepEqual(result.games[0],{...linked,calendarUid:'calendar-match',calendarSequence17:0,
    calendar17Original:result.games[0].calendar17Original});
});

test('refreshes link assignments and accepts official score corrections while retaining personal changes', () => {
  const {official} = require('./fixtures/deb-live-easyref-2026-12-10.json').cases[5];
  const source = require('../worker/deb-sources17.json').sources.find(row=>row.url === official.schedule);
  const row = RefProScheduleData.row({...official,...source,scheduleSource:official.schedule});
  const initial = RefProSchedule.apply({date:row.date,time:row.time,season:'2026/27',status:'Eingeteilt',home:row.home,away:row.away},row,content);
  const linkImport17 = {...RefProSchedule.trackedLink(initial),officialVenue:{venue:row.venue,city:row.city,address:row.address}};
  const amended = {...initial,linkImport17,time:'18:00',notes:'Privater Vermerk',feeConfirmed:true,fee:58,km:55};
  const delayed = RefProSchedule.apply(amended,{...row,date:'2027-02-01',time:'15:00',status:'Verschoben'},content);
  assert.deepEqual([delayed.date,delayed.time,delayed.status,delayed.notes,delayed.fee,delayed.km],
    ['2027-02-01','18:00','Verschoben','Privater Vermerk',58,55]);
  const result = {...row, status:'Beendet', hs:3, as:2, periods:'1:0 · 1:1 · 1:1', complete:true};
  const final = RefProSchedule.apply(amended,result,content);
  assert.equal(final.result15.hs,3);
  assert.equal(RefProSchedule.apply(final,{...result,hs:4,periods:'2:0 · 1:1 · 1:1'},content).result15.hs,4);
  assert.equal(RefProSchedule.apply({...final,resultManual15:true},{...result,hs:4},content).result15.hs,3);
  const foreign = {...final,league:'U17',officialLeague17:'U17',deb16:{...final.deb16,org:'SEV'}};
  assert.equal(RefProFees.proposal(foreign,RefProSeasonFees.rows).fee,null);
});

test('matches the published training rink fixture when EasyRef contains only a malformed address', () => {
  const {calendar,official} = require('./fixtures/deb-live-easyref-2026-12-10.json').cases[4];
  const row = RefProScheduleData.row({...official,org:'DEB',league:'DNL',age:'U20',division:'Division 1',
    phase:'Qualifikationsrunde',city:'Bad Tölz',scheduleSource:official.schedule});
  const hall = RefProArenas.published(row);
  const venues = RefProArenas.merge(content.venues,[hall]);
  assert.equal(venues.length,content.venues.length);
  const catalog = {...content,venues};
  const location = '- 83646,Bad Tölz,Am Sportpark 2,';
  const game = {...calendar,date:row.date,time:row.time,calendarLocation:location,venue:location,city:'Bad Tölz, Am Sportpark 2',
    address17:{street:'- 83646',houseNumber:'',postalCode:'',city:'Bad Tölz, Am Sportpark 2',country:'Deutschland'},fee:123,feeConfirmed:true};
  const index = RefProSchedule.index([{games:[row],officialRolling:true}]);
  assert.equal(RefProSchedule.match(game,index,catalog).row?.id,official.id);
  const fixed = RefProSchedule.apply(game,row,catalog);
  assert.equal(fixed.venue,'Eisstadion Bad Tölz');
  assert.equal(fixed.arenaId17,'toelz');
  assert.equal(fixed.fee,123);
  assert.equal(RefProAddress.format(fixed.address17),'Am Sportpark 2, 83646 Bad Tölz, Deutschland');
  const profile = {street:'Fiktivweg 1',city:'12345 Musterstadt'};
  const stored = {id:'older-route-id',address:{...fixed.address17,city:'Bad Toelz'},totalKm:44,originKey:RP17Trips.homeKey(profile)};
  assert.equal(RP17Trips.applyRoutes({profile,games:[fixed],personalRoutes17:[stored]},venues,'2026-12-10')[0].km,44);
  const manual = {...game,address17:{...fixed.address17,houseNumber:'9'}};
  assert.equal(RefProAddress.normalizeCalendarVenue(manual,venues).address17.houseNumber,'9');
});
const coverage = {from:'2026-12-01', to:'2027-01-30', complete:true};
const base = {id:'test-id', date:'2027-01-08', time:'19:30', home:'EC Bad Tölz', away:'EV Füssen',
  org:'DEB', league:'DEB DNL', age:'U20', division:'Division 2', city:'Bad Tölz', venue:'Eisstadion Bad Tölz'};
const official = (data = {}) => ({...base,...data, report:'https://deb-online.live/spielbericht/?gameId=' + (data.id || base.id)});
const makeIndex = (games, complete = true) => RefProSchedule.index([RefProScheduleData.feed({games, coverage:complete ? coverage : null})]);
const local = {date:base.date, season:'2026/27', time:'19:28', home:'Tölzer Löwen', away:'EVF', calendarLocation:'Hacker-Pschorr Arena'};

test('matches DEB and BEV classes by official fixture details rather than the club', () => {
  for (const [org, league, division, age, phase] of [
    ['DEB', 'Oberliga Süd', '', '', 'Pre-Playoffs'], ['DEB','DNL','Division 2','U20','Hauptrunde'],
    ['DEB','U17','Division 1','U17','Meisterrunde Halbfinale'], ['DEB','DFEL','','Frauen','Hauptrunde'],
    ['BEV','Landesliga','Gruppe A','Senioren','Hauptrunde'], ['BEV','Nachwuchs','Bayernliga','U17','Hauptrunde']
  ]) {
    const result = RefProSchedule.match(local, makeIndex([official({org, league, division, age, phase, number:'4711'})]), content);
    assert.equal(result.state, 'matched', league);
    assert.equal(result.row.org, org);
    assert.equal(result.row.league, league);
    assert.equal(result.row.number, '4711');
  }
  assert.equal(RefProSchedule.match(local, makeIndex([official({league:'', org:'DEB'})]), content).state, 'unmatched');
  assert.equal(RefProSchedule.match({...local, time:'20:05'}, makeIndex([official()]), content).state, 'unmatched');
  assert.equal(RefProSchedule.match({...local, home:local.away, away:local.home}, makeIndex([official()]), content).state, 'unmatched');
});

test('keeps closely scheduled games in the same rink distinct and asks on partial coverage', () => {
  const u17 = official({id:'age-17', age:'U17', league:'DEB U17', time:'19:25'});
  const index = makeIndex([official(), u17]);
  const ambiguous = RefProSchedule.match(local, index, content);
  assert.equal(ambiguous.state, 'review');
  assert.deepEqual(new Set(ambiguous.choices.map(row => row.id)), new Set(['test-id','age-17']));
  assert.equal(RefProSchedule.match({...local, home:'Tölzer Löwen U20'}, index, content).row.id, 'test-id');
  assert.equal(RefProSchedule.match(local, makeIndex([official()], false), content).state, 'review');
  assert.equal(RefProSchedule.match(local, makeIndex([], false), content).state, 'pending');
  assert.equal(RefProSchedule.match(local, makeIndex([official({id:'different', time:'18:30'})]), content).state, 'unmatched');
});

test('holds official ID and personal data through result enrichment and only quotes known assignments', () => {
  const match = RefProSchedule.match(local, makeIndex([official({number:'4711', phase:'Hauptrunde'})]), content);
  const fee = {today:'2026-12-22', quote:game => ({fee:RefProFees.quote(game, content.fees)?.amount ?? null})};
  const assigned = RefProSchedule.apply({...local, notes:'Privat', km:52, role:'Linienrichter', system:'3'}, match.row, content, fee);
  assert.equal(assigned.fee, 135);
  assert.equal(assigned.officialId15, 'test-id');
  assert.equal(assigned.homeClub17, 'bad-toelz');
  assert.equal(assigned.awayClub17, 'fuessen');
  assert.equal(assigned.number, '4711');
  assert.equal(assigned.result15, undefined);
  const confirmed = {...assigned, fee:888, feeConfirmed:true};
  const completed = RefProScheduleData.row(official({status:'Beendet', hs:4, as:3, periods:['1:0','1:2','1:1'], finish:'SO', shootout:'1:0'}));
  assert.equal(RefProSchedule.match({...confirmed, date:'2027-01-12'}, makeIndex([completed]), content).row.id, 'test-id');
  const result = RefProSchedule.apply(confirmed, completed, content, fee);
  assert.equal(result.fee, 888);
  assert.equal(result.km, 52);
  assert.equal(result.notes, 'Privat');
  assert.equal(result.result15.shootout, '1:0');
  assert.equal(result.result15.finish, 'Penaltyschießen');
  assert.ok(RefProSchedule.complete(result));
  assert.equal(RefProSchedule.complete({...result, result15:{...result.result15, finish:'', shootout:''}}), false);
  assert.equal(RefProSchedule.apply({...local, role:'Linienrichter'}, match.row, content, fee).fee, undefined);
  const staleProposal = {...local, role:'Linienrichter', fee:240, feeSource:'Verband · Alte Zuordnung'};
  assert.equal(RefProSchedule.apply(staleProposal, match.row, content, fee).fee, null);
});

test('drops unofficial rows and metadata and handles address encoding', () => {
  assert.equal(RefProScheduleData.row({...base, source:'https://example.invalid/spielbericht/?gameId=x'}), null);
  assert.equal(RefProScheduleData.row(official({date:'31.02.2027'})), null);
  assert.equal(RefProScheduleData.row({...official(), referee:'private fixture', accessToken:'fixture'}).referee, undefined);
  const city = 'Bad Tölz';
  assert.equal(RefProSchedule.match({...local, calendarLocation:'', venue:'Musterstra?e Arena', city},
    makeIndex([official({venue:'Musterstraße Arena', city})]), content).state, 'matched');
});

test('converts an administrator spreadsheet to official rows and enriches a saved EasyRef game in place', () => {
  require('../assets/import-core17.js');
  require('../assets/schedule-import17.js');
  const table = {name:'DEB', start:1, rows:[['Spiel-ID','Datum','Spielbeginn','Heim','Gast','Liga','Verband','Division','Wettbewerbsphase','Spielplanquelle'],
    ['official-existing','08.01.2027','19:30','EC Bad Tölz','EV Füssen','DNL','DEB','Division 2','Hauptrunde','https://deb-online.live/liga/herren/u20-dnl/']]};
  const games = RefProScheduleImport.readRows([table]);
  const schedules = RefProSchedule.index([{games,coverage:{from:local.date,to:local.date,complete:true}}]);
  const existing = {...local, id:'private-id', calendarUid:'easyref-existing', league:'Unbekannt', km:42, notes:'Privat'};
  const match = RefProSchedule.match(existing, schedules, content);
  assert.equal(match.row?.id, 'official-existing');
  assert.equal(match.row.age, 'U20');
  const proposal = game => RefProFees.proposal(game, content.fees, [], {'DEB DNL Division 2':{system:'3',role:'Linienrichter'}});
  const updated = RefProSchedule.apply(existing, match.row, content, {today:'2026-12-09',quote:proposal});
  assert.equal(updated.id, 'private-id');
  assert.equal(updated.calendarUid, 'easyref-existing');
  assert.equal(updated.officialLeague17, 'DNL');
  assert.equal(updated.deb16.division, 'Division 2');
  assert.equal(updated.fee, 135);
  assert.equal(updated.km, 42);
  assert.equal(updated.notes, 'Privat');
  const confirmed = RefProSchedule.apply({...existing,fee:88,feeConfirmed:true}, match.row, content, {today:'2026-12-09',quote:proposal});
  assert.equal(confirmed.fee, 88);
  const historical = RefProSchedule.apply({...existing,fee:91}, match.row, content, {today:'2027-01-09',quote:proposal});
  assert.equal(historical.fee, 91);
});

test('matches all ten published DEB LIVE pairings with their exact official competitions', async () => {
  const {legacyFixtures} = await import('../worker/legacy-schedule.mjs');
  const {sources} = require('../worker/deb-sources17.json');
  const {cases} = require('./fixtures/deb-live-easyref-2026-12-10.json');
  const games = cases.flatMap(({official}) => {
    const source = sources.find(entry => entry.url === official.schedule);
    const divisionId = new URL(official.schedule).searchParams.get('divisionId');
    return legacyFixtures({games:[{id:official.id, divisionId, status:'Spielplan',
      cells:[official.date,official.time,official.date + official.time,official.home,'','',':','','',official.away,official.venue,'','']}]},source);
  });
  assert.equal(games.length,10);
  const index = RefProSchedule.index([{games, officialRolling:true}]);
  for (const {calendar, official} of cases) {
    const source = sources.find(entry => entry.url === official.schedule);
    const local = {...calendar, date:RefProScheduleData.day(calendar.date), time:official.time, calendarLocation:official.venue,
      calendarUid:'fixture', league:'Unbekannt', fee:77, feeConfirmed:true, notes:'Privat', km:42, actualTravel17:12.60, receipts:['saved-document']};
    if (local.home === 'SC Riessersee') local.home = 'SCR';
    const match = RefProSchedule.match(local,index,content);
    assert.equal(match.row?.id, official.id, `${local.date} ${local.home} – ${local.away}`);
    assert.deepEqual([match.row.org,match.row.league,match.row.division,match.row.phase], [source.org,source.league,source.division,source.phase]);
    assert.equal(new URL(match.row.report).searchParams.get('gameId'), official.id);
    const updated = RefProSchedule.apply(local,match.row,content,{today:'2026-12-10',quote:() => ({fee:999})});
    assert.deepEqual([updated.fee,updated.notes,updated.km,updated.actualTravel17,updated.receipts],[77,'Privat',42,12.60,['saved-document']]);
    assert.ok(RefProSchedule.competitionSources(local,content).shared.some(url => RefProSchedule.sourceMatches(url,official.schedule)));
  }
});

test('distinguishes unqueried competitions, missing games and ambiguous fixtures', () => {
  const {cases} = require('./fixtures/deb-live-easyref-2026-12-10.json');
  const {calendar,official:record} = cases[0];
  const game = {...calendar,date:RefProScheduleData.day(calendar.date),time:record.time,calendarLocation:record.venue};
  const source = {url:record.schedule,checked:0,from:'2026-12-10',to:'2026-12-20'};
  const base = RefProScheduleData.row({...record,date:game.date,league:'U17',age:'U17',org:'DEB',scheduleSource:record.schedule});
  const match = (games,sourceStates) => RefProSchedule.match(game,RefProSchedule.index([{games,officialRolling:true,sourceStates}]),content);
  assert.equal(match([],[source]).state,'pending');
  assert.equal(match([],[{...source,checked:1}]).state,'unmatched');
  assert.equal(match([],[{...source,checked:1,incomplete:true}]).state,'pending');
  assert.equal(match([base],[source]).state,'review');
  assert.equal(match([base,{...base,key:'other',time:'16:32',age:'U15',league:'U15'}],[{...source,checked:1}]).ambiguous,true);
});

test('a historical finding group cannot block a corroborated future roster pairing', () => {
  const {cases} = require('./fixtures/deb-live-easyref-2026-12-10.json');
  const {calendar,official} = cases[7];
  const row = RefProScheduleData.row({...official,org:'DEB',league:'U17',age:'U17',division:'Division 1',
    phase:'Meisterrunde',scheduleSource:official.schedule});
  const game = {...calendar,date:row.date,time:row.time,calendarLocation:row.venue};
  const group = {url:'https://deb-online.live/liga/herren/u20-dnl/?divisionId=21357',checked:0,incomplete:true};
  const match = source => RefProSchedule.match(game,RefProSchedule.index([{games:[row],officialRolling:true,sourceStates:[source]}]),content);
  assert.equal(match(group).state,'review');
  assert.equal(match({...group, archivedBefore:'2026-12-10'}).row?.id,official.id);
});

test('prioritizes open assignments within 72 hours and recent official IDs without repeating checked sources', () => {
  const fixtures = require('./fixtures/deb-live-easyref-2026-12-10.json').cases;
  const {calendar,official: fixture} = fixtures[4];
  const now = RefProScheduleData.startAt({date:'2026-12-19',time:'13:00'});
  const game = {...calendar,calendarUid:'test-calendar',status:'Eingeteilt'};
  const sources = RefProSchedule.competitionSources(game,content);
  const target = (sources.shared.length ? sources.shared : sources.other)[0];
  assert.ok(target);
  const finished = {...game,date:'2026-12-18',officialId15:fixture.id,deb16:{scheduleSource:target},result15:{hs:2,as:1}};
  assert.ok(RefProSchedule.priorityTargets([game,finished],[],content,now).urls.includes(target));
  assert.deepEqual(RefProSchedule.priorityTargets([finished],[],content,now).resultUrls,[target]);
  assert.ok(!RefProSchedule.priorityTargets([game,finished],[{url:target,checked:now,resultsChecked:now}],content,now).urls.includes(target));
  assert.deepEqual(RefProSchedule.priorityTargets([finished],[{url:target,checked:now,resultsChecked:now}],content,now).resultUrls,[]);
  assert.deepEqual(RefProSchedule.priorityTargets([{...game,date:'2026-12-30'}],[],content,now).urls,[]);
  assert.equal(new Date(RefProScheduleData.startAt({date:'2026-07-12',time:'13:30'})).toISOString(),'2026-07-12T11:30:00.000Z');
  assert.equal(new Date(now).toISOString(),'2026-12-19T12:00:00.000Z');
});

test('keeps the published Garmisch U17 fixture matchable from a paused cache', () => {
  const {calendar,official:match} = require('./fixtures/deb-live-easyref-2026-12-10.json').cases[0];
  const row = RefProScheduleData.row({...match, scheduleSource:match.schedule, org:'DEB', league:'U17', age:'U17',
    division:'Division 2 Süd', phase:'Qualifikation', city:'Garmisch-Partenkirchen'});
  const game = {...calendar, id:'garmisch', date:row.date, time:row.time, home:'SCR', away:'SC Bietigheim Bissingen',
    calendarLocation:'Olympia-Eissport-Zentrum Garmisch-Partenkirchen', season:'2026/27', calendarUid:'fixture'};
  const index = RefProSchedule.cachedIndex({games:[row],officialRolling:true},null,true);
  assert.equal(RefProSchedule.available(game,[game],index,content).row?.id,match.id);
  const duplicate = {...game,id:'duplicate',officialId15:match.id};
  assert.equal(RefProSchedule.available(game,[duplicate,game],index,content).state,'duplicate');
  const moved = {...game,officialId15:match.id,officialRecheck17:true, date:'2026-12-13'};
  assert.equal(RefProSchedule.match(moved,index,content).state,'pending');
  const changed = {...row,date:moved.date};
  assert.equal(RefProSchedule.match(moved,RefProSchedule.index([{games:[changed]}]),content).state,'matched');
  assert.equal(RefProSchedule.apply(moved,changed,content).officialRecheck17,undefined);
});

test('uses a matching game number to distinguish verified near-identical starts', () => {
  const other = official({id:'age-17',age:'U17',league:'DEB U17',time:'19:29',number:'9'});
  const wanted = official({number:'4711'});
  const index = RefProSchedule.index([{games:RefProScheduleData.feed({games:[wanted,other]}).games,officialRolling:true}]);
  assert.equal(RefProSchedule.match(local,index,content).state,'review');
  assert.equal(RefProSchedule.match({...local,number:'04711'},index,content).row?.id,wanted.id);
});

test('result timing uses Berlin kickoff, youth and Oberliga duration and bounded shared polling',()=>{
  const game={date:'2026-12-11',time:'19:30',league:'Oberliga Süd'};
  const start=RefProScheduleData.startAt(game), minute=60_000;
  assert.equal(RefProScheduleData.resultPhase(game,start-1),'before');
  assert.equal(RefProScheduleData.resultPhase(game,start),'playing');
  assert.equal(RefProScheduleData.resultPhase(game,start+134*minute),'playing');
  assert.equal(RefProScheduleData.resultPhase(game,start+135*minute),'awaiting');
  assert.equal(RefProScheduleData.resultPhase({...game,league:'U17'},start+120*minute),'awaiting');
  assert.equal(RefProScheduleData.resultPhase({...game,time:''},start),'unknown');
  assert.equal(RefProScheduleData.resultDue(game,0,start-60*minute),start+135*minute);
  assert.equal(RefProScheduleData.resultDue(game,start,start+20*minute),start+135*minute);
  assert.equal(RefProScheduleData.resultDue(game,start+125*minute,start+135*minute),start+140*minute);
  assert.equal(RefProScheduleData.resultDue(game,start+300*minute,start+316*minute),start+360*minute);
  assert.equal(RefProScheduleData.resultDue(game,start+1600*minute,start+1620*minute),start+1960*minute);
  assert.equal(RefProScheduleData.resultDue({...game,status:'Beendet'},start,start+316*minute),Infinity);
  const overnight={date:'2026-07-11',time:'23:30',league:'Oberliga'};
  assert.equal(RefProScheduleData.resultPhase(overnight,RefProScheduleData.startAt(overnight)+135*minute),'awaiting');
});

test('0.18.1 only accepts newer complete corrections from the same official source',async()=>{
  const {examples}=await import('../scripts/update181/reports.mjs');
  const row=(await examples())[1];
  const base={id:'manual',home:row.home,away:row.away,date:row.date,status:'Absolviert',fee:67,paid:true,km:48};
  const checked=Date.parse('2026-12-13T21:00:00Z');
  const initial=RefProSchedule.apply(base,row,content,{checked});
  const correction={...row,hs:5,periods:'1:1 · 3:0 · 1:0'};
  const apply=(game,item=correction,at=checked+60000)=>RefProSchedule.apply(game,item,content,{checked:at});
  assert.equal(apply(initial).result15.hs,5);
  assert.equal(apply(initial,correction,checked-1).result15.hs,6);
  assert.equal(apply(initial,{...correction,periods:'',complete:false}).result15.hs,6);
  assert.equal(apply(initial,{...correction,report:''}).result15.hs,6);
  assert.equal(apply({...initial,resultManual15:true}).result15.hs,6);
  assert.equal(apply({...initial,result15:{status:'Beendet',hs:8,as:1}}).result15.hs,8);
  assert.deepEqual([initial.fee,initial.km,initial.paid,initial.status],[67,48,true,'Absolviert']);
});

test('0.18.1 prioritizes recent manual games and previously linked Excel games without sending personal data',()=>{
  const {calendar,official}=require('./fixtures/deb-live-easyref-2026-12-10.json').cases[4];
  const manual={date:calendar.date,time:calendar.time,home:calendar.home,away:calendar.away,league:calendar.league};
  const start=RefProScheduleData.startAt(manual);
  const target=RefProSchedule.priorityTargets([manual],[],content,start+3*3600000).urls[0];
  assert.ok(target);
  const linked={...manual,historyImport17:'batch',officialId15:official.id,deb16:{scheduleSource:target},notes:'private'};
  assert.deepEqual(RefProSchedule.priorityTargets([linked],[],content,start+6*86400000),{urls:[target],resultUrls:[target]});
  assert.deepEqual(RefProSchedule.priorityTargets([{...linked,resultManual15:true}],[],content,start+6*86400000),{urls:[],resultUrls:[]});
});
