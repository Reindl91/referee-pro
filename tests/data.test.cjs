const test = require('node:test');
const assert = require('node:assert/strict');
require('../assets/data17.js');
const {equal, merge, cleanDb, easyRefLink, taxIdentifier, summarize, gameFinance, seasonFor} = globalThis.RefProData;
const state = (games = [], files = {}) => ({db: {profile: {}, rates: {}, games, receipts: [], coaches: [], rules: []}, files});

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
  require('../assets/address17.js');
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
