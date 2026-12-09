const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const XLSX = require('../assets/vendor/xlsx.js');
require('../assets/data17.js');
require('../assets/address17.js');
require('../assets/clubs17-data.js');
require('../assets/clubs17.js');
require('../assets/import-core17.js');

const demoLogo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';
const content = {...require('../data/content.json')};
const codec = fs.readFileSync(require.resolve('../assets/import-worker17.js'), 'utf8');
const read = (extension, bytes) => {
  let answer;
  const self = {postMessage: value => { answer = value; }};
  const context = vm.createContext({self, TextDecoder, importScripts: () => { context.XLSX = XLSX; }});
  vm.runInContext(codec, context);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  self.onmessage({data: {extension, buffer}});
  return structuredClone(answer);
};

test('maps future EasyRef clubs locally and gates each raster logo by documented approval', () => {
  const {resolve, associate, importVenue, validate, permittedLogo, safeLogo} = RefProClubs;
  assert.ok(validate({clubs: RefProClubSeed}));
  assert.equal(resolve('Tölzer Löwen U20', 'DEB U20', content).id, 'bad-toelz');
  assert.equal(resolve('HEV', 'DEB Oberliga', content), null);
  const future = importVenue({date: '2028-02-01', home: 'Tölzer Löwen U20', away: 'EVF', league: 'DEB U20', status: 'Eingeteilt'}, content);
  assert.equal(future.homeClub17, 'bad-toelz');
  assert.equal(future.awayClub17, 'fuessen');
  assert.equal(future.address17.postalCode, '83646');
  assert.equal(future.result15, undefined);
  assert.equal(associate({...future, away: 'Unbekannter Club'}, content).awayClub17, undefined);
  const vetted = {...resolve('EVF', '', content), logo: demoLogo, rights: 'Fiktive schriftliche Freigabe', logoApproved: true};
  assert.ok(validate({clubs: [vetted], clubLogosEnabled: true}));
  assert.ok(!validate({clubs: [vetted, vetted]}));
  assert.equal(permittedLogo(vetted, {}), '');
  assert.equal(permittedLogo({...vetted, rights: ''}, {clubLogosEnabled: true}), '');
  assert.equal(permittedLogo(vetted, {clubLogosEnabled: true}), demoLogo);
  assert.equal(safeLogo('https://api.example.invalid/club.png'), '');
  assert.equal(safeLogo('data:image/svg+xml;base64,PHN2Zz4='), '');
});

test('parses German CSV, quoted fields and unknown data without inventing finances', () => {
  const result = read('csv', Buffer.from('Bericht 2025\r\nDatum;Heim;Gast;Einnahmen;Gefahrene Kilometer;Fahrtkosten;Fahrzeit;Gesamtabwesenheit (h);Bemerkungen;Endstand\r\n' +
    '09.11.2025;Tölzer Löwen;EV Füssen;1.234,56 €;52,5;28,70 €;01:30;3,75;"Text; mit ""Zitat""\nund Zeile";4:3 n.V.\r\n' +
    '31.02.2025;Fehler Heim;Fehler Gast;;;;;;;\r\nSumme;;;1.234,56;;;;;;\r\n'));
  assert.ok(!result.error, result.error);
  const rows = result.sheets[0].rows;
  const head = RefProImport.detectHeader(rows);
  assert.equal(head.index, 1);
  assert.equal(RefProImport.ignorable(rows[4], head.mapping), true);
  const parse = row => RefProImport.parseRow(row, head.mapping, {headings: rows[1], today: '2026-01-01', content});
  const {game, problems} = parse(rows[2]);
  assert.deepEqual(problems, []);
  assert.equal(game.fee, 1234.56);
  assert.equal(game.km, 52.5);
  assert.equal(game.actualTravel17, 28.7);
  assert.equal(game.hours, 3.75);
  assert.equal(game.travelTime, '90 Minuten');
  assert.equal(game.cost, undefined);
  assert.equal(game.feeLocked, true);
  assert.equal(game.result15.hs, 4);
  assert.equal(game.result15.finish, 'n.V.');
  assert.equal(game.notes, 'Text; mit "Zitat"\nund Zeile');
  assert.equal(RefProData.gameFinance(game).travel, 28.7);
  assert.equal(RefProData.gameFinance(game).rate, null);
  const broken = parse(rows[3]);
  assert.match(broken.problems.join(), /Spieldatum/);
  assert.equal(broken.game.fee, undefined);
  assert.deepEqual(RefProImport.duplicates(game, [{date: game.date, home: 'EC Bad Tölz U20', away: 'EVF'}], content).length, 1);
});

for (const extension of ['xlsx', 'xls']) {
  test('reads a real ' + extension.toUpperCase() + ' workbook with separate years and an ambiguous layout', () => {
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([['Einsätze 2024'], ['Spieldatum', 'Uhrzeit', 'Honorar €', 'Heimmannschaft', 'Gastmannschaft'],
      [45607, 0.8125, 75.5, 'EVF', 'EC Bad Tölz'], [45608, 0.75, null, 'EVF', 'EVL']]);
    sheet.A3.z = 'dd.mm.yyyy';
    sheet.B3.z = 'hh:mm';
    sheet.C4 = {t: 'n', f: 'SUM(1,2)', v: 3};
    XLSX.utils.book_append_sheet(book, sheet, '2024');
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Meine Zeit', 'Heimteam', 'Away Team', 'Fee', 'Fee'],
      ['20.10.2023', 'EVF', 'EC Bad Tölz', null, 47]]), '2023');
    const result = read(extension, XLSX.write(book, {type: 'buffer', bookType: extension === 'xls' ? 'biff8' : 'xlsx'}));
    assert.ok(!result.error, result.error);
    assert.deepEqual(result.sheets.map(row => row.name), ['2024', '2023']);
    const first = result.sheets[0];
    const head = RefProImport.detectHeader(first.rows);
    const parsed = RefProImport.parseRow(first.rows[2], head.mapping, {...first, headings: first.rows[1], today: '2026-01-01', content});
    assert.equal(parsed.game.date, '2024-11-11');
    assert.equal(parsed.game.time, '19:30');
    assert.equal(parsed.game.fee, 75.5);
    assert.equal(parsed.game.homeClub17, 'fuessen');
    const second = result.sheets[1];
    const ambiguous = RefProImport.detectHeader(second.rows).mapping;
    assert.equal(ambiguous.date, undefined);
    assert.equal(ambiguous.fee, undefined);
    const remapped = RefProImport.parseRow(second.rows[1], {...ambiguous, date: 0, fee: 4},
      {...second, headings: second.rows[0], today: '2026-01-01', content});
    assert.equal(remapped.game.fee, 47);
    assert.equal(remapped.game.date, '2023-10-20');
  });
}

test('rejects malformed or mislabeled workbooks and recognizes Windows-1252 CSV', () => {
  assert.match(read('xlsx', Buffer.from('invalid argument')).error, /kein gültiges XLSX/);
  const windows = Buffer.from('Datum;Heim;Honorar\r\n02.03.2025;EC Bad Tölz;20', 'latin1');
  assert.equal(read('csv', windows).sheets[0].rows[1][1], 'EC Bad Tölz');
  assert.match(read('csv', Buffer.from('Datum;Heim\n02.03.2025;"offen')).error, /Anführungszeichen/);
});

test('offers differing historical kilometres for review without changing the saved standard', () => {
  require('../assets/trips17.js');
  const home = {street: 'Weg 7', city: '12345 Musterstadt'};
  const base = {home: 'Tölzer Löwen', league: 'DEB U20', status: 'Absolviert', historyImport17: 'import1'};
  const games = [
    RefProClubs.importVenue({...base, km: 60, date: '2025-11-30'}, content),
    RefProClubs.importVenue({...base, km: 71, date: '2024-12-30'}, content)
  ];
  const target = RP17Trips.identify(games[0], content.venues);
  const old = {id: target.id, name: target.name, address: target.address, originKey: RP17Trips.homeKey(home), totalKm: 65};
  const database = {profile: home, games, personalRoutes17: [old]};
  const history = RP17Trips.historicalRoutes(database, content.venues, game => game.status === 'Absolviert');
  assert.equal(history.get(target.id).totalKm, 60);
  assert.deepEqual(history.get(target.id).alternatives.map(row => row.totalKm), [71]);
  assert.equal(RP17Trips.knownRoute(database, target, history).totalKm, 65);
  assert.deepEqual(database.games.map(game => game.km), [60, 71]);
});
