const test = require('node:test');
const assert = require('node:assert/strict');
require('../assets/data17.js');
require('../assets/address17.js');
require('../assets/trips17.js');
require('../assets/arenas17.js');
require('../assets/fees17.js');
require('../assets/venue-stats17.js');
const {equal, merge, cleanDb, easyRefLink, taxIdentifier, summarize, gameFinance, seasonFor} = globalThis.RefProData;
const {homeKey, identify, historicalRoutes, knownRoute, mapsUrl} = globalThis.RP17Trips;
const state = (games = [], files = {}) => ({db: {profile: {}, rates: {}, games, receipts: [], coaches: [], rules: []}, files});

test('venue addresses and aliases coalesce and private routes fill only eligible blank mileage', () => {
  const source = 'https://deb-online.live/liga/herren/u17/?divisionId=123';
  const original = RefProArenas.published({venue:'Teststadt - Eisstadion',city:'Teststadt',scheduleSource:source});
  const imported = RefProArenas.fromCalendar('Eisstadion - 12345,Teststadt,Bahnhofstra?e 3,');
  assert.equal(RefProArenas.fromCalendar('Privates Treffen - 12345,Teststadt,Bahnhofstraße 3,'),null);
  const venue = RefProArenas.merge([original],[imported])[0];
  assert.equal(venue.calendarCandidate,true);
  assert.equal(RefProAddress.venueEntry(venue).address.street,'Bahnhofstraße');
  const game = {league:'U17',venue:'Eisstadion',city:'Teststadt',date:'2027-01-03',season:'2026/27',fee:110,status:'Eingeteilt'};
  const profile = {street:'Fiktivweg 1',city:'54321 Musterstadt',cost:.32};
  const dest = RP17Trips.identify({...game,arenaId17:venue.id},[venue]);
  const route = {...dest,...RP17Trips.routeDistance(25,'oneway'),originKey:homeKey(profile)};
  const games = [{...game,id:'open',arenaId17:venue.id},{...game,id:'locked',km:0},{...game,id:'billed'},
    {...game,id:'history',historyImport17:'batch'},{...game,id:'other',trip17Variant:true}];
  const database = {profile, games, personalRoutes17:[route],receipts:[{g:{id:'billed'}}]};
  const filled = RP17Trips.applyRoutes(database,[venue],'2026-12-10');
  assert.deepEqual(filled.map(row=>row.km),[50,0,undefined,undefined,undefined]);
  assert.equal(gameFinance(filled[0]).travel,16);
  assert.equal(gameFinance({...filled[0],travelReimbursement17:12,actualExtra:6}).net,100);
  const moved = {...database,profile:{...profile,street:'Anderer Weg 3'}};
  assert.equal(RP17Trips.applyRoutes(moved,[venue],'2026-12-10')[0].km,undefined);
  const ranking = RefProVenueStats.calculate([{...filled[0],role:'Linesperson'}],[venue],profile.cost,{role:'Linienrichter'});
  assert.equal(ranking.groups[0].km,50);
  assert.equal(ranking.average,50);
});

test('migrates the 0.16.1 data structure without syncing API secrets', () => {
  const historical = state([{id: 'legacy-game', excelNet: 142}]).db;
  historical.profile = {routeKey: 'fixture-key', name: 'Fiktiv', iban: 'TEST'};
  historical.receipts = [{id: 'legacy-receipt', net: 220, p: {routeKey: 'private', name: 'Fiktiv'}}];
  historical.routeOrigin = 'fiktiver Altbestand';
  const cleaned = cleanDb(historical);
  assert.deepEqual(cleaned.games, historical.games);
  assert.equal(cleaned.receipts[0].net, 220);
  assert.equal(cleaned.profile.iban, 'TEST');
  assert.equal(cleaned.profile.routeKey, undefined);
  assert.equal(cleaned.receipts[0].p.routeKey, undefined);
  assert.throws(() => cleanDb({...historical, games: [{id: '__proto__'}]}));
  assert.equal(cleanDb({...historical, rules: [{id: 'central15:IIHF Regelwerk 2026/27'}]}).rules.length, 1);
  assert.throws(() => cleanDb({...historical, arbitrary: JSON.parse('{"__proto__":{}}')}));
});
test('validates optional profile fields and excludes autofilled credentials from snapshots', () => {
  const link = 'https://easyref.gamepitch.net/fixture.ics?x=1';
  assert.equal(easyRefLink('  webcal' + link.slice(5) + '  '), link);
  assert.equal(easyRefLink('   '), '');
  assert.equal(taxIdentifier(' 12/345/67890 '), '12/345/67890');
  assert.equal(taxIdentifier('DE123456789'), 'DE123456789');
  assert.equal(taxIdentifier('  '), '');
  const email = 'autofill@example.invalid', password = 'Test-Passwort-123!';
  for (const invalid of [password, email, 'https://', 'https://easyref.gamepitch.net/',
    'https://easyref.gamepitch.net.example.invalid/link', 'http://easyref.gamepitch.net/link',
    'https://a:b@easyref.gamepitch.net/link', link + '#fragment']) {
    assert.throws(() => easyRefLink(invalid), /^Error: Bitte füge einen gültigen EasyRef-Kalenderlink/);
  }
  assert.throws(() => taxIdentifier(email), /^Error: Bitte gib eine gültige Steuer-Nr\./);
  const legacy = state().db;
  legacy.profile = {taxId: email, password, pass: 'SCHIRI-123'};
  legacy.receipts = [{id: 'receipt', p: {currentPassword: password}}];
  const cleaned = cleanDb({...legacy, calendar17: password});
  assert.deepEqual(cleaned.profile, {taxId: '', pass: 'SCHIRI-123'});
  assert.equal(cleaned.calendar17, undefined);
  assert.equal(cleaned.receipts[0].p.currentPassword, undefined);
  assert.equal(cleanDb({...legacy, calendar17: link}).calendar17, link);
});
test('merges edits to different games and fields without discarding changes', () => {
  const base = state([{id: 'a', km: 20, notes: 'alt'}, {id: 'b', fee: 100}]);
  const local = state([{id: 'a', km: 35, notes: 'alt'}, {id: 'b', fee: 100}, {id: 'c', fee: 70}]);
  const remote = state([{id: 'a', km: 20, notes: 'Korrektur'}, {id: 'b', fee: 150}]);
  const result = merge(base, local, remote);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.value.db.games, [
    {id: 'a', km: 35, notes: 'Korrektur'}, {id: 'b', fee: 150}, {id: 'c', fee: 70}
  ]);
});
test('requires a decision for a deletion racing an edit and for competing files', () => {
  const base = state([{id: 'a', km: 20}], {'expense:a': {hash: 'original', size: 200}});
  const local = state([], {'expense:a': {hash: 'local', size: 200}});
  const remote = state([{id: 'a', km: 25}], {'expense:a': {hash: 'remote', size: 400}});
  const result = merge(base, local, remote);
  assert.equal(result.conflicts.length, 2);
  const decisions = Object.fromEntries(result.conflicts.map(({key, path}) => [key, path[0] === 'db' ? 'remote' : 'local']));
  const resolved = merge(base, local, remote, decisions);
  assert.deepEqual(resolved.conflicts, []);
  assert.equal(resolved.value.db.games[0].km, 25);
  assert.deepEqual(resolved.value.files, local.files);
});
test('ignores object key order, preserves array order and supports first-device merging', () => {
  assert.ok(equal({a: 1, b: {x: 2}}, {b: {x: 2}, a: 1}));
  assert.ok(!equal([1, 2], [2, 1]));
  const base = state(), local = state([{id: 'local', fee: 50}]), remote = state([{id: 'remote', fee: 150}]);
  assert.deepEqual(merge(base, local, remote).value.db.games.map(game => game.id), ['local', 'remote']);
});
test('calculates gross, actual travel costs and hours independently of legacy reimbursements', () => {
  const game = gameFinance({fee: 150, km: 100, rate: 1, extra: 22, actualExtra: 12, excelNet: 99, depart: '21:00', returnTime: '01:00',
    route17: {outboundKm: 45, inboundKm: 55, minutes: 103}});
  assert.equal(game.gross, 150);
  assert.equal(game.travel, 30);
  assert.equal(game.net, 108);
  assert.equal(game.hourly, 27);
  const total = summarize([game], [{amount: 8}]);
  assert.equal(total.net, 100);
  assert.equal(total.hourly, 25);
  assert.equal(total.average, 150);
  assert.equal(total.minutes, 103);
});
test('keeps unknown metrics distinct from zero and parses legacy driving times', () => {
  const game = gameFinance({fee: '', km: null, travelTime: '1 h 25 min', hours: 2});
  const total = summarize([game]);
  assert.equal(game.km, null);
  assert.equal(game.minutes, 85);
  assert.equal(total.hourly, null);
  assert.equal(total.missingTravel, 1);
  assert.equal(gameFinance({travelTime: '2:15:00'}).minutes, 135);
  assert.equal(gameFinance({travelTime: 'nicht bekannt'}).minutes, null);
  assert.equal(seasonFor('2027-01-02'), '2026/27');
  assert.equal(seasonFor('2027-07-02'), '2027/28');
});

test('structured addresses preserve the legacy profile and resolve only unambiguous venues', () => {
  const {parse, fromProfile, importedVenue, matchVenue} = globalThis.RefProAddress;
  assert.deepEqual(fromProfile({street: 'Musterstraße 4a', city: '01067 Dresden'}), {
    street: 'Musterstraße', houseNumber: '4a', postalCode: '01067', city: 'Dresden', country: 'Deutschland'
  });
  assert.deepEqual(parse('6020, Innsbruck, Olympiastraße 10, Austria'), {
    street: 'Olympiastraße', houseNumber: '10', postalCode: '6020', city: 'Innsbruck', country: 'Österreich'
  });
  const venues = require('../data/content.json').venues;
  const assigned = importedVenue({venue: 'Eisstadion Bad Tölz', calendarLocation: 'Eisstadion Bad Tölz'}, venues);
  assert.equal(assigned.address, 'Am Sportpark 2, 83646 Bad Tölz, Deutschland');
  const ambiguous = [{city: 'Musterstadt', name: 'Südhalle', address: 'Südweg 3, 12345 Musterstadt'},
    {city: 'Musterstadt', name: 'Nordhalle', aliases: ['Nordeis'], address: 'Nordweg 1, 12345 Musterstadt'}];
  assert.equal(matchVenue({venue: 'Musterstadt'}, ambiguous), null);
  assert.equal(matchVenue({venue: 'Nordeis'}, ambiguous).address.street, 'Nordweg');
  assert.equal(matchVenue({venue: 'Musterstadt', address: 'Eigenweg 4, 12345 Musterstadt'}, ambiguous), null);
});

test('splits EasyRef arena prefixes and repairs only unchanged legacy addresses', () => {
  const {parse, fromGame, venueName, calendarAddressRepair, matchVenue} = RefProAddress;
  const location = 'St?dtisches Eisstadion - 83022,Rosenheim,Jahnstraße 1,';
  const expected = {street:'Jahnstraße', houseNumber:'1', postalCode:'83022', city:'Rosenheim', country:'Deutschland'};
  assert.deepEqual(parse(location), expected);
  assert.deepEqual(parse('ROFA-Stadion – Jahnstraße 1, 83022 Rosenheim'), expected);
  assert.deepEqual(parse('Jahnstraße 1 - 83022 Rosenheim'), expected);
  assert.equal(venueName(location), 'Städtisches Eisstadion');
  assert.equal(parse('ROFA-Stadion – 83022, Rosenheim').street, '');
  const legacy = {venue:location, calendarLocation:location,
    address:'St?dtisches Eisstadion - 83022, Rosenheim, Jahnstraße 1, Deutschland',
    address17:{street:'St?dtisches Eisstadion -', houseNumber:'83022', postalCode:'', city:'Rosenheim, Jahnstraße 1', country:'Deutschland'}};
  assert.deepEqual(calendarAddressRepair(legacy), expected);
  assert.deepEqual(fromGame(legacy), expected);
  assert.equal(matchVenue(legacy, require('../data/content.json').venues).address.street, 'Jahnstraße');
  const edited = {...expected, street:'Abweichender Weg', houseNumber:'4'};
  assert.equal(calendarAddressRepair({...legacy, address17:edited}), null);
  assert.deepEqual(fromGame({...legacy, address17:edited}), edited);
  assert.equal(calendarAddressRepair({...legacy, city:'Anderer Spielort'}), null);
});

test('personal routes reuse a unique arena and keep historical round-trip kilometres intact', () => {
  const venues = [{name: 'Eishalle Teststadt', city: 'Teststadt', address: 'Hallenweg 5, 12345 Teststadt',
    aliases: ['Testarena']}];
  const old = {date: '2025-11-12', status: 'Absolviert', venue: 'Testarena', km: 52.75, travelTime: '1:10'};
  const db = state([old,
    {...old, km: 85, date: '2026-01-03', trip17Variant: true},
    {...old, km: 22, date: '2026-01-04', routeGroup: '2026-01-04'},
    {...old, km: 95, date: '2026-01-05', status: 'Abgesagt'}]).db;
  db.profile = {street: 'Zuhauseweg 1', city: '54321 Wohnort'};
  const target = {venue: 'Eishalle Teststadt', address: 'Hallenweg 5, 12345 Teststadt, Deutschland'};
  const arena = identify(target, venues);
  const completed = game => game.status === 'Absolviert';
  const history = () => historicalRoutes(db, venues, completed);
  assert.equal(identify(old, venues).id, arena.id);
  const suggestion = knownRoute(db, arena, history());
  assert.equal(suggestion.totalKm, 52.75);
  assert.equal(suggestion.outboundKm, null);
  assert.equal(suggestion.inboundKm, null);
  assert.equal(suggestion.minutes, 70);
  assert.equal(suggestion.review, false);

  const map = new URL(mapsUrl(db.profile, target, venues));
  assert.equal(map.origin, 'https://www.google.com');
  assert.equal(map.searchParams.has('origin'),false);
  assert.equal(map.searchParams.get('destination'), 'Hallenweg 5, 12345 Teststadt, Deutschland');
  assert.equal(mapsUrl({}, target, venues),map.href);

  db.tripHistoryOrigin17 = homeKey(db.profile);
  db.profile.street = 'Zuhauseweg 2';
  assert.equal(knownRoute(db, arena, history()).review, true);
  const {review, fromHistory, ...personal} = suggestion;
  db.personalRoutes17 = [{...personal, originKey: homeKey(db.profile)}];
  assert.equal(knownRoute(db, arena, history()).review, false);
  db.personalRoutes17 = [{id: arena.id, ignored: true}];
  assert.equal(knownRoute(db, arena, history()), null);
  assert.equal(db.games[0].km, 52.75);
});

test('private snapshots merge different routes and keep competing trip values together', () => {
  const route = id => ({id, name: id, address: {}, originKey: 'home', totalKm: 30, minutes: null,
    outboundKm: 10, inboundKm: 20, outboundMinutes: null, inboundMinutes: null});
  const base = state().db;
  base.personalRoutes17 = [route('old')];
  base.ui17 = {routing: true, routingReuse: false, autoCalendar: true};
  base.routeCache17 = {old: {totalKm: 30}};
  base.games = [{id: 'legacy', km: 30, route17: {outboundKm: 10, inboundKm: 20}}];
  const clean = cleanDb(base);
  assert.deepEqual(clean.ui17, {autoCalendar: true});
  assert.equal(clean.routeCache17, undefined);
  assert.deepEqual(clean.games, base.games);
  const local = {...clean, personalRoutes17: [...clean.personalRoutes17, route('a')]};
  const remote = {...clean, personalRoutes17: [...clean.personalRoutes17, route('b')]};
  const merged = merge({db: clean}, {db: local}, {db: remote});
  assert.deepEqual(merged.conflicts, []);
  assert.deepEqual(merged.value.db.personalRoutes17.map(row => row.id).sort(), ['a', 'b', 'old']);
  const conflict = merge({db: clean}, {db: {...clean, personalRoutes17: [{...route('old'), minutes: 32}]}},
    {db: {...clean, personalRoutes17: [{...route('old'), originKey: 'new home'}]}});
  assert.deepEqual(conflict.conflicts.map(row => row.path), [['db', 'personalRoutes17', 'old']]);
});

test('merges two newly uploaded documents on the same game and flags a deletion racing a rename', () => {
  const snapshot = documents => ({db:{games:[{id:'game',documents15:documents}]}});
  const first={id:'a',name:'iPhone.pdf',created:'2026-12-10T12:00:00Z'};
  const second={id:'b',name:'PC.pdf',created:'2026-12-10T12:00:01Z'};
  const merged=RefProData.merge(snapshot([]),snapshot([first]),snapshot([second]));
  assert.deepEqual(merged.conflicts,[]);
  assert.deepEqual(merged.value.db.games[0].documents15,[first,second]);
  const deleted=RefProData.merge(snapshot([first]),snapshot([]),snapshot([{...first,name:'Umbenannt'}]));
  assert.deepEqual(deleted.conflicts[0].path,['db','games','game','documents15','a']);
});

test('optional title and salutation stay separate, sync, and leave historical receipts unchanged',()=>{
  const {cleanTitle,cleanSalutation,titledName,cleanDb,merge}=RefProData;
  assert.equal(titledName({name:'Mara Beispiel'}),'Mara Beispiel');
  assert.equal(titledName({name:'Mara Beispiel',title17:'Dr.',salutation17:'Frau'}),'Dr. Mara Beispiel');
  assert.equal(titledName({name:'Dr. Mara Beispiel',title17:'Dr.'}),'Dr. Mara Beispiel');
  assert.equal(titledName({name:'',title17:'Dr.'}),'');
  assert.equal(cleanTitle('<script>'),'');
  assert.equal(cleanSalutation('Herr'),'Herr');
  assert.equal(cleanSalutation('Frau'),'Frau');
  assert.equal(cleanSalutation(''),'');
  assert.equal(cleanSalutation('unknown'),'');
  const original=state().db;
  const local=structuredClone(original);
  local.profile={name:'Mara Beispiel',title17:'Prof. Dr.',salutation17:'Frau'};
  const merged=merge({db:original},{db:local},{db:original});
  assert.equal(merged.value.db.profile.title17,'Prof. Dr.');
  assert.equal(merged.value.db.profile.salutation17,'Frau');
  assert.equal(cleanDb(local).profile.title17,'Prof. Dr.');
  assert.equal(cleanDb(local).profile.salutation17,'Frau');
  local.receipts.push({id:'historic',p:{name:'Mara Beispiel'}});
  assert.equal(titledName(cleanDb(local).receipts[0].p),'Mara Beispiel');
  local.profile.title17='';
  assert.equal(titledName(cleanDb(local).profile),'Mara Beispiel');
});


test('matches no arena safely when account data arrives before the public venue directory', () => {
  const game = {venue:'Eisstadion',city:'Musterstadt',address:'Eigenweg 4, 12345 Musterstadt'};
  assert.equal(RefProAddress.matchVenue(game,undefined),null);
  assert.equal(RefProAddress.matchVenue(game,null),null);
  assert.deepEqual(identify(game,undefined),identify(game,[]));
  assert.ok(identify(game,undefined));
});

test('automatic scores merge across clocks without merging financial or manual choices',()=>{
 const score={status:'Beendet',hs:3,as:1,periods:'1:0 · 1:0 · 1:1',source:'official',checked:'2026-10-12T10:00:00Z'};
 const game={id:'a',fee:88,km:45,result15:score};
 const of=g=>state([g]);
 const left={...game,fee:90,result15:{...score,checked:'2026-10-12T10:01:00Z'}};
 const right={...game,km:48,result15:{...Object.fromEntries(Object.entries(score).reverse()),checked:'2026-10-12T10:02:00Z'}};
 const combined=merge(of({...game,result15:undefined}),of(left),of(right));
 assert.deepEqual(combined.conflicts,[]);
 assert.deepEqual(combined.value.db.games[0],{...right,fee:90});
 const financial=merge(of(game),of(left),of({...right,fee:95}));
 assert.deepEqual(financial.conflicts.map(c=>c.path.at(-1)),['fee']);
 const corrected={...right,result15:{...score,hs:4}};
 assert.equal(merge(of(game),of(left),of(corrected)).value.db.games[0].result15.hs,4);
 const manual={...left,resultManual15:true,result15:{...score,hs:5}};
 const autoClock=merge(of(game),of(manual),of(right));
 assert.equal(autoClock.conflicts.length,0);
 assert.equal(autoClock.value.db.games[0].result15.hs,5);
 assert.equal(autoClock.value.db.games[0].resultManual15,true);
 const clash=merge(of(game),of(manual),of(corrected));
 assert.equal(clash.conflicts.length,1);
 for(const side of ['local','remote']){
   const resolved=merge(of(game),of(manual),of(corrected),{[clash.conflicts[0].key]:side}).value.db.games[0];
   assert.equal(resolved.result15.hs,side==='local'?5:4);
   assert.equal(!!resolved.resultManual15,side==='local');
   assert.equal(resolved.fee,90);assert.equal(resolved.km,48);
 }
 for(const change of [{hs:2},{periods:'0:0 · 2:0 · 1:1'},{source:'another'},{shootout:'1:0'}]){
   assert.equal(merge(of({id:'a'}),of(left),of({...right,fee:90,km:45,result15:{...score,...change}})).conflicts.length,1);
 }
});
